import type { DB } from "./db";

export interface Shop {
  id: number; name: string; owner_phone: string | null; upi_id: string | null;
  reply_language: "hi" | "mr" | "en"; stt_engine: "wispr" | "browser";
}

export interface Customer {
  id: number; shop_id: number; name: string; tag: string | null; phone: string | null;
  language: "hi" | "mr" | "en"; created_at: string;
  balance_paise: number;
  entry_count: number;
  avg_entry_paise: number;
  oldest_due_at: string | null;
  aliases: string[];
}

export interface EntryRow {
  id: number; customer_id: number; customer_name: string; type: "credit" | "payment";
  amount_paise: number; note: string | null; source: string; utr: string | null;
  deleted_at: string | null; created_at: string; transcript: string | null; engine: string | null;
}

export interface DaySummary {
  credit_paise: number; credit_count: number; payment_paise: number; payment_count: number; customers_today: number;
  total_paise: number; customers_with_due: number;
  top_due: { id: number; name: string; balance_paise: number }[];
}

export class Store {
  constructor(public db: DB) {}

  shop(): Shop {
    return this.db.prepare("SELECT * FROM shops ORDER BY id LIMIT 1").get() as Shop;
  }

  updateShop(patch: Partial<Pick<Shop, "name" | "upi_id" | "reply_language" | "stt_engine">>): Shop {
    const s = this.shop();
    const next = { ...s, ...patch };
    this.db
      .prepare("UPDATE shops SET name=?, upi_id=?, reply_language=?, stt_engine=? WHERE id=?")
      .run(next.name, next.upi_id, next.reply_language, next.stt_engine, s.id);
    return this.shop();
  }

  customers(): Customer[] {
    const shop = this.shop();
    const rows = this.db
      .prepare(
        `SELECT c.*,
           COALESCE(SUM(CASE WHEN e.type='credit' THEN e.amount_paise WHEN e.type='payment' THEN -e.amount_paise END),0) AS balance_paise,
           COUNT(e.id) AS entry_count,
           COALESCE(AVG(CASE WHEN e.type='credit' THEN e.amount_paise END),0) AS avg_entry_paise
         FROM customers c
         LEFT JOIN entries e ON e.customer_id=c.id AND e.deleted_at IS NULL
         WHERE c.shop_id=?
         GROUP BY c.id`,
      )
      .all(shop.id) as Omit<Customer, "aliases" | "oldest_due_at">[];
    const aliases = this.db
      .prepare("SELECT customer_id, value FROM customer_aliases")
      .all() as { customer_id: number; value: string }[];
    return rows.map((r) => ({
      ...r,
      avg_entry_paise: Math.round(r.avg_entry_paise),
      aliases: aliases.filter((a) => a.customer_id === r.id).map((a) => a.value),
      oldest_due_at: r.balance_paise > 0 ? this.oldestDue(r.id, r.balance_paise) : null,
    }));
  }

  customer(id: number): Customer | undefined {
    return this.customers().find((c) => c.id === id);
  }

  /**
   * Date of the oldest credit that is still unpaid, assuming payments clear the
   * oldest credits first (FIFO).
   */
  private oldestDue(customerId: number, balance: number): string | null {
    const credits = this.db
      .prepare(
        "SELECT amount_paise, created_at FROM entries WHERE customer_id=? AND type='credit' AND deleted_at IS NULL ORDER BY created_at DESC, id DESC",
      )
      .all(customerId) as { amount_paise: number; created_at: string }[];
    let remaining = balance;
    let oldest: string | null = null;
    for (const c of credits) {
      if (remaining <= 0) break;
      oldest = c.created_at;
      remaining -= c.amount_paise;
    }
    return oldest;
  }

  addCustomer(input: { name: string; tag?: string | null; phone?: string | null; language?: string }): Customer {
    const shop = this.shop();
    const r = this.db
      .prepare("INSERT INTO customers (shop_id, name, tag, phone, language) VALUES (?,?,?,?,?)")
      .run(shop.id, input.name, input.tag ?? null, input.phone ?? null, input.language ?? shop.reply_language);
    return this.customer(Number(r.lastInsertRowid))!;
  }

  setPhone(customerId: number, phone: string | null): void {
    this.db.prepare("UPDATE customers SET phone=? WHERE id=?").run(phone, customerId);
  }

  addAlias(customerId: number, kind: "upi_payer" | "nickname" | "vpa", value: string): void {
    const exists = this.db
      .prepare("SELECT 1 FROM customer_aliases WHERE customer_id=? AND kind=? AND UPPER(value)=UPPER(?)")
      .get(customerId, kind, value);
    if (!exists) {
      this.db.prepare("INSERT INTO customer_aliases (customer_id, kind, value) VALUES (?,?,?)").run(customerId, kind, value);
    }
  }

  logCommand(input: { transcript: string; engine: string; intent: string; confidence: number; latency_ms: number | null }): number {
    const r = this.db
      .prepare("INSERT INTO voice_commands (shop_id, transcript, engine, intent, confidence, latency_ms) VALUES (?,?,?,?,?,?)")
      .run(this.shop().id, input.transcript, input.engine, input.intent, input.confidence, input.latency_ms);
    return Number(r.lastInsertRowid);
  }

