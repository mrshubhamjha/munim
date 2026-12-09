import { describe, it, expect } from "vitest";
import { openDb } from "./db";
import { Store } from "./store";
import { Flow } from "./flow";
import { computeInsights } from "./insights";
import { seedHistory, istStamp } from "./demoHistory";

describe("demo history", () => {
  it("adds three months of sales and settled udhaar without changing today's balances", () => {
    const db = openDb(":memory:");
    const store = new Store(db);
    expect(store.totals()).toMatchObject({ total_paise: 177000, customers_with_due: 4 });
    const bal = Object.fromEntries(store.customers().filter((c) => c.balance_paise).map((c) => [c.name, c.balance_paise / 100]));
    expect(bal).toEqual({ Ramesh: 340, Rakesh: 150, "Sunita didi": 1200, Pinky: 80 });
    const s = db.prepare("SELECT COUNT(*) n, MIN(created_at) a FROM sales").get() as { n: number; a: string };
    expect(s.n).toBeGreaterThan(2000);
    expect(Date.now() - Date.parse(s.a.replace(" ", "T") + "Z")).toBeGreaterThan(85 * 86_400_000);
    expect(db.prepare("SELECT COUNT(*) n FROM sales WHERE created_at > datetime('now')").get()).toEqual({ n: 0 }); // nothing in the future
  });

  it("is the same every time (fixed seed)", () => {
    const a = openDb(":memory:"), b = openDb(":memory:");
    const q = "SELECT COUNT(*) n, SUM(amount_paise) p FROM sales";
    expect(a.prepare(q).get()).toEqual(b.prepare(q).get());
  });

  it("IST stamps land on the right India day", () => {
    const now = Date.UTC(2026, 11, 9, 20, 0); // 10 Dec 01:30 IST
    expect(istStamp(now, 0, 9)).toBe("2026-12-10 03:30:00");
    expect(istStamp(now, 1, 21, 15)).toBe("2026-12-09 15:45:00");
  });
});

describe("insights", () => {
  const db = openDb(":memory:");
  const store = new Store(db);
  const ins = computeInsights(db, store.customers(), 90);

  it("has one row per day, sales = cash + UPI + udhaar, and outstanding ends at today's total", () => {
    expect(ins.days).toHaveLength(90);
    for (const d of ins.days) expect(Math.abs(d.sales - (d.cash + d.upi + d.udhaar))).toBeLessThan(0.02);
    expect(ins.days.at(-1)!.outstanding).toBe(1770);
    expect(ins.outstanding_now).toBe(1770);
  });

  it("months, weekdays, split, items and dues are filled in", () => {
    expect(ins.months).toHaveLength(4);
    expect(ins.months.at(-1)!.partial).toBe(true);
    expect(ins.months.slice(0, 3).every((m) => m.sales > 50_000)).toBe(true);
    expect(ins.weekdays.map((w) => w.day)).toEqual(["Ravi", "Som", "Mangal", "Budh", "Guru", "Shukra", "Shani"]);
    const best = [...ins.weekdays].sort((a, b) => b.avg_sales - a.avg_sales)[0].day;
    expect(["Shani", "Ravi"]).toContain(best); // weekends are busiest in the demo
    expect(ins.split.upi).toBeGreaterThan(ins.split.cash);
    expect(ins.top_items.length).toBeGreaterThan(5);
    expect(ins.top_dues[0]).toMatchObject({ name: "Sunita didi", balance: 1200 });
    expect(ins.recovery_rate).not.toBeNull();
    expect(ins.notes.length).toBeGreaterThan(3);
  });

  it("a 30-day range has 30 days", () => {
    expect(computeInsights(db, store.customers(), 30).days).toHaveLength(30);
  });

  it("an empty shop gives zeros, not errors", () => {
    const e = openDb(":memory:", { seed: false });
    const i = computeInsights(e, new Store(e).customers(), 30);
    expect(i.days.every((d) => d.sales === 0)).toBe(true);
    expect(i.recovery_rate).toBeNull();
    expect(i.top_items).toEqual([]);
  });
});

