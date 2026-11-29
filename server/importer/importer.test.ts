import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parseImportFile, parseCsv, parseMoney, parseDate, parsePhoneText, mergeRuns, ImportError } from "./index";

const fx = (f: string) => new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures", f)));
const enc = (s: string) => new TextEncoder().encode(s);

describe("Khatabook Customer List Report (PDF)", () => {
  it("reads every customer across both pages, with wrapped names and both columns", async () => {
    const r = await parseImportFile("khatabook.pdf", fx("khatabook-sample.pdf"));
    expect(r.format).toBe("khatabook_pdf");
    expect(r.kind).toBe("balances");
    expect(r.rows).toHaveLength(16);
    expect(r.as_of).toBe("2025-04-27");
    expect(r.expected).toEqual({ credit: 117409.5, payment: 2650 });
    expect(r.rows.find((x) => x.name === "Suresh Tailor Shop Main Market")).toMatchObject({ phone: "9811100003", type: "payment", amount: 500 });
    expect(r.rows.find((x) => x.name === "Deepak")).toMatchObject({ type: "credit", amount: 100000 });
    expect(r.rows.find((x) => x.name === "Farooq Bhai")).toMatchObject({ type: "credit", amount: 12000.5 });
    expect(r.rows.find((x) => x.name === "Lata Ji")).toMatchObject({ phone: null, type: "credit", amount: 300 });
    expect(r.rows.find((x) => x.name === "Gupta General Store")).toMatchObject({ type: null, amount: 0 });
    expect(r.rows.at(-1)).toMatchObject({ name: "Bablu", amount: 60 }); // page 2, before Grand Total
    const credit = r.rows.filter((x) => x.type === "credit").reduce((s, x) => s + x.amount, 0);
    expect(Math.round(credit * 100) / 100).toBe(117409.5);
  });

  it("rejects a PDF that isn't a Khatabook report", async () => {
    // A minimal valid one-page PDF with unrelated text.
    const pdf = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj 4 0 obj<</Length 44>>stream\nBT /F1 12 Tf 20 100 Td (Hello invoice) Tj ET\nendstream endobj 5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF";
    await expect(parseImportFile("x.pdf", enc(pdf))).rejects.toThrow(/Khatabook/);
  });

  it("joins words a PDF writer split into pieces", () => {
    const m = mergeRuns([{ str: "You'll", x: 300, y: 600, w: 30 }, { str: "Get", x: 333, y: 600, w: 18 }, { str: "9811100001", x: 171, y: 560, w: 60 }, { str: "0.00", x: 340, y: 560, w: 20 }]);
    expect(m.map((i) => i.str)).toEqual(["You'll Get", "9811100001", "0.00"]);
  });
});

describe("Excel (.xlsx)", () => {
  it("balances sheet with a title row, Dr/Cr and +91 numbers", async () => {
    const r = await parseImportFile("b.xlsx", fx("balances-sample.xlsx"));
    expect(r.format).toBe("xlsx");
    expect(r.kind).toBe("balances");
    expect(r.rows).toEqual([
      { name: "Asha Stores", phone: "9811122201", type: "credit", amount: 1450, date: null, note: "Opening balance" },
      { name: "Bhola Ram", phone: "9811122202", type: "payment", amount: 300, date: null, note: "Advance (opening)" },
      { name: "Chhotu", phone: null, type: null, amount: 0, date: null, note: null },
      { name: "Dilip Kumar", phone: "9811122204", type: "credit", amount: 2750, date: null, note: "Opening balance" },
    ]);
  });

  it("transactions sheet with You Gave / You Got and real dates", async () => {
    const r = await parseImportFile("t.xlsx", fx("transactions-sample.xlsx"));
    expect(r.kind).toBe("transactions");
    expect(r.rows).toEqual([
      { name: "Asha Stores", phone: "9811122201", type: "credit", amount: 500, date: "2025-04-01", note: "atta" },
      { name: "Asha Stores", phone: "9811122201", type: "payment", amount: 200, date: "2025-04-03", note: "UPI" },
      { name: "Bhola Ram", phone: "9811122202", type: "credit", amount: 120, date: "2025-04-05", note: null },
    ]);
  });
});

