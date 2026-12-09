import { describe, it, expect } from "vitest";
import { bridgeAvailable, isLocal, WISPR_LINKS } from "./wisprBridge";

describe("Wispr bridge", () => {
  it("uses Wispr Flow's own start/stop hands-free links", () => {
    expect(WISPR_LINKS).toEqual({ start: "wispr-flow://start-hands-free", stop: "wispr-flow://stop-hands-free" });
  });
  it("is on only on a Mac with Wispr Flow installed, unless turned off", () => {
    if (process.platform !== "darwin") return;
    expect(bridgeAvailable({ HOME: "/Users/x" }, (p) => p === "/Applications/Wispr Flow.app")).toBe(true);
    expect(bridgeAvailable({ HOME: "/Users/x" }, () => false)).toBe(false);
    expect(bridgeAvailable({ WISPR_BRIDGE: "off" }, () => true)).toBe(false);
  });
  it("only this Mac may start Wispr", () => {
    expect(isLocal("127.0.0.1")).toBe(true);
    expect(isLocal("::1")).toBe(true);
    expect(isLocal("192.168.0.5")).toBe(false);
    expect(isLocal(undefined)).toBe(false);
  });
});
