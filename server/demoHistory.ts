/**
 * Three months of believable kirana history for the demo shop, so Insights has
 * something to show: daily cash/UPI sales (with weekend and festival peaks and
 * slow growth), and udhaar given and paid back. Every udhaar cycle here is
 * settled, so today's balances stay exactly as in the demo seed.
 * Deterministic (fixed random seed); all of it is marked source 'seed'.
 */
import type Database from "better-sqlite3";

const DAY = 86_400_000;
const IST = 330 * 60_000;

/** Small deterministic random generator. */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)), pick: <T,>(xs: T[]) => xs[Math.floor(next() * xs.length)] };
}

export const CATALOG: Array<{ name: string; qty: string; price: number; w: number }> = [
  { name: "Doodh", qty: "1 L", price: 64, w: 14 }, { name: "Bread", qty: "1 packet", price: 45, w: 9 },
  { name: "Anda", qty: "6", price: 48, w: 8 }, { name: "Aata", qty: "5 kg", price: 265, w: 6 },
  { name: "Chawal", qty: "1 kg", price: 72, w: 6 }, { name: "Dal", qty: "1 kg", price: 135, w: 5 },
  { name: "Tel", qty: "1 L", price: 165, w: 5 }, { name: "Cheeni", qty: "1 kg", price: 48, w: 6 },
  { name: "Chai patti", qty: "250 g", price: 130, w: 5 }, { name: "Maggi", qty: "1 packet", price: 14, w: 8 },
  { name: "Biscuit", qty: "1 packet", price: 30, w: 9 }, { name: "Sabun", qty: "1", price: 42, w: 4 },
  { name: "Namak", qty: "1 kg", price: 28, w: 3 }, { name: "Kanda", qty: "1 kg", price: 40, w: 7 },
  { name: "Aloo", qty: "1 kg", price: 32, w: 7 }, { name: "Tamatar", qty: "1 kg", price: 50, w: 6 },
  { name: "Dahi", qty: "400 g", price: 40, w: 5 }, { name: "Paneer", qty: "200 g", price: 90, w: 3 },
  { name: "Cold drink", qty: "750 ml", price: 40, w: 4 }, { name: "Masala", qty: "100 g", price: 55, w: 3 },
];

/** "YYYY-MM-DD HH:MM:SS" (UTC, as SQLite stores it) for an IST day offset and hour. */
export function istStamp(now: number, daysAgo: number, hourIst: number, minute = 0): string {
  const istMidnight = Math.floor((now + IST) / DAY) * DAY - daysAgo * DAY;
  const utc = istMidnight + hourIst * 3_600_000 + minute * 60_000 - IST;
  return new Date(utc).toISOString().replace("T", " ").slice(0, 19);
}

function festivalBoost(now: number, daysAgo: number): number {
  const d = new Date(Math.floor((now + IST) / DAY) * DAY - daysAgo * DAY);
  const y = d.getUTCFullYear();
  const at = (m: number, day: number) => Date.UTC(y, m - 1, day);
  const t = d.getTime();
  const near = (f: number, before: number, after: number) => t >= f - before * DAY && t <= f + after * DAY;
  if (near(at(11, 8), 6, 0)) return 1.3;    // Diwali week (2026: 8 Nov)
  if (near(at(11, 8), -1, 2)) return 0.7;   // shop shut / slow right after
  if (near(at(10, 20), 1, 0)) return 1.3;   // Dussehra
  if (near(at(12, 25), 2, 0)) return 1.2;   // Christmas
  return 1;
}

const WEEKDAY = [1.2, 0.9, 0.88, 0.92, 0.96, 1.05, 1.27]; // Sun..Sat

/** Names of the sample regulars (so "remove demo data" can find them). */
export const SAMPLE_REGULARS = ["Mishra aunty", "Chintu", "Gudiya", "Tiwari ji", "Golu", "Dolly", "Tinku", "Jaggu", "Chaurasia ji", "Munna", "Kallu", "Chotu"];

export function hasSampleHistory(db: Database.Database): boolean {
  return !!db.prepare("SELECT 1 FROM sales WHERE source='seed' LIMIT 1").get();
}

/** "Demo data daalein": add the sample history to any shop (once). Real entries and balances don't change. */
export function addSampleHistory(db: Database.Database): boolean {
  if (hasSampleHistory(db)) return false;
  const shop = db.prepare("SELECT id FROM shops ORDER BY id LIMIT 1").get() as { id: number } | undefined;
  if (!shop) return false;
  // In a real shop, only sample customers and sample sales are added: real customers get no made-up history.
  db.transaction(() => seedHistory(db, shop.id, Date.now(), 92, false))();
  return true;
}

