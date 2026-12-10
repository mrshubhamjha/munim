/**
 * Offline mode on the phone: entries said or typed without internet wait here
 * (with the time they were said) and go to Munim in order when the net is back.
 */
export interface Queued { id: string; text: string; engine: string; said_at: string; shop: string }

const KEY = "munim.outbox";
const listeners = new Set<() => void>();

export function outbox(): Queued[] {
  try { return JSON.parse(localStorage.getItem(KEY) || "[]") as Queued[]; } catch { return []; }
}
function save(list: Queued[]) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* storage full: nothing to do */ }
  listeners.forEach((f) => f());
}
export function enqueue(text: string, engine: string, shop: string): Queued {
  const q: Queued = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, text, engine, said_at: new Date().toISOString(), shop };
  save([...outbox(), q]);
  return q;
}
export function dequeue(id: string) { save(outbox().filter((q) => q.id !== id)); }
export function pendingFor(shop: string): Queued[] { return outbox().filter((q) => q.shop === shop); }
export function onOutboxChange(f: () => void): () => void { listeners.add(f); return () => { listeners.delete(f); }; }

/** True when the error means "no internet" (not a server error). */
export function isOfflineError(e: unknown): boolean {
  return !navigator.onLine || e instanceof TypeError;
}

/** Forget the cached khata (on logout / switching shop). */
export function clearCachedData() {
  navigator.serviceWorker?.controller?.postMessage("clear-data");
  void caches?.delete?.("munim-api").catch(() => undefined);
}

export function registerOffline() {
  if (!("serviceWorker" in navigator) || import.meta.env.DEV) return;
  window.addEventListener("load", () => { navigator.serviceWorker.register("/sw.js").catch(() => undefined); });
}
