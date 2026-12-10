/**
 * When a command was really said. Entries made offline on the phone are sent
 * later; they keep the time they were said, not the time they reached the server.
 */
import { AsyncLocalStorage } from "node:async_hooks";

const said = new AsyncLocalStorage<{ at: string }>();

/** Accepts the phone's ISO time if it's in the last 7 days; else null (= now). */
export function parseSaidAt(v: unknown, now = Date.now()): string | null {
  if (typeof v !== "string") return null;
  const t = Date.parse(v);
  if (!Number.isFinite(t) || t > now + 60_000 || t < now - 7 * 86_400_000) return null;
  return new Date(Math.min(t, now)).toISOString().replace("T", " ").slice(0, 19);
}

/** Run fn with "now" set to at (SQLite "YYYY-MM-DD HH:MM:SS", UTC). */
export function withSaidAt<T>(at: string | null, fn: () => T): T {
  return at ? said.run({ at }, fn) : fn();
}

/** The time to stamp on a new row, or null for the database's own "now". */
export function saidAt(): string | null {
  return said.getStore()?.at ?? null;
}
