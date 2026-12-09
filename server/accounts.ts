/**
 * Shop accounts: log in with a mobile number and a one-time code (OTP).
 * Each account owns one ledger file, `<dataDir>/shops/<shopId>.db`, that only
 * its sessions can open. Accounts, codes and sessions live in `accounts.db`.
 *
 * OTP delivery: OTP_PROVIDER=msg91 (MSG91_AUTH_KEY, MSG91_TEMPLATE_ID) sends a
 * real SMS; otherwise "test" mode returns the code to the screen and the log,
 * so the app runs and demos with no keys.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import type { Request, Response } from "express";
import { openDb } from "./db";
import { makeCtx, readCookie, type Ctx, type CtxProvider } from "./demos";
import type { LlmParse } from "./flow";

export const SESSION_COOKIE = "munim_session";
/** Set by the "Demo" button on the login screen: use the demo shop without an account. */
export const DEMO_MODE_COOKIE = "munim_mode";
/** Value of the demo choice. Changed from the old 30-day "demo" so those browsers see the login page again. */
const DEMO_ON = "demo-session";
const DAY = 86_400_000;
export const OTP_TTL_MS = 5 * 60_000;
export const OTP_RESEND_MS = 30_000;
export const OTP_MAX_TRIES = 5;
export const OTP_PER_DAY = 10;
export const SESSION_DAYS = 90;
const ID_RE = /^[a-f0-9]{32}$/;

export class AuthError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

