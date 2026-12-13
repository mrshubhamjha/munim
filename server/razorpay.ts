/**
 * Razorpay payment links for bills: the bill's QR opens a Razorpay page for the
 * exact amount, and Munim learns it was paid from a webhook (live site) or by
 * asking Razorpay while the bill is open (works on localhost too).
 * Only used when RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are set; otherwise
 * bills keep the shop's own UPI QR.
 *
 * A bill row remembers which shop made it (`shop_key`), because the webhook
 * arrives without the shop's login cookie.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

export const RZP_API = "https://api.razorpay.com/v1";

export interface RzpConfig { keyId: string; keySecret: string; webhookSecret?: string }

export type BillPayStatus = "created" | "paid" | "cancelled" | "expired";

export interface BillPayRow {
  link_id: string; shop_key: string; amount_paise: number; short_url: string; status: BillPayStatus;
  customer_id: number | null; customer_name: string | null; credited: number; payment_id: string | null;
  applied: number; created_at: number; paid_at: number | null;
  /** Bill items (JSON), for counting a paid bill as a sale. */
  items: string | null;
  /** "bill" (a sale) or "due" (a reminder for udhaar already owed). */
  kind: "bill" | "due";
  shop_name: string | null;
  /** For a reminder: the unpaid udhaar entries (JSON), shown on the customer's pay page. */
  details: string | null;
}

export class RazorpayError extends Error {
  constructor(message: string, readonly status = 502) { super(message); }
}

export function rzpFromEnv(env = process.env): RzpConfig | null {
  const keyId = (env.RAZORPAY_KEY_ID || "").trim();
  const keySecret = (env.RAZORPAY_KEY_SECRET || "").trim();
  if (!keyId || !keySecret) return null;
  return { keyId, keySecret, webhookSecret: (env.RAZORPAY_WEBHOOK_SECRET || "").trim() || undefined };
}

