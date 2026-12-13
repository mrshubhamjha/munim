import express from "express";
import path from "node:path";
import fs from "node:fs";
import { resetDemo, type DB } from "./db";
import { parseCommand } from "./parser";
import type { LlmParse } from "./flow";
import { SAMPLE_SMS } from "./payments";
import { sharedProvider, type CtxProvider } from "./demos";
import { z } from "zod";
import { parseImportFile, fileHash, ImportError, round2, IMPORT_FORMATS, type PhotoReader } from "./importer";
import type { PayLinks } from "./paylinks";
import { computeInsights } from "./insights";
import { bridgeAvailable, openWispr, isLocal } from "./wisprBridge";
import { addSampleHistory, removeSampleHistory, hasSampleHistory } from "./demoHistory";
import { Razorpay, RazorpayError, verifyWebhook, type BillPayRow } from "./razorpay";
import { payPagePath } from "./replies";
import { RateLimiter } from "./ratelimit";
import { withSaidAt, parseSaidAt } from "./clock";
import { synthesizeSarvam, AudioCache, TtsError, TTS_MAX_CHARS } from "./tts";
import { transcribeWithWispr, buildDictionary, WisprError } from "./wispr";
import { AccountProvider, AuthError, accountOf, isDemo, readSessionToken, sessionCookie, demoModeCookie } from "./accounts";

export interface AppConfig {
  wisprKey: string;
  llmKey: string;
  llmModel: string;
  sarvamKey?: string;
  /** Backup Sarvam key: used when the main one fails (credit finished, limit, bad key). */
  sarvamBackupKey?: string;
  sarvamModel?: string;
  sarvamSpeaker?: string;
  /** Requests per minute per IP for paid APIs (Wispr, LLM). */
  perMinute?: number;
  /** Total paid-API requests per day. */
  perDay?: number;
}

export function readConfig(env = process.env): AppConfig {
  return {
    wisprKey: (env.WISPR_API_KEY || "").trim(),
    llmKey: (env.LLM_API_KEY || "").trim(),
    llmModel: (env.LLM_MODEL || "claude-haiku-5-5").trim(),
    sarvamKey: (env.SARVAM_API_KEY || "").trim(),
    sarvamBackupKey: (env.SARVAM_API_KEY_BACKUP || "").trim(),
    sarvamModel: (env.SARVAM_MODEL || "bulbul:v3").trim(),
    sarvamSpeaker: (env.SARVAM_SPEAKER || "").trim(),
    perMinute: Number(env.RATE_LIMIT_PER_MINUTE) || 20,
    perDay: Number(env.RATE_LIMIT_PER_DAY) || 1000,
  };
}

/**
 * `ledger` is one database shared by everyone, or a provider that picks a
 * ledger per request (a separate demo per visitor on the public link).
 */
