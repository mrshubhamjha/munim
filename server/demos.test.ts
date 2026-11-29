import { describe, it, expect, afterEach, beforeEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createApp } from "./app";
import { DemoPool, readCookie, DEMO_COOKIE } from "./demos";

let dir: string;
let pool: DemoPool | null = null;
let server: Server | null = null;

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "munim-demos-")); });
afterEach(() => {
  server?.close(); server = null;
  pool?.close(); pool = null;
  fs.rmSync(dir, { recursive: true, force: true });
});

async function start() {
  pool = new DemoPool(dir);
  const { app } = createApp(pool, { wisprKey: "", llmKey: "", llmModel: "x" });
  server = app.listen(0);
  await new Promise((r) => server!.once("listening", r));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

/** A tiny browser: keeps the demo cookie between requests. */
function visitor(base: string) {
  let cookie = "";
  const call = async (url: string, body?: unknown) => {
    const res = await fetch(base + url, {
      method: body === undefined ? "GET" : "POST",
      headers: { ...(cookie ? { cookie } : {}), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    return res;
  };
  return {
    call,
    total: async () => (await (await call("/api/state")).json()).totals.total_paise / 100,
    say: async (text: string) => (await call("/api/command", { text })).json(),
    get cookie() { return cookie; },
  };
}

describe("per-visitor demos", () => {
  it("gives each visitor a private, seeded copy", async () => {
    const base = await start();
    const a = visitor(base);
    const b = visitor(base);
    expect(await a.total()).toBe(1770);
    expect(await b.total()).toBe(1770);
    expect(a.cookie).toMatch(new RegExp(`^${DEMO_COOKIE}=[a-f0-9]{32}$`));
    expect(a.cookie).not.toBe(b.cookie);

    const s = await a.say("Ramesh ne 120 udhaar liya");
    expect(s.type).toBe("saved");
    expect(await a.total()).toBe(1890);
    expect(await b.total()).toBe(1770); // B doesn't see A's entry
    expect(pool!.count()).toBe(2);
  });

  it("reset only resets your own copy", async () => {
    const base = await start();
    const a = visitor(base);
    const b = visitor(base);
    await a.say("Ramesh ne 120 udhaar liya");
    await b.say("Rakesh ne 50 udhaar liya");
    await b.call("/api/reset", {});
    expect(await b.total()).toBe(1770);
    expect(await a.total()).toBe(1890);
  });

  it("keeps the copy when the visitor comes back (and after a restart)", async () => {
    const base = await start();
    const a = visitor(base);
    await a.say("Ramesh ne 120 udhaar liya");
    pool!.close(); // like a server restart: files stay on disk
    expect(await a.total()).toBe(1890);
  });

  it("the cookie is set on the page load, before any API call", async () => {
    const base = await start();
    const res = await fetch(`${base}/`);
    expect(res.headers.get("set-cookie")).toMatch(/munim_demo=[a-f0-9]{32}; Path=\/; Max-Age=2592000; HttpOnly; SameSite=Lax/);
  });

  it("ignores a forged cookie (no path tricks)", async () => {
    const base = await start();
    const res = await fetch(`${base}/api/state`, { headers: { cookie: `${DEMO_COOKIE}=../../etc/passwd` } });
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toMatch(/munim_demo=[a-f0-9]{32}/);
    expect(fs.readdirSync(dir).every((f) => /^[a-f0-9]{32}\.db(-wal|-shm)?$/.test(f))).toBe(true);
  });

  it("state says this is a private demo", async () => {
    const base = await start();
    expect((await (await visitor(base).call("/api/state")).json()).private_demo).toBe(true);
  });
});

describe("DemoPool housekeeping", () => {
  const id = (n: number) => n.toString(16).padStart(32, "0");

  it("deletes demos unused for a week", () => {
    let now = Date.now();
    pool = new DemoPool(dir, null, { now: () => now });
    pool.ctxFor(id(1));
    pool.close();
    now += 8 * 86_400_000;
    pool.ctxFor(id(2));
    expect(pool.cleanup()).toBe(1);
    expect(pool.count()).toBe(1);
  });

  it("caps the number of files, dropping the least recently used", () => {
    let now = Date.now();
    pool = new DemoPool(dir, null, { maxFiles: 3, maxOpen: 1, now: () => now });
    for (let i = 1; i <= 5; i++) { now += 120_000; pool.ctxFor(id(i)); }
    expect(pool.count()).toBe(3);
    expect(fs.existsSync(path.join(dir, `${id(1)}.db`))).toBe(false);
    expect(fs.existsSync(path.join(dir, `${id(5)}.db`))).toBe(true);
  });

  it("closes the least recently used open databases", () => {
    pool = new DemoPool(dir, null, { maxOpen: 2 });
    const first = pool.ctxFor(id(1));
    pool.ctxFor(id(2));
    pool.ctxFor(id(3));
    expect(first.db.open).toBe(false);
    expect(pool.ctxFor(id(1)).store.totals().total_paise).toBe(177000); // reopens from disk
  });
});

describe("readCookie", () => {
  it("finds a cookie among others", () => {
    expect(readCookie("a=1; munim_demo=abc; b=2", "munim_demo")).toBe("abc");
    expect(readCookie(undefined, "munim_demo")).toBeNull();
    expect(readCookie("x=1", "munim_demo")).toBeNull();
  });
});
