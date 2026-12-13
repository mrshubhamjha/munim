import { saidAt } from "./clock";
import type { DB } from "./db";
import type { ImportRow } from "./importer/types";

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
  import_id?: number | null;
}

export interface ImportRecord {
  id: number; source: string; file_name: string; file_hash: string;
  customers_created: number; entries_created: number; undone_at: string | null; created_at: string;
}

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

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
        "INSERT INTO entries (customer_id, voice_command_id, type, amount_paise, note, source, utr, created_at) VALUES (?,?,?,?,?,?,?, COALESCE(?, datetime('now')))",
      )
      .run(input.customer_id, input.voice_command_id ?? null, input.type, input.amount_paise, input.note ?? null, input.source, input.utr ?? null, saidAt());
    return this.entry(Number(r.lastInsertRowid))!;
  }

  /** A bill paid on the spot (cash, or UPI through Razorpay): counted in Insights as a sale. */
  addSale(input: { amount_paise: number; method: "cash" | "upi"; items?: { name: string; qty_text?: string | null; amount: number }[] | null; customer_id?: number | null; source: string; ref?: string | null }): void {
    if (!Number.isFinite(input.amount_paise) || input.amount_paise <= 0) return;
    this.db.prepare("INSERT INTO sales (customer_id, amount_paise, method, items, source, ref, created_at) VALUES (?,?,?,?,?,?, COALESCE(?, datetime('now')))")
      .run(input.customer_id ?? null, Math.round(input.amount_paise), input.method, input.items ? JSON.stringify(input.items.map((i) => ({ name: i.name, qty_text: i.qty_text ?? null, amount: i.amount }))) : null, input.source, input.ref ?? null, saidAt());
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
      .prepare(`${ENTRY_SELECT} WHERE e.deleted_at IS NULL AND e.source != 'seed' AND e.import_id IS NULL ORDER BY e.id DESC LIMIT 1`)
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
  daySummary(sinceSql: string, untilSql: string | null = null): DaySummary {
    const row = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN type='credit' THEN amount_paise END),0) AS credit_paise,
           COALESCE(SUM(CASE WHEN type='credit' THEN 1 END),0) AS credit_count,
           COALESCE(SUM(CASE WHEN type='payment' THEN amount_paise END),0) AS payment_paise,
           COALESCE(SUM(CASE WHEN type='payment' THEN 1 END),0) AS payment_count,
           COUNT(DISTINCT customer_id) AS customers_today
         FROM entries WHERE deleted_at IS NULL AND source != 'seed' AND import_id IS NULL AND created_at >= ? AND created_at < ?`,
      )
      .get(sinceSql, untilSql ?? "9999-12-31 23:59:59") as Omit<DaySummary, "total_paise" | "customers_with_due" | "top_due">;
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

  /* ------------------------------ import ------------------------------ */

  /** Existing customer for an imported row: same mobile number, else the same name. */
  findForImport(name: string, phone: string | null): Customer | undefined {
    const cs = this.customers();
    if (phone) {
      const byPhone = cs.find((c) => (c.phone ?? "").replace(/\D/g, "").slice(-10) === phone);
      if (byPhone) return byPhone;
    }
    return cs.find((c) => squash(c.name) === squash(name));
  }

  importByHash(hash: string): ImportRecord | undefined {
    return this.db.prepare("SELECT * FROM imports WHERE file_hash=? AND undone_at IS NULL").get(hash) as ImportRecord | undefined;
  }

  imports(): ImportRecord[] {
    return this.db.prepare("SELECT * FROM imports ORDER BY id DESC LIMIT 20").all() as ImportRecord[];
  }

  /**
   * Save imported rows in one transaction: create missing customers, add one
   * entry per row (dated from the file, else the report date, else now).
   * Everything is tagged with the import id so it can be undone.
   */
  importRows(meta: { source: string; file_name: string; file_hash: string; as_of: string | null }, rows: ImportRow[]): ImportRecord {
    return this.db.transaction(() => {
      const imp = this.db.prepare("INSERT INTO imports (source, file_name, file_hash) VALUES (?,?,?)").run(meta.source, meta.file_name, meta.file_hash);
      const importId = Number(imp.lastInsertRowid);
      const shop = this.shop();
      const seen = new Map<string, number>();
      let customers = 0;
      let entries = 0;
      for (const r of rows) {
        const key = r.phone ?? squash(r.name);
        let customerId = seen.get(key);
        if (customerId === undefined) {
          const existing = this.findForImport(r.name, r.phone);
          if (existing) {
            customerId = existing.id;
            if (r.phone && !existing.phone) this.setPhone(existing.id, r.phone);
          } else {
            const c = this.db
              .prepare("INSERT INTO customers (shop_id, name, phone, language, import_id) VALUES (?,?,?,?,?)")
              .run(shop.id, r.name.slice(0, 80), r.phone, shop.reply_language, importId);
            customerId = Number(c.lastInsertRowid);
            customers++;
          }
          seen.set(key, customerId);
        }
        if (r.type && r.amount > 0) {
          const day = r.date ?? meta.as_of;
          // Midday IST, so the date doesn't shift in either timezone.
          const at = day ? `${day} 06:30:00` : new Date().toISOString().replace("T", " ").slice(0, 19);
          this.db
            .prepare("INSERT INTO entries (customer_id, type, amount_paise, note, source, created_at, import_id) VALUES (?,?,?,?, 'manual', ?, ?)")
            .run(customerId, r.type, Math.round(r.amount * 100), r.note?.slice(0, 120) ?? null, at, importId);
          entries++;
        }
      }
      this.db.prepare("UPDATE imports SET customers_created=?, entries_created=? WHERE id=?").run(customers, entries, importId);
      return this.db.prepare("SELECT * FROM imports WHERE id=?").get(importId) as ImportRecord;
    })();
  }

  /** Remove everything an import added. Customers it created are deleted unless they have newer entries. */
  undoImport(id: number): boolean {
    const imp = this.db.prepare("SELECT * FROM imports WHERE id=? AND undone_at IS NULL").get(id) as ImportRecord | undefined;
    if (!imp) return false;
    this.db.transaction(() => {
      this.db.prepare("DELETE FROM entries WHERE import_id=?").run(id);
      const created = this.db.prepare("SELECT id FROM customers WHERE import_id=?").all(id) as { id: number }[];
      for (const { id: cid } of created) {
        const used = this.db.prepare("SELECT (SELECT COUNT(*) FROM entries WHERE customer_id=?) + (SELECT COUNT(*) FROM reminders WHERE customer_id=?) AS n").get(cid, cid) as { n: number };
        if (used.n === 0) {
          this.db.prepare("DELETE FROM customer_aliases WHERE customer_id=?").run(cid);
          this.db.prepare("DELETE FROM customers WHERE id=?").run(cid);
        } else {
          this.db.prepare("UPDATE customers SET import_id=NULL WHERE id=?").run(cid);
        }
      }
      this.db.prepare("UPDATE imports SET undone_at=CURRENT_TIMESTAMP WHERE id=?").run(id);
    })();
    return true;
  }

  /** All live entries, oldest first (for export). */
  allEntries(): EntryRow[] {
    return this.db.prepare(`${ENTRY_SELECT} WHERE e.deleted_at IS NULL ORDER BY e.created_at, e.id`).all() as EntryRow[];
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
