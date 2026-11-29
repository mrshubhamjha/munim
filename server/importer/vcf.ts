import { ImportError, parsePhoneText, type ImportRow, type ParsedFile } from "./types";

export function looksLikeVcf(text: string): boolean {
  return /^\s*BEGIN:VCARD/im.test(text);
}

function decodeQuotedPrintable(s: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "=" && /^[0-9A-F]{2}$/i.test(s.slice(i + 1, i + 3))) { bytes.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; }
    else bytes.push(s.charCodeAt(i) & 0xff);
  }
  return new TextDecoder("utf-8").decode(new Uint8Array(bytes));
}

/**
 * Phone contacts exported as .vcf (Android Contacts → Export, iPhone share).
 * Adds customers with their mobile numbers; no balances.
 */
export function parseVcf(text: string): ParsedFile {
  // Unfold continued lines (RFC 6350) and quoted-printable soft breaks.
  const unfolded = text.replace(/\r\n/g, "\n").replace(/=\n/g, "").replace(/\n[ \t]/g, "");
  const cards = unfolded.split(/BEGIN:VCARD/i).slice(1);
  const rows: ImportRow[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  for (const card of cards) {
    let name = "";
    let phone: string | null = null;
    for (const line of card.split("\n")) {
      const i = line.indexOf(":");
      if (i < 0) continue;
      const head = line.slice(0, i).toUpperCase();
      let value = line.slice(i + 1).trim();
      if (head.includes("ENCODING=QUOTED-PRINTABLE")) value = decodeQuotedPrintable(value);
      if (head.startsWith("FN")) name = value.replace(/\\,/g, ",").replace(/\\;/g, ";");
      else if (head.startsWith("N") && !head.startsWith("NOTE") && !head.startsWith("NICKNAME") && !name) {
        const [last, first] = value.split(";");
        name = [first, last].filter(Boolean).join(" ");
      } else if (head.startsWith("TEL") && !phone) phone = parsePhoneText(value);
    }
    name = name.replace(/\s+/g, " ").trim().slice(0, 80);
    if (!name || !phone) { skipped++; continue; }
    if (seen.has(phone)) continue;
    seen.add(phone);
    rows.push({ name, phone, type: null, amount: 0, date: null, note: null });
  }
  if (rows.length === 0) throw new ImportError("Contacts mein koi naam + mobile number nahi mila.");
  const warnings = skipped ? [`${skipped} contacts bina mobile number ke chhod diye.`] : [];
  return { format: "vcf", kind: "balances", rows, as_of: null, expected: null, warnings };
}