/** Razorpay signs the raw webhook body with HMAC-SHA256 using the webhook secret. */
export function verifyWebhook(rawBody: Buffer | string, signature: string | undefined, secret: string | undefined): boolean {
  if (!secret || !signature) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected), b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export class Razorpay {
  readonly db: Database.Database;
  private lastCheck = new Map<string, number>();

  constructor(readonly cfg: RzpConfig, file: string, private fetchImpl: typeof fetch = fetch, private now: () => number = Date.now) {
    if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new Database(file);
    this.db.pragma("journal_mode = WAL");
    this.db.exec(`CREATE TABLE IF NOT EXISTS bill_pay (
      link_id TEXT PRIMARY KEY, shop_key TEXT NOT NULL, amount_paise INTEGER NOT NULL, short_url TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'created', customer_id INTEGER, customer_name TEXT, credited INTEGER NOT NULL DEFAULT 0,
      payment_id TEXT, applied INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, paid_at INTEGER
    )`);
    const cols = (this.db.prepare("PRAGMA table_info(bill_pay)").all() as { name: string }[]).map((c) => c.name);
    if (!cols.includes("items")) this.db.exec("ALTER TABLE bill_pay ADD COLUMN items TEXT");
    if (!cols.includes("kind")) this.db.exec("ALTER TABLE bill_pay ADD COLUMN kind TEXT NOT NULL DEFAULT 'bill'");
    if (!cols.includes("shop_name")) this.db.exec("ALTER TABLE bill_pay ADD COLUMN shop_name TEXT");
    if (!cols.includes("details")) this.db.exec("ALTER TABLE bill_pay ADD COLUMN details TEXT");
  }

  get testMode(): boolean { return this.cfg.keyId.startsWith("rzp_test_"); }

  private async call<T>(method: string, url: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(RZP_API + url, {
        method,
        headers: { Authorization: "Basic " + Buffer.from(`${this.cfg.keyId}:${this.cfg.keySecret}`).toString("base64"), "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new RazorpayError("Razorpay se baat nahi ho payi.");
    }
    const data = await res.json().catch(() => ({})) as T & { error?: { description?: string } };
    if (res.status === 401) throw new RazorpayError("Razorpay keys galat hain.", 401);
    if (!res.ok) {
      const why = data.error?.description || `Razorpay error ${res.status}`;
      if (/limit .*reached/i.test(why)) this.limitedUntil = this.now() + 10 * 60_000;
      throw new RazorpayError(why, res.status);
    }
    return data;
  }

  /** A payment link for one bill. */
  /** Until when Razorpay said "limit reached" (test mode allows 30 links): don't ask again before then. */
  private limitedUntil = 0;
  get limited(): boolean { return this.now() < this.limitedUntil; }

  /** An unpaid reminder link for this customer and amount from the last 6 days: reused instead of making a new one. */
  openDueLink(shopKey: string, customerId: number, amountPaise: number): BillPayRow | null {
    return (this.db.prepare("SELECT * FROM bill_pay WHERE kind='due' AND status='created' AND shop_key=? AND customer_id=? AND amount_paise=? AND created_at > ? ORDER BY created_at DESC LIMIT 1")
      .get(shopKey, customerId, amountPaise, this.now() - 6 * 86_400_000) as BillPayRow | undefined) ?? null;
  }

  async createBillLink(input: { shopKey: string; amountPaise: number; description: string; customerId: number | null; customerName: string | null; shopName: string; items?: unknown[] | null; kind?: "bill" | "due"; details?: unknown[] | null }): Promise<BillPayRow> {
    if (!Number.isInteger(input.amountPaise) || input.amountPaise < 100) throw new RazorpayError("Amount kam se kam ₹1 hona chahiye.", 400);
    const ref = `munim-${crypto.randomBytes(6).toString("hex")}`;
    const link = await this.call<{ id: string; short_url: string }>("POST", "/payment_links", {
      amount: input.amountPaise, currency: "INR",
      description: input.description.slice(0, 2048),
      reference_id: ref,
      // A bill is paid at the counter (a day is plenty); a reminder may be paid days later.
      expire_by: Math.floor(this.now() / 1000) + (input.kind === "due" ? 7 : 1) * 24 * 3600,
      notify: { sms: false, email: false }, reminder_enable: false,
      notes: { shop: input.shopName.slice(0, 200), customer: (input.customerName ?? "").slice(0, 200) },
    });
    const kind = input.kind ?? "bill";
    this.db.prepare("INSERT INTO bill_pay (link_id, shop_key, amount_paise, short_url, customer_id, customer_name, created_at, items, kind, credited, shop_name, details) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(link.id, input.shopKey, input.amountPaise, link.short_url, input.customerId, input.customerName, this.now(), input.items ? JSON.stringify(input.items) : null, kind, kind === "due" ? 1 : 0, input.shopName, input.details ? JSON.stringify(input.details) : null);
    return this.row(link.id)!;
  }

  row(linkId: string): BillPayRow | undefined {
    return this.db.prepare("SELECT * FROM bill_pay WHERE link_id=?").get(linkId) as BillPayRow | undefined;
  }

  /** The shop put this bill on udhaar: a later payment then clears that customer's credit. */
  markCredited(linkId: string, shopKey: string, customerId: number): void {
    this.db.prepare("UPDATE bill_pay SET credited=1, customer_id=? WHERE link_id=? AND shop_key=?").run(customerId, linkId, shopKey);
  }

  /** Record a payment (from the webhook or a status check). Returns the row if this call made it paid. */
  markPaid(linkId: string, paymentId: string | null): BillPayRow | null {
    const r = this.db.prepare("UPDATE bill_pay SET status='paid', payment_id=COALESCE(?, payment_id), paid_at=? WHERE link_id=? AND status!='paid'").run(paymentId, this.now(), linkId);
    return r.changes ? this.row(linkId)! : null;
  }

  /** Once per paid bill: lets the caller add the ledger entry exactly once. */
  claimApply(linkId: string): boolean {
    return this.db.prepare("UPDATE bill_pay SET applied=1 WHERE link_id=? AND status='paid' AND applied=0").run(linkId).changes === 1;
  }

  /** Ask Razorpay (at most every 3 s per link). Used where webhooks can't reach (localhost). */
  async refresh(linkId: string): Promise<BillPayRow | undefined> {
    const row = this.row(linkId);
    if (!row || row.status !== "created") return row;
    const t = this.now();
    if (t - (this.lastCheck.get(linkId) ?? 0) < 3000) return row;
    this.lastCheck.set(linkId, t);
    const link = await this.call<{ status: string; payments?: { payment_id: string; status: string }[] | null }>("GET", `/payment_links/${encodeURIComponent(linkId)}`);
    if (link.status === "paid") {
      const pid = link.payments?.find((p) => p.status === "captured")?.payment_id ?? null;
      this.markPaid(linkId, pid);
    } else if (link.status === "cancelled" || link.status === "expired") {
      this.db.prepare("UPDATE bill_pay SET status=? WHERE link_id=? AND status='created'").run(link.status, linkId);
    }
    return this.row(linkId);
  }

  /** Unpaid links from the last 7 days, oldest-checked first (for the background check). */
  openLinks(limit: number): BillPayRow[] {
    const rows = this.db.prepare("SELECT * FROM bill_pay WHERE status='created' AND created_at > ? ORDER BY created_at DESC LIMIT 500").all(this.now() - 7 * 86_400_000) as BillPayRow[];
    return rows.sort((a, b) => (this.lastCheck.get(a.link_id) ?? 0) - (this.lastCheck.get(b.link_id) ?? 0)).slice(0, limit);
  }

  /** Payments that came in for a shop after `since` (ms), newest last: for the "paid" notice in the app. */
  paidSince(shopKey: string, since: number): BillPayRow[] {
    return this.db.prepare("SELECT * FROM bill_pay WHERE shop_key=? AND status='paid' AND paid_at > ? ORDER BY paid_at LIMIT 20").all(shopKey, since) as BillPayRow[];
  }

  async cancel(linkId: string): Promise<void> {
    this.db.prepare("UPDATE bill_pay SET status='cancelled' WHERE link_id=? AND status='created'").run(linkId);
    try { await this.call("POST", `/payment_links/${encodeURIComponent(linkId)}/cancel`); } catch { /* already paid/expired */ }
  }

  /** Link id from a webhook payload (payment_link.paid / order.paid / payment.captured). */
  static linkFromWebhook(body: unknown): { linkId: string | null; paymentId: string | null; paid: boolean } {
    const b = body as { event?: string; payload?: Record<string, { entity?: Record<string, unknown> }> };
    const ev = b?.event ?? "";
    const pl = b?.payload ?? {};
    const linkId = (pl.payment_link?.entity?.id as string) ?? (pl.payment?.entity?.notes as Record<string, string> | undefined)?.payment_link_id ?? null;
    const paymentId = (pl.payment?.entity?.id as string) ?? null;
    const paid = ev === "payment_link.paid" || (ev === "payment.captured" && !!linkId);
    return { linkId, paymentId, paid };
  }

  close(): void { this.db.close(); }
}