/** Indian mobile number → its 10 digits, or null. Accepts +91 / 0 prefixes, spaces and dashes. */
export function normalizePhone(input: unknown): string | null {
  const d = String(input ?? "").replace(/[\s\-().]/g, "").replace(/^(\+?91|0)(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

export type SendOtp = (phone: string, code: string) => Promise<void>;

export interface OtpSender {
  mode: "test" | "sms";
  send: SendOtp;
}

/** Test mode: no SMS, the code is shown on screen (and logged). */
export const testSender: OtpSender = { mode: "test", send: async () => {} };

/** MSG91 OTP API (India). Needs a DLT-approved OTP template. */
export function msg91Sender(authKey: string, templateId: string, fetchImpl: typeof fetch = fetch): OtpSender {
  return {
    mode: "sms",
    send: async (phone, code) => {
      const url = `https://control.msg91.com/api/v5/otp?template_id=${encodeURIComponent(templateId)}&mobile=91${phone}&otp=${code}`;
      const res = await fetchImpl(url, { method: "POST", headers: { authkey: authKey, "Content-Type": "application/json" }, body: "{}", signal: AbortSignal.timeout(15_000) });
      const body = await res.json().catch(() => ({})) as { type?: string; message?: string };
      if (!res.ok || body.type === "error") throw new AuthError("SMS nahi bheja ja saka. Thodi der baad koshish karein.", 502);
    },
  };
}

export function senderFromEnv(env = process.env): OtpSender {
  const key = (env.MSG91_AUTH_KEY || "").trim();
  const template = (env.MSG91_TEMPLATE_ID || "").trim();
  if ((env.OTP_PROVIDER || "").trim() === "msg91" && key && template) return msg91Sender(key, template);
  return testSender;
}

export interface Account { shop_id: string; phone: string; created_at: string }

export class Accounts {
  readonly db: Database.Database;
  private now: () => number;

  constructor(file: string, private sender: OtpSender = testSender, opts: { now?: () => number } = {}) {
    if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new Database(file);
    this.db.pragma("journal_mode = WAL");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS accounts (shop_id TEXT PRIMARY KEY, phone TEXT UNIQUE NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS otps (phone TEXT PRIMARY KEY, code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL,
        tries INTEGER NOT NULL DEFAULT 0, sent_at INTEGER NOT NULL, day TEXT NOT NULL, sent_today INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, shop_id TEXT NOT NULL REFERENCES accounts(shop_id),
        created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);`);
    this.now = opts.now ?? Date.now;
  }

  get otpMode(): "test" | "sms" { return this.sender.mode; }

  /** Send a fresh 6-digit code. Test mode returns it so the screen can show it. */
  async requestOtp(rawPhone: unknown): Promise<{ phone: string; dev_code?: string }> {
    const phone = normalizePhone(rawPhone);
    if (!phone) throw new AuthError("Sahi 10 digit mobile number daalein.");
    const t = this.now();
    const day = new Date(t).toISOString().slice(0, 10);
    const prev = this.db.prepare("SELECT sent_at, day, sent_today FROM otps WHERE phone=?").get(phone) as { sent_at: number; day: string; sent_today: number } | undefined;
    if (prev && t - prev.sent_at < OTP_RESEND_MS) throw new AuthError(`OTP abhi bheja hai. ${Math.ceil((OTP_RESEND_MS - (t - prev.sent_at)) / 1000)} second baad dobara maangein.`, 429);
    const sentToday = prev && prev.day === day ? prev.sent_today : 0;
    if (sentToday >= OTP_PER_DAY) throw new AuthError("Aaj ke liye bahut OTP maange gaye. Kal koshish karein.", 429);
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
    await this.sender.send(phone, code);
    this.db.prepare(`INSERT INTO otps (phone, code_hash, expires_at, tries, sent_at, day, sent_today) VALUES (?,?,?,0,?,?,?)
      ON CONFLICT(phone) DO UPDATE SET code_hash=excluded.code_hash, expires_at=excluded.expires_at, tries=0, sent_at=excluded.sent_at, day=excluded.day, sent_today=excluded.sent_today`)
      .run(phone, sha(`${phone}:${code}`), t + OTP_TTL_MS, t, day, sentToday + 1);
    if (this.sender.mode === "test") {
      console.log(`[auth] test-mode OTP for ******${phone.slice(-4)}: ${code}`);
      return { phone, dev_code: code };
    }
    return { phone };
  }

  /** Check the code; on success create the account if new and start a session. */
  verifyOtp(rawPhone: unknown, rawCode: unknown): { token: string; account: Account; created: boolean } {
    const phone = normalizePhone(rawPhone);
    const code = String(rawCode ?? "").replace(/\D/g, "");
    if (!phone) throw new AuthError("Sahi 10 digit mobile number daalein.");
    const row = this.db.prepare("SELECT code_hash, expires_at, tries FROM otps WHERE phone=?").get(phone) as { code_hash: string; expires_at: number; tries: number } | undefined;
    if (!row || row.expires_at < this.now()) throw new AuthError("OTP purana ho gaya. Naya OTP maangein.");
    if (row.tries >= OTP_MAX_TRIES) throw new AuthError("Bahut baar galat OTP. Naya OTP maangein.", 429);
    const ok = code.length === 6 && crypto.timingSafeEqual(Buffer.from(sha(`${phone}:${code}`)), Buffer.from(row.code_hash));
    if (!ok) {
      this.db.prepare("UPDATE otps SET tries = tries + 1 WHERE phone=?").run(phone);
      const left = OTP_MAX_TRIES - row.tries - 1;
      throw new AuthError(left > 0 ? `OTP galat hai. ${left} koshish baaki.` : "Bahut baar galat OTP. Naya OTP maangein.");
    }
    this.db.prepare("DELETE FROM otps WHERE phone=?").run(phone);
    let account = this.db.prepare("SELECT * FROM accounts WHERE phone=?").get(phone) as Account | undefined;
    let created = false;
    if (!account) {
      account = { shop_id: crypto.randomBytes(16).toString("hex"), phone, created_at: new Date(this.now()).toISOString() };
      this.db.prepare("INSERT INTO accounts (shop_id, phone, created_at) VALUES (?,?,?)").run(account.shop_id, account.phone, account.created_at);
      created = true;
    }
    const token = crypto.randomBytes(32).toString("base64url");
    const t = this.now();
    this.db.prepare("INSERT INTO sessions (token_hash, shop_id, created_at, expires_at) VALUES (?,?,?,?)").run(sha(token), account.shop_id, t, t + SESSION_DAYS * DAY);
    return { token, account, created };
  }

  /** The account behind a session token, if the session is still valid. */
  session(token: string | null): Account | null {
    if (!token || token.length > 100) return null;
    const row = this.db.prepare(`SELECT a.* , s.expires_at FROM sessions s JOIN accounts a ON a.shop_id = s.shop_id WHERE s.token_hash=?`).get(sha(token)) as (Account & { expires_at: number }) | undefined;
    if (!row || row.expires_at < this.now()) return null;
    return { shop_id: row.shop_id, phone: row.phone, created_at: row.created_at };
  }

  byShopId(shopId: string): Account | null {
    return (this.db.prepare("SELECT * FROM accounts WHERE shop_id=?").get(shopId) as Account | undefined) ?? null;
  }

  logout(token: string | null): void {
    if (token) this.db.prepare("DELETE FROM sessions WHERE token_hash=?").run(sha(token));
  }

  /** Remove expired codes and sessions. */
  cleanup(): void {
    const t = this.now();
    this.db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(t);
    this.db.prepare("DELETE FROM otps WHERE expires_at < ? AND sent_at < ?").run(t, t - DAY);
  }

  close(): void { this.db.close(); }
}

interface AuthedRequest extends Request { account?: Account | null; demo?: boolean }

/** The logged-in account for this request (set by AccountProvider.prepare), or null. */
export function accountOf(req: Request): Account | null {
  return (req as AuthedRequest).account ?? null;
}

/** True when this request uses the demo shop (no account; demo allowed or chosen). */
export function isDemo(req: Request): boolean {
  return !!(req as AuthedRequest).demo;
}

/**
 * Logged-in requests get their own shop's ledger; everyone else gets the
 * fallback (the shared demo locally, a private demo copy on the public link).
 */
export class AccountProvider implements CtxProvider {
  private open = new Map<string, Ctx>();
  /** True: no demo; every shop request needs a logged-in account. */
  readonly requireLogin: boolean;
  private maxOpen: number;

  constructor(readonly accounts: Accounts, private fallback: CtxProvider, private shopsDir: string, private llm: LlmParse | null = null, opts: { requireLogin?: boolean; maxOpen?: number } = {}) {
    this.requireLogin = opts.requireLogin ?? true;
    this.maxOpen = opts.maxOpen ?? 200;
    fs.mkdirSync(shopsDir, { recursive: true });
  }

  get mode() { return this.fallback.mode; }

  prepare(req: Request, res: Response): void {
    const account = this.accounts.session(readSessionToken(req));
    (req as AuthedRequest).account = account;
    const demo = !account && (!this.requireLogin || readCookie(req.headers.cookie, DEMO_MODE_COOKIE) === DEMO_ON);
    (req as AuthedRequest).demo = demo;
    if (demo) this.fallback.prepare(req, res);
  }

  get(req: Request): Ctx {
    const account = accountOf(req);
    if (account) return this.shop(account);
    if (!isDemo(req)) throw new AuthError("Pehle login karein.", 401);
    return this.fallback.get(req);
  }

  keyOf(req: Request): string {
    const a = accountOf(req);
    if (a) return `acct:${a.shop_id}`;
    return this.fallback.keyOf?.(req) ?? "shared";
  }

  byKey(key: string): Ctx | null {
    if (key.startsWith("acct:")) {
      const a = this.accounts.byShopId(key.slice(5));
      return a ? this.shop(a) : null;
    }
    return this.fallback.byKey?.(key) ?? null;
  }

  /** Open (or create, empty) an account's ledger. */
  shop(account: Account): Ctx {
    if (!ID_RE.test(account.shop_id)) throw new Error("bad shop id");
    let ctx = this.open.get(account.shop_id);
    if (ctx) {
      this.open.delete(account.shop_id);
      this.open.set(account.shop_id, ctx);
      return ctx;
    }
    const isNew = !fs.existsSync(path.join(this.shopsDir, `${account.shop_id}.db`));
    const db = openDb(path.join(this.shopsDir, `${account.shop_id}.db`), { seed: false });
    if (isNew) db.prepare("UPDATE shops SET owner_phone=?").run(account.phone);
    ctx = makeCtx(db, this.llm);
    this.open.set(account.shop_id, ctx);
    while (this.open.size > this.maxOpen) {
      const [oldId, old] = this.open.entries().next().value as [string, Ctx];
      this.open.delete(oldId);
      old.db.close();
    }
    return ctx;
  }

  close(): void {
    for (const c of this.open.values()) c.db.close();
    this.open.clear();
  }
}

export function readSessionToken(req: Request): string | null {
  return readCookie(req.headers.cookie, SESSION_COOKIE);
}

export function demoModeCookie(req: Request, on: boolean): string {
  const secure = req.secure ? "; Secure" : "";
  // No Max-Age when on: the demo lasts until the browser is closed, then the login page shows again.
  return `${DEMO_MODE_COOKIE}=${on ? DEMO_ON : ""}; Path=/;${on ? "" : " Max-Age=0;"} HttpOnly; SameSite=Lax${secure}`;
}

export function sessionCookie(req: Request, token: string, maxAgeSec = SESSION_DAYS * 86_400): string {
  const secure = req.secure ? "; Secure" : "";
  return `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; SameSite=Lax${secure}`;
}
