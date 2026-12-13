import { loadDotEnv } from "./env";
loadDotEnv();
import path from "node:path";
import { openDb, DB_PATH } from "./db";
import { createApp, readConfig } from "./app";
import { createLlmParser } from "./llm";
import { createGeminiIntentParser } from "./geminiIntent";
import { createSarvamIntentParser } from "./sarvamIntent";
import { chainParsers, type LlmParse } from "./flow";
import { DemoPool } from "./demos";
import { createPhotoReader, createGeminiPhotoReader } from "./importer";
import { PayLinks } from "./paylinks";
import { Accounts, AccountProvider, senderFromEnv } from "./accounts";
import { Razorpay, rzpFromEnv } from "./razorpay";
import { bridgeAvailable } from "./wisprBridge";
import { sharedProvider } from "./demos";

const config = readConfig();
// Understanding: an AI reads every sentence first and Munim's rules are the fallback (AI_FIRST=off: rules first).
// AI_ENGINES sets the order (default "sarvam,gemini"): Sarvam's Indian-language model first, Gemini if it fails.
const geminiAiKey = (process.env.GEMINI_API_KEY || "").trim();
const sarvamAiKey = (config.sarvamKey || "").trim();
const aiModel = (process.env.GEMINI_INTENT_MODEL || "gemini-3.5-flash-lite").trim();
const engines: { name: string; parse: LlmParse }[] = [];
for (const e of (process.env.AI_ENGINES || "sarvam,gemini").split(",").map((x) => x.trim().toLowerCase())) {
  if (e === "sarvam" && sarvamAiKey) {
    const m = (process.env.SARVAM_INTENT_MODEL || "sarvam-105b").trim();
    // A backup key (SARVAM_API_KEY_BACKUP) is asked only when the main one gives no answer.
    const backup = (config.sarvamBackupKey || "").trim();
    engines.push({ name: "Sarvam", parse: backup ? chainParsers([createSarvamIntentParser(sarvamAiKey, m), createSarvamIntentParser(backup, m)]) : createSarvamIntentParser(sarvamAiKey, m) });
  }
  if (e === "gemini" && geminiAiKey) engines.push({ name: "Gemini", parse: createGeminiIntentParser(geminiAiKey, [aiModel, ...(process.env.GEMINI_INTENT_FALLBACK_MODELS ?? "gemini-3.1-flash-lite").split(",").map((m) => m.trim()).filter((m) => m && m !== aiModel)]) });
}
const aiFirstOn = engines.length > 0 && (process.env.AI_FIRST || "").trim().toLowerCase() !== "off";
const aiLabel = engines.map((e) => e.name).join(" → ");
const llm = aiFirstOn
  ? Object.assign(chainParsers(engines.map((e) => e.parse)), { aiFirst: true })
  : config.llmKey ? createLlmParser(config.llmKey, config.llmModel) : null;
// DEMO_MODE=per_visitor (public link): every visitor gets a private copy of the demo shop.
const perVisitor = (process.env.DEMO_MODE || "").trim() === "per_visitor";
const demoDir = path.join(path.dirname(DB_PATH), "demos");
const pool = perVisitor ? new DemoPool(demoDir, llm) : null;
if (pool) setInterval(() => pool.cleanup(), 3_600_000).unref();
// Reading a photo of a handwritten khata needs a strong vision model: Gemini if its key is set, else Claude.
const geminiKey = (process.env.GEMINI_API_KEY || "").trim();
const visionModel = geminiKey
  ? (process.env.GEMINI_VISION_MODEL || "gemini-3.5-flash-lite").trim()
  : (process.env.LLM_VISION_MODEL || "claude-opus-5-5").trim();
const photoModels = [visionModel, ...(process.env.GEMINI_VISION_FALLBACK_MODELS ?? "gemini-3.1-flash-lite,gemini-3.5-flash,gemini-3.6-flash").split(",").map((m) => m.trim()).filter((m) => m && m !== visionModel)];
const photo = geminiKey ? createGeminiPhotoReader(geminiKey, photoModels)
  : config.llmKey ? createPhotoReader(config.llmKey, visionModel) : null;
// Short /p/<code> pay links, shared by every visitor (the customer isn't the shop's visitor).
const payLinks = new PayLinks(path.join(path.dirname(DB_PATH), "paylinks.db"));
// Shop login (mobile + OTP): each account gets its own ledger in data/shops/. Not logged in = demo.
const dataDir = path.dirname(DB_PATH);
const otpSender = senderFromEnv();
const accounts = new Accounts(path.join(dataDir, "accounts.db"), otpSender);
setInterval(() => accounts.cleanup(), 3_600_000).unref();
// Login is required unless ALLOW_DEMO=1 (then visitors who don't log in get the demo shop).
const allowDemo = (process.env.ALLOW_DEMO || "").trim() === "1";
const provider = new AccountProvider(accounts, pool ?? sharedProvider(openDb(), llm), path.join(dataDir, "shops"), llm, { requireLogin: !allowDemo });
const photoEngine = photo ? (geminiKey ? "Gemini" : "Claude") : null;
// Razorpay payment links for bills (optional): paid bills are detected by webhook or status checks.
const rzpCfg = rzpFromEnv();
const razorpay = rzpCfg ? new Razorpay(rzpCfg, path.join(dataDir, "razorpay.db")) : null;
const { app } = createApp(provider, config, llm, { photo, photoEngine, payLinks, razorpay, ai: aiFirstOn ? { engine: aiLabel, first: true } : config.llmKey ? { engine: "Claude", first: false } : null });
const port = Number(process.env.PORT) || 3000;

app.listen(port, () => {
  console.log(`Munim listening on http://localhost:${port}`);
  console.log(`  database: ${pool ? `one per visitor in ${demoDir} (${pool.count()} now)` : DB_PATH}`);
  console.log(`  speech:   ${config.wisprKey ? "Wispr Flow" : "Browser (Wispr key not set)"}`);
  console.log(`  voice:    ${config.sarvamKey ? `Sarvam ${config.sarvamModel}${config.sarvamBackupKey ? " (+ backup key)" : ""}` : "Browser voice (Sarvam key not set)"}`);
  console.log(`  parser:   ${aiFirstOn ? `AI first (${aiLabel}), rules as fallback` : `rules${config.llmKey ? ` + LLM (${config.llmModel})` : " only (no AI key)"}`}`);
  console.log(`  login:    ${allowDemo ? "optional (demo without login)" : "required"}, mobile + OTP (${otpSender.mode === "sms" ? "SMS via MSG91" : "TEST MODE: code shown on screen, set OTP_PROVIDER=msg91 for real SMS"})`);
  console.log(`  wispr:    ${bridgeAvailable() ? 'Wispr Flow app found: hands-free "Wispr … done" starts/stops it (this Mac only)' : "Wispr Flow app via the text box"}`);
  console.log(`  bills:    ${razorpay ? `Razorpay payment links (${razorpay.testMode ? "TEST mode" : "LIVE"})${rzpCfg?.webhookSecret ? " + webhook" : ", no webhook secret (status checks only)"}` : "shop UPI QR (Razorpay keys not set)"}`);
  console.log(`  import:   PDF, Excel, CSV, Tally XML, contacts${photo ? ` + khata photos (${visionModel})` : " (khata photos need GEMINI_API_KEY or LLM_API_KEY)"}`);
});
