import crypto from "node:crypto";
import { looksLikeKhatabook, parseKhatabookPages, pdfPages } from "./khatabook";
import { parsePdfTable } from "./pdftable";
import { parseCsv, parseTable } from "./table";
import { decodeText, looksLikeTallyXml, parseTallyXml } from "./tally";
import { looksLikeVcf, parseVcf } from "./vcf";
import type { PhotoMediaType, PhotoReader } from "./photo";
import { ImportError, type ParsedFile } from "./types";

export * from "./types";
export { parseCsv, parseTable, detectMapping } from "./table";
export { parseKhatabookPages, pdfPages, looksLikeKhatabook, mergeRuns } from "./khatabook";
export { parsePdfTable } from "./pdftable";
export { parseTallyXml, decodeText } from "./tally";
export { parseVcf } from "./vcf";
export { createPhotoReader, createGeminiPhotoReader, photoResult, type PhotoReader } from "./photo";

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

export function fileHash(data: Uint8Array): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

function imageType(d: Uint8Array): PhotoMediaType | null {
  if (d[0] === 0xff && d[1] === 0xd8) return "image/jpeg";
  if (d[0] === 0x89 && d[1] === 0x50 && d[2] === 0x4e && d[3] === 0x47) return "image/png";
  if (d[0] === 0x47 && d[1] === 0x49 && d[2] === 0x46) return "image/gif";
  if (Buffer.from(d.subarray(0, 4)).toString("latin1") === "RIFF" && Buffer.from(d.subarray(8, 12)).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

async function readSheet(data: Uint8Array, format: "xlsx" | "xls"): Promise<ParsedFile> {
  const XLSX = await import("xlsx");
  let rows: unknown[][];
  try {
    const wb = XLSX.read(data, { type: "array", cellDates: true, dense: true });
    // The first sheet that has a recognisable table.
    let lastErr: unknown = null;
    for (const name of wb.SheetNames) {
      rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: null, blankrows: false });
      try { return parseTable(rows as never, format); } catch (e) { lastErr = e; }
    }
    throw lastErr ?? new ImportError("Sheet khali hai.");
  } catch (e) {
    if (e instanceof ImportError) throw e;
    throw new ImportError("Excel file khul nahi payi. File dobara export karke bhejein.");
  }
}

/**
 * Read an exported ledger, whatever it is: Khatabook's Customer List Report or
 * another app's PDF table, Excel (.xlsx / .xls), CSV, Tally XML, phone
 * contacts (.vcf), or a photo of a paper khata (needs a photo reader).
 */
export async function parseImportFile(fileName: string, data: Uint8Array, photo: PhotoReader | null = null): Promise<ParsedFile> {
  if (data.length === 0) throw new ImportError("File khali hai.");
  if (data.length > MAX_IMPORT_BYTES) throw new ImportError("File 5 MB se badi hai.");
  const head = Buffer.from(data.subarray(0, 8)).toString("latin1");

  if (head.startsWith("%PDF")) {
    const pages = await pdfPages(data);
    if (looksLikeKhatabook(pages)) return parseKhatabookPages(pages);
    return parsePdfTable(pages);
  }
  const img = imageType(data);
  if (img) {
    if (!photo) throw new ImportError("Khata ki photo padhne ke liye GEMINI_API_KEY ya LLM_API_KEY chahiye. Abhi PDF, Excel ya CSV bhejein.");
    return photo(Buffer.from(data).toString("base64"), img);
  }
  if (/\.(heic|heif)$/i.test(fileName)) throw new ImportError("HEIC photo hai. Camera setting 'Most Compatible' (JPEG) karke photo lein.");
  if (head.startsWith("PK")) return readSheet(data, "xlsx");
  if (head.startsWith("\xD0\xCF\x11\xE0")) return readSheet(data, "xls");

  const text = decodeText(data);
  if (looksLikeTallyXml(text)) return parseTallyXml(text);
  if (looksLikeVcf(text)) return parseVcf(text);
  if (text.includes("\u0000")) throw new ImportError("Yeh file padhi nahi ja sakti. PDF, Excel, CSV, Tally XML, contacts (.vcf) ya photo bhejein.");
  return parseTable(parseCsv(text), "csv");
}
