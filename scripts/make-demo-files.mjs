// Builds FAKE demo files for the Import screen (all names and numbers made up):
//   demo-files/khatabook-customer-list.pdf  — Khatabook "Customer List Report" layout
//   demo-files/okcredit-balances.xlsx       — app-style balance export with Dr/Cr
//   demo-files/udhaar-entries.xlsx          — a shop's own sheet of dated entries
import { chromium } from "playwright";
import XLSX from "xlsx";
import * as fs from "node:fs";
XLSX.set_fs(fs);
import path from "node:path";

const OUT = path.resolve("demo-files");
const fmt = (n) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ---- Khatabook-style PDF (one customer, Ramesh, matches the demo shop: shows the merge) ----
const kb = [
  ["Ramesh", "9800000001", 250, 0],
  ["Mahesh Gupta", "9811200101", 1850, 0],
  ["Anita Bhabhi", "9811200102", 640, 0],
  ["Salim Chacha", "9811200103", 0, 300],
  ["Kiran Tailor Shop Station Road", "9811200104", 2200, 0],
  ["Bittu", "", 120, 0],
  ["Geeta Aunty", "9811200106", 0, 0],
  ["Pappu Dhaba", "9811200107", 4500.5, 0],
  ["Rohit Singh", "9811200108", 75, 0],
  ["Neelam", "9811200109", 0, 150],
  ["Om Medical", "9811200110", 960, 0],
  ["Lalit Sharma", "9811200111", 330, 0],
];
const get = kb.reduce((s, r) => s + r[2], 0), give = kb.reduce((s, r) => s + r[3], 0);
const cell = (v, zeroShown) => (v ? fmt(v) : zeroShown ? "0.00" : "");
const row = (r) => `<tr><td class=n>${r[0]}</td><td>${r[1]}</td><td class="r g">${cell(r[2], !r[3])}</td><td class="r v">${cell(r[3], false)}</td><td></td></tr>`;
const head = `<tr><th>Name</th><th>Details</th><th class=r>You'll Get</th><th class=r>You'll Give</th><th>Collection<br>Date</th></tr>`;
const band = `<div class=band><span>Sharma Kirana Store</span><b>Khatabook</b></div>`;
const html = `<html><head><style>
 body{font-family:Arial,sans-serif;margin:0;color:#222} .page{page-break-after:always;padding:0 40px 40px}
 .band{background:#1c3f87;color:#fff;padding:22px 40px;margin:0 -40px 30px;display:flex;justify-content:space-between;font-size:18px}
 h1{text-align:center;font-size:24px;margin:10px 0 4px} .sub{text-align:center;margin-bottom:24px}
 .sum{display:flex;justify-content:space-around;border:1px solid #ddd;border-radius:6px;padding:18px;margin-bottom:20px}
 .sum b{font-size:20px} .net{color:#1e8449}
 table{width:100%;border-collapse:collapse} th,td{border:1px solid #333;padding:14px 12px;font-size:15px;text-align:left}
 th{background:#f5f5f5} .r{text-align:right} .n{width:170px} .g{background:#fbeeee} .v{background:#e8f3ee}
 .tot td{font-weight:bold;background:#eee} .foot{color:#888;margin-top:14px}
</style></head><body>
<div class=page>${band}<h1>Customer List Report</h1><div class=sub>(As of Today - 29 November 2026)</div>
<div class=sum><div>You'll Get<br><b>₹${fmt(get)}</b></div><div>You'll Give<br><b>₹${fmt(give)}</b></div><div>Net Balance<br><b class=net>₹${fmt(Math.abs(get - give))}</b> ${get >= give ? "Dr" : "Cr"}</div></div>
<div>No. of Customers: ${kb.length} (All)</div>
<table>${head}${kb.slice(0, 9).map(row).join("")}</table><div class=foot>Page 1 of 2</div></div>
<div class=page>${band}<table>${head}${kb.slice(9).map(row).join("")}
<tr class=tot><td colspan=2>Grand Total</td><td class=r>${fmt(get)}</td><td class=r>${fmt(give)}</td><td></td></tr></table>
<div class=foot>Report Generated : 9:15 PM | 29 Nov'26 · Sample file for the Munim demo · fake data</div></div></body></html>`;
const b = await chromium.launch();
const p = await b.newPage();
await p.setContent(html);
await p.pdf({ path: path.join(OUT, "khatabook-customer-list.pdf"), format: "A4", printBackground: true });
await b.close();

// ---- OkCredit / Vyapar-style balance export (Excel) ----
const bal = XLSX.utils.aoa_to_sheet([
  ["Customer Balance Report — Verma General Store"], [],
  ["Party Name", "Mobile No", "Closing Balance"],
  ["Sunil Traders", "+91 98112 30001", "3,400.00 Dr"],
  ["Rekha Ji", "98112 30002", "560.00 Dr"],
  ["Arjun", "9811230003", "200.00 Cr"],
  ["Hotel Shanti", "9811230004", "12,750.00 Dr"],
  ["Priya Beauty Parlour", "", "890.00 Dr"],
  ["Total", "", "17,400.00"],
]);
bal["!cols"] = [{ wch: 26 }, { wch: 18 }, { wch: 18 }];
const wb1 = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb1, bal, "Balances");
XLSX.writeFile(wb1, path.join(OUT, "okcredit-balances.xlsx"));

// ---- A shop's own Excel of dated entries ----
const tx = XLSX.utils.aoa_to_sheet([
  ["Date", "Customer", "Phone", "You Gave", "You Got", "Remarks"],
  ["01/11/2026", "Deepak Yadav", "9811240001", 450, "", "aata, daal"],
  ["03/11/2026", "Deepak Yadav", "9811240001", "", 300, "UPI"],
  ["05/11/2026", "Sapna", "9811240002", 120, "", "doodh"],
  ["08/11/2026", "Sapna", "9811240002", 80, "", "bread, anda"],
  ["12/11/2026", "Mohd. Arif", "9811240003", 1500, "", "monthly ration"],
  ["20/11/2026", "Mohd. Arif", "9811240003", "", 1000, "cash"],
  ["25/11/2026", "Rinku", "", 60, "", "Maggi"],
]);
tx["!cols"] = [{ wch: 12 }, { wch: 16 }, { wch: 14 }, { wch: 10 }, { wch: 10 }, { wch: 18 }];
const wb2 = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb2, tx, "Udhaar");
XLSX.writeFile(wb2, path.join(OUT, "udhaar-entries.xlsx"));
console.log("demo files written to", OUT);
