import express from "express";
import path from "node:path";
import fs from "node:fs";
import { resetDemo, type DB } from "./db";
import { Store } from "./store";
import { parseCommand } from "./parser";

export interface AppConfig {
  wisprKey: string;
  llmKey: string;
  llmModel: string;
}

export function readConfig(env = process.env): AppConfig {
  return {
    wisprKey: (env.WISPR_API_KEY || "").trim(),
    llmKey: (env.LLM_API_KEY || "").trim(),
    llmModel: (env.LLM_MODEL || "claude-haiku-5-5").trim(),
  };
}

export function createApp(db: DB, config: AppConfig = readConfig()) {
  const store = new Store(db);
  const app = express();
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.get("/api/state", (_req, res) => {
    res.json({
      shop: store.shop(),
      totals: store.totals(),
      keys: { wispr: !!config.wisprKey, llm: !!config.llmKey },
    });
  });

  app.put("/api/shop", (req, res) => {
    const { name, upi_id, reply_language, stt_engine } = req.body ?? {};
    const patch: Record<string, unknown> = {};
    if (typeof name === "string" && name.trim()) patch.name = name.trim();
    if (typeof upi_id === "string") patch.upi_id = upi_id.trim();
    if (["hi", "mr", "en"].includes(reply_language)) patch.reply_language = reply_language;
    if (["wispr", "browser"].includes(stt_engine)) patch.stt_engine = stt_engine;
    res.json(store.updateShop(patch));
  });

  app.post("/api/reset", (_req, res) => {
    resetDemo(db);
    res.json({ ok: true });
  });

  app.get("/api/customers", (_req, res) => {
    res.json(store.customers().sort((a, b) => b.balance_paise - a.balance_paise));
  });

  app.get("/api/customers/:id", (req, res) => {
    const c = store.customer(Number(req.params.id));
    if (!c) return res.status(404).json({ error: "not found" });
    res.json({ customer: c, entries: store.entriesFor(c.id) });
  });

  // Rule parser only (debug / text box).
  app.post("/api/parse", (req, res) => {
    const text = String(req.body?.text ?? "");
    const names = store.customers().flatMap((c) => [c.name, ...c.aliases]);
    res.json(parseCommand(text, names));
  });

  // Activity since a UTC timestamp (the client sends its local midnight).
  app.get("/api/activity", (req, res) => {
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

  return { app, store };
}
