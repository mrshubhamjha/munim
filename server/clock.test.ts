import { describe, it, expect } from "vitest";
import { parseSaidAt, withSaidAt } from "./clock";
import { openDb } from "./db";
import { Store } from "./store";
import { Flow } from "./flow";

describe("offline entries keep the time they were said", () => {
  const now = Date.parse("2026-12-11T10:00:00Z");
  it("accepts a time in the last 7 days, ignores junk / future / too old", () => {
    expect(parseSaidAt("2026-12-11T08:15:30.000Z", now)).toBe("2026-12-11 08:15:30");
    expect(parseSaidAt("2026-12-11T10:00:30Z", now)).toBe("2026-12-11 10:00:00"); // clock a bit ahead: now
    expect(parseSaidAt("2026-12-12T10:00:00Z", now)).toBeNull();
    expect(parseSaidAt("2026-11-01T10:00:00Z", now)).toBeNull();
    expect(parseSaidAt("kal", now)).toBeNull();
    expect(parseSaidAt(undefined, now)).toBeNull();
  });

  it("an entry synced later is stamped with the said time, even across the AI wait", async () => {
    const flow = new Flow(new Store(openDb(":memory:")), Object.assign(async () => { await new Promise((r) => setTimeout(r, 20)); return null; }, { aiFirst: true }));
    const at = new Date(Date.now() - 3 * 3600_000).toISOString();
    const r = await withSaidAt(parseSaidAt(at), () => flow.handle({ text: "Ramesh ne 120 ka saaman liya udhaar" } as never));
    expect(r.type).toBe("saved");
    expect((r as { entry: { created_at: string } }).entry.created_at).toBe(at.replace("T", " ").slice(0, 19));
    const plain = await flow.handle({ text: "Ramesh ne 50 ka saaman liya udhaar" } as never);
    expect(Date.now() - Date.parse((plain as { entry: { created_at: string } }).entry.created_at + "Z")).toBeLessThan(60_000);
  });
});
