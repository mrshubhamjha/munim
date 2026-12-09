/**
 * Numbers for the Insights tab, from the shop's own ledger:
 * sales (cash/UPI bills + udhaar given), money recovered, udhaar outstanding,
 * by day / month / weekday, plus top items and who owes the most.
 * Days are India days (IST). Imported opening balances are left out (they aren't sales).
 */
import type { DB } from "./db";
import type { Customer } from "./store";

const DAY = 86_400_000;
const IST_MIN = 330;

export interface DayPoint { date: string; sales: number; cash: number; upi: number; udhaar: number; recovered: number; outstanding: number; bills: number }
export interface MonthPoint { month: string; label: string; sales: number; udhaar: number; recovered: number; partial: boolean }
export interface Insights {
  range_days: number;
  /** The range shown (IST dates, inclusive). */
  from: string; to: string;
  /** The last 30 days up to today, day by day (for the top tile's chart). */
  month_days: { date: string; sales: number }[];
  days: DayPoint[];
  months: MonthPoint[];
  weekdays: { day: string; avg_sales: number }[];
  split: { cash: number; upi: number; udhaar: number };
  top_items: { name: string; count: number; amount: number }[];
  mtd: { sales: number; udhaar: number; recovered: number; cmp_sales: number; prev_sales: number; cmp_udhaar: number; prev_udhaar: number; cmp_recovered: number; prev_recovered: number; day_of_month: number; compared_days: number; prev_label: string };
  today: { sales: number; avg_day: number; bills: number };
  recovery_rate: number | null;
  avg_bill: number;
  outstanding_now: number;
  top_dues: { id: number; name: string; balance: number; oldest_due_at: string | null; days: number | null }[];
  notes: string[];
}

const rs = (paise: number) => Math.round(paise) / 100;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Ravi", "Som", "Mangal", "Budh", "Guru", "Shukra", "Shani"];

