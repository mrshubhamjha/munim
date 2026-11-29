import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

/**
 * Short pay links for WhatsApp: /p/x7Kq2a → the pay page for one UPI link.
 * Kept in one small database for the whole server (not per demo visitor),
 * because the customer opening the link is a different visitor from the shop.
 */
export class PayLinks {
  private db: Database.Database;
  private maxRows: number;

  constructor(file: string, maxRows = 200_000) {
    if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new Database(file);
    this.db.pragma("journal_mode = WAL");
    this.db.exec(`CREATE TABLE IF NOT EXISTS pay_links (
      code TEXT PRIMARY KEY, upi TEXT NOT NULL UNIQUE, created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
    this.maxRows = maxRows;
  }

  /** The short code for a upi://pay link (the same link always gets the same code). */
  shorten(upi: string): string {
    if (!/^upi:\/\/pay\?/i.test(upi) || upi.length > 1000) throw new Error("not a upi://pay link");
    const found = this.db.prepare("SELECT code FROM pay_links WHERE upi=?").get(upi) as { code: string } | undefined;
    if (found) return found.code;
    for (let i = 0; i < 5; i++) {
      const code = randomCode(6);
      try {
        this.db.prepare("INSERT INTO pay_links (code, upi) VALUES (?, ?)").run(code, upi);
        this.trim();
        return code;
      } catch { /* code taken: try another */ }
    }
    throw new Error("could not make a short code");
  }

  resolve(code: string): string | null {
    if (!/^[A-Za-z0-9]{4,12}$/.test(code)) return null;
    const row = this.db.prepare("SELECT upi FROM pay_links WHERE code=?").get(code) as { upi: string } | undefined;
    return row?.upi ?? null;
  }

  private trim(): void {
    const n = (this.db.prepare("SELECT COUNT(*) AS n FROM pay_links").get() as { n: number }).n;
    if (n > this.maxRows) this.db.prepare("DELETE FROM pay_links WHERE code IN (SELECT code FROM pay_links ORDER BY created_at LIMIT ?)").run(n - this.maxRows);
  }

  close(): void {
    this.db.close();
  }
}

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"; // no 0/O, 1/l/I
function randomCode(len: number): string {
  const bytes = crypto.randomBytes(len);
  let s = "";
  for (const b of bytes) s += ALPHABET[b % ALPHABET.length];
  return s;
}
