import { ImportError, parseDate, parseMoney, parsePhoneText, round2, type ImportFormat, type ImportRow, type ParsedFile } from "./types";

type Cell = string | number | Date | boolean | null;

/** RFC 4180-ish CSV (also ; or tab separated, as Excel in some locales and Tally ASCII export). */
export function parseCsv(text: string): string[][] {
  text = text.replace(/^﻿/, "");
  const first = text.split(/\r?\n/, 1)[0] ?? "";
  const sep = [",", ";", "\t", "|"].map((c) => [c, first.split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"' && cell === "") q = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

export type Role = "name" | "phone" | "get" | "give" | "balance" | "date" | "amount" | "type" | "gave" | "got" | "note";

// Header words from Khatabook, OkCredit, Vyapar, Tally, bank-style sheets and Munim's own export.
const HEADERS: Array<[Role, RegExp]> = [
  ["gave", /^(you gave|gave|diye|udhaar diya|given)$/],
  ["got", /^(you got|got|mile|received|jama mila)$/],
  ["get", /^(you'?ll get|you will get|to collect|to be collected|receivable|receivable balance|total receivable|due|dues|udhaar|udhar|baaki|baki|lena|debit|dr|debit balance|dr amount|debit amount)$/],
  ["give", /^(you'?ll give|you will give|to be given|payable|payable balance|total payable|advance|dena|credit|cr|credit balance|cr amount|credit amount)$/],
  ["balance", /^(balance|net balance|closing balance|outstanding|current balance|amount due)$/],
  ["name", /^(name|customer|customer name|party|party name|naam|account|account name|ledger|ledger name|particulars)$/],
  ["phone", /^(phone|phone number|phone no|mobile|mobile number|mobile no|contact|contact number|number|details|whatsapp)$/],
  ["date", /^(date|txn date|transaction date|entry date|tarikh|bill date)$/],
  ["amount", /^(amount|amt|rupees|rs|value|total)$/],
  ["type", /^(type|txn type|transaction type|entry type|dr\/cr|cr\/dr|kind)$/],
  ["note", /^(note|notes|remark|remarks|description|narration|item|items)$/],
];

export function roleOf(header: Cell): Role | null {
  const h = String(header ?? "").toLowerCase().replace(/[’`]/g, "'").replace(/[₹().:]/g, " ").replace(/\s+/g, " ").trim();
  for (const [role, re] of HEADERS) if (re.test(h)) return role;
  return null;
}

/** Text in a "type" column → credit (udhaar) or payment (jama). */
function typeOf(v: Cell): "credit" | "payment" | null {
  const s = String(v ?? "").toLowerCase().trim();
  if (/^(udhaar|udhar|credit|gave|you gave|dr|debit|sale|sales|bill|invoice|given|diya|diye)$/.test(s)) return "credit";
  if (/^(jama|payment|paid|got|you got|cr|received|receipt|wapas|mila|mile)$/.test(s)) return "payment";
  return null;
}

export interface Mapping { [col: number]: Role }

/** Find the header row (first of the top 10 rows with 2+ known headers) and map columns to roles. */
export function detectMapping(rows: Cell[][]): { headerRow: number; mapping: Mapping } {
  for (let r = 0; r < Math.min(rows.length, 10); r++) {
    const mapping: Mapping = {};
    const used = new Set<Role>();
    rows[r].forEach((h, c) => {
      const role = roleOf(h);
      if (role && !used.has(role)) { mapping[c] = role; used.add(role); }
    });
    if (used.has("name") && used.size >= 2) return { headerRow: r, mapping };
  }
  throw new ImportError("Columns samajh nahi aaye. Pehli line mein Name aur Amount / You'll Get jaise headings honi chahiye.");
}

/** Spreadsheet rows (CSV or Excel) → import rows, with columns detected from the headers. */
export function parseTable(rows: Cell[][], format: ImportFormat): ParsedFile {
  const { headerRow, mapping } = detectMapping(rows);
  const col = (role: Role) => { const e = Object.entries(mapping).find(([, r]) => r === role); return e ? Number(e[0]) : -1; };
  const C = Object.fromEntries((["name", "phone", "get", "give", "balance", "date", "amount", "type", "gave", "got", "note"] as Role[]).map((r) => [r, col(r)])) as Record<Role, number>;
  const kind: ParsedFile["kind"] = C.gave >= 0 || C.got >= 0 || (C.amount >= 0 && C.type >= 0) || (C.date >= 0 && (C.get >= 0 || C.give >= 0) && C.balance < 0 && C.amount < 0 && hasDates(rows, headerRow, C.date)) ? "transactions" : "balances";
  if (kind === "balances" && C.get < 0 && C.give < 0 && C.balance < 0 && C.amount < 0) throw new ImportError("Amount ka column nahi mila (You'll Get, Balance ya Amount).");

  const out: ImportRow[] = [];
  const warnings: string[] = [];
  let expected: ParsedFile["expected"] = null;
  const cell = (r: Cell[], i: number) => (i >= 0 ? r[i] ?? null : null);
  const money = (r: Cell[], i: number) => parseMoney(cell(r, i));

  for (let i = headerRow + 1; i < rows.length; i++) {
    const r = rows[i];
    const name = String(cell(r, C.name) ?? "").replace(/\s+/g, " ").trim();
    if (/^(grand )?total$/i.test(name)) {
      const g = money(r, C.get) ?? money(r, C.gave);
      const v = money(r, C.give) ?? money(r, C.got);
      if (g || v) expected = { credit: Math.abs(g?.value ?? 0), payment: Math.abs(v?.value ?? 0) };
      else {
        // One signed "Closing Balance" total: the net due (Cr or negative = net advance).
        const b = money(r, C.balance) ?? money(r, C.amount);
        if (b) expected = b.side === "cr" || b.value < 0 ? { credit: 0, payment: Math.abs(b.value) } : { credit: Math.abs(b.value), payment: 0 };
      }
      continue;
    }
    if (!name) continue;
    const phone = parsePhoneText(cell(r, C.phone));
    const date = C.date >= 0 ? parseDate(cell(r, C.date)) : null;
    const noteRaw = String(cell(r, C.note) ?? "").trim() || null;

    const push = (type: "credit" | "payment" | null, amount: number, note: string | null) =>
      out.push({ name, phone, type: amount > 0 ? type : null, amount: amount > 0 ? round2(amount) : 0, date, note });

    if (kind === "transactions") {
      const gave = money(r, C.gave)?.value ?? money(r, C.get)?.value ?? 0;
      const got = money(r, C.got)?.value ?? money(r, C.give)?.value ?? 0;
      if (gave) push("credit", Math.abs(gave), noteRaw);
      if (got) push("payment", Math.abs(got), noteRaw);
      if (!gave && !got && C.amount >= 0) {
        const a = money(r, C.amount);
        const t = typeOf(cell(r, C.type)) ?? (a?.side === "dr" ? "credit" : a?.side === "cr" ? "payment" : a && a.value < 0 ? "payment" : null);
        if (a && t) push(t, Math.abs(a.value), noteRaw);
        else if (a && a.value) warnings.push(`Line ${i + 1}: udhaar ya jama samajh nahi aaya ("${String(cell(r, C.type) ?? "")}")`);
      }
      continue;
    }

    // balances: one row per customer
    let get = money(r, C.get)?.value ?? 0;
    let give = money(r, C.give)?.value ?? 0;
    if (!get && !give) {
      const b = money(r, C.balance) ?? money(r, C.amount);
      if (b) {
        // "1,200 Cr" / negative = advance; "Dr" / positive = the customer owes.
        if (b.side === "cr" || (b.side === null && b.value < 0)) give = Math.abs(b.value);
        else get = Math.abs(b.value);
      }
    }
    const net = get - give;
    if (net > 0) push("credit", net, noteRaw ?? "Opening balance");
    else if (net < 0) push("payment", -net, noteRaw ?? "Advance (opening)");
    else push(null, 0, noteRaw);
  }
  if (out.length === 0) throw new ImportError("File mein koi customer nahi mila.");
  return { format, kind, rows: out, as_of: null, expected, warnings };
}

function hasDates(rows: Cell[][], headerRow: number, c: number): boolean {
  return rows.slice(headerRow + 1, headerRow + 6).some((r) => parseDate(r[c]) !== null);
}