describe("sales from bills", () => {
  it("'Paise mil gaye' on a voice bill is recorded as a cash sale with its items", async () => {
    const db = openDb(":memory:", { seed: false });
    const store = new Store(db);
    const flow = new Flow(store, null);
    const bill = await flow.handle({ text: "adha kilo kanda 30 rupaye, ek kilo tamatar 50 rupaye, bill banao" } as never);
    expect(bill.type).toBe("bill");
    await flow.handle({ text: "", draft: (bill as { draft: unknown }).draft, choice: "paid" } as never);
    const sale = db.prepare("SELECT amount_paise, method, items, source FROM sales").get() as { amount_paise: number; method: string; items: string; source: string };
    expect(sale).toMatchObject({ amount_paise: 8000, method: "cash", source: "bill" });
    expect(JSON.parse(sale.items).map((i: { name: string }) => i.name)).toEqual(["Kanda", "Tamatar"]);
    const ins = computeInsights(db, store.customers(), 30);
    expect(ins.today.sales).toBe(80);
    expect(ins.top_items.map((i) => i.name)).toEqual(["Tamatar", "Kanda"]);
  });
});

describe("demo data button (sample history for any shop)", () => {
  it("adds once to a real shop without touching its real entries or balances, and removes cleanly", async () => {
    const { addSampleHistory, removeSampleHistory, hasSampleHistory } = await import("./demoHistory");
    const db = openDb(":memory:", { seed: false });
    const store = new Store(db);
    const flow = new Flow(store, null);
    const q = await flow.handle({ text: "Ramesh ne 120 ka saaman liya udhaar" } as never);
    await flow.handle({ text: "", draft: (q as { draft: unknown }).draft, choice: "skip" } as never);
    const before = store.totals();
    expect(before).toMatchObject({ total_paise: 12000, customer_count: 1 });

    expect(hasSampleHistory(db)).toBe(false);
    expect(addSampleHistory(db)).toBe(true);
    expect(addSampleHistory(db)).toBe(false); // only once
    expect(store.totals().total_paise).toBe(12000);
    expect(store.customers().length).toBe(13);
    const ins = computeInsights(db, store.customers(), 90);
    expect(ins.months.slice(0, 3).every((m) => m.sales > 50_000)).toBe(true);

    expect(db.prepare("SELECT COUNT(*) n FROM entries e JOIN customers c ON c.id=e.customer_id WHERE c.name='Ramesh'").get()).toEqual({ n: 1 }); // real customer untouched
    removeSampleHistory(db);
    expect(addSampleHistory(db)).toBe(true); // add again after removing: no clashes
    removeSampleHistory(db);
    expect(hasSampleHistory(db)).toBe(false);
    expect(store.totals()).toEqual(before);
    expect(store.customers().map((c) => c.name)).toEqual(["Ramesh"]);
    expect(db.prepare("SELECT COUNT(*) n FROM entries WHERE source!='seed'").get()).toEqual({ n: 1 });
  });
});

describe("insights date range", () => {
  it("takes a from–to range (inclusive), clamps the future and a reversed range, and the top tile always shows the last 30 days", () => {
    const db = openDb(":memory:");
    const store = new Store(db);
    const now = Date.now();
    const d = (n: number) => new Date(now + 330 * 60_000 - n * 86_400_000).toISOString().slice(0, 10);
    const a = computeInsights(db, store.customers(), { from: d(20), to: d(10) }, now);
    expect(a.days).toHaveLength(11);
    expect([a.from, a.to]).toEqual([d(20), d(10)]);
    expect(a.days[0].date).toBe(d(20));
    const future = computeInsights(db, store.customers(), { from: d(5), to: "2099-01-01" }, now);
    expect(future.to).toBe(d(0));
    const reversed = computeInsights(db, store.customers(), { from: d(1), to: d(9) }, now);
    expect(reversed.days).toHaveLength(1);
    expect(a.month_days).toHaveLength(30); // the top tile: last 30 days up to today, whatever the range
    expect(a.month_days.at(-1)!.date).toBe(d(0));
  });
});
