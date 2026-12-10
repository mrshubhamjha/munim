// UI check with Playwright: clicks through every screen at phone size and
// saves screenshots. Run after `npm run build`:
//   node scripts/ui-check.mjs <out-dir> [fake-mic.wav]
// Starts its own server with a throwaway database. With a WAV file, it also
// tests hold-to-talk through the Wispr path against a local mock Wispr API.
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const OUT = path.resolve(process.argv[2] || "ui-check-out");
const MIC_WAV = process.argv[3] ? path.resolve(process.argv[3]) : null;
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`); };

/* ---------- mock Wispr API: checks the WAV and returns a fixed transcript ---------- */
let wisprSeen = null;
const mock = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const j = JSON.parse(body || "{}");
    const wav = Buffer.from(j.audio || "", "base64");
    wisprSeen = {
      auth: req.headers.authorization,
      riff: wav.subarray(0, 4).toString(),
      wave: wav.subarray(8, 12).toString(),
      channels: wav.readUInt16LE(22),
      rate: wav.readUInt32LE(24),
      bits: wav.readUInt16LE(34),
      seconds: (wav.length - 44) / 32000,
      language: j.language,
      dictionary: j.context?.dictionary_context,
    };
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ id: "mock", text: "Ramesh ne 120 ka saaman liya, udhaar", detected_language: "hi", total_time: 300 }));
  });
});

/* ---------- mock Sarvam TTS: records the text, returns the fake-mic WAV as audio ---------- */
let sarvamSeen = [];
const sarvamMock = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const j = JSON.parse(body || "{}");
    sarvamSeen.push({ key: req.headers["api-subscription-key"], text: j.text, lang: j.language_code, model: j.model });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ request_id: "mock", audios: [fs.readFileSync(MIC_WAV).toString("base64")] }));
  });
});

const children = new Set();
const killAll = () => { for (const c of children) { try { c.kill(); } catch { /* gone */ } } };
process.on("exit", killAll);
process.on("uncaughtException", (e) => { console.error(e); killAll(); process.exit(1); });
process.on("unhandledRejection", (e) => { console.error(e); killAll(); process.exit(1); });

async function portFree(port) {
  const net = await import("node:net");
  return new Promise((resolve) => {
    const srv = net.createServer().once("error", () => resolve(false)).once("listening", () => srv.close(() => resolve(true))).listen(port);
  });
}

async function startServer(port, env) {
  if (!(await portFree(port))) throw new Error(`port ${port} is busy (a leftover server?)`);
  const db = path.join(os.tmpdir(), `munim-ui-${port}-${Date.now()}.db`);
  // Empty values block the server's .env loader, so test runs never use real keys.
  const noKeys = { WISPR_API_KEY: "", SARVAM_API_KEY: "", LLM_API_KEY: "", GEMINI_API_KEY: "", RAZORPAY_KEY_ID: "", RAZORPAY_KEY_SECRET: "", RAZORPAY_WEBHOOK_SECRET: "", WISPR_BRIDGE: "off", SARVAM_SPEAKER: "", DEMO_MODE: "", ALLOW_DEMO: "1" };
  const p = spawn(process.execPath, ["server/dist/index.js"], { env: { ...process.env, ...noKeys, PORT: String(port), DB_PATH: db, ...env }, stdio: "pipe" });
  children.add(p);
  p.on("exit", () => children.delete(p));
  await new Promise((resolve, reject) => {
    p.stdout.on("data", (d) => String(d).includes("listening") && resolve());
    p.on("exit", (c) => reject(new Error(`server exited ${c}`)));
  });
  return p;
}

const shot = (page, name, full = false) => page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: full });

async function typeCommand(page, text) {
  // The box is always there (Wispr Flow types into it); type slowly so it isn't taken for a Flow dictation.
  await page.locator(".composer-input").click();
  await page.locator(".composer-input").pressSequentially(text, { delay: 5 });
  await page.locator(".composer-send").click();
  await page.locator(".step-card .step-reply").waitFor();
  await page.waitForTimeout(250);
  return (await page.locator(".step-card .step-reply").innerText()).trim();
}

const browser = await chromium.launch();
// The fake mic plays the WAV once from browser launch, so the mic run gets its own fresh browser.
const micBrowser = () =>
  chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${MIC_WAV}`, "--autoplay-policy=no-user-gesture-required"] });