export function createApp(ledger: DB | CtxProvider, config: AppConfig = readConfig(), llm: LlmParse | null = null, opts: { photo?: PhotoReader | null; photoEngine?: string | null; payLinks?: PayLinks | null; razorpay?: Razorpay | null; ai?: { engine: string; first: boolean } | null } = {}) {
  const provider: CtxProvider = "get" in ledger && "prepare" in ledger ? ledger : sharedProvider(ledger as DB, llm);
  // Limits count per shop / demo visitor, not per IP: at an event everyone shares one Wi-Fi address.
  const sttLimit = new RateLimiter(config.perMinute ?? 20, config.perDay ?? 1000);
  const llmLimit = new RateLimiter((config.perMinute ?? 20) * 2, (config.perDay ?? 1000) * 5);
  // Every reply is spoken, so TTS gets twice the STT allowance.
  const photoLimit = new RateLimiter(config.perMinute ?? 20, config.perDay ?? 1000);
  const ttsLimit = new RateLimiter((config.perMinute ?? 20) * 3, (config.perDay ?? 1000) * 5);
  const who = (req: express.Request) => provider.keyOf?.(req) ?? req.ip ?? "?";
  const ttsCache = new AudioCache();
  const accounts = provider instanceof AccountProvider ? provider.accounts : null;
  const wisprBridge = bridgeAvailable();
  const rzp = opts.razorpay ?? null;
  const shopKey = (req: express.Request) => provider.keyOf?.(req) ?? "shared";

  /** A paid bill that was put on udhaar: record the payment against that customer (once). */
  const applyPaid = (row: BillPayRow) => {
    if (!rzp || !rzp.claimApply(row.link_id)) return;
    const ctx = provider.byKey?.(row.shop_key);
    if (!ctx) return;
    if (row.credited && row.customer_id && ctx.store.customer(row.customer_id)) {
      // Udhaar (a bill put on credit, or a WhatsApp reminder for money owed): record the payment.
      ctx.store.addEntry({ customer_id: row.customer_id, type: "payment", amount_paise: row.amount_paise, note: row.kind === "due" ? "Reminder link se payment (Razorpay)" : "Bill ka payment (Razorpay)", source: "manual", utr: row.payment_id });
    } else if (row.kind === "bill") {
      // Paid on the spot: a UPI sale.
      let items: { name: string; qty_text?: string | null; amount: number }[] | null = null;
      try { items = row.items ? JSON.parse(row.items) : null; } catch { items = null; }
      ctx.store.addSale({ amount_paise: row.amount_paise, method: "upi", items, customer_id: row.customer_id, source: "razorpay", ref: row.link_id });
    }
  };
  const dueReply = (lang: string, name: string | null, paise: number) => {
    const amt = (paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 });
    if (lang === "en") return `${name ?? "A customer"} paid ₹${amt} from the WhatsApp reminder. Udhaar updated.`;
    if (lang === "mr") return `${name ?? "Customer"} ne WhatsApp reminder varun ${amt} rupaye dile. Udhaar kami zhala.`;
    return `${name ?? "Customer"} ne WhatsApp reminder se ${amt} rupaye de diye. Udhaar kam ho gaya.`;
  };
  const paidReply = (lang: string, name: string | null, paise: number) => {
    const amt = (paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 });
    if (lang === "en") return `${name ? `${name} paid` : "Paid"} ₹${amt}. Bill payment received.`;
    if (lang === "mr") return `${name ? `${name} ne` : ""} ${amt} rupaye dile. Bill che paise milale.`.trim();
    return `${name ? `${name} ne` : ""} ${amt} rupaye de diye. Bill ka payment mil gaya.`.trim();
  };
  // Per IP: generous, since a venue shares one address; each phone number has its own resend wait and daily cap.
  const otpLimit = new RateLimiter(40, 5000);
  const app = express();
  app.set("trust proxy", 1); // real client IP behind Railway/Render proxies
  app.use("/api/stt", express.json({ limit: "8mb" }));
  app.use("/api/import", express.json({ limit: "8mb" }));
  // Razorpay signs the exact bytes it sends: keep the raw body for the webhook.
  app.use("/api/webhooks/razorpay", express.raw({ type: "*/*", limit: "1mb" }));
  app.use(express.json({ limit: "1mb" }));
  // A broken or too-big request body is the sender's mistake: answer 400/413, not "server error".
  app.use((err: { type?: string; status?: number }, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err?.type === "entity.parse.failed") return res.status(400).json({ error: "Request theek nahi hai." });
    if (err?.type === "entity.too.large") return res.status(413).json({ error: "Request bahut badi hai." });
    next(err);
  });
  // Per-visitor demos: give a new visitor their cookie on the first request (the page itself).
  app.use((req, res, next) => { provider.prepare(req, res); next(); });
  // Login required (no demo): every shop API needs a session. Login, health and the customer pay links stay open.
  if (provider instanceof AccountProvider && provider.requireLogin) {
    app.use("/api", (req, res, next) => {
      if (accountOf(req) || isDemo(req) || req.path.startsWith("/auth/") || req.path.startsWith("/webhooks/") || req.path.startsWith("/pay/") || req.path === "/health") return next();
      res.status(401).json({ error: "Pehle login karein.", login: { otp_mode: provider.accounts.otpMode } });
    });
  }
  // Public address for pay-page links in WhatsApp messages (behind Railway's proxy: https).
  const originOf = (req: express.Request) => `${req.protocol}://${req.get("host")}`;
  const shorten = opts.payLinks ? (upi: string) => opts.payLinks!.shorten(upi) : null;
  // Every flow that may write a WhatsApp message gets the origin and the shortener.
  app.use("/api", (req, _res, next) => {
    if (["/command", "/reminders", "/reminders/all"].includes(req.path) || /^\/customers\/\d+$/.test(req.path)) {
      const { flow } = provider.get(req);
      flow.setOrigin(originOf(req));
      flow.setShortener(shorten);
    }
    next();
  });

  // Munim's page for a Razorpay bill or reminder (from WhatsApp).
  app.get("/r/:id", (req, res) => {
    const id = String(req.params.id);
    if (!/^[A-Za-z0-9]{6,40}$/.test(id)) return res.status(404).type("text/plain").send("Yeh link sahi nahi hai.");
    res.redirect(302, `/#/bill?id=${id}`);
  });

  // Short pay link from a WhatsApp message → the pay page (amount, QR, UPI button).
  app.get("/p/:code", (req, res) => {
    const upi = opts.payLinks?.resolve(String(req.params.code)) ?? null;
    if (!upi) return res.status(404).type("text/plain").send("Yeh payment link purana ya galat hai.");
    res.redirect(302, payPagePath(upi));
  });

  // Speech-to-text through Wispr Flow. The key never reaches the browser.
  app.post("/api/stt", async (req, res) => {
    const { store } = provider.get(req);
    if (!config.wisprKey) return res.status(501).json({ error: "key not set" });
    if (!sttLimit.allow(who(req))) return res.status(429).json({ error: "rate limited" });
    const audio = typeof req.body?.audio === "string" ? req.body.audio.replace(/^data:[^,]*,/, "") : "";
    if (!audio) return res.status(400).json({ error: "no audio" });
    const lang = ["hi", "mr", "en"].includes(req.body?.lang) ? req.body.lang : store.shop().reply_language;
    try {
      const r = await transcribeWithWispr(config.wisprKey, audio, lang, buildDictionary(store.customers()));
      console.log(`[stt] wispr ${r.ms}ms lang=${r.detected_language ?? "?"} chars=${r.text.length}`);
      res.json({ text: r.text, engine: "wispr", ms: r.ms, detected_language: r.detected_language });
    } catch (e) {
      const status = e instanceof WisprError ? e.status : 502;
      console.warn(`[stt] wispr failed (${status}): ${(e as Error).message}`);
      res.status(status === 504 ? 504 : 502).json({ error: status === 504 ? "wispr timeout" : "wispr failed" });
    }
  });

  // Shop login: mobile number + one-time code. Without login the visitor uses the demo shop.
  app.post("/api/auth/otp", async (req, res) => {
    if (!accounts) return res.status(501).json({ error: "Login band hai." });
    if (!otpLimit.allow(req.ip ?? "?")) return res.status(429).json({ error: "Bahut koshish. Ek minute baad dobara karein." });
    try {
      const r = await accounts.requestOtp(req.body?.phone);
      res.json({ ok: true, phone: r.phone, mode: accounts.otpMode, ...(r.dev_code ? { dev_code: r.dev_code } : {}) });
    } catch (e) {
      if (e instanceof AuthError) return res.status(e.status).json({ error: e.message });
      throw e;
    }
  });

  app.post("/api/auth/verify", (req, res) => {
    if (!accounts) return res.status(501).json({ error: "Login band hai." });
    try {
      const r = accounts.verifyOtp(req.body?.phone, req.body?.code);
      res.append("Set-Cookie", sessionCookie(req, r.token));
      res.json({ ok: true, phone: r.account.phone, new_shop: r.created });
    } catch (e) {
      if (e instanceof AuthError) return res.status(e.status).json({ error: e.message });
      throw e;
    }
  });

  // "Demo" on the login screen: try the demo shop without an account.
  app.post("/api/auth/demo", (req, res) => {
    if (!accounts) return res.status(501).json({ error: "Login band hai." });
    res.append("Set-Cookie", demoModeCookie(req, true));
    res.json({ ok: true });
  });

  app.post("/api/auth/logout", (req, res) => {
    accounts?.logout(readSessionToken(req));
    res.append("Set-Cookie", sessionCookie(req, "", 0));
    res.append("Set-Cookie", demoModeCookie(req, false));
    res.json({ ok: true });
  });

  // Which commit is running (Railway sets RAILWAY_GIT_COMMIT_SHA): `npm run live` compares it with GitHub.
  const commit = (process.env.RAILWAY_GIT_COMMIT_SHA || process.env.GIT_COMMIT || "").trim().slice(0, 7) || null;
  const startedAt = new Date().toISOString();
  /** Munim's own page for a Razorpay link (bill items or pending udhaar, QR, Pay button). */
  const billPageUrl = (req: express.Request, linkId: string) => `${originOf(req)}/r/${encodeURIComponent(linkId.replace(/^plink_/, ""))}`;
  /** The credit entries that make up what's owed now (newest first, oldest paid off first). */
  const unpaidCredits = (entries: { type: string; amount_paise: number; note: string | null; created_at: string; deleted_at: string | null }[], owed: number) => {
    const out: { date: string; note: string | null; amount: number }[] = [];
    let left = owed;
    for (const e of entries.filter((x) => x.type === "credit" && !x.deleted_at)) {
      if (left <= 0) break;
      const part = Math.min(e.amount_paise, left);
      out.push({ date: e.created_at, note: e.note, amount: part / 100 });
      left -= part;
    }
    return out.slice(0, 12);
  };
  const swapPayUrl = (message: string, waLink: string, url: string) => {
    const msg = message.replace(/https?:\/\/\S+/, url);
    return { message: msg, wa_link: waLink ? waLink.replace(/\?text=.*$/, `?text=${encodeURIComponent(msg)}`) : "" };
  };

  /** WhatsApp reminders carry a Razorpay link for the amount owed; paying it records the payment. */
  async function withDueLinks(req: express.Request, step: { type: string; [k: string]: unknown }) {
    if (!rzp) return;
    const { store } = provider.get(req);
    const shop = store.shop();
    // Reuse an open link for the same person and amount: Razorpay test mode allows only 30 links in all.
    const make = async (customerId: number, name: string, paise: number) => rzp.openDueLink(shopKey(req), customerId, paise) ?? rzp.createBillLink({
      shopKey: shopKey(req), amountPaise: paise, description: `${shop.name}: ${name} ka baaki udhaar`, customerId, customerName: name, shopName: shop.name, kind: "due",
      details: unpaidCredits(store.entriesFor(customerId), paise),
    });
    if (rzp.limited) return;
    try {
      if (step.type === "reminder") {
        const c = step.customer as { id: number; name: string; balance_paise: number };
        if (c.balance_paise < 100) return;
        const row = await make(c.id, c.name, c.balance_paise);
        Object.assign(step, swapPayUrl(String(step.message), String(step.wa_link ?? ""), billPageUrl(req, row.link_id)), { pay_url: row.short_url, pay_link_id: row.link_id });
      } else if (step.type === "bulk_reminder") {
        // Reminding everyone: reuse open links only (no new ones), so one tap can't use up the link limit.
        for (const it of step.items as { customer_id: number; balance_paise: number; message: string; wa_link: string }[]) {
          const row = rzp.openDueLink(shopKey(req), it.customer_id, it.balance_paise);
          if (row) Object.assign(it, swapPayUrl(it.message, it.wa_link, billPageUrl(req, row.link_id)));
        }
      }
    } catch (e) {
      console.warn(`[razorpay] reminder link failed: ${(e as Error).message}`);
    }
  }

  /** Bills get a Razorpay link (QR + WhatsApp); udhaar / "paise mil gaye" choices update it. */
  async function withRazorpay(req: express.Request, body: { choice?: unknown; draft?: { bill?: { pay_link_id?: string | null } | null } | null }, step: Awaited<ReturnType<ReturnType<typeof provider.get>["flow"]["handle"]>>) {
    // A bill sent on WhatsApp keeps the bill's own pay link; other reminders get a link for what's owed.
    if ((step.type === "reminder" && !step.from_bill) || step.type === "bulk_reminder") return withDueLinks(req, step as unknown as { type: string });
    if (step.type === "reminder") return;
    const prevLink = body.draft?.bill?.pay_link_id ?? null;
    if (prevLink && body.choice === "credit" && step.type === "saved") rzp!.markCredited(prevLink, shopKey(req), step.customer.id);
    if (prevLink && body.choice === "paid") void rzp!.cancel(prevLink);
    if (step.type !== "bill" || step.bill.pay_link_id) return;
    // Razorpay can't make links right now (test-mode limit): say so, so nobody waits for an auto-check.
    if (rzp!.limited) { Object.assign(step.bill, { auto_check: false }); return; }
    const { store } = provider.get(req);
    const shop = store.shop();
    const amountPaise = Math.round(step.bill.total * 100);
    try {
      const row = await rzp!.createBillLink({
        shopKey: shopKey(req), amountPaise,
        description: `${shop.name}: ${step.bill.items.map((i) => `${i.qty_text ? `${i.qty_text} ` : ""}${i.name}`).join(", ")}`,
        customerId: step.draft.customer_id ?? null, customerName: step.customer_name, shopName: shop.name, items: step.bill.items,
      });
      const message = step.bill.message.replace(/https?:\/\/\S+/, billPageUrl(req, row.link_id));
      const wa = step.bill.wa_link ? step.bill.wa_link.replace(/\?text=.*$/, `?text=${encodeURIComponent(message)}`) : "";
      const bill = { ...step.bill, pay_link_id: row.link_id, pay_url: row.short_url, message, wa_link: wa };
      step.bill = bill;
      if (step.draft.bill) step.draft.bill = bill;
    } catch (e) {
      console.warn(`[razorpay] link failed: ${(e as Error).message}`);
      Object.assign(step.bill, { auto_check: false });
    }
  }

  // Is this bill paid? Asks Razorpay too (so it works where webhooks can't reach, like localhost).
  app.get("/api/bills/:id/status", async (req, res) => {
    if (!rzp) return res.status(501).json({ error: "Razorpay not set" });
    let row = rzp.row(String(req.params.id));
    if (!row || row.shop_key !== shopKey(req)) return res.status(404).json({ error: "not found" });
    try { row = (await rzp.refresh(row.link_id)) ?? row; } catch (e) { if (!(e instanceof RazorpayError)) throw e; }
    if (row.status === "paid") applyPaid(row);
    const { store } = provider.get(req);
    res.json({
      status: row.status, amount_paise: row.amount_paise, customer_name: row.customer_name,
      reply: row.status === "paid" ? paidReply(store.shop().reply_language, row.customer_name, row.amount_paise) : null,
    });
  });

  if (rzp) {
    const sweep = setInterval(async () => {
      for (const row of rzp.openLinks(20)) {
        try { const r = await rzp.refresh(row.link_id); if (r?.status === "paid") applyPaid(r); } catch { /* next time */ }
      }
    }, 60_000);
    sweep.unref();
  }

  // The customer's page for a Razorpay link (no login: the link id is the key). Also checks payment status.
  app.get("/api/pay/:id", async (req, res) => {
    if (!rzp) return res.status(404).json({ error: "not found" });
    const id = String(req.params.id).startsWith("plink_") ? String(req.params.id) : `plink_${req.params.id}`;
    let row = rzp.row(id);
    if (!row) return res.status(404).json({ error: "Yeh link purana ya galat hai." });
    try { row = (await rzp.refresh(row.link_id)) ?? row; } catch { /* show what we have */ }
    if (row.status === "paid") applyPaid(row);
    const parse = (x: string | null) => { try { return x ? JSON.parse(x) : null; } catch { return null; } };
    res.json({
      kind: row.kind, status: row.status, shop_name: row.shop_name, customer_name: row.customer_name,
      amount_paise: row.amount_paise, items: parse(row.items), entries: parse(row.details), pay_url: row.short_url,
      test_mode: rzp.testMode, paid_at: row.paid_at,
    });
  });

  // Payments that came in since the app last looked (reminder links paid on WhatsApp, bills): the app shows a notice.
  app.get("/api/payments/online", (req, res) => {
    if (!rzp) return res.json({ now: Date.now(), paid: [] });
    const since = Math.max(Number(req.query.since) || 0, Date.now() - 7 * 86_400_000);
    const { store } = provider.get(req);
    const lang = store.shop().reply_language;
    const rows = rzp.paidSince(shopKey(req), since);
    for (const r of rows) applyPaid(r);
    res.json({
      now: Date.now(),
      paid: rows.map((r) => ({
        link_id: r.link_id, kind: r.kind, customer_name: r.customer_name, amount_paise: r.amount_paise, paid_at: r.paid_at,
        reply: r.kind === "due" ? dueReply(lang, r.customer_name, r.amount_paise) : paidReply(lang, r.customer_name, r.amount_paise),
      })),
    });
  });

  // Razorpay calls this when a payment link is paid (set the URL + secret in the Razorpay dashboard).
  app.post("/api/webhooks/razorpay", (req, res) => {
    if (!rzp) return res.status(501).json({ error: "Razorpay not set" });
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");
    if (!verifyWebhook(raw, req.get("x-razorpay-signature"), rzp.cfg.webhookSecret)) {
      console.warn("[razorpay] webhook with a bad signature ignored");
      return res.status(400).json({ error: "bad signature" });
    }
    let body: unknown;
    try { body = JSON.parse(raw.toString("utf8")); } catch { return res.status(400).json({ error: "bad json" }); }
    const w = Razorpay.linkFromWebhook(body);
    if (w.paid && w.linkId) {
      rzp.markPaid(w.linkId, w.paymentId);
      const row = rzp.row(w.linkId);
      if (row?.status === "paid") applyPaid(row);
      console.log(`[razorpay] bill paid: ${w.linkId}`);
    }
    res.json({ ok: true });
  });

  // Hands-free "Wispr … done": start / stop the Wispr Flow app on this Mac (local only).
  app.post("/api/wispr/:action", async (req, res) => {
    const action = req.params.action;
    if (action !== "start" && action !== "stop") return res.status(404).json({ error: "not found" });
    if (!wisprBridge || !isLocal(req.socket.remoteAddress)) return res.status(404).json({ error: "Wispr bridge sirf Mac par local Munim mein chalta hai." });
    const r = await openWispr(action);
    if (!r.ok) return res.status(500).json({ error: r.error });
    res.json({ ok: true });
  });

  // "Demo data daalein / hatayein": three months of sample history for this shop (for showing Insights).
  app.post("/api/sample-data", (req, res) => {
    const { db } = provider.get(req);
    if (req.body?.action === "remove") return res.json({ ok: true, removed: removeSampleHistory(db) > 0 });
    res.json({ ok: true, added: addSampleHistory(db) });
  });

  // Insights tab: sales, udhaar and recovery over time (range = 30 or 90 days).
  app.get("/api/insights", (req, res) => {
    const { db, store } = provider.get(req);
    const q = req.query as Record<string, string | undefined>;
    const range = q.from || q.to ? { from: q.from ?? null, to: q.to ?? null } : Number(q.days) || 90;
    res.json(computeInsights(db, store.customers(), range));
  });

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, commit, started_at: startedAt });
  });

  app.get("/api/state", (req, res) => {
    const { store } = provider.get(req);
    res.json({
      shop: store.shop(),
      totals: store.totals(),
      keys: { wispr: !!config.wisprKey, llm: !!config.llmKey, tts: !!config.sarvamKey, photo: !!opts.photo },
      photo_engine: opts.photo ? opts.photoEngine ?? null : null,
      ai: opts.ai ?? null,
      razorpay: rzp ? { test_mode: rzp.testMode } : null,
      sample_data: hasSampleHistory(provider.get(req).db),
      wispr_bridge: !!wisprBridge && isLocal(req.socket.remoteAddress),
      private_demo: provider.mode === "per_visitor" && !accountOf(req),
      account: accountOf(req) ? { phone: accountOf(req)!.phone } : null,
      login: accounts ? { otp_mode: accounts.otpMode } : null,
    });
  });

  app.put("/api/shop", (req, res) => {
    const { store } = provider.get(req);
    const { name, upi_id, reply_language, stt_engine } = req.body ?? {};
    const patch: Record<string, unknown> = {};
    if (typeof name === "string") {
      const clean = name.replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
      if (!clean) return res.status(400).json({ error: "Dukaan ka naam khali nahi ho sakta." });
      patch.name = clean;
    }
    if (typeof upi_id === "string") {
      const u = upi_id.trim();
      // Empty clears it; otherwise it must look like a real UPI ID, or every QR would break.
      if (u && !/^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,63}$/.test(u)) return res.status(400).json({ error: "UPI ID aisa dikhna chahiye: dukaan@okaxis" });
      patch.upi_id = u || null;
    }
    if (["hi", "mr", "en"].includes(reply_language)) patch.reply_language = reply_language;
    if (["wispr", "browser"].includes(stt_engine)) patch.stt_engine = stt_engine;
    res.json(store.updateShop(patch));
  });

  app.post("/api/reset", (req, res) => {
    // A real shop's khata is never wiped back to demo data.
    if (accountOf(req)) return res.status(403).json({ error: "Apni dukaan ka data reset nahi hota." });
    const { db } = provider.get(req);
    resetDemo(db);
    res.json({ ok: true });
  });

  app.get("/api/customers", (req, res) => {
    const { store } = provider.get(req);
    res.json(store.customers().sort((a, b) => b.balance_paise - a.balance_paise));
  });

  app.get("/api/customers/:id", (req, res) => {
    const { store, flow } = provider.get(req);
    const c = store.customer(Number(req.params.id));
    if (!c) return res.status(404).json({ error: "not found" });
    flow.setOrigin(originOf(req));
    const r = flow.buildReminder(c);
    res.json({ customer: c, entries: store.entriesFor(c.id), upi_link: r.upi_link, wa_link: r.wa_link, message: r.message });
  });

  app.patch("/api/customers/:id", (req, res) => {
    const { store, flow } = provider.get(req);
    const id = Number(req.params.id);
    if (!store.customer(id)) return res.status(404).json({ error: "not found" });
    const step = flow.setPhone(id, String(req.body?.phone ?? ""));
    if (!step.ok) return res.status(400).json({ error: step.reply });
    res.json(step);
  });

  // Voice (or typed) command, or an answer to a pending question.
  // Offline entries synced from the phone: if a reply got lost and the phone sends the same one again, answer without saving twice.
  const syncedOffline = new Map<string, unknown>();
  app.post("/api/command", async (req, res, next) => {
    const { flow } = provider.get(req);
    try {
      const b = req.body ?? {};
      const offlineKey = typeof b.offline_id === "string" && b.offline_id.length <= 64 ? `${provider.keyOf?.(req) ?? ""}|${b.offline_id}` : null;
      if (offlineKey && syncedOffline.has(offlineKey)) return res.json(syncedOffline.get(offlineKey));
      const step = await withSaidAt(parseSaidAt(b.said_at), () => flow.handle({
        text: String(b.text ?? ""),
        engine: typeof b.engine === "string" ? b.engine : "text",
        latency_ms: Number.isFinite(b.latency_ms) ? b.latency_ms : null,
        stt_confidence: Number.isFinite(b.stt_confidence) ? b.stt_confidence : null,
        draft: b.draft ?? null,
        origin: originOf(req),
        day_start: typeof b.day_start === "string" ? b.day_start : null,
        choice: b.choice ?? null,
        // Over the limit: rules only, no LLM call.
        // Only a new sentence can use the AI; taps and answers to questions don't count.
        allow_llm: !!llm && !b.choice && !b.draft && !!String(b.text ?? "").trim() && llmLimit.allow(who(req)),
      }));
      if (rzp) await withRazorpay(req, b, step);
      if (offlineKey) {
        syncedOffline.set(offlineKey, step);
        if (syncedOffline.size > 2000) syncedOffline.delete(syncedOffline.keys().next().value!);
      }
      res.json(step);
    } catch (e) {
      next(e);
    }
  });

  app.post("/api/entries/:id/undo", (req, res) => {
    const { flow } = provider.get(req);
    res.json(flow.undo(Number(req.params.id)));
  });

  app.get("/api/payments/samples", (_req, res) => res.json(SAMPLE_SMS));
  app.get("/api/payments/recent", (req, res) => res.json(provider.get(req).store.recentPayments(10)));
  app.post("/api/payments/sms", (req, res) => res.json(provider.get(req).payments.check(String(req.body?.text ?? ""))));
  app.post("/api/payments/confirm", (req, res) => {
    const { payments } = provider.get(req);
    const b = req.body ?? {};
    const r = payments.confirm({ customer_id: Number(b.customer_id), amount: Number(b.amount), payer: b.payer ?? null, vpa: b.vpa ?? null, utr: b.utr ?? null });
    res.status(r.ok ? 200 : 409).json(r);
  });

  app.post("/api/reminders", async (req, res, next) => {
    try {
      const { flow } = provider.get(req);
      flow.setOrigin(originOf(req));
      const step = flow.sendReminder(Number(req.body?.customer_id));
      await withDueLinks(req, step as unknown as { type: string });
      res.json(step);
    } catch (e) { next(e); }
  });

  // Natural voice replies through Sarvam AI. 501 without a key: the browser voice is used.
  app.post("/api/tts", async (req, res) => {
    if (!config.sarvamKey) return res.status(501).json({ error: "key not set" });
    const text = String(req.body?.text ?? "").trim();
    const lang = ["hi", "mr", "en"].includes(req.body?.lang) ? req.body.lang : "hi";
    const pace = Number.isFinite(req.body?.pace) ? Number(req.body.pace) : 1;
    if (!text || text.length > TTS_MAX_CHARS) return res.status(400).json({ error: "bad text" });
    const cacheKey = `${lang}|${pace}|${text}`;
    let audio = ttsCache.get(cacheKey);
    if (!audio) {
      if (!ttsLimit.allow(who(req))) return res.status(429).json({ error: "rate limited" });
      try {
        const t0 = Date.now();
        const voice = (apiKey: string) => synthesizeSarvam({ apiKey, model: config.sarvamModel || "bulbul:v3", speaker: config.sarvamSpeaker || undefined }, text, lang, pace);
        try {
          audio = await voice(config.sarvamKey);
        } catch (e) {
          // Main key out of credit / over its limit / rejected: the backup key speaks instead.
          const st = e instanceof TtsError ? e.status : 0;
          if (!config.sarvamBackupKey || ![401, 402, 403, 429].includes(st)) throw e;
          console.warn(`[tts] main Sarvam key failed (${st}), using the backup key`);
          audio = await voice(config.sarvamBackupKey);
        }
        console.log(`[tts] sarvam ${Date.now() - t0}ms "${text.slice(0, 80)}"`);
        ttsCache.set(cacheKey, audio);
      } catch (e) {
        const status = e instanceof TtsError ? e.status : 502;
        console.warn(`[tts] sarvam failed (${status}): ${(e as Error).message}`);
        return res.status(502).json({ error: "tts failed" });
      }
    }
    res.set("Content-Type", "audio/mpeg").set("Cache-Control", "private, max-age=86400").send(audio);
  });

  // Rule parser only (debug / text box).
  app.post("/api/parse", (req, res) => {
    const { store } = provider.get(req);
    if (!llmLimit.allow(who(req))) return res.status(429).json({ error: "rate limited" });
    const text = String(req.body?.text ?? "");
    const names = store.customers().flatMap((c) => [c.name, ...c.aliases]);
    res.json(parseCommand(text, names));
  });

  /* ---------------- import from Khatabook / Excel / CSV, export ---------------- */

  // Read a file and show what would be imported. Nothing is saved yet.
  app.post("/api/import/preview", async (req, res, next) => {
    const { store } = provider.get(req);
    try {
      const fileName = String(req.body?.file_name ?? "file").slice(0, 120);
      const data = new Uint8Array(Buffer.from(String(req.body?.data ?? "").replace(/^data:[^,]*,/, ""), "base64"));
      // A khata photo costs an LLM call: same per-IP limit as the LLM parser.
      const photo = opts.photo ? (async (b64: string, type: Parameters<PhotoReader>[1]) => {
        if (!photoLimit.allow(who(req))) throw new ImportError("Abhi bahut photos bheji gayi hain, thodi der baad koshish karein.");
        return opts.photo!(b64, type);
      }) : null;
      const parsed = await parseImportFile(fileName, data, photo);
      const hash = fileHash(data);
      const keys = new Map<string, { name: string; existing: boolean }>();
      for (const r of parsed.rows) {
        const k = r.phone ?? r.name.toLowerCase().replace(/\s+/g, " ").trim();
        if (!keys.has(k)) keys.set(k, { name: r.name, existing: !!store.findForImport(r.name, r.phone) });
      }
      const sum = (t: "credit" | "payment") => round2(parsed.rows.filter((r) => r.type === t).reduce((s, r) => s + r.amount, 0));
      const totals = { credit: sum("credit"), payment: sum("payment") };
      // For a balances file, the totals printed in the file must match (credit = You'll Get, payment = You'll Give).
      const check = parsed.expected && parsed.kind === "balances"
        ? Math.abs(parsed.expected.credit - parsed.expected.payment - (totals.credit - totals.payment)) < 0.01
        : null;
      const prev = store.importByHash(hash);
      res.json({
        ...parsed, file_name: fileName, file_hash: hash, totals, check,
        customers: keys.size,
        existing: [...keys.values()].filter((v) => v.existing).map((v) => v.name),
        already_imported: prev ? { id: prev.id, created_at: prev.created_at } : null,
      });
    } catch (e) {
      if (e instanceof ImportError) return res.status(422).json({ error: e.message });
      next(e);
    }
  });

  const ImportBody = z.object({
    file_name: z.string().max(120),
    file_hash: z.string().regex(/^[a-f0-9]{64}$/),
    format: z.enum(IMPORT_FORMATS),
    as_of: z.string().regex(/^\d{4}-\d\d-\d\d$/).nullable(),
    rows: z.array(z.object({
      name: z.string().trim().min(1).max(80),
      phone: z.string().regex(/^[6-9]\d{9}$/).nullable(),
      type: z.enum(["credit", "payment"]).nullable(),
      amount: z.number().min(0).max(1e9),
      date: z.string().regex(/^\d{4}-\d\d-\d\d$/).nullable(),
      note: z.string().max(200).nullable(),
    })).min(1).max(5000),
  });

  // Save a previewed import.
  app.post("/api/import/commit", (req, res) => {
    const { store } = provider.get(req);
    const b = ImportBody.parse(req.body);
    if (store.importByHash(b.file_hash)) return res.status(409).json({ error: "Yeh file pehle hi import ho chuki hai." });
    const source = ({ khatabook_pdf: "Khatabook PDF", pdf: "PDF", csv: "CSV", xlsx: "Excel", xls: "Excel (.xls)", tally_xml: "Tally XML", vcf: "Contacts", photo: "Khata photo" } as const)[b.format];
    const imp = store.importRows({ source, file_name: b.file_name, file_hash: b.file_hash, as_of: b.as_of }, b.rows);
    res.json({ import: imp, totals: store.totals() });
  });

  app.get("/api/imports", (req, res) => res.json(provider.get(req).store.imports()));
  app.post("/api/imports/:id/undo", (req, res) => {
    const ok = provider.get(req).store.undoImport(Number(req.params.id));
    res.status(ok ? 200 : 404).json({ ok });
  });

  // Exports: CSV that opens in Excel (UTF-8 BOM) and imports back into Munim.
  const csv = (rows: (string | number | null)[][]) =>
    "\uFEFF" + rows.map((r) => r.map((v) => { const t = v == null ? "" : String(v); return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; }).join(",")).join("\r\n") + "\r\n";
  const send = (res: express.Response, name: string, body: string) =>
    res.set("Content-Type", "text/csv; charset=utf-8").set("Content-Disposition", `attachment; filename="${name}"`).send(body);
  const istDate = (ts: string) => new Date(new Date(ts.replace(" ", "T") + "Z").getTime() + 330 * 60_000).toISOString().slice(0, 10);

  app.get("/api/export/customers.csv", (req, res) => {
    const { store } = provider.get(req);
    const rows = store.customers().sort((a, b) => b.balance_paise - a.balance_paise).map((c) => [
      c.name, c.phone, c.balance_paise > 0 ? (c.balance_paise / 100).toFixed(2) : "", c.balance_paise < 0 ? (-c.balance_paise / 100).toFixed(2) : "", c.language,
    ]);
    send(res, "munim-customers.csv", csv([["Name", "Phone", "You'll Get", "You'll Give", "Language"], ...rows]));
  });

  app.get("/api/export/entries.csv", (req, res) => {
    const { store } = provider.get(req);
    const phone = new Map(store.customers().map((c) => [c.id, c.phone]));
    const rows = store.allEntries().map((e) => [
      istDate(e.created_at), e.customer_name, phone.get(e.customer_id) ?? null, e.type === "credit" ? "Udhaar" : "Jama", (e.amount_paise / 100).toFixed(2), e.note, e.source, e.transcript,
    ]);
    send(res, "munim-entries.csv", csv([["Date", "Name", "Phone", "Type", "Amount", "Note", "Source", "Transcript"], ...rows]));
  });

  // Closing-time summary. `since` = the client's local midnight (ISO).
  app.get("/api/summary", (req, res) => {
    const { flow } = provider.get(req);
    res.json(flow.summary(typeof req.query.since === "string" ? req.query.since : null));
  });

  // Bulk reminders (same as saying "sabko reminder bhejo"). Optional `min` rupees.
  app.post("/api/reminders/all", async (req, res, next) => {
    try {
    const { flow } = provider.get(req);
    const min = Number(req.body?.min);
    flow.setOrigin(originOf(req));
    const step = flow.remindAll(Number.isFinite(min) && min > 0 ? min : null);
    await withDueLinks(req, step as unknown as { type: string });
    res.json(step);
    } catch (e) { next(e); }
  });

  // Activity since a UTC timestamp (the client sends its local midnight).
  app.get("/api/activity", (req, res) => {
    const { store } = provider.get(req);
    const since = typeof req.query.since === "string" ? req.query.since : new Date(Date.now() - 86_400_000).toISOString();
    const sinceSql = new Date(since).toISOString().replace("T", " ").slice(0, 19);
    res.json(store.activitySince(sinceSql));
  });

  // Serve the built frontend.
  const webDist = path.resolve(process.cwd(), "web", "dist");
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(webDist, "index.html")));
  }
  app.use("/api", (_req, res) => res.status(404).json({ error: "not found" }));
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error(err);
    res.status(err.name === "ZodError" ? 400 : 500).json({ error: err.name === "ZodError" ? "bad request" : "server error" });
  });

  return { app, provider };
}