  addEntry(input: {
    customer_id: number; type: "credit" | "payment"; amount_paise: number; note?: string | null;
    source: "voice" | "upi_sms" | "manual" | "seed"; voice_command_id?: number | null; utr?: string | null;
  }): EntryRow {
    const r = this.db
      .prepare(
        "INSERT INTO entries (customer_id, voice_command_id, type, amount_paise, note, source, utr) VALUES (?,?,?,?,?,?,?)",
      )
      .run(input.customer_id, input.voice_command_id ?? null, input.type, input.amount_paise, input.note ?? null, input.source, input.utr ?? null);
    return this.entry(Number(r.lastInsertRowid))!;
  }

  entry(id: number): EntryRow | undefined {
    return this.db.prepare(`${ENTRY_SELECT} WHERE e.id=?`).get(id) as EntryRow | undefined;
  }

  utrExists(utr: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM entries WHERE utr=?").get(utr);
  }

  /** Most recent live entry that a user created (not seed data). */
  lastUserEntry(): EntryRow | undefined {
    return this.db
      .prepare(`${ENTRY_SELECT} WHERE e.deleted_at IS NULL AND e.source != 'seed' ORDER BY e.id DESC LIMIT 1`)
      .get() as EntryRow | undefined;
  }

  softDelete(id: number): void {
    this.db.prepare("UPDATE entries SET deleted_at=CURRENT_TIMESTAMP WHERE id=? AND deleted_at IS NULL").run(id);
  }

  setAmount(id: number, amount_paise: number): void {
    this.db.prepare("UPDATE entries SET amount_paise=? WHERE id=?").run(amount_paise, id);
  }

  entriesFor(customerId: number): EntryRow[] {
    return this.db
      .prepare(`${ENTRY_SELECT} WHERE e.customer_id=? ORDER BY e.created_at DESC, e.id DESC`)
      .all(customerId) as EntryRow[];
  }

  /** Live entries created since local midnight (client passes its offset-aware start as UTC). */
  activitySince(sinceUtc: string, limit = 50): EntryRow[] {
    return this.db
      .prepare(`${ENTRY_SELECT} WHERE e.deleted_at IS NULL AND e.created_at >= ? ORDER BY e.created_at DESC, e.id DESC LIMIT ?`)
      .all(sinceUtc, limit) as EntryRow[];
  }

  /** Today's numbers for the closing-time summary. `sinceSql` is local midnight as UTC "YYYY-MM-DD HH:MM:SS". */
  daySummary(sinceSql: string): DaySummary {
    const row = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN type='credit' THEN amount_paise END),0) AS credit_paise,
           COALESCE(SUM(CASE WHEN type='credit' THEN 1 END),0) AS credit_count,
           COALESCE(SUM(CASE WHEN type='payment' THEN amount_paise END),0) AS payment_paise,
           COALESCE(SUM(CASE WHEN type='payment' THEN 1 END),0) AS payment_count,
           COUNT(DISTINCT customer_id) AS customers_today
         FROM entries WHERE deleted_at IS NULL AND source != 'seed' AND created_at >= ?`,
      )
      .get(sinceSql) as Omit<DaySummary, "total_paise" | "customers_with_due" | "top_due">;
    const cs = this.customers().filter((c) => c.balance_paise > 0).sort((a, b) => b.balance_paise - a.balance_paise);
    return {
      ...row,
      total_paise: cs.reduce((s, c) => s + c.balance_paise, 0),
      customers_with_due: cs.length,
      top_due: cs.slice(0, 3).map((c) => ({ id: c.id, name: c.name, balance_paise: c.balance_paise })),
    };
  }

  recentPayments(limit = 10): EntryRow[] {
    return this.db
      .prepare(`${ENTRY_SELECT} WHERE e.source='upi_sms' AND e.deleted_at IS NULL ORDER BY e.id DESC LIMIT ?`)
      .all(limit) as EntryRow[];
  }

  totals(): { total_paise: number; customers_with_due: number; customer_count: number } {
    const cs = this.customers();
    const due = cs.filter((c) => c.balance_paise > 0);
    return {
      total_paise: due.reduce((s, c) => s + c.balance_paise, 0),
      customers_with_due: due.length,
      customer_count: cs.length,
    };
  }

  addReminder(input: { customer_id: number; amount_paise: number; message: string; wa_link: string; upi_link: string }): void {
    this.db
      .prepare("INSERT INTO reminders (customer_id, amount_paise, message, wa_link, upi_link) VALUES (?,?,?,?,?)")
      .run(input.customer_id, input.amount_paise, input.message, input.wa_link, input.upi_link);
  }
}

const ENTRY_SELECT = `
  SELECT e.*, c.name AS customer_name, v.transcript AS transcript, v.engine AS engine
  FROM entries e
  JOIN customers c ON c.id=e.customer_id
  LEFT JOIN voice_commands v ON v.id=e.voice_command_id`;