const phone = { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "hi-IN" };

/* ================= Run A: no keys (browser speech + typed fallback) ================= */
{
  const server = await startServer(3101, { WISPR_API_KEY: "", LLM_API_KEY: "" });
  const ctx = await browser.newContext({ ...phone, permissions: ["microphone"] });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  const base = "http://localhost:3101";

  await page.goto(base);
  await page.getByText("Kul udhaar baaki").waitFor();
  await shot(page, "01-home");
  check("home shows total ₹1,770", (await page.locator(".total-card .amount").innerText()).includes("1,770"));
  check("no speech badge without a Wispr key (the Wispr Flow app types instead)", !(await page.getByText("Wispr key not set").count()));
  check("voice badge says Browser (Sarvam key not set)", (await page.locator(".badge", { hasText: "Awaaz" }).innerText()).includes("Awaaz: Browser (Sarvam key not set)"));
  check("example phrases shown on first use", await page.getByText("Sabko reminder bhejo").isVisible());

  let r = await typeCommand(page, "Ramesh ne 120 ka saaman liya, udhaar");
  await shot(page, "02-credit-saved");
  check("credit saved reply", r === "Ramesh ke 120 rupaye udhaar likh diye. Ab kul 460 baaki.", r);
  check("undo button visible", await page.getByRole("button", { name: /Undo/ }).isVisible());
  check("total updated to ₹1,890", (await page.locator(".total-card .amount").innerText()).includes("1,890"));
  check("today's card shows transcript", await page.getByText(/heard( via Wispr Flow)?: “Ramesh ne 120 ka saaman liya, udhaar”/).isVisible());

  await page.getByRole("button", { name: /Undo/ }).click();
  await page.getByText("Pichli entry hata di.").waitFor();
  check("undo removes entry", (await page.locator(".total-card .amount").innerText()).includes("1,770"));

  r = await typeCommand(page, "Rakes ne 50 liya");
  await shot(page, "03-ramesh-ya-rakesh");
  check("asks Rakesh ya Ramesh", /Rakesh ya Ramesh\?|Ramesh ya Rakesh\?/.test(r), r);
  await page.locator(".option-btn", { hasText: "Rakesh" }).first().click();
  await page.getByText("Rakesh ke 50 rupaye udhaar likh diye").waitFor();
  check("tap Rakesh saves", true);

  r = await typeCommand(page, "Ramesh ne sattar rupaye liye");
  await shot(page, "04-17-ya-70");
  check("asks 17 ya 70", r === "17 ya 70?", r);
  await page.locator(".option-btn", { hasText: "₹70" }).click();
  await page.getByText("Ramesh ke 70 rupaye udhaar likh diye").waitFor();
  check("tap 70 saves", true);

  r = await typeCommand(page, "Naresh ne 80 liya");
  await shot(page, "05-new-customer");
  check("asks new customer", r.startsWith("Naresh naya customer hai?"), r);
  await page.locator(".btn.ghost", { hasText: "Cancel" }).click();

  r = await typeCommand(page, "Ramesh ne 5000 udhaar liya");
  check("asks Pakka 5,000", r === "Pakka 5,000?", r);
  await page.locator(".btn.ghost", { hasText: "Cancel" }).click();

  r = await typeCommand(page, "aaj mausam accha hai");
  await shot(page, "06-unknown-editable");
  check("unknown shows editable transcript", await page.locator(".fix-form input").isVisible(), r);

  r = await typeCommand(page, "Total kitna udhaar hai?");
  check("total answered", r.startsWith("Kul 1,890 rupaye udhaar baaki hai"), r);
  r = await typeCommand(page, "Pinky ko reminder bhejo");
  check("Pinky no-number message", r.startsWith("Pinky ka number nahi hai"), r);
  await page.locator(".btn.ghost", { hasText: "Cancel" }).click();

  const popup = ctx.waitForEvent("page", { timeout: 4000 }).catch(() => null);
  r = await typeCommand(page, "Ramesh ko reminder bhejo");
  const pop = await popup;
  check("reminder reply", r === "Ramesh ko reminder bhej rahe hain.", r);
  await shot(page, "07-reminder");
  const waHref = await page.locator("a.wa-btn").getAttribute("href");
  check("WhatsApp button has wa.me link with amount + UPI", !!waHref && waHref.startsWith("https://wa.me/919800000001?text=") && decodeURIComponent(waHref).includes("₹410") && /\/p\/[A-Za-z0-9]{6}\b/.test(decodeURIComponent(waHref)), pop ? `popup opened: ${pop.url().slice(0, 40)}` : "popup blocked; button shown");
  if (pop) await pop.close();

  // The link in the reminder opens a pay page: amount + QR for exactly that amount + UPI button.
  const payUrl = decodeURIComponent(waHref).match(/https?:\/\/\S+\/p\/[A-Za-z0-9]{6}\b/)?.[0];
  const payPage = await ctx.newPage();
  await payPage.goto(payUrl);
  const payQr = await payPage.locator("img.pay-qr").waitFor({ timeout: 5000 }).then(() => true).catch(() => false);
  check("short /p/ link opens the pay page with QR and the exact amount", payQr && (await payPage.locator(".pay-amt").innerText()) === "₹410" && ((await payPage.locator("a.pay-btn").getAttribute("href")) ?? "").startsWith("upi://pay?"));
  await shot(payPage, "25-pay-page");
  await payPage.close();

  // Bulk reminders: one WhatsApp row per customer with a number, highest due first.
  r = await typeCommand(page, "Sabko reminder bhejo");
  const rows = page.locator(".bulk-row:not(.missing)");
  check("bulk reminder reply", r.startsWith("3 logon ko reminder") && r.includes("Pinky ka number nahi"), r);
  check("bulk reminder: 3 WhatsApp rows + Pinky needs a number", (await rows.count()) === 3 && (await page.locator(".bulk-row.missing").count()) === 1 && (await rows.first().innerText()).includes("Sunita didi"));
  const bulkPopup = ctx.waitForEvent("page", { timeout: 3000 }).catch(() => null);
  await rows.first().click();
  const bp = await bulkPopup;
  if (bp) await bp.close();
  await page.getByText("1/3 bheje").waitFor({ timeout: 3000 }).catch(() => {});
  check("tapped row marked sent", (await page.locator(".bulk-row.sent").count()) === 1);
  await shot(page, "07b-bulk-reminder");

  // Daily summary by voice
  r = await typeCommand(page, "Aaj ka hisaab batao");
  check("daily summary reply", /^Aaj [\d,]+ rupaye udhaar gaye, (wapas kuch nahi aaya|[\d,]+ rupaye wapas aaye)\. Kul [\d,]+ baaki/.test(r), r);
  check("summary card shows numbers", await page.locator(".step-card .sum-grid").isVisible());
  await shot(page, "07c-daily-summary");

  // Closing time already passed today: the summary card pops up on Home once.
  await page.evaluate(() => { localStorage.setItem("munim.closingTime", "00:00"); localStorage.removeItem("munim.summaryShownOn"); });
  await page.goto(`${base}/#/`);
  await page.reload();
  const closingShown = await page.locator(".closing-card").waitFor({ timeout: 5000 }).then(() => true).catch(() => false);
  check("closing-time summary card appears", closingShown, closingShown ? (await page.locator(".closing-reply").innerText()).slice(0, 60) : "");
  await shot(page, "07d-closing-card");
  await page.reload();
  await page.waitForTimeout(800);
  check("closing card shown only once a day", (await page.locator(".closing-card").count()) === 0);

  await page.goto(`${base}/#/customers`);
  await page.locator(".cust-row").first().waitFor();
  await shot(page, "08-customers");
  check("customers sorted by balance", (await page.locator(".cust-row .name").first().innerText()) === "Sunita didi");
  await page.locator(".cust-row", { hasText: "Ramesh" }).click();
  await page.locator(".qr img").waitFor();
  await shot(page, "09-customer-detail", true);
  check("customer detail has QR", await page.locator(".qr img").isVisible());

  await page.goto(`${base}/#/payments`);
  await page.getByRole("button", { name: "Simulate UPI payment" }).click();
  await shot(page, "10-payment-samples");
  await page.locator(".sample", { hasText: "R KUMAR" }).click();
  await page.locator(".step-card .step-reply").waitFor();
  await shot(page, "11-payment-match");
  check("SMS matches Ramesh", (await page.locator(".step-card .step-reply").innerText()) === "Ramesh ka 120 aaya, udhaar clear karein?");
  await page.locator(".option-btn", { hasText: "Haan" }).click();
  await page.getByText("Ramesh ke 120 jama. 290 baaki.").waitFor();
  await shot(page, "12-payment-saved", true);
  check("payment saved, remaining shown", true);
  await page.getByRole("button", { name: "Simulate UPI payment" }).click();
  await page.locator(".sample", { hasText: "R KUMAR" }).click();
  await page.getByText("Yeh payment pehle se darj hai.").waitFor();
  check("same UTR ignored", true);

  await page.goto(`${base}/#/settings`);
  await page.locator(".st-section").first().waitFor();
  await shot(page, "13-settings");
  check("settings hides the speech engine without a Wispr key", !(await page.getByText("Mic ki speech engine").count()));

  // Import from Khatabook: upload the (fake) Customer List Report PDF, preview, import, undo.
  const totalBefore = (await (await page.request.get(`${base}/api/state`)).json()).totals.total_paise;
  await page.locator(".st-row", { hasText: "Import / Export" }).getByRole("button").click();
  await page.locator('input[aria-label="Import file"]').setInputFiles(path.resolve("server/importer/fixtures/khatabook-sample.pdf"));
  await page.locator('[aria-label="Import preview"]').waitFor({ timeout: 15000 });
  await shot(page, "21-import-preview", true);
  const prevText = await page.locator('[aria-label="Import preview"]').innerText();
  check("Khatabook PDF preview: 16 customers, totals match", prevText.includes("Khatabook PDF") && prevText.includes("16") && prevText.includes("Grand Total se milaan"), prevText.slice(0, 80).replace(/\n/g, " "));
  await page.getByRole("button", { name: /16 customers import karein/ }).click();
  await page.getByText(/Import ho gaya: 16 naye customers, 12 entries/).waitFor({ timeout: 10000 });
  const totalAfter = (await (await page.request.get(`${base}/api/state`)).json()).totals.total_paise;
  check("import adds the balances", totalAfter - totalBefore === 11740950, `+${(totalAfter - totalBefore) / 100}`);
  await shot(page, "22-import-done");
  await page.getByRole("button", { name: /Undo import/ }).click();
  await page.locator(".dlg").waitFor();
  check("undo import asks in an in-app dialog (not a browser popup)", (await page.locator(".dlg h2").innerText()).includes("import hata"));
  await shot(page, "22b-confirm-dialog");
  await page.locator(".dlg").getByRole("button", { name: "Hata dein" }).click();
  await page.getByText("hataya gaya").waitFor({ timeout: 5000 });
  const totalUndone = (await (await page.request.get(`${base}/api/state`)).json()).totals.total_paise;
  check("undo import restores the ledger", totalUndone === totalBefore);
  // Tally XML masters import too; the photo button needs a key.
  check("khata photo button disabled without a key", await page.getByRole("button", { name: /Khata ki photo/ }).isDisabled());
  await page.locator('input[aria-label="Import file"]').setInputFiles(path.resolve("server/importer/fixtures/tally-masters.xml"));
  await page.locator('[aria-label="Import preview"]').waitFor({ timeout: 10000 });
  const tallyText = await page.locator('[aria-label="Import preview"]').innerText();
  check("Tally XML preview: 2 Sundry Debtors", tallyText.includes("Tally XML") && tallyText.includes("Ramu Traders & Sons") && !tallyText.includes("Gupta Wholesale"), tallyText.slice(0, 60).replace(/\n/g, " "));
  await page.getByRole("button", { name: "Cancel" }).click();
  const exp = await page.request.get(`${base}/api/export/customers.csv`);
  check("customer export downloads as CSV", exp.ok() && (exp.headers()["content-disposition"] ?? "").includes("munim-customers.csv"));

  // Voice bill (POS): items, total, a UPI QR for the exact amount.
  await page.goto(`${base}/#/`);
  r = await typeCommand(page, "aaj ramesh ko adha kilo kanda dia 30 rupya ek kilo tamatar dia 50 rupya bill bana dijiye");
  check("voice bill reply", r.startsWith("Ramesh ka bill: adha kilo Kanda 30, ek kilo Tamatar 50. Kul 80 rupaye."), r);
  const qrShown = await page.locator("img.bill-qr").waitFor({ timeout: 5000 }).then(() => true).catch(() => false);
  check("bill shows items, total and a UPI QR", qrShown && (await page.locator(".bill-total").innerText()).includes("₹80"));
  await shot(page, "24-voice-bill", true);
  await page.locator(".option-btn", { hasText: "Udhaar mein likho" }).click();
  await page.getByText(/Ramesh ke 80 rupaye udhaar likh diye/).first().waitFor({ timeout: 5000 });
  check("bill added to udhaar with one tap", true);

  // Phone number by voice: ask, then answer with the number.
  await page.goto(`${base}/#/`);
  r = await typeCommand(page, "Ramesh ka phone number change kijiye");
  check("phone change asks for the new number", r === "Ramesh ka naya number boliye.", r);
  r = await typeCommand(page, "98111 22233");
  check("spoken number saved", r === "Ramesh ka number 98111 22233 save kar diya.", r);

  // Wispr Flow's app dictates a whole sentence into the text box: Munim sends it by itself.
  await page.goto(`${base}/#/`);
  await page.locator(".composer-input").fill("Pinky ne 30 udhaar liya");
  const flowSent = await page.getByText(/Pinky ke 30 rupaye udhaar likh diye/).first().waitFor({ timeout: 6000 }).then(() => true).catch(() => false);
  check("Wispr Flow app dictation is sent without pressing Bhejein", flowSent);
  check("entry says heard via Wispr Flow", await page.getByText("heard via Wispr Flow: “Pinky ne 30 udhaar liya”").first().isVisible().catch(() => false));
  await shot(page, "23-wispr-flow-app");

  // Flow was seen on this device: the small mic button hands over to it (focuses the box for fn).
  await page.goto(`${base}/#/`);
  await page.reload();
  await page.locator("button.mic").dispatchEvent("pointerdown");
  const focused = await page.evaluate(() => document.activeElement?.className);
  check("after Flow is seen, the mic button focuses the Wispr Flow box", focused === "composer-input", `focus ${focused}`);
  await page.getByRole("button", { name: /Wispr Flow band/ }).click();
  check("Flow hand-over can be switched off", !(await page.getByRole("button", { name: /Wispr Flow band/ }).isVisible().catch(() => false)));

  check("no console/page errors", errors.length === 0, errors.slice(0, 3).join(" | "));

  const dark = await browser.newContext({ ...phone, colorScheme: "dark" });
  const dpage = await dark.newPage();
  await dpage.goto(base);
  await dpage.getByText("Kul udhaar baaki").waitFor();
  await shot(dpage, "14-home-dark");
  await dark.close();

  const ff = await browser.newContext({ ...phone });
  const fpage = await ff.newPage();
  await fpage.addInitScript(() => { delete window.SpeechRecognition; delete window.webkitSpeechRecognition; window.MediaRecorder = undefined; });
  await fpage.goto(base);
  await fpage.getByText("Kul udhaar baaki").waitFor();
  check("no speech support shows a text box", await fpage.getByText("speech recognition nahi hai").isVisible());
  await shot(fpage, "15-no-speech-fallback");
  await ff.close();

  await ctx.close();
  server.kill();
}

