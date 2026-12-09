/**
 * "Wispr" bridge (Mac, local only): hands-free mode starts and stops the Wispr
 * Flow app through its own links, wispr-flow://start-hands-free and
 * wispr-flow://stop-hands-free, so you can say "Wispr … done" instead of
 * pressing keys. Wispr then types into Munim's box, which sends it.
 * On when Munim runs on a Mac that has Wispr Flow installed (WISPR_BRIDGE=off
 * turns it off). Only requests from this Mac itself may use it.
 */
import { execFile } from "node:child_process";
import fs from "node:fs";

export const WISPR_LINKS = { start: "wispr-flow://start-hands-free", stop: "wispr-flow://stop-hands-free" } as const;

export function bridgeAvailable(env = process.env, exists: (p: string) => boolean = fs.existsSync): boolean {
  if (process.platform !== "darwin" || (env.WISPR_BRIDGE || "").trim().toLowerCase() === "off") return false;
  return exists("/Applications/Wispr Flow.app") || exists(`${env.HOME ?? ""}/Applications/Wispr Flow.app`);
}

/** Open a Wispr Flow link without bringing Wispr to the front (Munim's box keeps focus). */
export function openWispr(action: "start" | "stop"): Promise<{ ok: true } | { ok: false; error: string }> {
  return new Promise((resolve) => {
    execFile("open", ["-g", WISPR_LINKS[action]], { timeout: 5000 }, (err) =>
      resolve(err ? { ok: false, error: "Wispr Flow nahi khul paya. Kya Wispr Flow app chalu hai?" } : { ok: true }));
  });
}

/** Only the Mac itself (not the shop's network, not the internet) may start Wispr. */
export function isLocal(ip: string | undefined): boolean {
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}
