import crypto from "node:crypto";
import { looksLikeKhatabook, parseKhatabookPages, pdfPages } from "./khatabook";
import { parseCsv, parseTable } from "./table";
import { ImportError, type ParsedFile } from "./types";

export * from "./types";
export { parseCsv, parseTable, detectMapping } from "./table";
export { parseKhatabookPages, pdfPages, looksLikeKhatabook, mergeRuns } from "./khatabook";

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

export function fileHash(data: Uint8Array): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

/**
 * Read an exported ledger: Khatabook's Customer List Report (PDF), or any CSV /
 * Excel sheet (Khatabook, OkCredit, Vyapar, Tally ASCII/Excel, Munim's own export).
 */
export async function parseImportFile(fileName: string, data: Uint8Array): Promise<ParsedFile> {
  if (data.length === 0) throw new ImportError("File khali hai.");
  if (data.length > MAX_IMPORT_BYTES) throw new ImportError("File 5 MB se badi hai.");
  const head = Buffer.from(data.subarray(0, 5)).toString("latin1");

  if (head.startsWith("%PDF")) {
    const pages = await pdfPages(data);
    if (!looksLikeKhatabook(pages)) throw new ImportError("Yeh PDF Khatabook ki Customer List Report nahi lagti. Abhi PDF mein sirf Khatabook report chalti hai; baaki apps ke liye Excel/CSV export use karein.");
    return parseKhatabookPages(pages);
  }
  if (head.startsWith("PK")) {
    const { default: readXlsxFile } = await import("read-excel-file/node");
    let rows;
    try {
      rows = await readXlsxFile(Buffer.from(data));
    } catch {
      throw new ImportError("Excel file khul nahi payi. .xlsx file use karein (purani .xls ho to Excel mein 'Save as .xlsx' karein).");
    }
    return parseTable(rows as never, "xlsx");
  }
  if (/\.xls$/i.test(fileName) || head.startsWith("\xD0\xCF\x11\xE0")) {
    throw new ImportError("Purani .xls file hai. Excel mein khol kar 'Save as .xlsx' ya CSV karein.");
  }
  const text = new TextDecoder("utf-8").decode(data);
  if (text.includes("\u0000")) throw new ImportError("Yeh file padhi nahi ja sakti. PDF, Excel (.xlsx) ya CSV bhejein.");
  return parseTable(parseCsv(text), "csv");
}
