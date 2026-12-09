import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, type AppState } from "../api";
import { HeaderActions } from "./HeaderActions";
import { go } from "../App";

/* ----------------------------------------------------------------------------
 * Insights: the shop's own numbers as widgets. Charts are plain SVG in the app's
 * type and tones. Colours follow the entity everywhere: Bikri = blue, Udhaar
 * diya = orange, Wapas aaya = aqua (validated for colour-blind readers in both
 * themes); every chart has hover details and a table view.
 * ------------------------------------------------------------------------- */

interface DayPoint { date: string; sales: number; cash: number; upi: number; udhaar: number; recovered: number; outstanding: number; bills: number }
interface MonthPoint { month: string; label: string; sales: number; udhaar: number; recovered: number; partial: boolean }
interface InsightsData {
  range_days: number; from: string; to: string; month_days: { date: string; sales: number }[]; days: DayPoint[]; months: MonthPoint[];
  weekdays: { day: string; avg_sales: number }[];
  split: { cash: number; upi: number; udhaar: number };
  top_items: { name: string; count: number; amount: number }[];
  mtd: { sales: number; udhaar: number; recovered: number; cmp_sales: number; prev_sales: number; cmp_udhaar: number; prev_udhaar: number; cmp_recovered: number; prev_recovered: number; day_of_month: number; compared_days: number; prev_label: string };
  today: { sales: number; avg_day: number; bills: number };
  recovery_rate: number | null; avg_bill: number; outstanding_now: number;
  top_dues: { id: number; name: string; balance: number; oldest_due_at: string | null; days: number | null }[];
  notes: string[];
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const compact = (n: number) => n >= 1e5 ? `₹${(n / 1e5).toFixed(n >= 1e6 ? 0 : 1)}L` : n >= 1e3 ? `₹${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}K` : `₹${Math.round(n)}`;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayLabel = (d: string) => `${Number(d.slice(8, 10))} ${MON[Number(d.slice(5, 7)) - 1]}`;
const WEEK = ["Ravi", "Som", "Mangal", "Budh", "Guru", "Shukra", "Shani"];
const weekdayOf = (d: string) => WEEK[new Date(d + "T00:00:00Z").getUTCDay()];

/** Clean y-axis ticks: 0 and 3–4 round steps up to at least `max`. */
function ticks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / 4, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const out: number[] = [];
  for (let v = 0; v <= max + step * 0.001; v += step) out.push(v);
  if (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
  return out;
}

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(600);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver((es) => setW(Math.max(240, Math.floor(es[0].contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/* ------------------------------- shared bits ------------------------------- */

type Tip = { x: number; y: number; title: string; rows: { key: string; label: string; value: string; line?: boolean }[] } | null;

function Tooltip({ tip }: { tip: Tip }) {
  if (!tip) return null;
  return (
    <div className="viz-tip" style={{ left: tip.x, top: tip.y }} role="status">
      <div className="viz-tip-title">{tip.title}</div>
      {tip.rows.map((r) => (
        <div key={r.label} className="viz-tip-row">
          <span className={`viz-key ${r.key}${r.line ? " line" : ""}`} aria-hidden /><b>{r.value}</b><span>{r.label}</span>
        </div>
      ))}
    </div>
  );
}

function Card({ title, sub, wide, table, children }: { title: string; sub?: string; wide?: boolean; table?: { head: string[]; rows: (string | number)[][] }; children: ReactNode }) {
  const [showTable, setShowTable] = useState(false);
  return (
    <section className={`viz-card${wide ? " wide" : ""}`}>
      <header className="viz-head">
        <div><h2>{title}</h2>{sub && <p>{sub}</p>}</div>
        {table && <button className="viz-toggle" onClick={() => setShowTable((s) => !s)} aria-pressed={showTable}>{showTable ? "Chart" : "Table"}</button>}
      </header>
      {showTable && table ? (
        <div className="viz-table-wrap"><table className="viz-table"><thead><tr>{table.head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{table.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table></div>
      ) : children}
    </section>
  );
}

function Legend({ items }: { items: { key: string; label: string; line?: boolean }[] }) {
  return <div className="viz-legend">{items.map((i) => <span key={i.label}><i className={`viz-key ${i.key}${i.line ? " line" : ""}`} aria-hidden />{i.label}</span>)}</div>;
}

/* --------------------------------- stat tile -------------------------------- */

function Delta({ now, prev, upIsGood, days, prevLabel }: { now: number; prev: number; upIsGood: boolean; days: number; prevLabel: string }) {
  if (!prev || days < 1) return <span className="viz-delta flat">{days < 1 ? "mahine ka pehla din" : "pichhla data nahi"}</span>;
  const pct = Math.round(((now - prev) / prev) * 100);
  const good = pct === 0 ? null : (pct > 0) === upIsGood;
  return (
    <span className={`viz-delta ${good == null ? "flat" : good ? "good" : "bad"}`}>
      <span aria-hidden>{pct > 0 ? "▲" : pct < 0 ? "▼" : "■"}</span> {Math.abs(pct)}% <span className="viz-delta-vs">rozana average, {prevLabel} se</span>
    </span>
  );
}

/* --------------------- this month, day by day (hero tile) ------------------- */

function MonthColumns({ days }: { days: { date: string; sales: number }[] }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const today = days.length - 1;
  const h = 120, pb = 18, pt = 16, ih = h - pt - pb;
  const total = Math.max(days.length, 1);
  const band = w / total, bw = Math.max(3, Math.min(14, band - 3));
  const max = Math.max(1, ...days.map((d) => d.sales));
  const y = (v: number) => pt + ih - (v / max) * ih;
  const best = days.reduce((b, d, i) => (d.sales > days[b].sales ? i : b), 0);
  const hd = hover != null ? days[hover] : null;
  return (
    <div ref={ref} className="viz-plot viz-month">
      <svg width={w} height={h} role="img" aria-label={`Pichhle ${days.length} din ki rozana bikri`}>
        <line x1={0} x2={w} y1={y(0)} y2={y(0)} className="viz-grid" />
        {days.map((d, i) => {
          const x0 = band * i + (band - bw) / 2, top = y(d.sales), bot = y(0), rr = Math.min(3, Math.max(0, (bot - top) / 2));
          return (
            <g key={d.date} tabIndex={0} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} className={hover === i ? "viz-hot" : ""}>
              <rect x={band * i} y={pt} width={band} height={ih} fill="transparent" />
              {d.sales > 0 && <path d={`M${x0},${bot}V${top + rr}Q${x0},${top} ${x0 + rr},${top}H${x0 + bw - rr}Q${x0 + bw},${top} ${x0 + bw},${top + rr}V${bot}Z`} fill={i === today ? "var(--viz-muted)" : "var(--viz-sales)"} />}
              {(i === 0 || i === today || (today - i) % 7 === 0) && i > 1 && today - i !== 1 || i === 0 ? <text x={x0 + bw / 2} y={h - 4} className="viz-axis" textAnchor={i === 0 ? "start" : i === today ? "end" : "middle"}>{i === today ? "aaj" : dayLabel(d.date)}</text> : null}
            </g>
          );
        })}
        {days[best].sales > 0 && <text x={Math.min(band * best + band / 2, w - 30)} y={y(days[best].sales) - 4} className="viz-label" textAnchor="middle">{compact(days[best].sales)}</text>}
      </svg>
      <Tooltip tip={hd ? { x: Math.min(band * hover! + band, w - 160), y: 0, title: `${weekdayOf(hd.date)}, ${dayLabel(hd.date)}${hover === today ? " (aaj, ab tak)" : ""}`, rows: [{ key: "sales", label: "bikri", value: inr(hd.sales) }] } : null} />
    </div>
  );
}

/* --------------------------- daily sales (area) ---------------------------- */

function DailySales({ days }: { days: DayPoint[] }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const h = 220, pl = 48, pr = 64, pt = 14, pb = 26;
  const iw = w - pl - pr, ih = h - pt - pb;
  const avgMax = Math.max(1, ...days.map((_, i) => { const s = days.slice(Math.max(0, i - 6), i + 1); return s.reduce((a, d) => a + d.sales, 0) / s.length; }));
  const yt = ticks(avgMax), ymax = yt[yt.length - 1];
  const x = (i: number) => pl + (days.length < 2 ? iw / 2 : (i / (days.length - 1)) * iw);
  const y = (v: number) => pt + ih - (v / ymax) * ih;
  // One clean line: the 7-day average (each day's exact number is in the tooltip and the table).
  const avg = days.map((_, i) => { const s = days.slice(Math.max(0, i - 6), i + 1); return s.reduce((a, d) => a + d.sales, 0) / s.length; });
  const avgLine = avg.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const area = `${avgLine}L${x(days.length - 1)},${y(0)}L${x(0)},${y(0)}Z`;
  const lastI = days.length - 1;
  const step = Math.max(1, Math.ceil(days.length / Math.max(3, Math.floor(iw / 80))));
  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left) / r.width) * (days.length - 1));
    setHover(Math.max(0, Math.min(days.length - 1, i)));
  };
  const hd = hover != null ? days[hover] : null;
  const tip: Tip = hd ? { x: Math.min(x(hover!) + 12, w - 190), y: 8, title: `${weekdayOf(hd.date)}, ${dayLabel(hd.date)}`, rows: [
    { key: "avg", label: "7 din ka average", value: inr(avg[hover!]), line: true },
    { key: "sales", label: "us din ki bikri", value: inr(hd.sales) },
    { key: "split-upi", label: "UPI", value: inr(hd.upi) }, { key: "split-cash", label: "cash", value: inr(hd.cash) }, { key: "udhaar", label: "udhaar", value: inr(hd.udhaar) },
  ] } : null;
  return (
    <div ref={ref} className="viz-plot">
      <svg width={w} height={h} role="img" aria-label={`Rozana bikri ka 7 din ka average, ${days.length} din. Abhi ${inr(avg[lastI])} rozana.`}>
        {yt.map((t) => <g key={t}><line x1={pl} x2={w - pr} y1={y(t)} y2={y(t)} className="viz-grid" /><text x={pl - 8} y={y(t) + 4} className="viz-axis" textAnchor="end">{compact(t)}</text></g>)}
        {days.map((d, i) => i % step === 0 && <text key={d.date} x={x(i)} y={h - 8} className="viz-axis" textAnchor="middle">{dayLabel(d.date)}</text>)}
        <path d={area} fill="var(--viz-sales)" opacity="0.1" />
        <path d={avgLine} fill="none" stroke="var(--viz-sales)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={x(lastI)} cy={y(avg[lastI])} r="4" fill="var(--viz-sales)" stroke="var(--viz-surface)" strokeWidth="2" />
        <text x={x(lastI) + 8} y={y(avg[lastI]) + 4} className="viz-label">{compact(avg[lastI])}</text>
        {hd && <><line x1={x(hover!)} x2={x(hover!)} y1={pt} y2={pt + ih} className="viz-cross" /><circle cx={x(hover!)} cy={y(avg[hover!])} r="4" fill="var(--viz-sales)" stroke="var(--viz-surface)" strokeWidth="2" /></>}
        <rect x={pl} y={pt} width={iw} height={ih} fill="transparent" onPointerMove={onMove} onPointerLeave={() => setHover(null)} tabIndex={0}
          onKeyDown={(e) => { if (e.key === "ArrowRight") setHover((v) => Math.min(days.length - 1, (v ?? -1) + 1)); if (e.key === "ArrowLeft") setHover((v) => Math.max(0, (v ?? days.length) - 1)); }} onBlur={() => setHover(null)} />
      </svg>
      <Tooltip tip={tip} />
    </div>
  );
}

/* ------------------------ monthly grouped columns ------------------------- */

function Monthly({ months }: { months: MonthPoint[] }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const h = 230, pl = 48, pr = 8, pt = 22, pb = 28;
  const iw = w - pl - pr, ih = h - pt - pb;
  const max = Math.max(1, ...months.flatMap((m) => [m.sales, m.udhaar, m.recovered]));
  const yt = ticks(max), ymax = yt[yt.length - 1];
  const y = (v: number) => pt + ih - (v / ymax) * ih;
  const band = iw / months.length, bw = Math.min(24, (band - 24) / 3);
  const keys: Array<["sales" | "udhaar" | "recovered", string]> = [["sales", "Bikri"], ["udhaar", "Udhaar diya"], ["recovered", "Wapas aaya"]];
  const bar = (x0: number, v: number) => { const top = y(v), bot = y(0), r = Math.min(4, (bot - top) / 2); return `M${x0},${bot}V${top + r}Q${x0},${top} ${x0 + r},${top}H${x0 + bw - r}Q${x0 + bw},${top} ${x0 + bw},${top + r}V${bot}Z`; };
  const hm = hover != null ? months[hover] : null;
  return (
    <div ref={ref} className="viz-plot">
      <Legend items={[{ key: "sales", label: "Bikri" }, { key: "udhaar", label: "Udhaar diya" }, { key: "recovered", label: "Wapas aaya" }]} />
      <svg width={w} height={h} role="img" aria-label="Har mahine bikri, udhaar diya aur wapas aaya">
        {yt.map((t) => <g key={t}><line x1={pl} x2={w - pr} y1={y(t)} y2={y(t)} className="viz-grid" /><text x={pl - 8} y={y(t) + 4} className="viz-axis" textAnchor="end">{compact(t)}</text></g>)}
        {months.map((m, i) => {
          const gx = pl + band * i + (band - (bw * 3 + 4)) / 2;
          return (
            <g key={m.month} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} tabIndex={0} className={hover === i ? "viz-hot" : ""}>
              <rect x={pl + band * i} y={pt} width={band} height={ih} fill="transparent" />
              {keys.map(([k], j) => m[k] > 0 && <path key={k} d={bar(gx + j * (bw + 2), m[k])} fill={`var(--viz-${k})`} />)}
              <text x={gx + bw / 2} y={y(m.sales) - 6} className="viz-label" textAnchor="middle">{compact(m.sales)}</text>
              <text x={pl + band * i + band / 2} y={h - 8} className="viz-axis" textAnchor="middle">{m.label}</text>
            </g>
          );
        })}
      </svg>
      <Tooltip tip={hm ? { x: Math.min(pl + band * hover! + band / 2, w - 190), y: 30, title: hm.label, rows: keys.map(([k, l]) => ({ key: k, label: l, value: inr(hm[k]) })) } : null} />
    </div>
  );
}

/* -------------------------- udhaar outstanding line ------------------------ */

function Outstanding({ days }: { days: DayPoint[] }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const h = 170, pl = 48, pr = 56, pt = 12, pb = 24;
  const iw = w - pl - pr, ih = h - pt - pb;
  const max = Math.max(1, ...days.map((d) => d.outstanding));
  const yt = ticks(max), ymax = yt[yt.length - 1];
  const x = (i: number) => pl + (i / Math.max(1, days.length - 1)) * iw;
  const y = (v: number) => pt + ih - (Math.max(0, v) / ymax) * ih;
  const line = days.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d.outstanding).toFixed(1)}`).join("");
  const last = days[days.length - 1];
  const step = Math.max(1, Math.ceil(days.length / Math.max(3, Math.floor(iw / 80))));
  const hd = hover != null ? days[hover] : null;
  return (
    <div ref={ref} className="viz-plot">
      <svg width={w} height={h} role="img" aria-label={`Kul udhaar baaki, aaj ${inr(last.outstanding)}`}>
        {yt.map((t) => <g key={t}><line x1={pl} x2={w - pr} y1={y(t)} y2={y(t)} className="viz-grid" /><text x={pl - 8} y={y(t) + 4} className="viz-axis" textAnchor="end">{compact(t)}</text></g>)}
        {days.map((d, i) => i % step === 0 && <text key={d.date} x={x(i)} y={h - 6} className="viz-axis" textAnchor="middle">{dayLabel(d.date)}</text>)}
        <path d={line} fill="none" stroke="var(--viz-udhaar)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={x(days.length - 1)} cy={y(last.outstanding)} r="4" fill="var(--viz-udhaar)" stroke="var(--viz-surface)" strokeWidth="2" />
        <text x={x(days.length - 1) + 8} y={y(last.outstanding) + 4} className="viz-label">{compact(last.outstanding)}</text>
        {hd && <><line x1={x(hover!)} x2={x(hover!)} y1={pt} y2={pt + ih} className="viz-cross" /><circle cx={x(hover!)} cy={y(hd.outstanding)} r="4" fill="var(--viz-udhaar)" stroke="var(--viz-surface)" strokeWidth="2" /></>}
        <rect x={pl} y={pt} width={iw} height={ih} fill="transparent" tabIndex={0}
          onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setHover(Math.max(0, Math.min(days.length - 1, Math.round(((e.clientX - r.left) / r.width) * (days.length - 1))))); }}
          onPointerLeave={() => setHover(null)} onBlur={() => setHover(null)}
          onKeyDown={(e) => { if (e.key === "ArrowRight") setHover((v) => Math.min(days.length - 1, (v ?? -1) + 1)); if (e.key === "ArrowLeft") setHover((v) => Math.max(0, (v ?? days.length) - 1)); }} />
      </svg>
      <Tooltip tip={hd ? { x: Math.min(x(hover!) + 12, w - 190), y: 6, title: dayLabel(hd.date), rows: [{ key: "udhaar", label: "baaki", value: inr(hd.outstanding), line: true }, { key: "udhaar", label: "us din diya", value: inr(hd.udhaar) }, { key: "recovered", label: "us din wapas", value: inr(hd.recovered) }] } : null} />
    </div>
  );
}

/* ------------------------------ weekday columns ---------------------------- */

function Weekdays({ data }: { data: { day: string; avg_sales: number }[] }) {
  const [ref, w] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const order = [1, 2, 3, 4, 5, 6, 0]; // Som .. Ravi
  const rows = order.map((i) => data[i]);
  const h = 190, pl = 8, pr = 8, pt = 22, pb = 26;
  const iw = w - pl - pr, ih = h - pt - pb;
  const max = Math.max(1, ...rows.map((r) => r.avg_sales));
  const band = iw / rows.length, bw = Math.min(24, band - 10);
  const best = rows.reduce((b, r, i) => (r.avg_sales > rows[b].avg_sales ? i : b), 0);
  const y = (v: number) => pt + ih - (v / max) * ih;
  return (
    <div ref={ref} className="viz-plot">
      <svg width={w} height={h} role="img" aria-label={`Hafte ka sabse achha din: ${rows[best].day}`}>
        <line x1={pl} x2={w - pr} y1={y(0)} y2={y(0)} className="viz-grid" />
        {rows.map((r, i) => {
          const x0 = pl + band * i + (band - bw) / 2, top = y(r.avg_sales), bot = y(0), rr = Math.min(4, (bot - top) / 2);
          return (
            <g key={r.day} tabIndex={0} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} className={hover === i ? "viz-hot" : ""}>
              <rect x={pl + band * i} y={pt} width={band} height={ih} fill="transparent" />
              <path d={`M${x0},${bot}V${top + rr}Q${x0},${top} ${x0 + rr},${top}H${x0 + bw - rr}Q${x0 + bw},${top} ${x0 + bw},${top + rr}V${bot}Z`} fill={i === best ? "var(--viz-sales)" : "var(--viz-muted)"} />
              {(i === best || hover === i) && <text x={x0 + bw / 2} y={top - 6} className="viz-label" textAnchor="middle">{compact(r.avg_sales)}</text>}
              <text x={x0 + bw / 2} y={h - 8} className={`viz-axis${i === best ? " strong" : ""}`} textAnchor="middle">{r.day}</text>
            </g>
          );
        })}
      </svg>
      <Tooltip tip={hover != null ? { x: Math.min(pl + band * hover + band / 2, w - 170), y: 4, title: `${rows[hover].day}vaar`, rows: [{ key: "sales", label: "average bikri", value: inr(rows[hover].avg_sales) }] } : null} />
    </div>
  );
}

/* ------------------------ payment split (tall bar) ------------------------- */

function Split({ split }: { split: { cash: number; upi: number; udhaar: number } }) {
  const parts = [{ key: "split-cash", label: "Cash", v: split.cash, ink: "dark" }, { key: "split-upi", label: "UPI", v: split.upi, ink: "light" }, { key: "udhaar", label: "Udhaar", v: split.udhaar, ink: "dark" }];
  const total = parts.reduce((s, p) => s + p.v, 0) || 1;
  const [hover, setHover] = useState<string | null>(null);
  return (
    <div className="viz-plot">
      <div className="viz-seg" role="img" aria-label={parts.map((p) => `${p.label} ${Math.round((p.v / total) * 100)}%`).join(", ")}>
        {parts.filter((p) => p.v > 0).map((p) => {
          const pct = Math.round((p.v / total) * 100);
          return (
            <div key={p.key} className={`viz-seg-part ${p.key} ink-${p.ink}${hover === p.key ? " hot" : ""}`} style={{ flexGrow: p.v }} tabIndex={0}
              onPointerEnter={() => setHover(p.key)} onPointerLeave={() => setHover(null)} onFocus={() => setHover(p.key)} onBlur={() => setHover(null)}
              title={`${p.label}: ${inr(p.v)} (${pct}%)`}>
              {pct >= 9 && <span>{pct}%</span>}
            </div>
          );
        })}
      </div>
      <Legend items={parts.map((p) => ({ key: p.key, label: `${p.label} · ${inr(p.v)}` }))} />
    </div>
  );
}

/* ------------------------------ top items bars ----------------------------- */

function TopItems({ items }: { items: { name: string; count: number; amount: number }[] }) {
  const max = Math.max(1, ...items.map((i) => i.amount));
  if (!items.length) return <p className="viz-empty">Abhi bill nahi bane. Voice se bill banaiye: “Ramesh ko 2 kilo aata, bill banao”.</p>;
  return (
    <ol className="viz-rank">
      {items.map((i) => (
        <li key={i.name} title={`${i.name}: ${inr(i.amount)}, ${i.count} baar`}>
          <span className="viz-rank-name">{i.name}</span>
          <span className="viz-rank-bar"><i style={{ width: `${(i.amount / max) * 100}%` }} /></span>
          <span className="viz-rank-val">{compact(i.amount)}</span>
        </li>
      ))}
    </ol>
  );
}

/* -------------------------------- date range ------------------------------- */

type Range = { key: string; label: string; from: string; to: string };

const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
function presets(): Range[] {
  const t = istToday();
  const monthStart = t.slice(0, 8) + "01";
  const prevEnd = addDays(monthStart, -1), prevStart = prevEnd.slice(0, 8) + "01";
  return [
    { key: "7", label: "Pichhle 7 din", from: addDays(t, -6), to: t },
    { key: "30", label: "Pichhle 30 din", from: addDays(t, -29), to: t },
    { key: "90", label: "Pichhle 90 din", from: addDays(t, -89), to: t },
    { key: "month", label: "Is mahina", from: monthStart, to: t },
    { key: "prev", label: "Pichhla mahina", from: prevStart, to: prevEnd },
  ];
}
const rangeText = (r: Range) => r.key === "custom" ? `${dayLabel(r.from)} – ${dayLabel(r.to)}` : r.label;

function DateRange({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(value.from), [to, setTo] = useState(value.to);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", close); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", esc); };
  }, [open]);
  const t = istToday();
  return (
    <div className="viz-range" ref={box}>
      <button className="viz-range-btn" aria-haspopup="dialog" aria-expanded={open} onClick={() => { setFrom(value.from); setTo(value.to); setOpen((o) => !o); }}>
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 10h17M8 3v4m8-4v4" /></svg>
        <span>{rangeText(value)}</span>
        {value.key !== "custom" && <span className="viz-range-dates">{dayLabel(value.from)} – {dayLabel(value.to)}</span>}
        <span aria-hidden>▾</span>
      </button>
      {open && (
        <div className="viz-range-pop" role="dialog" aria-label="Tareekh chuniye">
          {presets().map((p) => (
            <button key={p.key} className="viz-range-row" aria-pressed={value.key === p.key} onClick={() => { onChange(p); setOpen(false); }}>
              <span className="viz-range-check" aria-hidden>{value.key === p.key ? "✓" : ""}</span>{p.label}<span className="viz-range-sub">{dayLabel(p.from)} – {dayLabel(p.to)}</span>
            </button>
          ))}
          <form className="viz-range-custom" onSubmit={(e) => { e.preventDefault(); if (from && to && from <= to) { onChange({ key: "custom", label: "Apni tareekh", from, to }); setOpen(false); } }}>
            <div className="viz-range-label">Apni tareekh</div>
            <div className="viz-range-inputs">
              <label>Se<input type="date" value={from} max={to || t} onChange={(e) => setFrom(e.target.value)} /></label>
              <label>Tak<input type="date" value={to} min={from} max={t} onChange={(e) => setTo(e.target.value)} /></label>
            </div>
            <button className="btn primary" disabled={!from || !to || from > to}>Dikhaiye</button>
          </form>
        </div>
      )}
    </div>
  );
}

/* ---------------------------------- screen --------------------------------- */

export function Insights({ state, refresh }: { state: AppState; refresh: () => Promise<void> }) {
  const [range, setRange] = useState<Range>(() => {
    try { const saved = JSON.parse(localStorage.getItem("munim.insightsRange") || "null"); const p = presets().find((x) => x.key === saved?.key); if (p) return p; if (saved?.key === "custom" && saved.from && saved.to) return saved; } catch { /* default */ }
    return presets()[2];
  });
  const pick = (r: Range) => { setRange(r); try { localStorage.setItem("munim.insightsRange", JSON.stringify(r)); } catch { /* private mode */ } };
  const [data, setData] = useState<InsightsData | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async (r: Range) => {
    setLoading(true);
    try { setData(await api.get<InsightsData>(`/api/insights?from=${r.from}&to=${r.to}`)); setErr(null); }
    catch (e) { setErr((e as Error).message); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(range); }, [load, range, state.sample_data]);

  const remind = async (id: number) => {
    const s = await api.post<{ type: string; wa_link?: string }>("/api/reminders", { customer_id: id });
    if (s.wa_link) window.open(s.wa_link, "_blank", "noopener");
  };

  // Today isn't over: charts show complete days; today has its own tile.
  const full = useMemo(() => (data ? (data.to === istToday() ? data.days.slice(0, -1) : data.days) : []), [data]);
  if (!data) return (<><header className="topbar"><h1>Insights</h1><HeaderActions state={state} refresh={refresh} /></header><main className="content"><div className="empty">{err ? `Data nahi aaya: ${err}` : "Hisaab jod rahe hain…"}</div></main></>);

  const m = data.mtd;
  return (
    <>
      <header className="topbar"><h1>Insights</h1><HeaderActions state={state} refresh={refresh} /></header>
      <main className={`content viz${loading ? " refetching" : ""}`}>
        <div className="viz-filters"><DateRange value={range} onChange={pick} /></div>

        {!state.sample_data && data.days.filter((d) => d.sales > 0).length < 14 && (
          <div className="notice viz-sample">
            <span>Abhi data kam hai. Bolkar entries aur bill banaiye, graphs apne aap bharenge. Dikhane ke liye 3 mahine ka demo data bhi daal sakte hain.</span>
            <button className="btn primary" onClick={async () => { try { await api.post("/api/sample-data", { action: "add" }); await refresh(); } catch { setErr("Demo data nahi jud paya. Dobara koshish karein."); } }}>Demo data daalein</button>
          </div>
        )}

        <div className="viz-tiles">
          <div className="viz-tile hero">
            <div className="viz-tile-label">Is mahine ki bikri</div>
            <div className="viz-hero">{inr(m.sales)}</div>
            <Delta now={m.cmp_sales} prev={m.prev_sales} upIsGood days={m.compared_days} prevLabel={m.prev_label} />
            <MonthColumns days={data.month_days} />
            <div className="viz-tile-foot"><span>Pichhle 30 din, rozana bikri · aaj halke rang mein (din abhi baaki)</span></div>
          </div>
          <div className="viz-tile">
            <div className="viz-tile-label"><i className="viz-key udhaar" aria-hidden />Udhaar diya</div>
            <div className="viz-value">{inr(m.udhaar)}</div>
            <Delta now={m.cmp_udhaar} prev={m.prev_udhaar} upIsGood={false} days={m.compared_days} prevLabel={m.prev_label} />
          </div>
          <div className="viz-tile">
            <div className="viz-tile-label"><i className="viz-key recovered" aria-hidden />Wapas aaya</div>
            <div className="viz-value">{inr(m.recovered)}</div>
            <Delta now={m.cmp_recovered} prev={m.prev_recovered} upIsGood days={m.compared_days} prevLabel={m.prev_label} />
          </div>
          <div className="viz-tile">
            <div className="viz-tile-label">Aaj ab tak</div>
            <div className="viz-value">{inr(data.today.sales)}</div>
            <span className="viz-delta flat">{full.some((d) => d.sales > 0) ? `average din ${inr(data.today.avg_day)}` : "pehla din"} · {data.today.bills} bill</span>
          </div>
        </div>

        {data.notes.length > 0 && (
          <section className="viz-card notes wide">
            <header className="viz-head"><div><h2>Munim ki salah</h2><p>Aapke data se</p></div></header>
            <ul className="viz-notes">{data.notes.map((n) => <li key={n}>{n}</li>)}</ul>
          </section>
        )}

        <div className="viz-grid-cards">
          <Card wide title="Rozana bikri" sub={`${dayLabel(data.from)} – ${dayLabel(data.to)} · 7 din ka average (us din ki bikri hover par)`}
            table={{ head: ["Din", "Bikri", "UPI", "Cash", "Udhaar", "Wapas aaya"], rows: [...full].reverse().map((d) => [`${weekdayOf(d.date)} ${dayLabel(d.date)}`, inr(d.sales), inr(d.upi), inr(d.cash), inr(d.udhaar), inr(d.recovered)]) }}>
            {full.filter((d) => d.sales > 0).length >= 2 ? <DailySales days={full} /> : <p className="viz-empty">Do pure din ke baad yahan rozana bikri ka graph dikhega.</p>}
          </Card>

          <Card title="Mahine ka hisaab" sub="Bikri, udhaar diya, wapas aaya"
            table={{ head: ["Mahina", "Bikri", "Udhaar diya", "Wapas aaya"], rows: data.months.map((x) => [x.label, inr(x.sales), inr(x.udhaar), inr(x.recovered)]) }}>
            <Monthly months={data.months} />
          </Card>

          <Card title="Kul udhaar baaki" sub={`Aaj ${inr(data.outstanding_now)}${data.recovery_rate != null ? ` · 30 din mein ${data.recovery_rate}% wapas aaya` : ""}`}
            table={{ head: ["Din", "Baaki"], rows: [...data.days].reverse().map((d) => [dayLabel(d.date), inr(d.outstanding)]) }}>
            {data.days.some((d) => d.outstanding > 0) ? <Outstanding days={data.days} /> : <p className="viz-empty">Abhi kisi ka udhaar nahi.</p>}
          </Card>

          <Card title="Hafte ke din" sub="Average bikri (sabse achha din rang mein)"
            table={{ head: ["Din", "Average bikri"], rows: data.weekdays.map((x) => [x.day, inr(x.avg_sales)]) }}>
            {data.weekdays.filter((w) => w.avg_sales > 0).length >= 5 ? <Weekdays data={data.weekdays} /> : <p className="viz-empty">Ek-do hafte ke data ke baad dikhega ki kaunsa din sabse achha hai.</p>}
          </Card>

          <Card title="Paisa kaise aaya" sub={`${dayLabel(data.from)} – ${dayLabel(data.to)} · average bill ${inr(data.avg_bill)}`}
            table={{ head: ["Tarika", "Rakam"], rows: [["Cash", inr(data.split.cash)], ["UPI", inr(data.split.upi)], ["Udhaar", inr(data.split.udhaar)]] }}>
            <Split split={data.split} />
          </Card>

          <Card title="Sabse zyada bikne wala saaman" sub={`Kamai se, ${dayLabel(data.from)} – ${dayLabel(data.to)}`}
            table={{ head: ["Saaman", "Kamai", "Kitni baar"], rows: data.top_items.map((i) => [i.name, inr(i.amount), i.count]) }}>
            <TopItems items={data.top_items} />
          </Card>

          <Card title="Kiska udhaar baaki" sub="Sabse zyada pehle">
            {data.top_dues.length === 0 ? <p className="viz-empty">Kisi ka udhaar baaki nahi.</p> : (
              <ul className="viz-dues">
                {data.top_dues.map((d) => (
                  <li key={d.id}>
                    <button className="viz-due-name" onClick={() => go({ name: "customer", id: d.id })}>{d.name}</button>
                    <span className={`viz-due-age${(d.days ?? 0) >= 15 ? " late" : ""}`}>{d.days == null ? "" : d.days === 0 ? "aaj" : d.days === 1 ? "kal se" : `${d.days} din`}</span>
                    <b>{inr(d.balance)}</b>
                    <button className="btn viz-remind" onClick={() => remind(d.id)}>Reminder</button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </main>
    </>
  );
}