/* ================= Run C: hands-free mode with a scripted fake recognizer ================= */
{
  const server = await startServer(3103, {});
  const ctx = await browser.newContext({ ...phone });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    // Each start() "hears" the next scripted sentence, like Chrome's recognizer would.
    const script = [
      "Ramesh ne 50 liya",                          // chatter without "Munim": ignored
      "Munim, Ramesh ne 120 ka saaman liya, udhaar", // saved
      "Munim",                                      // → "Haan ji, boliye"
      "Total kitna udhaar hai?",                    // accepted without wake word after a bare "Munim"
      "Munim band karo",                            // leaves hands-free mode
    ];
    window.__heard = [];
    class FakeRec {
      constructor() { this.onresult = null; this.onend = null; this.onerror = null; }
      start() {
        const t = script.shift();
        setTimeout(() => {
          if (t) { window.__heard.push(t); this.onresult?.({ resultIndex: 0, results: { length: 1, 0: { isFinal: true, length: 1, 0: { transcript: t, confidence: 0.9 } } } }); }
          this.onend?.();
        }, t ? 250 : 5000);
      }
      stop() { this.onend?.(); }
      abort() { this.onend?.(); }
    }
    window.SpeechRecognition = FakeRec;
    window.webkitSpeechRecognition = FakeRec;
    // Quick fake voice so the loop doesn't wait on real speech.
    window.__spoken = [];
    window.speechSynthesis.speak = (u) => { window.__spoken.push(u.text); setTimeout(() => u.onend?.(), 50); };
    window.speechSynthesis.cancel = () => {};
  });
  await page.goto("http://localhost:3103");
  await page.getByText("Kul udhaar baaki").waitFor();
  await page.getByRole("button", { name: /Hands-free OFF/ }).click();
  await page.getByRole("button", { name: /Hands-free OFF/ }).waitFor({ timeout: 20000 });
  await shot(page, "20-handsfree-done");
  const spoken = await page.evaluate(() => window.__spoken);
  const heard = await page.evaluate(() => window.__heard);
  check("hands-free heard the whole script", heard.length === 5, JSON.stringify(heard));
  check("chatter without 'Munim' was ignored (no ₹50 entry)", !(await page.getByText("+₹50").isVisible()));
  check("'Munim, …' entry saved", spoken.some((t) => t.includes("120 रुपये उधार लिख दिए") || t.includes("120 rupaye udhaar likh diye")), spoken.join(" | "));
  check("bare 'Munim' gets 'Haan ji, boliye'", spoken.some((t) => /Haan ji|हाँ जी/.test(t)));
  check("follow-up without wake word answered (total)", spoken.some((t) => /Kul|कुल/.test(t)));
  check("'Munim band karo' turned hands-free off", await page.getByRole("button", { name: /Hands-free OFF/ }).isVisible());
  check("no page errors (hands-free)", errors.length === 0, errors.join(" | "));
  await ctx.close();
  server.kill();
}

