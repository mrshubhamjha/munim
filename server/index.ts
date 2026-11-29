import { loadDotEnv } from "./env";
loadDotEnv();
import path from "node:path";
import { openDb, DB_PATH } from "./db";
import { createApp, readConfig } from "./app";
import { createLlmParser } from "./llm";
import { DemoPool } from "./demos";
import { createPhotoReader } from "./importer";
import { PayLinks } from "./paylinks";

const config = readConfig();
const llm = config.llmKey ? createLlmParser(config.llmKey, config.llmModel) : null;
// DEMO_MODE=per_visitor (public link): every visitor gets a private copy of the demo shop.
const perVisitor = (process.env.DEMO_MODE || "").trim() === "per_visitor";
const demoDir = path.join(path.dirname(DB_PATH), "demos");
const pool = perVisitor ? new DemoPool(demoDir, llm) : null;
if (pool) setInterval(() => pool.cleanup(), 3_600_000).unref();
// Reading a photo of a handwritten khata needs a strong vision model.
const visionModel = (process.env.LLM_VISION_MODEL || "claude-opus-5-5").trim();
const photo = config.llmKey ? createPhotoReader(config.llmKey, visionModel) : null;
// Short /p/<code> pay links, shared by every visitor (the customer isn't the shop's visitor).
const payLinks = new PayLinks(path.join(path.dirname(DB_PATH), "paylinks.db"));
const { app } = createApp(pool ?? openDb(), config, llm, { photo, payLinks });
const port = Number(process.env.PORT) || 3000;

app.listen(port, () => {
  console.log(`Munim listening on http://localhost:${port}`);
  console.log(`  database: ${pool ? `one per visitor in ${demoDir} (${pool.count()} now)` : DB_PATH}`);
  console.log(`  speech:   ${config.wisprKey ? "Wispr Flow" : "Browser (Wispr key not set)"}`);
  console.log(`  voice:    ${config.sarvamKey ? `Sarvam ${config.sarvamModel}` : "Browser voice (Sarvam key not set)"}`);
  console.log(`  parser:   rules${config.llmKey ? ` + LLM (${config.llmModel})` : " only (LLM key not set)"}`);
  console.log(`  import:   PDF, Excel, CSV, Tally XML, contacts${photo ? ` + khata photos (${visionModel})` : " (khata photos need LLM_API_KEY)"}`);
});