/** IST calendar date "YYYY-MM-DD" of a SQLite UTC timestamp, done in SQL. */
const IST_DATE = `date(created_at, '+${IST_MIN} minutes')`;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** `range` is a number of days ending today, or { from, to } as IST dates (inclusive, at most a year). */
export function computeInsights(db: DB, customers: Customer[], range: number | { from?: string | null; to?: string | null } = 90, now = Date.now()): Insights {
  const istToday = new Date(Math.floor((now + IST_MIN * 60_000) / DAY) * DAY);
  const dayStr = (d: Date) => d.toISOString().slice(0, 10);
  let first: Date, lastDay: Date;
  if (typeof range === "number") {
    const n = Math.max(1, Math.min(366, Math.round(range)));
    lastDay = istToday;
    first = new Date(istToday.getTime() - (n - 1) * DAY);
  } else {
    lastDay = range.to && DATE_RE.test(range.to) ? new Date(range.to + "T00:00:00Z") : istToday;
    if (isNaN(lastDay.getTime()) || lastDay > istToday) lastDay = istToday;
    first = range.from && DATE_RE.test(range.from) ? new Date(range.from + "T00:00:00Z") : new Date(lastDay.getTime() - 89 * DAY);
    if (isNaN(first.getTime()) || first > lastDay) first = lastDay;
    if (lastDay.getTime() - first.getTime() > 365 * DAY) first = new Date(lastDay.getTime() - 365 * DAY);
  }
  const rangeLen = Math.round((lastDay.getTime() - first.getTime()) / DAY) + 1;
  // Months: this one and the three before, from the 1st.
  const monthStart = new Date(Date.UTC(istToday.getUTCFullYear(), istToday.getUTCMonth() - 3, 1));
  const start30 = new Date(istToday.getTime() - 29 * DAY);
  const earliest = [first, monthStart, start30].reduce((a, b) => (a < b ? a : b));
  const from = dayStr(earliest); // also covers the months, this-month tiles and the last-30-days chart

  const sales = db.prepare(`SELECT ${IST_DATE} d, method, SUM(amount_paise) p, COUNT(*) n FROM sales WHERE deleted_at IS NULL AND ${IST_DATE} >= ? GROUP BY d, method`).all(from) as { d: string; method: string; p: number; n: number }[];
  const ent = db.prepare(`SELECT ${IST_DATE} d, type, SUM(amount_paise) p, COUNT(*) n FROM entries WHERE deleted_at IS NULL AND import_id IS NULL AND ${IST_DATE} >= ? GROUP BY d, type`).all(from) as { d: string; type: string; p: number; n: number }[];
  const before = db.prepare(`SELECT COALESCE(SUM(CASE WHEN type='credit' THEN amount_paise ELSE -amount_paise END),0) b FROM entries WHERE deleted_at IS NULL AND ${IST_DATE} < ?`).get(from) as { b: number };

  // One row per day from `from` to today.
  const byDay = new Map<string, DayPoint>();
  for (let t = new Date(from + "T00:00:00Z").getTime(); t <= istToday.getTime(); t += DAY) {
    const d = dayStr(new Date(t));
    byDay.set(d, { date: d, sales: 0, cash: 0, upi: 0, udhaar: 0, recovered: 0, outstanding: 0, bills: 0 });
  }
  for (const s of sales) { const x = byDay.get(s.d); if (!x) continue; if (s.method === "upi") x.upi += s.p; else x.cash += s.p; x.bills += s.n; }
  for (const e of ent) { const x = byDay.get(e.d); if (!x) continue; if (e.type === "credit") { x.udhaar += e.p; x.bills += e.n; } else x.recovered += e.p; }
  // Imported opening balances count toward what's owed (not toward sales).
  const imported = db.prepare(`SELECT ${IST_DATE} d, SUM(CASE WHEN type='credit' THEN amount_paise ELSE -amount_paise END) p FROM entries WHERE deleted_at IS NULL AND import_id IS NOT NULL AND ${IST_DATE} >= ? GROUP BY d`).all(from) as { d: string; p: number }[];
  const importByDay = new Map(imported.map((i) => [i.d, i.p]));
  let running = before.b;
  const all = [...byDay.values()];
  for (const x of all) {
    running += x.udhaar - x.recovered + (importByDay.get(x.date) ?? 0);
    x.sales = x.cash + x.upi + x.udhaar;
    x.outstanding = running;
  }
  const days = all.filter((x) => x.date >= dayStr(first) && x.date <= dayStr(lastDay)).map((x) => ({ ...x, sales: rs(x.sales), cash: rs(x.cash), upi: rs(x.upi), udhaar: rs(x.udhaar), recovered: rs(x.recovered), outstanding: rs(x.outstanding) }));

  // First day with any activity (a shop that started mid-month gets "(9 se)" on that month).
  const firstActive = all.find((x) => x.sales > 0 || x.recovered > 0)?.date ?? null;
  // Months.
  const months: MonthPoint[] = [];
  for (let k = 3; k >= 0; k--) {
    const m = new Date(Date.UTC(istToday.getUTCFullYear(), istToday.getUTCMonth() - k, 1));
    const key = m.toISOString().slice(0, 7);
    const rows = all.filter((x) => x.date.startsWith(key));
    const startsLate = firstActive && firstActive.startsWith(key) && firstActive.slice(8, 10) !== "01";
    months.push({ month: key, label: `${MONTHS[m.getUTCMonth()]}${k === 0 ? " (ab tak)" : startsLate ? ` (${Number(firstActive.slice(8, 10))} se)` : ""}`, sales: rs(rows.reduce((s, x) => s + x.sales, 0)), udhaar: rs(rows.reduce((s, x) => s + x.udhaar, 0)), recovered: rs(rows.reduce((s, x) => s + x.recovered, 0)), partial: k === 0 });
  }

  // Month to date vs last month.
  const dom = istToday.getUTCDate();
  const thisKey = dayStr(istToday).slice(0, 7);
  const prevMonth = new Date(Date.UTC(istToday.getUTCFullYear(), istToday.getUTCMonth() - 1, 1));
  const prevKey = prevMonth.toISOString().slice(0, 7);
  const sumWhere = (pred: (x: DayPoint) => boolean, f: (x: DayPoint) => number) => rs(all.filter(pred).reduce((s, x) => s + f(x), 0));
  // Totals include today. The % change compares the daily average of this month's complete days
  // with last month's whole-month daily average (fair to a partial today and to festival weeks).
  const inThis = (x: DayPoint) => x.date.startsWith(thisKey);
  const doneThis = (x: DayPoint) => inThis(x) && Number(x.date.slice(8, 10)) < dom;
  const inPrev = (x: DayPoint) => x.date.startsWith(prevKey);
  const prevDays = all.filter(inPrev);
  const prevActive = prevDays.filter((x) => x.date >= (firstActive ?? "9999")).length;
  const avg = (pred: (x: DayPoint) => boolean, f: (x: DayPoint) => number, n: number) => (n > 0 ? Math.round(sumWhere(pred, f) / n) : 0);
  const mtd = {
    sales: sumWhere(inThis, (x) => x.sales), udhaar: sumWhere(inThis, (x) => x.udhaar), recovered: sumWhere(inThis, (x) => x.recovered),
    cmp_sales: avg(doneThis, (x) => x.sales, dom - 1), prev_sales: avg(inPrev, (x) => x.sales, prevActive),
    cmp_udhaar: avg(doneThis, (x) => x.udhaar, dom - 1), prev_udhaar: avg(inPrev, (x) => x.udhaar, prevActive),
    cmp_recovered: avg(doneThis, (x) => x.recovered, dom - 1), prev_recovered: avg(inPrev, (x) => x.recovered, prevActive),
    day_of_month: dom, compared_days: dom - 1, prev_label: MONTHS[prevMonth.getUTCMonth()],
  };

  // Weekdays and averages: complete days since the shop's first entry (today isn't over;
  // days before the shop used Munim would drag averages down).
  const full = days.filter((x) => x.date !== dayStr(istToday) && (!firstActive || x.date >= firstActive));
  const weekdays = WEEKDAYS.map((name, i) => {
    const xs = full.filter((x) => new Date(x.date + "T00:00:00Z").getUTCDay() === i);
    return { day: name, avg_sales: xs.length ? Math.round(xs.reduce((s, x) => s + x.sales, 0) / xs.length) : 0 };
  });
  const rangeDaysRows = days;
  const split = { cash: Math.round(rangeDaysRows.reduce((s, x) => s + x.cash, 0)), upi: Math.round(rangeDaysRows.reduce((s, x) => s + x.upi, 0)), udhaar: Math.round(rangeDaysRows.reduce((s, x) => s + x.udhaar, 0)) };

  // Top items (from bills that list items) in the range.
  const itemRows = db.prepare(`SELECT items FROM sales WHERE deleted_at IS NULL AND items IS NOT NULL AND ${IST_DATE} >= ? AND ${IST_DATE} <= ?`).all(dayStr(first), dayStr(lastDay)) as { items: string }[];
  const items = new Map<string, { count: number; amount: number }>();
  for (const r of itemRows) {
    let list: { name: string; amount: number }[] = [];
    try { list = JSON.parse(r.items); } catch { continue; }
    for (const i of list) { const k = i.name.trim(); const v = items.get(k) ?? { count: 0, amount: 0 }; v.count++; v.amount += i.amount; items.set(k, v); }
  }
  const top_items = [...items.entries()].map(([name, v]) => ({ name, count: v.count, amount: Math.round(v.amount) })).sort((a, b) => b.amount - a.amount).slice(0, 8);

  const todayRow = all.find((x) => x.date === dayStr(istToday));
  const avg_day = full.length ? Math.round(full.reduce((s, x) => s + x.sales, 0) / full.length) : 0;
  const given30 = days.slice(-30).reduce((s, x) => s + x.udhaar, 0), back30 = days.slice(-30).reduce((s, x) => s + x.recovered, 0);
  const billsN = days.reduce((s, x) => s + x.bills, 0);
  const totalSales = days.reduce((s, x) => s + x.sales, 0);

  const top_dues = customers.filter((c) => c.balance_paise > 0).sort((a, b) => b.balance_paise - a.balance_paise).slice(0, 5).map((c) => ({
    id: c.id, name: c.name, balance: rs(c.balance_paise), oldest_due_at: c.oldest_due_at,
    days: c.oldest_due_at ? Math.max(0, Math.floor((now - Date.parse(c.oldest_due_at.replace(" ", "T") + "Z")) / DAY)) : null,
  }));

  const ins: Insights = {
    range_days: rangeLen, from: dayStr(first), to: dayStr(lastDay),
    month_days: lastN(all, dayStr(istToday), 30).map((x) => ({ date: x.date, sales: rs(x.sales) })),
    days, months, weekdays, split, top_items, mtd,
    today: { sales: todayRow ? rs(todayRow.sales) : 0, avg_day, bills: todayRow?.bills ?? 0 },
    recovery_rate: given30 > 0 ? Math.round((back30 / given30) * 100) : null,
    avg_bill: billsN ? Math.round(totalSales / billsN) : 0,
    outstanding_now: rs(customers.reduce((s, c) => s + Math.max(0, c.balance_paise), 0)),
    top_dues, notes: [],
  };
  ins.notes = notesFor(ins, full.length);
  return ins;
}

