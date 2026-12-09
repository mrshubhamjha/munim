import { describe, it, expect, afterEach } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { openDb } from "./db";
import { createApp } from "./app";
import { transcribeWithWispr, buildDictionary, WISPR_URL } from "./wispr";

let server: Server | null = null;
afterEach(() => { server?.close(); server = null; });

async function start(wisprKey: string) {
  const { app } = createApp(openDb(":memory:"), { wisprKey, llmKey: "", llmModel: "x" });
  server = app.listen(0);
  await new Promise((r) => server!.once("listening", r));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

describe("/api/stt", () => {
  it("returns 501 key not set without a key", async () => {
    const base = await start("");
    const res = await fetch(`${base}/api/stt`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ audio: "AAAA" }) });
    expect(res.status).toBe(501);
    expect(await res.json()).toEqual({ error: "key not set" });
  });

  it("state reports whether the Wispr key is set", async () => {
    const base = await start("");
    expect((await (await fetch(`${base}/api/state`)).json()).keys.wispr).toBe(false);
  });

  it("health works", async () => {
    const base = await start("");
    expect(await (await fetch(`${base}/api/health`)).json()).toMatchObject({ ok: true });
  });
});

describe("transcribeWithWispr", () => {
  it("sends the documented request and reads text", async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const fake = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify({ id: "x", text: "Ramesh ne 120 udhaar liya", detected_language: "hi", total_time: 400 }), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await transcribeWithWispr("KEY", "UklGRg==", "hi", ["Ramesh", "Rakesh"], fake);
    expect(r.text).toBe("Ramesh ne 120 udhaar liya");
    expect(seen!.url).toBe(WISPR_URL);
    expect((seen!.init.headers as Record<string, string>).Authorization).toBe("Bearer KEY");
    const body = JSON.parse(String(seen!.init.body));
    expect(body).toEqual({
      audio: "UklGRg==",
      language: ["hi", "en"],
      context: { app: { name: "Munim khata", type: "other" }, dictionary_context: ["Ramesh", "Rakesh"] },
    });
  });

  it("throws on an error status", async () => {
    const fake = (async () => new Response(JSON.stringify({ detail: "Error running inference" }), { status: 500 })) as unknown as typeof fetch;
    await expect(transcribeWithWispr("KEY", "x", "en", [], fake)).rejects.toThrow("Error running inference");
  });

  it("times out as a WisprError 504", async () => {
    const fake = ((_u: string, init: RequestInit) =>
      new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))))) as unknown as typeof fetch;
    const p = transcribeWithWispr("KEY", "x", "en", [], fake);
    await expect(p).rejects.toMatchObject({ status: 504 });
  }, 12_000);

  it("dictionary has names, tags and aliases", () => {
    const d = buildDictionary([{ name: "Ramesh", tag: "chashme wala", aliases: ["R KUMAR"] }]);
    expect(d).toEqual(expect.arrayContaining(["Ramesh", "chashme wala", "R KUMAR", "udhaar"]));
  });
});

import { RateLimiter } from "./ratelimit";
describe("RateLimiter", () => {
  it("allows 20 per minute per IP, then blocks", () => {
    let t = Date.UTC(2026, 10, 27, 10);
    const rl = new RateLimiter(20, 1000, () => t);
    for (let i = 0; i < 20; i++) expect(rl.allow("a")).toBe(true);
    expect(rl.allow("a")).toBe(false);
    expect(rl.allow("b")).toBe(true);
    t += 61_000;
    expect(rl.allow("a")).toBe(true);
  });
  it("enforces the daily cap across IPs", () => {
    const rl = new RateLimiter(100, 3, () => Date.UTC(2026, 10, 27, 10));
    expect([rl.allow("a"), rl.allow("b"), rl.allow("c"), rl.allow("d")]).toEqual([true, true, true, false]);
  });
});
