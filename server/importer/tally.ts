import { ImportError, parsePhoneText, round2, type ImportRow, type ParsedFile } from "./types";

/** Tally XML is often UTF-16 (with a BOM); decode whatever we got. */
export function decodeText(data: Uint8Array): string {
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder("utf-16le").decode(data);
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder("utf-16be").decode(data);
  // UTF-16 without a BOM: every other byte is 0 for ASCII text.
  if (data.length > 8 && data[1] === 0 && data[3] === 0 && data[0] === 0x3c) return new TextDecoder("utf-16le").decode(data);
  return new TextDecoder("utf-8").decode(data).replace(/^﻿/, "");
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function unescapeXml(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => (Number(d) < 32 ? " " : String.fromCodePoint(Number(d))))
    .replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => ENT[e]);
}
const tag = (block: string, name: string): string | null => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i").exec(block);
  return m ? unescapeXml(m[1]).trim() : null;
};

export function looksLikeTallyXml(text: string): boolean {
  return /<ENVELOPE[\s>]/i.test(text) && /<LEDGER[\s>]/i.test(text);
}

/**
 * Tally (ERP 9 / Prime) masters export: Gateway → Export → Masters (XML).
 * Each <LEDGER> under "Sundry Debtors" is a customer. Tally writes debit
 * amounts as negative numbers, so a negative closing balance means the
 * customer owes the shop (udhaar) and a positive one is an advance.
 */
export function parseTallyXml(text: string): ParsedFile {
  const ledgers = [...text.matchAll(/<LEDGER\b([^>]*)>([\s\S]*?)<\/LEDGER>/gi)];
  if (ledgers.length === 0) throw new ImportError("Tally XML mein koi ledger nahi mila.");
  const parsed = ledgers.map(([, attrs, body]) => {
    const name = unescapeXml(/NAME="([^"]*)"/i.exec(attrs)?.[1] ?? "") || tag(body, "NAME") || "";
    const parent = tag(body, "PARENT") ?? "";
    const bal = tag(body, "CLOSINGBALANCE") ?? tag(body, "OPENINGBALANCE") ?? "0";
    const phone = parsePhoneText(tag(body, "LEDGERMOBILE") ?? tag(body, "LEDGERPHONE") ?? tag(body, "MOBILENUMBER") ?? "");
    const value = Number(bal.replace(/[^\d.-]/g, "")) || 0;
    return { name: name.trim(), parent, value, phone };
  });
  // Customers live under Sundry Debtors; fall back to any customer/debtor group.
  let customers = parsed.filter((l) => /sundry debtors/i.test(l.parent));
  if (customers.length === 0) customers = parsed.filter((l) => /debtor|customer/i.test(l.parent));
  if (customers.length === 0) throw new ImportError("Tally XML mein 'Sundry Debtors' ka koi ledger nahi mila. Masters export mein customers wala group chuniye.");

  const rows: ImportRow[] = customers.filter((l) => l.name).map((l) => {
    const amt = round2(Math.abs(l.value));
    if (l.value < 0) return { name: l.name, phone: l.phone, type: "credit", amount: amt, date: null, note: "Tally se opening balance" };
    if (l.value > 0) return { name: l.name, phone: l.phone, type: "payment", amount: amt, date: null, note: "Tally se advance" };
    return { name: l.name, phone: l.phone, type: null, amount: 0, date: null, note: null };
  });
  return { format: "tally_xml", kind: "balances", rows, as_of: null, expected: null, warnings: [] };
}
