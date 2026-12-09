/**
 * "Wispr" bridge (Mac, local only): lets hands-free mode start and stop the
 * Wispr Flow app by pressing its hands-free shortcut, so you can say "Wispr …
 * done" instead of pressing keys. Works only when Munim runs on the same Mac
 * (the server presses the keys there) and WISPR_BRIDGE_KEYS is set, e.g.
 * "control+option+space" (the shortcut set in Wispr Flow for hands-free).
 * macOS asks once to allow Terminal (or the app running Munim) under
 * Privacy & Security → Accessibility.
 */
import { execFile } from "node:child_process";

const KEY_CODES: Record<string, number> = {
  space: 49, return: 36, enter: 36, tab: 48, escape: 53, esc: 53,
  f13: 105, f14: 107, f15: 113, f16: 106, f17: 64, f18: 79, f19: 80,
};
const MODS: Record<string, string> = { control: "control down", ctrl: "control down", option: "option down", alt: "option down", command: "command down", cmd: "command down", shift: "shift down" };

/** AppleScript for a shortcut like "control+option+space" (null if it can't be pressed by a program, e.g. fn). */
export function shortcutScript(combo: string): string | null {
  const parts = combo.toLowerCase().split("+").map((p) => p.trim()).filter(Boolean);
  if (!parts.length || parts.includes("fn") || parts.includes("globe")) return null;
  const key = parts[parts.length - 1];
  const mods = parts.slice(0, -1).map((m) => MODS[m]);
  if (mods.some((m) => !m)) return null;
  const using = mods.length ? ` using {${mods.join(", ")}}` : "";
  if (key in KEY_CODES) return `tell application "System Events" to key code ${KEY_CODES[key]}${using}`;
  if (/^[a-z0-9]$/.test(key)) return `tell application "System Events" to keystroke "${key}"${using}`;
  return null;
}

export function bridgeFromEnv(env = process.env): { combo: string; script: string } | null {
  if (process.platform !== "darwin") return null;
  const combo = (env.WISPR_BRIDGE_KEYS || "").trim();
  const script = combo ? shortcutScript(combo) : null;
  return script ? { combo, script } : null;
}

/** Press the shortcut. Resolves with an error message Munim can show (e.g. missing Accessibility permission). */
export function pressShortcut(script: string): Promise<{ ok: true } | { ok: false; error: string }> {
  return new Promise((resolve) => {
    execFile("osascript", ["-e", script], { timeout: 5000 }, (err, _out, stderr) => {
      if (!err) return resolve({ ok: true });
      const msg = String(stderr || err.message);
      resolve({ ok: false, error: /not allowed|1002|assistive|accessibility/i.test(msg)
        ? "Mac ne key dabane ki permission nahi di. System Settings → Privacy & Security → Accessibility mein Terminal ko allow karein."
        : "Wispr Flow ka shortcut nahi dab paya." });
    });
  });
}

/** Only the Mac itself (not the shop's network, not the internet) may ask for key presses. */
export function isLocal(ip: string | undefined): boolean {
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}