/** "Demo data hatayein": remove only the sample history (sales, sample entries, sample customers with nothing real). */
export function removeSampleHistory(db: Database.Database): number {
  return db.transaction(() => {
    const sales = db.prepare("DELETE FROM sales WHERE source='seed'").run().changes;
    db.prepare("DELETE FROM entries WHERE sample=1").run();
    // A real (logged-in) shop never has demo-seed entries: clear any left by an older version of this button.
    const shop = db.prepare("SELECT owner_phone FROM shops ORDER BY id LIMIT 1").get() as { owner_phone: string | null } | undefined;
    if (shop?.owner_phone) db.prepare("DELETE FROM entries WHERE source='seed'").run();
    const marks = SAMPLE_REGULARS.map(() => "?").join(",");
    const regs = db.prepare(`SELECT id FROM customers WHERE sample=1 OR name IN (${marks})`).all(...SAMPLE_REGULARS) as { id: number }[];
    for (const { id } of regs) {
      db.prepare("DELETE FROM entries WHERE customer_id=? AND (source='seed' OR sample=1)").run(id);
      const left = db.prepare("SELECT COUNT(*) n FROM entries WHERE customer_id=?").get(id) as { n: number };
      if (left.n === 0) {
        db.prepare("DELETE FROM reminders WHERE customer_id=?").run(id);
        db.prepare("DELETE FROM customer_aliases WHERE customer_id=?").run(id);
        db.prepare("UPDATE sales SET customer_id=NULL WHERE customer_id=?").run(id);
        db.prepare("DELETE FROM customers WHERE id=?").run(id);
      }
    }
    return sales;
  })();
}

