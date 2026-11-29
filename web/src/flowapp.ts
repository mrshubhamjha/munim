/**
 * Wispr Flow's own app (Mac, Windows, phone keyboard) types what you say into
 * whatever text box has focus. When a whole sentence lands in Munim's text box
 * at once, that is a dictation, not typing: Munim sends it by itself and tags
 * the entry as heard via Wispr Flow. Per-device setting, guarded storage.
 */

const KEY = "munim.flowAutoSend";
export const FLOW_ENGINE = "wispr-app";
/** Wait this long after the text lands, so Flow can finish and the user can stop it. */
export const FLOW_SEND_DELAY_MS = 900;

export function getFlowAutoSend(): boolean {
  try { return localStorage.getItem(KEY) !== "0"; } catch { return true; }
}
export function setFlowAutoSend(on: boolean): void {
  try { localStorage.setItem(KEY, on ? "1" : "0"); } catch { /* ignore */ }
}

/** A change that adds several words at once (dictation or paste), not a keystroke. */
export function isBulkInsert(before: string, after: string): boolean {
  const added = after.length - before.length;
  return added >= 8 && /\s/.test(after.trim()) && after.startsWith(before.slice(0, Math.max(0, before.length - 1)));
}

const SEEN = "munim.flowSeen";
const MODE = "munim.flowMode";

/** Remember that Wispr Flow's app has typed into Munim on this device. */
export function markFlowSeen(): void {
  try { localStorage.setItem(SEEN, "1"); } catch { /* ignore */ }
}
export function flowSeen(): boolean {
  try { return localStorage.getItem(SEEN) === "1"; } catch { return false; }
}
/** "auto": use Flow once it has been seen here; "off": always the built-in mic. */
export function getFlowMode(): "auto" | "off" {
  try { return localStorage.getItem(MODE) === "off" ? "off" : "auto"; } catch { return "auto"; }
}
export function setFlowMode(m: "auto" | "off"): void {
  try { localStorage.setItem(MODE, m); } catch { /* ignore */ }
}
/** Should the mic button hand over to Wispr Flow (focus the text box) on this device? */
export function useFlowForMic(): boolean {
  return getFlowMode() === "auto" && flowSeen();
}