/* ================= Run B: Wispr path with a fake mic and a mock Wispr API ================= */
if (MIC_WAV) {
  await new Promise((r) => mock.listen(3199, r));
  await new Promise((r) => sarvamMock.listen(3198, r));
  const server = await startServer(3102, { WISPR_API_KEY: "test-key", WISPR_API_URL: "http://localhost:3199/api", SARVAM_API_KEY: "sarvam-test", SARVAM_API_URL: "http://localhost:3198/tts" });
  const mb = await micBrowser();
  const ctx = await mb.newContext({ ...phone, permissions: ["microphone"] });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    window.__played = [];
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () { window.__played.push(this.src); return play.call(this); };
  });
  await page.goto("http://localhost:3102");
  await page.getByText("Kul udhaar baaki").waitFor();
  check("badge says Wispr Flow with a key", (await page.locator(".badge", { hasText: "Speech" }).innerText()).includes("Speech: Wispr Flow"));
  check("voice badge says Sarvam AI with a key", (await page.locator(".badge", { hasText: "Awaaz" }).innerText()).includes("Awaaz: Sarvam AI"));
  await shot(page, "16-home-wispr");

  const mic = page.locator("button.mic");
  const box = await mic.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await shot(page, "17-mic-held");
  const level = await page.locator(".meter-fill").evaluate((el) => parseFloat(el.style.width));
  check("live level meter moves while held", level > 0, `${level}%`);
  await page.waitForTimeout(1200);
  await page.mouse.up();
  await page.locator(".step-card .step-reply").waitFor({ timeout: 15000 });
  await shot(page, "18-wispr-saved");
  const r = (await page.locator(".step-card .step-reply").innerText()).trim();
  check("hold-to-talk → Wispr → saved", r === "Ramesh ke 120 rupaye udhaar likh diye. Ab kul 460 baaki.", r);
  check("Wispr got 16 kHz mono 16-bit WAV", !!wisprSeen && wisprSeen.riff === "RIFF" && wisprSeen.wave === "WAVE" && wisprSeen.rate === 16000 && wisprSeen.channels === 1 && wisprSeen.bits === 16, JSON.stringify({ ...wisprSeen, dictionary: undefined }));
  check("Wispr got Bearer key, language and names", wisprSeen?.auth === "Bearer test-key" && JSON.stringify(wisprSeen.language) === '["hi","en"]' && wisprSeen.dictionary?.includes("Ramesh"));
  check("audio length about the hold time", wisprSeen && wisprSeen.seconds > 1.5 && wisprSeen.seconds < 4, `${wisprSeen?.seconds.toFixed(2)} s`);
  check("today's card says heard via Wispr", await page.getByText("heard via Wispr Flow: “Ramesh ne 120 ka saaman liya, udhaar”").isVisible());
  await page.waitForFunction(() => window.__played.length > 0, null, { timeout: 10000 }).catch(() => {});
  const played = await page.evaluate(() => window.__played.length);
  const said = sarvamSeen[sarvamSeen.length - 1];
  check("reply spoken with Sarvam voice (audio played)", played > 0, `${played} played`);
  check("Sarvam got Devanagari text, hi-IN, bulbul:v3, key", !!said && said.text === "रमेश के 120 रुपये उधार लिख दिए. अब कुल 460 बाकी." && said.lang === "hi-IN" && said.model === "bulbul:v3" && said.key === "sarvam-test", JSON.stringify(said));
  check("no page errors (Wispr run)", errors.length === 0, errors.join(" | "));

  // Wispr down → fallback notice
  mock.close();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(1200);
  await page.mouse.up();
  await page.locator(".notice").waitFor({ timeout: 15000 });
  const notice = await page.locator(".notice").innerText();
  await shot(page, "19-wispr-down-fallback");
  check("Wispr failure switches to browser speech with notice", /Browser speech se dobara boliye/.test(notice), notice);

  await ctx.close();
  await mb.close();
  sarvamMock.close();
  server.kill();
}

