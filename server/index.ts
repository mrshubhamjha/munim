import { loadDotEnv } from "./env";
loadDotEnv();
import path from "node:path";
import { openDb, DB_PATH } from "./db";
import { createApp, readConfig } from "./app";
import { createLlmParser } from "./llm";
import { DemoPool } from "./demos";

const config = readConfig();
const llm = config.llmKey ? createLlmParser(config.llmKey, config.llmModel) : null;
// DEMO_MODE=per_visitor (public link): every visitor gets a private copy of the demo shop.
const perVisitor = (process.env.DEMO_MODE || "").trim() === "per_visitor";
const demoDir = path.join(path.dirname(DB_PATH), "demos");
const pool = perVisitor ? new DemoPool(demoDir, llm) : null;
if (pool) setInterval(() => pool.cleanup(), 3_600_000).unref();
const { app } = createApp(pool ?? openDb(), config, llm);
const port = Number(process.env.PORT) || 3000;

app.listen(port, () => {
  console.log(`Munim listening on http://localhost:${port}`);
  console.log(`  database: ${pool ? `one per visitor in ${demoDir} (${pool.count()} now)` : DB_PATH}`);
  console.log(`  speech:   ${config.wisprKey ? "Wispr Flow" : "Browser (Wispr key not set)"}`);
  console.log(`  voice:    ${config.sarvamKey ? `Sarvam ${config.sarvamModel}` : "Browser voice (Sarvam key not set)"}`);
  console.log(`  parser:   rules${config.llmKey ? ` + LLM (${config.llmModel})` : " only (LLM key not set)"}`);
});