describe("CSV", () => {
  it("Khatabook-style columns", async () => {
    const r = await parseImportFile("k.csv", enc("Name,Details,You'll Get,You'll Give\nRamu,9811100001,\"1,200.00\",\nShyam,9811100002,,50\nGrand Total,,\"1,200.00\",50\n"));
    expect(r.rows.map((x) => [x.name, x.type, x.amount])).toEqual([["Ramu", "credit", 1200], ["Shyam", "payment", 50]]);
    expect(r.expected).toEqual({ credit: 1200, payment: 50 });
  });

  it("Tally-style ledger with Debit / Credit columns, semicolon separated", async () => {
    const r = await parseImportFile("t.csv", enc("Particulars;Debit;Credit\nRamu Traders;5000;\nShyam & Sons;;250\n"));
    expect(r.rows.map((x) => [x.name, x.type, x.amount])).toEqual([["Ramu Traders", "credit", 5000], ["Shyam & Sons", "payment", 250]]);
  });

  it("transactions with Amount + Type (Munim's own export) import back", async () => {
    const csv = "﻿Date,Name,Phone,Type,Amount,Note,Source,Transcript\r\n2025-04-01,Ramesh,9800000001,Udhaar,120.00,saaman,voice,Ramesh ne 120 liya\r\n2025-04-02,Ramesh,9800000001,Jama,100.00,,upi_sms,\r\n";
    const r = await parseImportFile("munim-entries.csv", enc(csv));
    expect(r.kind).toBe("transactions");
    expect(r.rows.map((x) => [x.type, x.amount, x.date])).toEqual([["credit", 120, "2025-04-01"], ["payment", 100, "2025-04-02"]]);
  });

  it("Hindi headers and a signed balance", async () => {
    const r = await parseImportFile("h.csv", enc("naam,mobile,balance\nगीता,9811100009,-75\nरवि,,300\n"));
    expect(r.rows.map((x) => [x.name, x.type, x.amount])).toEqual([["गीता", "payment", 75], ["रवि", "credit", 300]]);
  });

  it("explains a file it can't map", async () => {
    await expect(parseImportFile("x.csv", enc("foo,bar\n1,2\n"))).rejects.toBeInstanceOf(ImportError);
    await expect(parseImportFile("x.xls", enc("\xD0\xCF\x11\xE0 old excel"))).rejects.toThrow(/xlsx/);
  });

  it("parses quoted cells with commas and newlines", () => {
    expect(parseCsv('a,b\n"x, y","line1\nline2"\n')).toEqual([["a", "b"], ["x, y", "line1\nline2"]]);
  });
});

describe("value parsing", () => {
  it("money", () => {
    expect(parseMoney("₹1,00,000.00")).toEqual({ value: 100000, side: null });
    expect(parseMoney("1,450.00 Dr")).toEqual({ value: 1450, side: "dr" });
    expect(parseMoney("Rs. 300 Cr")).toEqual({ value: 300, side: "cr" });
    expect(parseMoney("(250)")).toEqual({ value: -250, side: null });
    expect(parseMoney("abc")).toBeNull();
    expect(parseMoney("")).toBeNull();
  });
  it("dates, day first", () => {
    expect(parseDate("05/04/2025")).toBe("2025-04-05");
    expect(parseDate("27 April 2025")).toBe("2025-04-27");
    expect(parseDate("28 Apr'25")).toBe("2025-04-28");
    expect(parseDate("2025-04-27")).toBe("2025-04-27");
    expect(parseDate(45774)).toBe("2025-04-27"); // Excel serial
    expect(parseDate("someday")).toBeNull();
  });
  it("phones", () => {
    expect(parsePhoneText("+91 98111 22201")).toBe("9811122201");
    expect(parsePhoneText("1234567890")).toBeNull();
    expect(parsePhoneText("")).toBeNull();
  });
});
