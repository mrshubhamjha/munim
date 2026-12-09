import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Request, Response } from "express";
import { openDb, type DB } from "./db";
import { Store } from "./store";
import { Flow, type LlmParse } from "./flow";
import { Payments } from "./payments";

/** Everything a request needs to talk to one shop's ledger. */
export interface Ctx {
  db: DB;
  store: Store;
  flow: Flow;
  payments: Payments;
}

/** Picks the ledger for a request. */
export interface CtxProvider {
  /** Called for every request, before any route: may set a cookie. */
  prepare(req: Request, res: Response): void;
  get(req: Request): Ctx;
  readonly mode: "shared" | "per_visitor";
  /** A stable id for the shop this request uses (bills remember it for payment webhooks). */
  keyOf?(req: Request): string;
  /** Reopen a shop by that id (a webhook has no cookie). Null if it no longer exists. */
  byKey?(key: string): Ctx | null;
}

export function makeCtx(db: DB, llm: LlmParse | null): Ctx {
  const store = new Store(db);
  return { db, store, flow: new Flow(store, llm), payments: new Payments(store) };
}

/** One ledger for everyone: local runs and `docker compose up`. */
export function sharedProvider(db: DB, llm: LlmParse | null = null): CtxProvider {
  const ctx = makeCtx(db, llm);
  return { mode: "shared", prepare: () => {}, get: () => ctx, keyOf: () => "shared", byKey: (k) => (k === "shared" ? ctx : null) };
}

export const DEMO_COOKIE = "munim_demo";
const ID_RE = /^[a-f0-9]{32}$/;
const DAY = 86_400_000;

export interface DemoPoolOptions {
  /** Open databases kept in memory (least recently used are closed). */
  maxOpen?: number;
  /** Demo files kept on disk; the least recently used are deleted beyond this. */
  maxFiles?: number;
  /** Demo files unused for this many days are deleted. */
  idleDays?: number;
  now?: () => number;
}

/**
 * A separate demo ledger per visitor, so judges never see each other's
 * entries. The visitor is identified by a random cookie (no login); each one
 * gets `<dir>/<id>.db`, seeded with the 5 demo customers on first use.
 */
export class DemoPool implements CtxProvider {
  readonly mode = "per_visitor" as const;
  private open = new Map<string, Ctx>(); // insertion order = LRU order
  private touched = new Map<string, number>();
  private maxOpen: number;
  private maxFiles: number;
  private idleMs: number;
  private now: () => number;

  constructor(private dir: string, private llm: LlmParse | null = null, opts: DemoPoolOptions = {}) {
    this.maxOpen = opts.maxOpen ?? 100;
    this.maxFiles = opts.maxFiles ?? 2000;
    this.idleMs = (opts.idleDays ?? 7) * DAY;
    this.now = opts.now ?? Date.now;
    fs.mkdirSync(dir, { recursive: true });
    this.cleanup();
  }

  prepare(req: Request, res: Response): void {
    const id = readCookie(req.headers.cookie, DEMO_COOKIE);
    if (id && ID_RE.test(id)) {
      (req as DemoRequest).demoId = id;
      return;
    }
    const fresh = crypto.randomBytes(16).toString("hex");
    (req as DemoRequest).demoId = fresh;
    const secure = req.secure ? "; Secure" : "";
    res.append("Set-Cookie", `${DEMO_COOKIE}=${fresh}; Path=/; Max-Age=${30 * 24 * 3600}; HttpOnly; SameSite=Lax${secure}`);
  }

  get(req: Request): Ctx {
    const id = (req as DemoRequest).demoId;
    if (!id || !ID_RE.test(id)) throw new Error("demo id missing: prepare() was not called");
    return this.ctxFor(id);
  }

  keyOf(req: Request): string {
    return `demo:${(req as DemoRequest).demoId}`;
  }

  byKey(key: string): Ctx | null {
    const id = key.startsWith("demo:") ? key.slice(5) : "";
    if (!ID_RE.test(id) || !fs.existsSync(this.file(id))) return null;
    return this.ctxFor(id);
  }

  /** Number of demo files on disk (for tests and logs). */
  count(): number {
    return this.files().length;
  }

  ctxFor(id: string): Ctx {
    let ctx = this.open.get(id);
    if (ctx) {
      this.open.delete(id);
      this.open.set(id, ctx); // most recently used
    } else {
      const file = this.file(id);
      if (!fs.existsSync(file)) this.makeRoom();
      ctx = makeCtx(openDb(file), this.llm); // seeds a new file
      this.open.set(id, ctx);
      while (this.open.size > this.maxOpen) {
        const [oldId, old] = this.open.entries().next().value as [string, Ctx];
        this.open.delete(oldId);
        old.db.close();
      }
    }
    this.touch(id);
    return ctx;
  }

  /** Delete demo files nobody has used for `idleDays`. Runs at start and hourly. */
  cleanup(): number {
    let removed = 0;
    const cutoff = this.now() - this.idleMs;
    for (const f of this.files()) {
      if (f.mtime < cutoff && !this.open.has(f.id)) {
        this.remove(f.id);
        removed++;
      }
    }
    return removed;
  }

  close(): void {
    for (const c of this.open.values()) c.db.close();
    this.open.clear();
  }

  private makeRoom(): void {
    let files = this.files();
    if (files.length < this.maxFiles) return;
    this.cleanup();
    files = this.files().filter((f) => !this.open.has(f.id)).sort((a, b) => a.mtime - b.mtime);
    while (files.length > 0 && this.files().length >= this.maxFiles) this.remove(files.shift()!.id);
  }

  /** Mark a demo as used (file mtime), at most once a minute. */
  private touch(id: string): void {
    const t = this.now();
    if (t - (this.touched.get(id) ?? 0) < 60_000) return;
    this.touched.set(id, t);
    try { fs.utimesSync(this.file(id), new Date(t), new Date(t)); } catch { /* ignore */ }
  }

  private remove(id: string): void {
    for (const ext of ["", "-wal", "-shm"]) {
      try { fs.unlinkSync(this.file(id) + ext); } catch { /* not there */ }
    }
    this.touched.delete(id);
  }

  private file(id: string): string {
    return path.join(this.dir, `${id}.db`);
  }

  private files(): { id: string; mtime: number }[] {
    return fs.readdirSync(this.dir)
      .filter((n) => /^[a-f0-9]{32}\.db$/.test(n))
      .map((n) => ({ id: n.slice(0, 32), mtime: fs.statSync(path.join(this.dir, n)).mtimeMs }));
  }
}

interface DemoRequest extends Request {
  demoId?: string;
}

export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
