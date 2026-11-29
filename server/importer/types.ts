/** One line of imported data, in Munim's terms. */
export interface ImportRow {
  name: string;
  phone: string | null;
  /** credit = udhaar (customer owes), payment = jama. null = customer only, no entry. */
  type: "credit" | "payment" | null;
  /** Rupees. */
  amount: number;
  /** "YYYY-MM-DD" (local date) or null. */
  date: string | null;
  note: string | null;
}

export type ImportFormat = "khatabook_pdf" | "pdf" | "csv" | "xlsx" | "xls" | "tally_xml" | "vcf" | "photo";
export const IMPORT_FORMATS = ["khatabook_pdf", "pdf", "csv", "xlsx", "xls", "tally_xml", "vcf", "photo"] as const;

export interface ParsedFile {
  format: ImportFormat;
  /** balances: one row per customer (opening balances). transactions: one row per entry. */
  kind: "balances" | "transactions";
  rows: ImportRow[];
  /** "As of" date from the report, if any (YYYY-MM-DD). */
  as_of: string | null;
  /** Totals printed in the file itself, to check the import adds up. */
  expected: { credit: number; payment: number } | null;
  warnings: string[];
}

export class ImportError extends Error {}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

function ymd(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Indian-style dates: 27/04/2025, 27-04-25, 2025-04-27, 27 April 2025, 28 Apr'25, Excel serials, Date objects. */
export function parseDate(v: unknown): string | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return ymd(v.getFullYear(), v.getMonth() + 1, v.getDate());
  if (typeof v === "number" && v > 20000 && v < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + v * 86_400_000); // Excel serial date
    return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  const s = String(v ?? "").trim();
  if (!s) return null;
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/.exec(s);
  if (m) return ymd(+m[3], +m[2], +m[1]); // day first, as in India
  m = /^(\d{1,2})[\s-]*([A-Za-z]{3,9})[\s,'’-]*(\d{2,4})/.exec(s);
  if (m) {
    const mon = MONTHS[m[2].slice(0, 3).toLowerCase()];
    if (mon) return ymd(+m[3], mon, +m[1]);
  }
  return null;
}

/**
 * Money text → { value, side }. Handles ₹, Rs, commas (1,00,000.00), spaces,
 * "-200", "(200)" and a trailing Dr / Cr.
 */
export function parseMoney(v: unknown): { value: number; side: "dr" | "cr" | null } | null {
  if (typeof v === "number") return Number.isFinite(v) ? { value: v, side: null } : null;
  let s = String(v ?? "").trim();
  if (!s) return null;
  let side: "dr" | "cr" | null = null;
  const sideM = /\s*\b(dr|cr)\.?$/i.exec(s);
  if (sideM) { side = sideM[1].toLowerCase() as "dr" | "cr"; s = s.slice(0, sideM.index); }
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  s = s.replace(/₹|rs\.?|inr|\s/gi, "");
  if (s.startsWith("-")) { neg = true; s = s.slice(1); }
  if (!/^\d[\d,]*(\.\d+)?$/.test(s)) return null;
  const n = Number(s.replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  return { value: neg ? -n : n, side };
}

/** A 10-digit Indian mobile number from free text, or null. */
export function parsePhoneText(v: unknown): string | null {
  const digits = String(v ?? "").replace(/\D/g, "");
  const m = /(?:91)?([6-9]\d{9})$/.exec(digits);
  return m ? m[1] : null;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
