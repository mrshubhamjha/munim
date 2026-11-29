import { ImportError, parseDate, parseMoney, parsePhoneText, round2, type ImportRow, type ParsedFile } from "./types";

/** A piece of text on a PDF page, with its position (PDF points, y grows upwards). */
export interface TextItem {
  str: string;
  x: number;
  y: number;
  w: number;
}

export interface PdfPage {
  items: TextItem[];
}

/** Text with positions from every page of a PDF. */
export async function pdfPages(data: Uint8Array): Promise<PdfPage[]> {
  const { getDocumentProxy } = await import("unpdf");
  let pdf;
  try {
    pdf = await getDocumentProxy(data);
  } catch {
    throw new ImportError("PDF khul nahi paya (file kharab ya password wali hai).");
  }
  const pages: PdfPage[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const tc = await page.getTextContent();
    const items: TextItem[] = [];
    for (const it of tc.items as Array<{ str?: string; transform?: number[]; width?: number }>) {
      if (!it.str || !it.str.trim() || !it.transform) continue;
      items.push({ str: it.str.trim(), x: it.transform[4], y: it.transform[5], w: it.width ?? 0 });
    }
    pages.push({ items: mergeRuns(items) });
  }
  return pages;
}

/**
 * Some PDF writers emit a cell's words as separate pieces ("You'll" + "Get").
 * Join pieces on the same line that nearly touch; table columns stay apart.
 */
export function mergeRuns(items: TextItem[]): TextItem[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const out: TextItem[] = [];
  for (const it of sorted) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.y - it.y) < 2 && it.x - (last.x + last.w) < 6 && it.x >= last.x) {
      const gap = it.x - (last.x + last.w);
      last.str = `${last.str}${gap > 1 ? " " : ""}${it.str}`;
      last.w = it.x + it.w - last.x;
    } else out.push({ ...it });
  }
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, " ").trim();
const isGet = (s: string) => /^you'?ll get$|^you will get$/.test(norm(s));
const isGive = (s: string) => /^you'?ll give$|^you will give$/.test(norm(s));

/** Does this PDF look like a Khatabook "Customer List Report"? */
export function looksLikeKhatabook(pages: PdfPage[]): boolean {
  const text = pages.flatMap((p) => p.items.map((i) => norm(i.str))).join(" | ");
  return text.includes("customer list report") || (text.includes("khatabook") && text.includes("you'll get"));
}

/**
 * Khatabook "Customer List Report" PDF → one row per customer.
 * Columns: Name | Details (phone) | You'll Get | You'll Give | Collection Date.
 * "You'll Get" = the customer owes the shop (udhaar); "You'll Give" = the shop
 * owes the customer (advance). Names can wrap onto two lines, the header
 * repeats on every page, and a "Grand Total" row ends the table.
 */
