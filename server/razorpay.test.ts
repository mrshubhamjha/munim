import { describe, it, expect, afterEach } from "vitest";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "./app";
import { openDb } from "./db";
import { Razorpay, verifyWebhook, rzpFromEnv } from "./razorpay";

const SECRET = "whsec_test_value_123";
const sign = (body: string, secret = SECRET) => crypto.createHmac("sha256", secret).update(body).digest("hex");

/** A fake Razorpay API: payment links that the test can mark paid. */
function fakeRzp() {
  const links = new Map<string, { status: string; amount: number; payments: { payment_id: string; status: string }[] }>();
  let n = 0;
  const seen: { method: string; url: string; auth: string; body: unknown }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    const u = String(url).replace("https://api.razorpay.com/v1", "");
    seen.push({ method: init.method!, url: u, auth: (init.headers as Record<string, string>).Authorization, body: init.body ? JSON.parse(String(init.body)) : null });
    if (init.method === "POST" && u === "/payment_links") {
      const id = `plink_${++n}`;
      links.set(id, { status: "created", amount: (seen.at(-1)!.body as { amount: number }).amount, payments: [] });
      return new Response(JSON.stringify({ id, short_url: `https://rzp.io/rzp/${id}` }));
    }
    const m = u.match(/^\/payment_links\/([^/]+)(\/cancel)?$/);
    if (m && links.has(m[1])) {
      if (m[2]) links.get(m[1])!.status = "cancelled";
      return new Response(JSON.stringify({ id: m[1], ...links.get(m[1]) }));
    }
    return new Response(JSON.stringify({ error: { description: "not found" } }), { status: 404 });
  }) as unknown as typeof fetch;
  return { f, links, seen, pay: (id: string) => { const l = links.get(id)!; l.status = "paid"; l.payments.push({ payment_id: "pay_TEST1", status: "captured" }); } };
}

let server: Server | null = null;
afterEach(() => { server?.close(); server = null; });

