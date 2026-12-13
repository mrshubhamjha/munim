import { describe, it, expect, afterEach } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { openDb } from "./db";
import { createApp } from "./app";
import { synthesizeSarvam, AudioCache, SARVAM_URL } from "./tts";

const servers: Server[] = [];
afterEach(() => { servers.splice(0).forEach((s) => s.close()); });
const listen = async (s: Server) => { servers.push(s); await new Promise((r) => s.listen(0, () => r(null))); return `http://127.0.0.1:${(s.address() as AddressInfo).port}`; };

describe("synthesizeSarvam", () => {
  it("sends the documented request and decodes audio", async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const fake = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify({ request_id: "r1", audios: [Buffer.from("ID3audio").toString("base64")] }), { status: 200 });
    }) as unknown as typeof fetch;
    const buf = await synthesizeSarvam({ apiKey: "SK", model: "bulbul:v3" }, "रमेश के 120 रुपये उधार लिख दिए.", "hi", 1, fake);
    expect(buf.toString()).toBe("ID3audio");
    expect(seen!.url).toBe(SARVAM_URL);
    expect((seen!.init.headers as Record<string, string>)["api-subscription-key"]).toBe("SK");
    expect(JSON.parse(String(seen!.init.body))).toEqual({
      text: "रमेश के 120 रुपये उधार लिख दिए.", language_code: "hi-IN", model: "bulbul:v3", pace: 1, output_audio_codec: "mp3", speech_sample_rate: 22050, enable_preprocessing: true,
    });
  });
  it("maps Marathi, passes a speaker and clamps pace", async () => {
    let body: Record<string, unknown> = {};
    const fake = (async (_u: string, init: RequestInit) => { body = JSON.parse(String(init.body)); return new Response(JSON.stringify({ audios: ["AA=="] })); }) as unknown as typeof fetch;
    await synthesizeSarvam({ apiKey: "k", model: "bulbul:v3", speaker: "priya" }, "x", "mr", 9, fake);
    expect(body).toMatchObject({ language_code: "mr-IN", speaker: "priya", pace: 2 });
  });
  it("throws with the error code", async () => {
    const fake = (async () => new Response(JSON.stringify({ error: { message: "no credits", code: "insufficient_quota_error" } }), { status: 402 })) as unknown as typeof fetch;
    await expect(synthesizeSarvam({ apiKey: "k", model: "bulbul:v3" }, "x", "hi", 1, fake)).rejects.toMatchObject({ status: 402, message: "insufficient_quota_error" });
  });
});

describe("AudioCache", () => {
  it("evicts the least recently used", () => {
    const c = new AudioCache(2);
    c.set("a", Buffer.from("1")); c.set("b", Buffer.from("2")); c.get("a"); c.set("c", Buffer.from("3"));
    expect(c.get("b")).toBeUndefined();
    expect(c.get("a")?.toString()).toBe("1");
  });
});

describe("/api/tts", () => {
  it("returns 501 key not set without a key, and state says tts false", async () => {
    const { app } = createApp(openDb(":memory:"), { wisprKey: "", llmKey: "", llmModel: "x" });
    const base = await listen(http.createServer(app));
    const r = await fetch(`${base}/api/tts`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "नमस्ते" }) });
    expect(r.status).toBe(501);
    expect((await (await fetch(`${base}/api/state`)).json()).keys.tts).toBe(false);
  });

  it("proxies to Sarvam, caches repeats, rejects bad text", async () => {
    let calls = 0;
    const mock = http.createServer((req, res) => {
      calls++;
      let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => {
        res.end(JSON.stringify({ audios: [Buffer.from(`mp3:${JSON.parse(b).text}`).toString("base64")] }));
      });
    });
    process.env.SARVAM_API_URL = `${await listen(mock)}/tts`;
    try {
      const { app } = createApp(openDb(":memory:"), { wisprKey: "", llmKey: "", llmModel: "x", sarvamKey: "k", sarvamModel: "bulbul:v3" });
      const base = await listen(http.createServer(app));
      const post = (body: unknown) => fetch(`${base}/api/tts`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      expect((await (await fetch(`${base}/api/state`)).json()).keys.tts).toBe(true);
      const r1 = await post({ text: "नमस्ते", lang: "hi" });
      expect(r1.status).toBe(200);
      expect(r1.headers.get("content-type")).toBe("audio/mpeg");
      expect(Buffer.from(await r1.arrayBuffer()).toString()).toBe("mp3:नमस्ते");
      await post({ text: "नमस्ते", lang: "hi" });
      expect(calls).toBe(1); // second request served from cache
      expect((await post({ text: "x".repeat(501), lang: "hi" })).status).toBe(400);
      expect((await post({ text: "", lang: "hi" })).status).toBe(400);
    } finally {
      delete process.env.SARVAM_API_URL;
    }
  });

  it("uses the backup Sarvam key when the main one is out of credit", async () => {
    const keys: string[] = [];
    const mock = http.createServer((req, res) => {
      const k = String(req.headers["api-subscription-key"]); keys.push(k);
      let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => {
        if (k === "main") { res.statusCode = 402; return res.end(JSON.stringify({ error: { code: "insufficient_credits" } })); }
        res.end(JSON.stringify({ audios: [Buffer.from(`mp3:${JSON.parse(b).text}`).toString("base64")] }));
      });
    });
    process.env.SARVAM_API_URL = `${await listen(mock)}/tts`;
    try {
      const { app } = createApp(openDb(":memory:"), { wisprKey: "", llmKey: "", llmModel: "x", sarvamKey: "main", sarvamBackupKey: "backup", sarvamModel: "bulbul:v3" });
      const base = await listen(http.createServer(app));
      const r = await fetch(`${base}/api/tts`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "Ramesh", lang: "en" }) });
      expect(r.status).toBe(200);
      expect(Buffer.from(await r.arrayBuffer()).toString()).toBe("mp3:Ramesh");
      expect(keys).toEqual(["main", "backup"]);
    } finally {
      delete process.env.SARVAM_API_URL;
    }
  });
});
