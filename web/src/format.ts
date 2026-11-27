/** ₹ with Indian digit grouping, from paise. */
export function rupees(paise: number): string {
  const r = paise / 100;
  const s = Number.isInteger(r) ? r.toLocaleString("en-IN") : r.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `₹${s}`;
}

/** Parse an SQLite UTC timestamp ("YYYY-MM-DD HH:MM:SS"). */
export function parseTs(ts: string): Date {
  return new Date(ts.replace(" ", "T") + "Z");
}

export function timeOf(ts: string): string {
  return parseTs(ts).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
}

export function dateOf(ts: string): string {
  return parseTs(ts).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

export function daysSince(ts: string | null): number | null {
  if (!ts) return null;
  return Math.floor((Date.now() - parseTs(ts).getTime()) / 86_400_000);
}

export function ageLabel(ts: string | null): string {
  const d = daysSince(ts);
  if (d === null) return "";
  if (d === 0) return "aaj se";
  if (d === 1) return "1 din se";
  return `${d} din se`;
}

export function localMidnightIso(): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}