export function parseKhatabookPages(pages: PdfPage[]): ParsedFile {
  const rows: ImportRow[] = [];
  const warnings: string[] = [];
  let expected: ParsedFile["expected"] = null;
  let asOf: string | null = null;

  for (const page of pages) {
    for (const it of page.items) {
      const m = /as of(?: today)?\s*-?\s*(.+?)\)?$/i.exec(it.str);
      if (m && !asOf) asOf = parseDate(m[1].trim());
    }
    // Table header on this page: the "Name" cell level with "You'll Get"/"You'll Give".
    const getH = page.items.find((i) => isGet(i.str) && page.items.some((n) => norm(n.str) === "name" && Math.abs(n.y - i.y) < 12));
    if (!getH) continue;
    const giveH = page.items.find((i) => isGive(i.str) && Math.abs(i.y - getH.y) < 12);
    const nameH = page.items.find((i) => norm(i.str) === "name" && Math.abs(i.y - getH.y) < 12)!;
    const detailsH = page.items.find((i) => norm(i.str) === "details" && Math.abs(i.y - getH.y) < 12);
    const dateH = page.items.find((i) => norm(i.str).startsWith("collection") && Math.abs(i.y - getH.y) < 16);
    if (!giveH) { warnings.push("You'll Give column nahi mila"); continue; }

    const getRight = getH.x + getH.w;
    const giveRight = giveH.x + giveH.w;
    const detailsX = detailsH ? detailsH.x : nameH.x + 100;
    const amountsLeft = Math.min(getH.x, giveH.x) - 30;
    const dateX = dateH ? dateH.x : giveRight + 10;
    const headerY = getH.y - 14; // body rows are below the header (y grows upwards)

    // Grand Total line ends the table.
    const totalItem = page.items.find((i) => /^grand total$/i.test(norm(i.str)));
    const bottomY = totalItem ? totalItem.y + 4 : -Infinity;

    type Anchor = { y: number; phone: string | null; details: string[]; get: number | null; give: number | null; date: string | null; names: { y: number; s: string }[] };
    const anchors: Anchor[] = [];
    const nameBits: TextItem[] = [];
    const lineAt = (y: number) => {
      let a = anchors.find((a) => Math.abs(a.y - y) < 4);
      if (!a) { a = { y, phone: null, details: [], get: null, give: null, date: null, names: [] }; anchors.push(a); }
      return a;
    };

    for (const it of page.items) {
      if (it.y > headerY || it.y < bottomY) continue;
      const money = parseMoney(it.str);
      if (money && it.x + it.w > amountsLeft && it.x < dateX - 5) {
        const right = it.x + it.w;
        const a = lineAt(it.y);
        if (Math.abs(right - getRight) <= Math.abs(right - giveRight)) a.get = money.value;
        else a.give = money.value;
      } else if (it.x >= dateX - 5) {
        const d = parseDate(it.str);
        if (d) lineAt(it.y).date = d;
      } else if (it.x >= detailsX - 5) {
        const a = lineAt(it.y);
        a.details.push(it.str);
        a.phone = a.phone ?? parsePhoneText(it.str);
      } else if (!/^page \d+ of \d+$|^report generated/i.test(it.str)) {
        nameBits.push(it);
      }
    }

    // A row's anchor line has an amount (every Khatabook row shows one, even 0.00).
    const real = anchors.filter((a) => a.get !== null || a.give !== null || a.phone);
    for (const bit of nameBits) {
      let best: Anchor | null = null;
      for (const a of real) if (!best || Math.abs(a.y - bit.y) < Math.abs(best.y - bit.y)) best = a;
      if (best && Math.abs(best.y - bit.y) < 30) best.names.push({ y: bit.y, s: bit.str });
    }
    for (const a of real.sort((p, q) => q.y - p.y)) {
      const name = a.names.sort((p, q) => q.y - p.y).map((n) => n.s).join(" ").replace(/\s+/g, " ").trim();
      if (!name) { warnings.push(`Ek line ka naam nahi mila (${a.details.join(" ") || a.get || a.give})`); continue; }
      const get = round2(Math.max(0, a.get ?? 0));
      const give = round2(Math.max(0, a.give ?? 0));
      const note = a.details.length && !a.phone ? a.details.join(" ") : null;
      if (get > 0) rows.push({ name, phone: a.phone, type: "credit", amount: get, date: null, note: note ?? "Khatabook se opening balance" });
      else if (give > 0) rows.push({ name, phone: a.phone, type: "payment", amount: give, date: null, note: note ?? "Khatabook se advance" });
      else rows.push({ name, phone: a.phone, type: null, amount: 0, date: null, note });
    }

    if (totalItem) {
      const nums = page.items.filter((i) => Math.abs(i.y - totalItem.y) < 4).map((i) => ({ i, m: parseMoney(i.str) })).filter((x) => x.m);
      let g = 0, v = 0;
      for (const { i, m } of nums) {
        const right = i.x + i.w;
        if (Math.abs(right - getRight) <= Math.abs(right - giveRight)) g = m!.value; else v = m!.value;
      }
      expected = { credit: g, payment: v };
    }
  }

  if (rows.length === 0) throw new ImportError("Is PDF mein Khatabook customer table nahi mili.");
  return { format: "khatabook_pdf", kind: "balances", rows, as_of: asOf, expected, warnings };
}
