import { describe, it, expect } from "vitest";
import { openDb } from "./db";
import { Store } from "./store";
import { Flow } from "./flow";
import { nameScore } from "./parser/names";

const flow = () => new Flow(new Store(openDb(":memory:")));
const say = (f: Flow, text: string) => f.handle({ text } as never);

describe("off-script sentences mentors may try", () => {
  it("a short new name that only sounds like a customer asks instead of saving to them", async () => {
    expect(nameScore("Mohan", "Munna")).toBeLessThan(0.9);
    expect(nameScore("Pinki", "Pinky")).toBeGreaterThanOrEqual(0.9);
  });

  it("'adha sau' is 50", async () => {
    const r = await say(flow(), "Rakesh ka adha sau baaki karo");
    expect(r.reply).toMatch(/\b50\b/);
  });

  it("'kis kis ka baaki hai' names the people who owe", async () => {
    for (const t of ["kis kis ka baaki hai", "kaun kaun udhaar dena hai", "who owes money"]) {
      const r = await say(flow(), t);
      expect(r.type).toBe("answer");
      expect(r.reply).toMatch(/Sunita didi 1,200/);
    }
  });

  it("'kal ka hisaab' is yesterday's summary, not a customer called Kallu", async () => {
    const f = flow();
    const r = await say(f, "kal ka hisaab");
    expect(r.type).toBe("summary");
    expect(r.reply).toMatch(/^Kal /);
    expect((await say(f, "aaj ka hisaab")).reply).toMatch(/^Aaj /);
  });
});