/* ================= Run D: public-link mode, a private demo per visitor ================= */
{
  const server = await startServer(3104, { DEMO_MODE: "per_visitor" });
  const base = "http://localhost:3104";
  const judgeA = await browser.newContext({ ...phone });
  const judgeB = await browser.newContext({ ...phone });
  const a = await judgeA.newPage();
  const b = await judgeB.newPage();
  await a.goto(base); await b.goto(base);
  await a.locator(".total-card .amount").waitFor();
  check("private demo note shown", await a.locator(".demo-note").isVisible());
  const r = await typeCommand(a, "Ramesh ne 120 ka saaman liya, udhaar");
  await a.getByText("₹1,890").first().waitFor({ timeout: 5000 }).catch(() => {});
  const aTotal = await a.locator(".total-card .amount").innerText();
  await b.reload();
  await b.locator(".total-card .amount").waitFor();
  const bTotal = await b.locator(".total-card .amount").innerText();
  check("judge A's entry stays in A's copy", aTotal === "₹1,890" && bTotal === "₹1,770", `A ${aTotal} · B ${bTotal} · ${r}`);
  await a.reload();
  await a.locator(".total-card .amount").waitFor();
  check("judge A's copy survives a reload", (await a.locator(".total-card .amount").innerText()) === "₹1,890");
  await shot(a, "20-private-demo");
  await judgeA.close(); await judgeB.close();
  server.kill();
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots: ${OUT}`);
process.exit(failed.length ? 1 : 0);