/** The last `n` days up to `today` (fewer if the data starts later). */
function lastN(all: DayPoint[], today: string, n: number): DayPoint[] {
  const i = all.findIndex((x) => x.date === today);
  return i < 0 ? [] : all.slice(Math.max(0, i - n + 1), i + 1);
}

const fmt = (n: number) => Math.round(n).toLocaleString("en-IN");

/** A few plain-language findings, most useful first. */
function notesFor(i: Insights, activeDays: number): string[] {
  const out: string[] = [];
  const enough = activeDays >= 21; // weekday patterns and rates need about three weeks of history
  if (i.mtd.prev_sales > 0 && i.mtd.cmp_sales > 0) {
    const ch = Math.round(((i.mtd.cmp_sales - i.mtd.prev_sales) / i.mtd.prev_sales) * 100);
    out.push(`Is mahine rozana average bikri ₹${fmt(i.mtd.cmp_sales)} hai, ${i.mtd.prev_label} mein ₹${fmt(i.mtd.prev_sales)} thi: ${ch >= 0 ? `${ch}% zyada` : `${-ch}% kam`}.`);
  }
  const best = [...i.weekdays].sort((a, b) => b.avg_sales - a.avg_sales)[0];
  const worst = [...i.weekdays].sort((a, b) => a.avg_sales - b.avg_sales)[0];
  if (enough && best && best.avg_sales > 0 && worst.avg_sales > 0) out.push(`${best.day}vaar sabse achha din hai (avg ₹${fmt(best.avg_sales)}); ${worst.day}vaar sabse halka (₹${fmt(worst.avg_sales)}).`);
  const late = i.top_dues.filter((d) => (d.days ?? 0) >= 15);
  if (late.length) out.push(`${late.map((d) => `${d.name} (₹${fmt(d.balance)}, ${d.days} din)`).join(", ")} ka udhaar 15 din se zyada purana hai. Reminder bhejein.`);
  if (enough && i.recovery_rate != null) out.push(`Pichhle 30 din mein jitna udhaar diya, uska ${i.recovery_rate}% wapas aaya.`);
  const tot = i.split.cash + i.split.upi + i.split.udhaar;
  if (tot > 0 && activeDays >= 7) out.push(`${Math.round((i.split.upi / tot) * 100)}% bikri UPI se, ${Math.round((i.split.cash / tot) * 100)}% cash, ${Math.round((i.split.udhaar / tot) * 100)}% udhaar.`);
  if (i.top_items[0] && i.top_items[0].count >= 3) out.push(`Sabse zyada kamai ${i.top_items[0].name} se: ₹${fmt(i.top_items[0].amount)} (${i.top_items[0].count} baar bika).`);
  if (!enough) out.push(`Munim ${activeDays <= 1 ? "abhi shuru hua hai" : `${activeDays} din se chal raha hai`}. 3 hafte ke data ke baad hafte ke din aur wapsi ka hisaab bhi dikhega.`);
  return out;
}
