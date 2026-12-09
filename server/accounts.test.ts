import { describe, it, expect, afterEach, beforeEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "./app";
import { DemoPool } from "./demos";
import { Accounts, AccountProvider, normalizePhone, msg91Sender, OTP_TTL_MS, OTP_RESEND_MS, type OtpSender } from "./accounts";

describe("normalizePhone", () => {
  it("accepts Indian mobiles in common formats", () => {
    expect(normalizePhone("98201 44321")).toBe("9820144321");
    expect(normalizePhone("+91-98201-44321")).toBe("9820144321");
    expect(normalizePhone("09820144321")).toBe("9820144321");
    expect(normalizePhone("919820144321")).toBe("9820144321");
  });
  it("rejects landlines, short numbers and junk", () => {
    for (const x of ["12345", "1234567890", "022 2345 6789", "abc", "", null, "98201443210"]) expect(normalizePhone(x)).toBeNull();
  });
});

describe("Accounts (OTP + sessions)", () => {
  let t = 1_700_000_000_000;
  const now = () => t;
  let acc: Accounts;
  beforeEach(() => { t = 1_700_000_000_000; acc = new Accounts(":memory:", undefined, { now }); });
  afterEach(() => acc.close());

  it("test mode returns the code; the right code logs in and creates the account once", async () => {
    const r = await acc.requestOtp("98201 44321");
    expect(r.dev_code).toMatch(/^\d{6}$/);
    const v = acc.verifyOtp("9820144321", r.dev_code);
    expect(v.created).toBe(true);
    expect(acc.session(v.token)?.phone).toBe("9820144321");
    t += OTP_RESEND_MS + 1;
    const again = acc.verifyOtp("9820144321", (await acc.requestOtp("9820144321")).dev_code);
    expect(again.created).toBe(false);
    expect(again.account.shop_id).toBe(v.account.shop_id);
  });

  it("a code works once, expires, and locks after 5 wrong tries", async () => {
    const { dev_code } = await acc.requestOtp("9820144321");
    const wrong = dev_code === "000000" ? "111111" : "000000";
    expect(() => acc.verifyOtp("9820144321", wrong)).toThrow(/galat hai. 4 koshish/);
    acc.verifyOtp("9820144321", dev_code);
    expect(() => acc.verifyOtp("9820144321", dev_code)).toThrow(/purana/);

    t += OTP_RESEND_MS + 1;
    const second = await acc.requestOtp("9820144321");
    t += OTP_TTL_MS + 1;
    expect(() => acc.verifyOtp("9820144321", second.dev_code)).toThrow(/purana/);

    const third = await acc.requestOtp("9820144321");
    for (let i = 0; i < 5; i++) expect(() => acc.verifyOtp("9820144321", third.dev_code === "000000" ? "111111" : "000000")).toThrow();
    expect(() => acc.verifyOtp("9820144321", third.dev_code)).toThrow(/Bahut baar/);
  });

  it("limits resends and daily codes", async () => {
    await acc.requestOtp("9820144321");
    await expect(acc.requestOtp("9820144321")).rejects.toThrow(/second baad/);
    for (let i = 0; i < 9; i++) { t += OTP_RESEND_MS + 1; await acc.requestOtp("9820144321"); }
    t += OTP_RESEND_MS + 1;
    await expect(acc.requestOtp("9820144321")).rejects.toThrow(/Kal koshish/);
  });

  it("sessions expire and log out; tokens are stored hashed", async () => {
    const v = acc.verifyOtp("9820144321", (await acc.requestOtp("9820144321")).dev_code);
    const stored = acc.db.prepare("SELECT token_hash FROM sessions").get() as { token_hash: string };
    expect(stored.token_hash).not.toBe(v.token);
    acc.logout(v.token);
    expect(acc.session(v.token)).toBeNull();
    t += OTP_RESEND_MS + 1;
    const w = acc.verifyOtp("9820144321", (await acc.requestOtp("9820144321")).dev_code);
    t += 91 * 86_400_000;
    expect(acc.session(w.token)).toBeNull();
    expect(acc.session("nope")).toBeNull();
  });

  it("SMS mode never returns the code", async () => {
    const sent: string[] = [];
    const sms: OtpSender = { mode: "sms", send: async (p, c) => { sent.push(`${p}:${c}`); } };
    const a = new Accounts(":memory:", sms, { now });
    const r = await a.requestOtp("9820144321");
    expect(r.dev_code).toBeUndefined();
    expect(sent[0]).toMatch(/^9820144321:\d{6}$/);
    a.close();
  });

  it("MSG91 sender calls the OTP API and reports failures", async () => {
    let url = "";
    const ok = msg91Sender("AK", "T1", (async (u: string) => { url = u; return new Response(JSON.stringify({ type: "success" })); }) as unknown as typeof fetch);
    await ok.send("9820144321", "123456");
    expect(url).toContain("template_id=T1");
    expect(url).toContain("mobile=919820144321");
    const bad = msg91Sender("AK", "T1", (async () => new Response(JSON.stringify({ type: "error" }))) as unknown as typeof fetch);
    await expect(bad.send("9820144321", "123456")).rejects.toThrow(/SMS nahi/);
  });
});

describe("login over HTTP", () => {
  let dir: string;
  let server: Server | null = null;
  let provider: AccountProvider;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "munim-acc-")); });
  afterEach(() => {
    server?.close(); server = null;
    provider?.close(); provider.accounts.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function start(requireLogin = false) {
    provider = new AccountProvider(new Accounts(path.join(dir, "accounts.db")), new DemoPool(path.join(dir, "demos")), path.join(dir, "shops"), null, { requireLogin });
    const { app } = createApp(provider, { wisprKey: "", llmKey: "", llmModel: "x" });
    server = app.listen(0);
    await new Promise((r) => server!.once("listening", r));
    return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  }

  /** A tiny browser with a cookie jar. */
  function browser(base: string) {
    const jar = new Map<string, string>();
    return async (url: string, body?: unknown) => {
      const res = await fetch(base + url, {
        method: body === undefined ? "GET" : "POST",
        headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      for (const c of res.headers.getSetCookie()) {
        const [kv, ...attrs] = c.split(";");
        const [k, v] = kv.split("=");
        if (attrs.some((a) => a.trim() === "Max-Age=0")) jar.delete(k.trim()); else jar.set(k.trim(), v);
      }
      return { status: res.status, body: await res.json() };
    };
  }

  const login = async (b: ReturnType<typeof browser>, phone: string) => {
    const otp = await b("/api/auth/otp", { phone });
    expect(otp.status).toBe(200);
    expect(otp.body.mode).toBe("test");
    const v = await b("/api/auth/verify", { phone, code: otp.body.dev_code });
    expect(v.status).toBe(200);
    return v.body;
  };

  it("a new shop starts empty, keeps its data, and other shops can't see it", async () => {
    const base = await start();
    const a = browser(base);
    const demo = await a("/api/state");
    expect(demo.body.account).toBeNull();
    expect(demo.body.private_demo).toBe(true);
    expect(demo.body.totals.customer_count).toBe(17);

    const first = await login(a, "9820144321");
    expect(first.new_shop).toBe(true);
    const mine = await a("/api/state");
    expect(mine.body.account).toEqual({ phone: "9820144321" });
    expect(mine.body.private_demo).toBe(false);
    expect(mine.body.totals.customer_count).toBe(0);
    expect(mine.body.shop.name).toBe("Meri Dukaan");

    const q = await a("/api/command", { text: "Ramesh ne 120 ka saaman liya udhaar" });
    expect(q.body.reply).toMatch(/naya customer/);
    await a("/api/command", { text: "", draft: q.body.draft, choice: "skip" });
    const after = await a("/api/state");
    expect(after.body.totals).toMatchObject({ total_paise: 12000, customer_count: 1 });

    const b = browser(base);
    await login(b, "9876543210");
    expect((await b("/api/state")).body.totals.customer_count).toBe(0);

    expect((await a("/api/reset", {})).status).toBe(403);

    await a("/api/auth/logout", {});
    expect((await a("/api/state")).body.account).toBeNull();
    const back = browser(base);
    await login(back, "98201 44321");
    expect((await back("/api/state")).body.totals).toEqual(after.body.totals);
  });

  it("login required: no shop data, no demo cookie until logged in; pay links stay open", async () => {
    const base = await start(true);
    const a = browser(base);
    for (const url of ["/api/state", "/api/customers", "/api/activity"]) {
      const r = await a(url);
      expect(r.status).toBe(401);
      expect(r.body.login).toEqual({ otp_mode: "test" });
    }
    expect((await a("/api/command", { text: "Ramesh ne 120 ka saaman liya udhaar" })).status).toBe(401);
    expect((await a("/api/reset", {})).status).toBe(401);
    expect((await a("/api/health")).status).toBe(200);
    expect(fs.readdirSync(path.join(dir, "demos")).filter((f) => f.endsWith(".db"))).toEqual([]);
    expect((await fetch(base + "/p/zzzzzz")).status).toBe(404); // reachable, just unknown

    // "Demo" button: the demo shop opens without an account, until logout.
    const d = browser(base);
    const on = await fetch(base + "/api/auth/demo", { method: "POST" });
    expect(on.headers.getSetCookie().join()).not.toMatch(/Max-Age/); // ends with the browser session
    // The old 30-day demo cookie no longer skips the login page.
    expect((await fetch(base + "/api/state", { headers: { cookie: "munim_mode=demo" } })).status).toBe(401);
    expect((await d("/api/auth/demo", {})).status).toBe(200);
    const demo = await d("/api/state");
    expect(demo.status).toBe(200);
    expect(demo.body).toMatchObject({ account: null, private_demo: true });
    expect(demo.body.totals.customer_count).toBe(17);
    await d("/api/auth/logout", {});
    expect((await d("/api/state")).status).toBe(401);
    await login(d, "9876543210"); // logging in from the demo opens the real shop
    expect((await d("/api/state")).body.totals.customer_count).toBe(0);

    await login(a, "9820144321");
    const st = await a("/api/state");
    expect(st.status).toBe(200);
    expect(st.body.account).toEqual({ phone: "9820144321" });
    expect(st.body.totals.customer_count).toBe(0);
    await a("/api/auth/logout", {});
    expect((await a("/api/state")).status).toBe(401);
  });

  it("wrong code is refused and sets no session", async () => {
    const base = await start();
    const a = browser(base);
    const otp = await a("/api/auth/otp", { phone: "9820144321" });
    const bad = await a("/api/auth/verify", { phone: "9820144321", code: otp.body.dev_code === "000000" ? "111111" : "000000" });
    expect(bad.status).toBe(400);
    expect((await a("/api/state")).body.account).toBeNull();
    expect((await a("/api/auth/otp", { phone: "12345" })).status).toBe(400);
  });
});
