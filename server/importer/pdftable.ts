import type { PdfPage, TextItem } from "./khatabook";
import { parseTable, roleOf } from "./table";
import { ImportError, parseMoney, type ParsedFile } from "./types";

const AMOUNT_ROLES = new Set(["get", "give", "balance", "amount", "gave", "got"]);

/**
 * Any PDF report with a table (OkCredit, Vyapar, a bank-style ledger…):
 * find the header line (Name + an amount column), cut every following line
 * into those columns by x position, and hand the grid to the spreadsheet
 * reader. Name cells that wrap onto their own line are joined to the nearest row.
 */
export function parsePdfTable(pages: PdfPage[]): ParsedFile {
  const grid: (string | null)[][] = [];
  let header: { cols: { x: number; right: number; role: string | null; label: string }[] } | null = null;

  for (const page of pages) {
    const lines = toLines(page.items);
    let start = 0;
    // Header: first line on the page with a name column and an amount column (re-found on each page).
    for (let i = 0; i < lines.length; i++) {
      const roles = lines[i].map((it) => roleOf(it.str));
      if (roles.includes("name") && roles.some((r) => r && AMOUNT_ROLES.has(r))) {
        header = { cols: lines[i].map((it, k) => ({ x: it.x, right: it.x + it.w, role: roles[k], label: it.str })) };
        if (grid.length === 0) grid.push(header.cols.map((c) => c.label));
        start = i + 1;
        break;
      }
    }
    if (!header) continue;
    const cols = header.cols;
    const rowsHere: { y: number; cells: (string | null)[]; hasData: boolean }[] = [];
    for (const line of lines.slice(start)) {
      const cells: (string | null)[] = cols.map(() => null);
      for (const it of line) {
        const isMoney = !!parseMoney(it.str);
        // Amounts are right-aligned: match by right edge; text by left edge.
        let best = 0, bestD = Infinity;
        cols.forEach((c, k) => {
          const d = isMoney && c.role && AMOUNT_ROLES.has(c.role) ? Math.abs(it.x + it.w - c.right) : Math.abs(it.x - c.x);
          if (d < bestD) { bestD = d; best = k; }
        });
        cells[best] = cells[best] ? `${cells[best]} ${it.str}` : it.str;
      }
      const nameCol = cols.findIndex((c) => c.role === "name");
      const onlyName = cells.every((c, k) => (k === nameCol ? !!c : !c));
      rowsHere.push({ y: line[0].y, cells, hasData: !onlyName });
    }
    // Join wrapped name lines into the nearest data row.
    const nameCol = cols.findIndex((c) => c.role === "name");
    const data = rowsHere.filter((r) => r.hasData);
    for (const r of rowsHere.filter((r) => !r.hasData)) {
      let near = data[0];
      for (const d of data) if (Math.abs(d.y - r.y) < Math.abs(near.y - r.y)) near = d;
      if (near && Math.abs(near.y - r.y) < 30) near.cells[nameCol] = r.y > near.y ? `${r.cells[nameCol]} ${near.cells[nameCol] ?? ""}`.trim() : `${near.cells[nameCol] ?? ""} ${r.cells[nameCol]}`.trim();
    }
    for (const d of data) grid.push(d.cells);
  }
  if (!header || grid.length < 2) throw new ImportError("Is PDF mein Name aur Amount wali table nahi mili.");
  return { ...parseTable(grid, "pdf"), warnings: ["PDF table se padha gaya: neeche list zaroor check karein."] };
}

/** Group items into lines (same y), left to right. */
function toLines(items: TextItem[]): TextItem[][] {
  const lines: TextItem[][] = [];
  for (const it of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const line = lines.find((l) => Math.abs(l[0].y - it.y) < 3);
    if (line) line.push(it); else lines.push([it]);
  }
  return lines.map((l) => l.sort((a, b) => a.x - b.x));
}
