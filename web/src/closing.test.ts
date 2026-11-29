import { describe, it, expect, beforeEach } from "vitest";
import { closingSummaryDue, getClosingTime, isAfterClosing, markClosingSummaryShown, setClosingTime } from "./closing";

const mem = new Map<string, string>();
beforeEach(() => {
  mem.clear();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
  } as Storage;
});

describe("closing-time summary", () => {
  it("defaults to 9 pm", () => expect(getClosingTime()).toBe("21:00"));
  it("compares local time to the closing time", () => {
    expect(isAfterClosing("21:00", new Date(2026, 10, 29, 20, 59))).toBe(false);
    expect(isAfterClosing("21:00", new Date(2026, 10, 29, 21, 0))).toBe(true);
    expect(isAfterClosing("bad", new Date())).toBe(false);
  });
  it("is due once per day after closing", () => {
    const late = new Date(2026, 10, 29, 21, 30);
    expect(closingSummaryDue(late)).toBe(true);
    markClosingSummaryShown(late);
    expect(closingSummaryDue(late)).toBe(false);
    expect(closingSummaryDue(new Date(2026, 10, 30, 21, 30))).toBe(true);
  });
  it("never fires when turned off", () => {
    setClosingTime("");
    expect(closingSummaryDue(new Date(2026, 10, 29, 23, 0))).toBe(false);
  });
  it("works when storage throws", () => {
    (globalThis as unknown as { localStorage: Storage }).localStorage = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } } as unknown as Storage;
    expect(getClosingTime()).toBe("21:00");
    expect(() => markClosingSummaryShown()).not.toThrow();
  });
});
