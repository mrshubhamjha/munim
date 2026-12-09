import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { openDb } from "./db";
import { createApp } from "./app";
import { photoResult, type PhotoReader } from "./importer";

let server: Server | null = null;
afterEach(() => { server?.close(); server = null; });

async function start(photo: PhotoReader | null = null) {
  const { app } = createApp(openDb(":memory:"), { wisprKey: "", llmKey: "", llmModel: "x", perMinute: 2 }, null, { photo });
  server = app.listen(0);
  await new Promise((r) => server!.once("listening", r));
  const base = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  const post = async (url: string, body: unknown) => {
    const res = await fetch(base + url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const get = async (url: string) => (await fetch(base + url)).json();
  const text = async (url: string) => (await fetch(base + url)).text();
  return { base, post, get, text };
}

const b64 = (file: string) => fs.readFileSync(path.join(__dirname, "importer", "fixtures", file)).toString("base64");
const commitBody = (p: Record<string, unknown>) => ({ file_name: p.file_name, file_hash: p.file_hash, format: p.format, as_of: p.as_of, rows: p.rows });

describe("import API", () => {
  it("previews a Khatabook PDF, imports it, refuses it twice, and undoes it", async () => {
    const s = await start();
    const prev = await s.post("/api/import/preview", { file_name: "kb.pdf", data: b64("khatabook-sample.pdf") });
    expect(prev.status).toBe(200);
    expect(prev.body).toMatchObject({ format: "khatabook_pdf", customers: 16, check: true, totals: { credit: 117409.5, payment: 2650 }, already_imported: null });
    expect(prev.body.existing).toEqual([]);

    const before = (await s.get("/api/state")).totals;
    const done = await s.post("/api/import/commit", commitBody(prev.body));
    expect(done.status).toBe(200);
    expect(done.body.import).toMatchObject({ source: "Khatabook PDF", customers_created: 16, entries_created: 12 });
    expect(done.body.totals.customer_count).toBe(before.customer_count + 16);
    expect(done.body.totals.total_paise).toBe(before.total_paise + 11740950);

    // Opening balances are dated to the report, so they don't show up as "today".
    const summary = await s.get("/api/summary");
    expect(summary.summary.credit_count).toBe(0);
    const deepak = (await s.get("/api/customers")).find((c: { name: string }) => c.name === "Deepak");
    expect(deepak.balance_paise).toBe(10000000);

    const again = await s.post("/api/import/preview", { file_name: "kb.pdf", data: b64("khatabook-sample.pdf") });
    expect(again.body.already_imported).not.toBeNull();
    expect((await s.post("/api/import/commit", commitBody(prev.body))).status).toBe(409);

    const imports = await s.get("/api/imports");
    expect(imports).toHaveLength(1);
    expect((await s.post(`/api/imports/${imports[0].id}/undo`, {})).body.ok).toBe(true);
    const after = (await s.get("/api/state")).totals;
    expect(after).toEqual(before);
    // After undo the same file can be imported again.
    expect((await s.post("/api/import/commit", commitBody(prev.body))).status).toBe(200);
  });

  it("matches existing customers by phone instead of duplicating them", async () => {
    const s = await start();
    const csv = "Name,Phone,You'll Get\nRamesh Kumar,9800000001,500\nNew Person,9811100099,100\n";
    const prev = await s.post("/api/import/preview", { file_name: "x.csv", data: Buffer.from(csv).toString("base64") });
    expect(prev.body.existing).toEqual(["Ramesh Kumar"]);
    const done = await s.post("/api/import/commit", commitBody(prev.body));
    expect(done.body.import.customers_created).toBe(1);
    const ramesh = (await s.get("/api/customers")).find((c: { name: string }) => c.name === "Ramesh");
    expect(ramesh.balance_paise).toBe(34000 + 50000);
  });

  it("explains an unreadable file with a 422", async () => {
    const s = await start();
    const r = await s.post("/api/import/preview", { file_name: "x.csv", data: Buffer.from("hello,world\n1,2").toString("base64") });
    expect(r.status).toBe(422);
    expect(r.body.error).toMatch(/Columns/);
  });

  it("rejects bad commit rows", async () => {
    const s = await start();
    const r = await s.post("/api/import/commit", { file_name: "x", file_hash: "a".repeat(64), format: "csv", as_of: null, rows: [{ name: "", phone: "123", type: "credit", amount: -1, date: null, note: null }] });
    expect(r.status).toBe(400);
  });

  it("exports CSVs that import straight back", async () => {
    const s = await start();
    await s.post("/api/command", { text: "Ramesh ne 120 udhaar liya" });
    const customers = await s.text("/api/export/customers.csv");
    expect(customers.startsWith("Name,Phone,You'll Get,You'll Give,Language\r\n")).toBe(true);
    const raw = new Uint8Array(await (await fetch(s.base + "/api/export/customers.csv")).arrayBuffer());
    expect([...raw.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // UTF-8 BOM so Excel shows Hindi names
    expect(customers).toContain("Ramesh,9800000001,460.00,,hi");
    const entries = await s.text("/api/export/entries.csv");
    expect(entries).toContain(",Ramesh,9800000001,Udhaar,120.00,");

    // Re-import the customer export into a fresh shop: same balances.
    server!.close();
    const t = await start();
    await t.post("/api/reset", {});
    const prev = await t.post("/api/import/preview", { file_name: "munim-customers.csv", data: Buffer.from(customers).toString("base64") });
    expect(prev.body.kind).toBe("balances");
    expect(prev.body.totals.credit).toBe(1890);
    expect(prev.body.existing).toHaveLength(17); // same names/phones as the seed shop (5 + 12 regulars)
  });

  it("reads a khata photo through the photo reader, rate-limited", async () => {
    let calls = 0;
    const s = await start(async () => {
      calls++;
      return photoResult({ kind: "balances", readable: true, page_total: null, rows: [{ name: "Kamla", phone: null, type: "credit", amount: 210, date: null, note: null, unsure: false }] });
    });
    expect((await s.get("/api/state")).keys.photo).toBe(true);
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString("base64");
    const r = await s.post("/api/import/preview", { file_name: "khata-photo.jpg", data: jpeg });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ format: "photo", customers: 1, totals: { credit: 210, payment: 0 } });
    const done = await s.post("/api/import/commit", commitBody(r.body));
    expect(done.body.import.source).toBe("Khata photo");
    await s.post("/api/import/preview", { file_name: "a.jpg", data: jpeg });
    const limited = await s.post("/api/import/preview", { file_name: "b.jpg", data: jpeg });
    expect(limited.status).toBe(422);
    expect(limited.body.error).toMatch(/thodi der/);
    expect(calls).toBe(2);
  });

  it("without a key, a photo explains that it needs one", async () => {
    const s = await start();
    expect((await s.get("/api/state")).keys.photo).toBe(false);
    const r = await s.post("/api/import/preview", { file_name: "k.jpg", data: Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString("base64") });
    expect(r.status).toBe(422);
    expect(r.body.error).toMatch(/LLM_API_KEY/);
  });
});

describe("short pay links", async () => {
  const { PayLinks } = await import("./paylinks");
  it("a reminder carries /p/<code>, which redirects to the pay page for the exact amount", async () => {
    const links = new PayLinks(":memory:");
    const { app } = createApp(openDb(":memory:"), { wisprKey: "", llmKey: "", llmModel: "x" }, null, { payLinks: links });
    server = app.listen(0);
    await new Promise((r) => server!.once("listening", r));
    const base = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
    const s = await (await fetch(`${base}/api/command`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "Ramesh ko reminder bhejo" }) })).json();
    const short = String(s.message).match(/http:\/\/127\.0\.0\.1:\d+\/p\/([A-Za-z0-9]{6})\b/);
    expect(short).not.toBeNull();
    const res = await fetch(`${base}/p/${short![1]}`, { redirect: "manual" });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/#/pay?pa=sharmakirana@okaxis&am=340.00&pn=Sharma+Kirana+Store&tn=MUNIM-1");
    expect((await fetch(`${base}/p/nope00`, { redirect: "manual" })).status).toBe(404);
    // Same amount, same link: the code is reused.
    const again = await (await fetch(`${base}/api/command`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "Ramesh ko reminder bhejo" }) })).json();
    expect(String(again.message)).toContain(`/p/${short![1]}`);
  });
  it("only upi://pay links can be shortened", () => {
    const links = new PayLinks(":memory:");
    expect(() => links.shorten("https://evil.example")).toThrow();
    expect(links.resolve("../etc")).toBeNull();
  });
});
