// A FAKE Vyapar/OkCredit-style "party balance" PDF (not Khatabook) for the generic PDF table reader.
import { chromium } from "playwright";
const rows = [["Asha Medical", "9811166601", "₹ 1,200.00", ""], ["Bunty Electricals Shop No 12", "9811166602", "", "₹ 450.00"], ["Chetan", "", "₹ 75.50", ""]];
const html = `<html><body style="font-family:Arial;padding:30px"><h2>Party Report</h2><p>Sample Business · fake data</p>
<table style="border-collapse:collapse;width:100%">
<tr>${["Party Name", "Phone No.", "Receivable Balance", "Payable Balance"].map((h, i) => `<th style="border:1px solid #999;padding:10px;text-align:${i > 1 ? "right" : "left"}">${h}</th>`).join("")}</tr>
${rows.map((r) => `<tr>${r.map((c, i) => `<td style="border:1px solid #999;padding:10px;${i === 0 ? "width:140px;" : ""}text-align:${i > 1 ? "right" : "left"}">${c}</td>`).join("")}</tr>`).join("")}
<tr><td style="padding:10px"><b>Total</b></td><td></td><td style="text-align:right;padding:10px"><b>₹ 1,275.50</b></td><td style="text-align:right;padding:10px"><b>₹ 450.00</b></td></tr>
</table></body></html>`;
const b = await chromium.launch(); const p = await b.newPage(); await p.setContent(html);
await p.pdf({ path: "server/importer/fixtures/party-report.pdf", format: "A4" }); await b.close(); console.log("pdf ok");
