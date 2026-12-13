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

/**
 * What's typed or pasted into a mobile number box, cleaned: digits only, at most 10
 * ("+91 98201-44321" → "9820144321"), shown as "98201 44321".
 */
export function cleanMobile(raw: string): string {
  let d = raw.replace(/\D/g, "");
  if (d.length > 10 && d.startsWith("91")) d = d.slice(2);
  if (d.length > 10 && d.startsWith("0")) d = d.slice(1);
  return d.slice(0, 10);
}
export function showMobile(digits: string): string {
  return digits.length > 5 ? `${digits.slice(0, 5)} ${digits.slice(5)}` : digits;
}
/** A complete Indian mobile number: 10 digits starting 6–9. */
export function isMobile(digits: string): boolean {
  return /^[6-9]\d{9}$/.test(digits);
}
