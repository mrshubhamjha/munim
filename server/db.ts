import Database from "better-sqlite3";
import fs from "node:fs";
import { seedHistory } from "./demoHistory";
import path from "node:path";

export const DB_PATH = process.env.DB_PATH || path.resolve(process.cwd(), "data", "munim.db");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS shops (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, owner_phone TEXT,
  upi_id TEXT, reply_language TEXT DEFAULT 'hi', stt_engine TEXT DEFAULT 'wispr'
);
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY, shop_id INTEGER REFERENCES shops(id),
  name TEXT NOT NULL, tag TEXT, phone TEXT, language TEXT DEFAULT 'hi',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS customer_aliases (
  id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id),
  kind TEXT CHECK (kind IN ('upi_payer','nickname','vpa')), value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS voice_commands (
  id INTEGER PRIMARY KEY, shop_id INTEGER REFERENCES shops(id),
  transcript TEXT, engine TEXT, intent TEXT, confidence REAL, latency_ms INTEGER,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS entries (
  id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id),
  voice_command_id INTEGER REFERENCES voice_commands(id),
  type TEXT CHECK (type IN ('credit','payment')), amount_paise INTEGER NOT NULL,
  note TEXT, source TEXT CHECK (source IN ('voice','upi_sms','manual','seed')),
  utr TEXT UNIQUE, deleted_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS imports (
  id INTEGER PRIMARY KEY, source TEXT, file_name TEXT, file_hash TEXT,
  customers_created INTEGER DEFAULT 0, entries_created INTEGER DEFAULT 0,
  undone_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id),
  amount_paise INTEGER NOT NULL, method TEXT CHECK (method IN ('cash','upi')),
  items TEXT, source TEXT, ref TEXT, deleted_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS sales_created ON sales(created_at);
CREATE TABLE IF NOT EXISTS reminders (
  id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id),
  amount_paise INTEGER, message TEXT, wa_link TEXT, upi_link TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
`;

export type DB = Database.Database;

/** `seed: false` opens a real shop's ledger: it starts empty instead of with the demo customers. */
export function openDb(file = DB_PATH, opts: { seed?: boolean } = {}): DB {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA);
  migrate(db);
  const has = db.prepare("SELECT COUNT(*) AS n FROM shops").get() as { n: number };
  if (has.n === 0) {
    if (opts.seed === false) db.prepare("INSERT INTO shops (name, reply_language, stt_engine) VALUES ('Meri Dukaan', 'hi', 'wispr')").run();
    else seed(db);
  }
  return db;
}

/** Add columns introduced after the first release (existing databases on a volume). */
function migrate(db: DB): void {
  for (const table of ["entries", "customers"]) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === "import_id")) db.exec(`ALTER TABLE ${table} ADD COLUMN import_id INTEGER REFERENCES imports(id)`);
    // Sample history ("Demo data daalein") is marked, so removing it never touches real entries.
    if (!cols.some((c) => c.name === "sample")) db.exec(`ALTER TABLE ${table} ADD COLUMN sample INTEGER NOT NULL DEFAULT 0`);
  }
}

/** SQLite CURRENT_TIMESTAMP format (UTC), `days` ago at a given hour offset. */
function ago(days: number, hours = 0): string {
  const d = new Date(Date.now() - days * 86_400_000 - hours * 3_600_000);
  return d.toISOString().replace("T", " ").slice(0, 19);
}

export function seed(db: DB): void {
  const tx = db.transaction(() => {
    const shop = db
      .prepare("INSERT INTO shops (name, owner_phone, upi_id, reply_language, stt_engine) VALUES (?,?,?,?,?)")
      .run("Sharma Kirana Store", null, "sharmakirana@okaxis", "hi", "wispr");
    const shopId = Number(shop.lastInsertRowid);

    const addCustomer = db.prepare(
      "INSERT INTO customers (shop_id, name, tag, phone, language, created_at) VALUES (?,?,?,?,?,?)",
    );
    const addEntry = db.prepare(
      "INSERT INTO entries (customer_id, type, amount_paise, note, source, utr, created_at) VALUES (?,?,?,?, 'seed', ?, ?)",
    );
    // Placeholder phone numbers (not real people).
    const people: Array<{
      name: string; tag: string | null; phone: string | null; lang: string;
      entries: Array<[type: "credit" | "payment", rupees: number, note: string, daysAgo: number, hoursAgo?: number, utr?: string]>;
    }> = [
      { name: "Ramesh", tag: "chashme wala", phone: "9800000001", lang: "hi",
        entries: [["credit", 200, "saaman", 20], ["credit", 240, "doodh, bread", 8], ["payment", 100, "cash", 3]] }, // 340
      { name: "Rakesh", tag: "building 4", phone: "9800000002", lang: "hi",
        entries: [["credit", 150, "aata", 0, 3]] }, // 150
      { name: "Sunita didi", tag: null, phone: "9800000003", lang: "mr",
        entries: [["credit", 800, "mahine ka saaman", 25], ["credit", 600, "chawal, dal", 12], ["payment", 200, "cash", 6]] }, // 1200
      { name: "Pinky", tag: null, phone: null, lang: "hi",
        entries: [["credit", 80, "biscuit", 0, 1]] }, // 80
      { name: "Imran bhai", tag: null, phone: "9800000005", lang: "hi",
        entries: [["credit", 500, "tel", 15], ["payment", 500, "UPI", 4, 0, "633455551111"]] }, // 0 (UTR reused by the duplicate sample SMS)
    ];
    for (const p of people) {
      const firstDays = Math.max(...p.entries.map((e) => e[3]));
      const c = addCustomer.run(shopId, p.name, p.tag, p.phone, p.lang, ago(firstDays + 1));
      const cid = Number(c.lastInsertRowid);
      for (const [type, rupees, note, days, hours, utr] of p.entries) {
        addEntry.run(cid, type, rupees * 100, note, utr ?? null, ago(days, hours || 2));
      }
      if (p.name === "Ramesh") {
        db.prepare("INSERT INTO customer_aliases (customer_id, kind, value) VALUES (?, 'upi_payer', 'R KUMAR')").run(cid);
      }
    }
    // Three months of shop history (sales, settled udhaar) for Insights; today's balances stay as above.
    seedHistory(db, shopId);
  });
  tx();
}

export function resetDemo(db: DB): void {
  db.transaction(() => {
    db.exec(`DELETE FROM reminders; DELETE FROM sales; DELETE FROM entries; DELETE FROM customer_aliases;
             DELETE FROM voice_commands; DELETE FROM customers; DELETE FROM imports; DELETE FROM shops;`);
  })();
  seed(db);
}
