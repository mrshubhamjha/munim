// Builds a FAKE Khatabook-style "Customer List Report" PDF for tests.
// Same layout as the real export (header, two amount columns, wrapped names,
// repeated header on page 2, Grand Total); every name and number is made up.
import { chromium } from "playwright";
import path from "node:path";

const rows = [
  ["Gupta General Store", "9811100001", "0.00", ""],
  ["Meena Aunty", "9811100002", "1,250.00", ""],
  ["Suresh Tailor Shop Main Market", "9811100003", "", "500.00"],
  ["Farooq Bhai", "9811100004", "12,000.50", ""],
  ["Lata Ji", "", "300.00", ""],
  ["Raju Chaiwala", "9811100006", "0.00", ""],
  ["Anil Verma", "9811100007", "", "2,000.00"],
  ["Kavita Didi Building 4", "9811100008", "750.00", ""],
  ["Deepak", "9811100009", "1,00,000.00", ""],
  ["Sonu", "9811100010", "0.00", ""],
  ["Pooja Sharma", "9811100011", "450.00", ""],
  ["Vikram Singh", "9811100012", "", "150.00"],
  ["Neha", "9811100013", "99.00", ""],
  // page 2
  ["Imtiaz Khan", "9811100014", "2,500.00", ""],
  ["Room Rent", "9811100015", "0.00", ""],
  ["Bablu", "9811100016", "60.00", ""],
];
const get = rows.reduce((s, r) => s + (r[2] ? Number(r[2].replace(/,/g, "")) : 0), 0);
const give = rows.reduce((s, r) => s + (r[3] ? Number(r[3].replace(/,/g, "")) : 0), 0);
const fmt = (n) => n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const head = `<tr><th>Name</th><th>Details</th><th class=r>You'll Get</th><th class=r>You'll Give</th><th>Collection<br>Date</th></tr>`;
const tr = (r) => `<tr><td class=n>${r[0]}</td><td>${r[1]}</td><td class="r g">${r[2]}</td><td class="r v">${r[3]}</td><td></td></tr>`;
const band = `<div class=band><span>Test Shop Owner</span><b>Khatabook</b></div>`;
const html = `<html><head><style>
 body{font-family:Arial,sans-serif;margin:0;color:#222} .page{page-break-after:always;padding:0 40px 40px}
 .band{background:#1c3f87;color:#fff;padding:22px 40px;margin:0 -40px 30px;display:flex;justify-content:space-between}
 h1{text-align:center;font-size:22px;margin:10px 0 4px} .sub{text-align:center;margin-bottom:24px}
 .sum{display:flex;justify-content:space-around;border:1px solid #ddd;padding:18px;margin-bottom:20px}
 table{width:100%;border-collapse:collapse} th,td{border:1px solid #333;padding:14px 12px;font-size:14px;text-align:left}
 th{background:#f5f5f5} .r{text-align:right} .n{width:150px} .g{background:#fbeeee} .v{background:#e8f3ee}
 .tot td{font-weight:bold;background:#eee} .foot{color:#888;margin-top:14px}
</style></head><body>
<div class=page>${band}<h1>Customer List Report</h1><div class=sub>(As of Today - 27 April 2025)</div>
<div class=sum><div>You'll Get<br><b>₹${fmt(get)}</b></div><div>You'll Give<br><b>₹${fmt(give)}</b></div><div>Net Balance<br><b>₹${fmt(Math.abs(get - give))}</b> ${get >= give ? "Dr" : "Cr"}</div></div>
<div>No. of Customers: ${rows.length} (All)</div>
<table>${head}${rows.slice(0, 13).map(tr).join("")}</table><div class=foot>Page 1 of 2</div></div>
<div class=page>${band}<table>${head}${rows.slice(13).map(tr).join("")}
<tr class=tot><td colspan=2>Grand Total</td><td class=r>${fmt(get)}</td><td class=r>${fmt(give)}</td><td></td></tr></table>
<div class=foot>Report Generated : 5:21 AM | 28 Apr'25</div></div></body></html>`;

const b = await chromium.launch();
const p = await b.newPage();
await p.setContent(html);
const out = path.resolve("server/importer/fixtures/khatabook-sample.pdf");
await p.pdf({ path: out, format: "A4", printBackground: true });
await b.close();
console.log(out, { customers: rows.length, get, give });