async function start(fake: ReturnType<typeof fakeRzp>, now = () => Date.now()) {
  const db = openDb(":memory:");
  const rzp = new Razorpay({ keyId: "rzp_test_abc", keySecret: "sec", webhookSecret: SECRET }, ":memory:", fake.f, now);
  const { app } = createApp(db, { wisprKey: "", llmKey: "", llmModel: "x" }, null, { razorpay: rzp });
  server = app.listen(0);
  await new Promise((r) => server!.once("listening", r));
  const base = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  const post = async (url: string, body: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(base + url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const get = async (url: string) => { const r = await fetch(base + url); return { status: r.status, body: await r.json() }; };
  return { db, rzp, post, get };
}

describe("Razorpay helpers", () => {
  it("verifies webhook signatures (and rejects wrong or missing ones)", () => {
    const body = '{"event":"payment_link.paid"}';
    expect(verifyWebhook(body, sign(body), SECRET)).toBe(true);
    expect(verifyWebhook(body, sign(body, "other"), SECRET)).toBe(false);
    expect(verifyWebhook(body + " ", sign(body), SECRET)).toBe(false);
    expect(verifyWebhook(body, undefined, SECRET)).toBe(false);
    expect(verifyWebhook(body, sign(body), undefined)).toBe(false);
  });
  it("reads keys from env only when both are set", () => {
    expect(rzpFromEnv({})).toBeNull();
    expect(rzpFromEnv({ RAZORPAY_KEY_ID: "rzp_test_x" })).toBeNull();
    expect(rzpFromEnv({ RAZORPAY_KEY_ID: "rzp_test_x", RAZORPAY_KEY_SECRET: "s" })).toMatchObject({ keyId: "rzp_test_x", webhookSecret: undefined });
  });
  it("finds the link in a payment_link.paid webhook", () => {
    expect(Razorpay.linkFromWebhook({ event: "payment_link.paid", payload: { payment_link: { entity: { id: "plink_9" } }, payment: { entity: { id: "pay_9" } } } }))
      .toEqual({ linkId: "plink_9", paymentId: "pay_9", paid: true });
    expect(Razorpay.linkFromWebhook({ event: "payment.failed", payload: {} }).paid).toBe(false);
  });
});

describe("bills with Razorpay", () => {
  const BILL = "Ramesh ko adha kilo kanda 30 rupaye, ek kilo tamatar 50 rupaye, bill banao";

  it("a bill gets a payment link: QR target, WhatsApp text and draft carry it", async () => {
    const fake = fakeRzp(); const { post, get } = await start(fake);
    const st = await get("/api/state");
    expect(st.body.razorpay).toEqual({ test_mode: true });
    const r = await post("/api/command", { text: BILL });
    expect(r.body.type).toBe("bill");
    expect(r.body.bill).toMatchObject({ pay_link_id: "plink_1", pay_url: "https://rzp.io/rzp/plink_1" });
    expect(r.body.draft.bill.pay_link_id).toBe("plink_1");
    expect(fake.seen[0].auth).toBe("Basic " + Buffer.from("rzp_test_abc:sec").toString("base64"));
    expect((fake.seen[0].body as { amount: number }).amount).toBe(8000);
    // WhatsApp gets Munim's own page (items, QR, Pay), which leads to Razorpay.
    expect(r.body.bill.message).toMatch(/http:\/\/127\.0\.0\.1:\d+\/r\/1\b/);
    if (r.body.bill.wa_link) expect(decodeURIComponent(r.body.bill.wa_link)).toMatch(/\/r\/1\b/);
  });

  it("status check: created, then paid via Razorpay (no webhook needed)", async () => {
    let t = 1_700_000_000_000; const fake = fakeRzp(); const { post, get } = await start(fake, () => t);
    const r = await post("/api/command", { text: BILL });
    expect((await get("/api/bills/plink_1/status")).body.status).toBe("created");
    fake.pay("plink_1"); t += 3500;
    const s = await get("/api/bills/plink_1/status");
    expect(s.body.status).toBe("paid");
    expect(s.body.reply).toMatch(/Ramesh ne 80 rupaye de diye/);
    expect(r.body.type).toBe("bill");
  });

  it("udhaar first, then a webhook payment clears it exactly once", async () => {
    const fake = fakeRzp(); const { post, get, db } = await start(fake);
    const before = (await get("/api/state")).body.totals.total_paise;
    const bill = await post("/api/command", { text: BILL });
    const credit = await post("/api/command", { text: "", draft: bill.body.draft, choice: "credit" });
    expect(credit.body.type).toBe("saved");
    expect((await get("/api/state")).body.totals.total_paise).toBe(before + 8000);

    const payload = JSON.stringify({ event: "payment_link.paid", payload: { payment_link: { entity: { id: "plink_1", status: "paid" } }, payment: { entity: { id: "pay_ABC" } } } });
    expect((await post("/api/webhooks/razorpay", payload, { "x-razorpay-signature": "nope" })).status).toBe(400);
    expect((await post("/api/webhooks/razorpay", payload, { "x-razorpay-signature": sign(payload) })).status).toBe(200);
    await post("/api/webhooks/razorpay", payload, { "x-razorpay-signature": sign(payload) }); // retried by Razorpay
    await get("/api/bills/plink_1/status");
    expect((await get("/api/state")).body.totals.total_paise).toBe(before);
    const pays = db.prepare("SELECT amount_paise, utr FROM entries WHERE type='payment' AND note LIKE '%Razorpay%'").all();
    expect(pays).toEqual([{ amount_paise: 8000, utr: "pay_ABC" }]);
  });

  it("'Paise mil gaye' cancels the link; a bill paid without udhaar adds no ledger entry", async () => {
    const fake = fakeRzp(); const { post, get, db } = await start(fake);
    const bill = await post("/api/command", { text: BILL });
    await post("/api/command", { text: "", draft: bill.body.draft, choice: "paid" });
    await new Promise((r) => setTimeout(r, 50));
    expect(fake.links.get("plink_1")!.status).toBe("cancelled");
    const bill2 = await post("/api/command", { text: BILL });
    const payload = JSON.stringify({ event: "payment_link.paid", payload: { payment_link: { entity: { id: bill2.body.bill.pay_link_id } }, payment: { entity: { id: "pay_X" } } } });
    await post("/api/webhooks/razorpay", payload, { "x-razorpay-signature": sign(payload) });
    expect((await get(`/api/bills/${bill2.body.bill.pay_link_id}/status`)).body.status).toBe("paid");
    expect(db.prepare("SELECT COUNT(*) n FROM entries WHERE note LIKE '%Razorpay%'").get()).toEqual({ n: 0 });
  });

  it("if Razorpay is down the bill still works with the shop's UPI QR", async () => {
    const down = { f: (async () => { throw new Error("ECONNRESET"); }) as unknown as typeof fetch } as ReturnType<typeof fakeRzp>;
    const { post } = await start(down);
    const r = await post("/api/command", { text: BILL });
    expect(r.body.type).toBe("bill");
    expect(r.body.bill.pay_link_id ?? null).toBeNull();
    expect(r.body.bill.upi_link).toMatch(/^upi:\/\/pay\?/);
  });

  it("another shop can't read a bill's status", async () => {
    const fake = fakeRzp(); const { post, get, rzp } = await start(fake);
    await post("/api/command", { text: BILL });
    rzp.db.prepare("UPDATE bill_pay SET shop_key='acct:someone-else'").run();
    expect((await get("/api/bills/plink_1/status")).status).toBe(404);
  });
});

describe("Razorpay sales and reminders", () => {
  const BILL = "Ramesh ko adha kilo kanda 30 rupaye, ek kilo tamatar 50 rupaye, bill banao";
  const paidHook = (id: string, pid: string) => JSON.stringify({ event: "payment_link.paid", payload: { payment_link: { entity: { id } }, payment: { entity: { id: pid } } } });

  it("a bill paid on the spot through Razorpay is a UPI sale with its items", async () => {
    const fake = fakeRzp(); const { post, db } = await start(fake);
    const bill = await post("/api/command", { text: BILL });
    const body = paidHook(bill.body.bill.pay_link_id, "pay_S1");
    await post("/api/webhooks/razorpay", body, { "x-razorpay-signature": sign(body) });
    const sale = db.prepare("SELECT amount_paise, method, source, items FROM sales WHERE source='razorpay'").get() as { amount_paise: number; method: string; items: string };
    expect(sale).toMatchObject({ amount_paise: 8000, method: "upi" });
    expect(JSON.parse(sale.items)).toHaveLength(2);
  });

  it("a WhatsApp reminder carries a Razorpay link for the amount owed; paying it records the payment", async () => {
    const fake = fakeRzp(); const { post, get, db } = await start(fake);
    const ramesh = (await get("/api/customers")).body.find((c: { name: string }) => c.name === "Ramesh");
    const r = await post("/api/reminders", { customer_id: ramesh.id });
    expect(r.body.type).toBe("reminder");
    expect(r.body.pay_url).toMatch(/^https:\/\/rzp\.io\//);
    const page = r.body.message.match(/http:\/\/\S+\/r\/\w+/)?.[0];
    expect(page).toBeTruthy();
    expect(decodeURIComponent(r.body.wa_link)).toContain(page);
    expect((fake.seen.at(-1)!.body as { amount: number }).amount).toBe(ramesh.balance_paise);
    const body = paidHook(r.body.pay_link_id, "pay_R1");
    await post("/api/webhooks/razorpay", body, { "x-razorpay-signature": sign(body) });
    const after = (await get("/api/customers")).body.find((c: { name: string }) => c.name === "Ramesh");
    expect(after.balance_paise).toBe(0);
    // The reminder link lasts 7 days (bills: 1 day); the app is told so it can show a notice.
    const req = fake.seen.find((x) => x.url === "/payment_links" && (x.body as { amount: number }).amount === ramesh.balance_paise)!.body as { expire_by: number };
    expect(req.expire_by - Math.floor(Date.now() / 1000)).toBeGreaterThan(6.9 * 86400);
    const note = await get(`/api/payments/online?since=${Date.now() - 60_000}`);
    expect(note.body.paid).toHaveLength(1);
    expect(note.body.paid[0]).toMatchObject({ kind: "due", customer_name: "Ramesh" });
    expect(note.body.paid[0].reply).toMatch(/Ramesh ne WhatsApp reminder se 340 rupaye de diye/);
    expect(db.prepare("SELECT COUNT(*) n FROM sales WHERE source='razorpay'").get()).toEqual({ n: 0 }); // paying old udhaar isn't a new sale
  });

  it("'Sabko reminder bhejo' makes no new links (test mode has 30), but reuses a customer's open one", async () => {
    const fake = fakeRzp(); const { post, get } = await start(fake);
    const ramesh = (await get("/api/customers")).body.find((c: { name: string }) => c.name === "Ramesh");
    const one = await post("/api/reminders", { customer_id: ramesh.id });
    expect(one.body.pay_link_id).toBeTruthy();
    const r = await post("/api/command", { text: "Sabko reminder bhejo" });
    expect(r.body.type).toBe("bulk_reminder");
    const withLink = r.body.items.filter((i: { message: string }) => /\/r\/\w+/.test(i.message));
    expect(withLink).toHaveLength(1);
    expect(withLink[0].message).toContain(`/r/${one.body.pay_link_id.replace("plink_", "")} `);
    const again = await post("/api/reminders", { customer_id: ramesh.id });
    expect(again.body.pay_link_id).toBe(one.body.pay_link_id); // same amount: same link
  });
});

describe("customer's page for a Razorpay bill or reminder", () => {
  it("opens without login and shows items (bill) or pending udhaar (reminder), then Paid", async () => {
    const fake = fakeRzp(); const { post, get } = await start(fake);
    const bill = await post("/api/command", { text: "Ramesh ko adha kilo kanda 30 rupaye, ek kilo tamatar 50 rupaye, bill banao" });
    const id = bill.body.bill.pay_link_id.replace("plink_", "");
    const page = await get(`/api/pay/${id}`);
    expect(page.status).toBe(200);
    expect(page.body).toMatchObject({ kind: "bill", status: "created", shop_name: "Sharma Kirana Store", customer_name: "Ramesh", amount_paise: 8000, pay_url: "https://rzp.io/rzp/plink_1" });
    expect(page.body.items.map((i: { name: string }) => i.name)).toEqual(["Kanda", "Tamatar"]);

    const ramesh = (await get("/api/customers")).body.find((c: { name: string }) => c.name === "Ramesh");
    const rem = await post("/api/reminders", { customer_id: ramesh.id });
    const due = await get(`/api/pay/${rem.body.pay_link_id}`);
    expect(due.body.kind).toBe("due");
    expect(due.body.entries.reduce((s: number, e: { amount: number }) => s + e.amount, 0)).toBe(ramesh.balance_paise / 100);

    fake.pay("plink_1");
    await new Promise((r) => setTimeout(r, 3100));
    expect((await get(`/api/pay/${id}`)).body.status).toBe("paid");
    expect((await get("/api/pay/nope")).status).toBe(404);
  });

  it("/r/<id> opens the page; junk ids are refused", async () => {
    await start(fakeRzp());
    const base = (server!.address() as AddressInfo).port;
    const ok = await fetch(`http://127.0.0.1:${base}/r/UA3Pa12345`, { redirect: "manual" });
    expect(ok.status).toBe(302);
    expect(ok.headers.get("location")).toBe("/#/bill?id=UA3Pa12345");
    expect((await fetch(`http://127.0.0.1:${base}/r/<script>`, { redirect: "manual" })).status).toBe(404);
  });
});

describe("bill sent on WhatsApp by voice", () => {
  it("keeps the bill's own Razorpay page link (no extra 'amount owed' link)", async () => {
    const fake = fakeRzp(); const { post } = await start(fake);
    const bill = await post("/api/command", { text: "Ramesh ko adha kilo kanda 30 rupaye, ek kilo tamatar 50 rupaye, bill banao" });
    const links = fake.seen.filter((x) => x.url === "/payment_links").length;
    const r = await post("/api/command", { text: "WhatsApp bill", draft: bill.body.draft });
    expect(r.body.type).toBe("reminder");
    expect(decodeURIComponent(r.body.wa_link)).toMatch(/\/r\/1\b/);
    expect(fake.seen.filter((x) => x.url === "/payment_links").length).toBe(links);
  });
});

describe("saving test-mode links", async () => {
  const { Razorpay } = await import("./razorpay");
  it("reuses an open reminder link and stops asking after 'limit reached'", async () => {
    let made = 0;
    const fetchImpl = (async () => {
      made++;
      if (made > 1) return new Response(JSON.stringify({ error: { description: "test mode limit of 30 reached for payment_link" } }), { status: 400 });
      return new Response(JSON.stringify({ id: "plink_1", short_url: "https://rzp.io/x", status: "created" }));
    }) as unknown as typeof fetch;
    const r = new Razorpay({ keyId: "rzp_test_x", keySecret: "s" } as never, ":memory:", fetchImpl);
    const row = await r.createBillLink({ shopKey: "s1", amountPaise: 12000, description: "d", customerId: 7, customerName: "Ramesh", shopName: "S", kind: "due" });
    expect(r.openDueLink("s1", 7, 12000)?.link_id).toBe(row.link_id);
    expect(r.openDueLink("s1", 7, 13000)).toBeNull();
    await expect(r.createBillLink({ shopKey: "s1", amountPaise: 500, description: "d", customerId: null, customerName: null, shopName: "S" })).rejects.toThrow(/limit/);
    expect(r.limited).toBe(true);
  });
});
