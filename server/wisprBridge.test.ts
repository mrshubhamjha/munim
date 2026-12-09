import { describe, it, expect } from "vitest";
import { shortcutScript, isLocal } from "./wisprBridge";

describe("Wispr bridge", () => {
  it("turns a shortcut into an AppleScript key press", () => {
    expect(shortcutScript("control+option+space")).toBe('tell application "System Events" to key code 49 using {control down, option down}');
    expect(shortcutScript("cmd+shift+k")).toBe('tell application "System Events" to keystroke "k" using {command down, shift down}');
    expect(shortcutScript("f18")).toBe('tell application "System Events" to key code 79');
  });
  it("refuses fn and unknown keys", () => {
    expect(shortcutScript("fn")).toBeNull();
    expect(shortcutScript("fn+space")).toBeNull();
    expect(shortcutScript("hyper+space")).toBeNull();
    expect(shortcutScript('control+"; do shell script "x')).toBeNull();
  });
  it("only this Mac may press keys", () => {
    expect(isLocal("127.0.0.1")).toBe(true);
    expect(isLocal("::1")).toBe(true);
    expect(isLocal("192.168.0.5")).toBe(false);
    expect(isLocal(undefined)).toBe(false);
  });
});