/** `withCore`: also give the five demo customers older settled udhaar (only in the demo shop). */
export function seedHistory(db: Database.Database, shopId: number, now = Date.now(), days = 92, withCore = true): void {
  const r = rng(20261209);
  const addSale = db.prepare("INSERT INTO sales (customer_id, amount_paise, method, items, source, created_at) VALUES (NULL, ?, ?, ?, 'seed', ?)");
  const addEntry = db.prepare("INSERT INTO entries (customer_id, type, amount_paise, note, source, utr, created_at, sample) VALUES (?,?,?,?, 'seed', ?, ?, 1)");
  const addCustomer = db.prepare("INSERT INTO customers (shop_id, name, tag, phone, language, created_at, sample) VALUES (?,?,?,?,?,?, 1)");
  const weights = CATALOG.reduce((s, c) => s + c.w, 0);
  const pickItem = () => { let x = r.next() * weights; for (const c of CATALOG) { x -= c.w; if (x <= 0) return c; } return CATALOG[0]; };
  // UPI reference numbers must be unique in the shop (also when sample data is added again).
  const utrTaken = db.prepare("SELECT 1 FROM entries WHERE utr=?");
  let utrN = Math.floor(Date.now() / 1000) % 1_000_000_000;
  const utr = () => { let u: string; do { u = `71${String(++utrN).padStart(10, "0")}`; } while (utrTaken.get(u)); return u; };

  // --- cash / UPI sales, every day up to now
  const nowIstHour = new Date(now + IST).getUTCHours();
  for (let d = days; d >= 0; d--) {
    const growth = 1 + 0.0032 * (days - d);              // ~10% a month
    const dow = new Date(Math.floor((now + IST) / DAY) * DAY - d * DAY).getUTCDay();
    const noise = 0.88 + r.next() * 0.24;
    let target = 6400 * growth * WEEKDAY[dow] * festivalBoost(now, d) * noise;
    const upiShare = 0.52 + 0.1 * ((days - d) / days);
    const lastHour = d === 0 ? Math.min(nowIstHour - 1, 21) : 21;
    if (lastHour < 8) continue;
    if (d === 0) target *= (lastHour - 7) / 14;
    let made = 0;
    while (made < target) {
      const n = r.int(1, r.next() < 0.7 ? 2 : 5);
      const items = Array.from({ length: n }, () => { const c = pickItem(); const q = r.next() < 0.85 ? 1 : 2; return { name: c.name, qty_text: q === 1 ? c.qty : `${q} × ${c.qty}`, amount: c.price * q }; });
      const amount = items.reduce((s, i) => s + i.amount, 0);
      made += amount;
      const hour = r.int(8, lastHour), minute = r.int(0, 59);
      addSale.run(amount * 100, r.next() < upiShare ? "upi" : "cash", JSON.stringify(items), istStamp(now, d, hour, minute));
    }
  }

  // --- udhaar: regular customers who take credit and settle it (all settled by 3 days ago)
  const regulars: Array<[string, string | null, string | null, string, number]> = [
    ["Mishra aunty", "B-12", "9800000011", "hi", 0.45], ["Chintu", "chai tapri", "9800000012", "hi", 0.6],
    ["Gudiya", null, "9800000013", "hi", 0.35], ["Tiwari ji", "school wale", "9800000014", "mr", 0.38],
    ["Golu", "rickshaw", "9800000015", "hi", 0.42], ["Dolly", null, "9800000016", "mr", 0.3],
    ["Tinku", "gym ke paas", "9800000017", "hi", 0.25], ["Jaggu", null, null, "mr", 0.32],
    ["Chaurasia ji", "church road", "9800000019", "en", 0.2], ["Munna", null, "9800000020", "hi", 0.25],
    ["Kallu", "A-4", "9800000021", "mr", 0.3], ["Chotu", "darzi", "9800000022", "hi", 0.33],
  ];
  const credit = (cid: number, d: number, maxRs: number) => {
    const items = Array.from({ length: r.int(1, 3) }, pickItem);
    const amt = Math.max(30, Math.round((items.reduce((s, c) => s + c.price, 0) * (0.8 + r.next() * 0.6)) / 10) * 10);
    const rs = Math.min(amt, maxRs);
    addEntry.run(cid, "credit", rs * 100, items.map((i) => i.name.toLowerCase()).join(", "), null, istStamp(now, d, r.int(9, 21), r.int(0, 59)));
    return rs;
  };
  const pay = (cid: number, d: number, rs: number) => {
    const upi = r.next() < 0.55;
    addEntry.run(cid, "payment", rs * 100, upi ? "UPI" : "cash", upi ? utr() : null, istStamp(now, d, r.int(9, 21), r.int(0, 59)));
  };
  for (const [name, tag, phone, lang, p] of regulars) {
    if (db.prepare("SELECT 1 FROM customers WHERE name=?").get(name)) continue;
    const cid = Number(addCustomer.run(shopId, name, tag, phone, lang, istStamp(now, days + 2, 11)).lastInsertRowid);
    // Old udhaar carried in from before the history starts, so the curve doesn't begin at zero.
    let bal = r.int(3, 16) * 100, lastPay = days;
    addEntry.run(cid, "credit", bal * 100, "purana hisaab", null, istStamp(now, days + 1, 10));
    const cycle = r.int(9, 22);
    // Each regular stops taking credit on a different day and settles over the days after.
    const stopAt = r.int(4, 6);
    for (let d = days - r.int(0, 10); d >= stopAt; d--) {
      if (r.next() < p) bal += credit(cid, d, 1200);
      if (r.next() < 0.03) { const big = r.int(12, 28) * 100; addEntry.run(cid, "credit", big * 100, "mahine ka saaman", null, istStamp(now, d, r.int(10, 20), r.int(0, 59))); bal += big; }
      if (bal > 0 && (lastPay - d >= cycle || bal > 3500) && r.next() < 0.6) {
        const part = r.next() < 0.7 ? bal : Math.round(bal / 2 / 10) * 10;
        pay(cid, d, part); bal -= part; lastPay = d;
      }
    }
    // Last days: pay the old balance back in parts, and any new small credit is paid back the next day,
    // so everyone's udhaar is clear by yesterday (today's balances stay exactly as in the demo seed).
    let nextPay = stopAt - 1;
    for (let d = stopAt - 1; d >= 2; d--) {
      if (r.next() < p) { const c = credit(cid, d, 400); pay(cid, d - 1, c); }
      if (bal > 0 && d <= nextPay) {
        const last = d <= 3 || r.next() < 0.45;
        const part = last ? bal : Math.max(50, Math.round((bal * (0.3 + r.next() * 0.4)) / 10) * 10);
        pay(cid, d, Math.min(part, bal)); bal -= Math.min(part, bal);
        nextPay = d - r.int(1, 3);
      }
    }
    if (bal > 0) pay(cid, 1, bal);
  }

  // --- the five seed customers also have older, settled udhaar (their balances today don't change)
  if (!withCore) return;
  const core = db.prepare("SELECT id, name FROM customers WHERE shop_id=? AND name IN ('Ramesh','Rakesh','Sunita didi','Pinky','Imran bhai')").all(shopId) as { id: number; name: string }[];
  for (const c of core) {
    db.prepare("UPDATE customers SET created_at=? WHERE id=?").run(istStamp(now, days + 2, 10), c.id);
    const maxRs = c.name === "Sunita didi" ? 900 : c.name === "Pinky" ? 120 : 300;
    let bal = 0;
    for (let d = days - r.int(0, 6); d >= 32; d--) {
      if (r.next() < 0.14) bal += credit(c.id, d, maxRs);
      if (bal > 0 && r.next() < 0.07) { pay(c.id, d, bal); bal = 0; }
    }
    if (bal > 0) pay(c.id, 31, bal);
  }
}
