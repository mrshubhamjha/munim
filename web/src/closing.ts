/**
 * Closing-time summary: at the shop's closing time Munim reads out the day's
 * hisaab once. The time is a per-device setting (localStorage); every access is
 * guarded because storage can be blocked.
 */

const TIME_KEY = "munim.closingTime";
const DONE_KEY = "munim.summaryShownOn";
export const DEFAULT_CLOSING = "21:00";

function read(k: string): string | null {
  try { return localStorage.getItem(k); } catch { return null; }
}
function write(k: string, v: string): void {
  try { localStorage.setItem(k, v); } catch { /* ignore */ }
}

/** "HH:MM", or "" when the closing summary is off. */
export function getClosingTime(): string {
  const v = read(TIME_KEY);
  return v === null ? DEFAULT_CLOSING : v;
}
export function setClosingTime(v: string): void {
  write(TIME_KEY, v);
}

function dayKey(now: Date): string {
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
}

/** True once the local time has passed the closing time today. */
export function isAfterClosing(closing: string, now = new Date()): boolean {
  const m = /^(\d{1,2}):(\d{2})$/.exec(closing);
  if (!m) return false;
  return now.getHours() * 60 + now.getMinutes() >= Number(m[1]) * 60 + Number(m[2]);
}

/** Should the closing summary pop up now? (After closing, not yet shown today.) */
export function closingSummaryDue(now = new Date()): boolean {
  const t = getClosingTime();
  return !!t && isAfterClosing(t, now) && read(DONE_KEY) !== dayKey(now);
}

export function markClosingSummaryShown(now = new Date()): void {
  write(DONE_KEY, dayKey(now));
}
