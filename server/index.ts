import { loadDotEnv } from "./env";
loadDotEnv();
import { openDb, DB_PATH } from "./db";
import { createApp, readConfig } from "./app";
import { createLlmParser } from "./llm";

const config = readConfig();
const db = openDb();
const llm = config.llmKey ? createLlmParser(config.llmKey, config.llmModel) : null;
const { app } = createApp(db, config, llm);
const port = Number(process.env.PORT) || 3000;

app.listen(port, () => {
  console.log(`Munim listening on http://localhost:${port}`);
  console.log(`  database: ${DB_PATH}`);
  console.log(`  speech:   ${config.wisprKey ? "Wispr Flow" : "Browser (Wispr key not set)"}`);
  console.log(`  voice:    ${config.sarvamKey ? `Sarvam ${config.sarvamModel}` : "Browser voice (Sarvam key not set)"}`);
  console.log(`  parser:   rules${config.llmKey ? ` + LLM (${config.llmModel})` : " only (LLM key not set)"}`);
});
