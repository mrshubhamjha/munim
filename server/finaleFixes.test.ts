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

describe("adding a new customer by voice", () => {
  it("'Mohan naya customer hai 98…' adds Mohan with the number; repeats don't duplicate", async () => {
    const store = new Store(openDb(":memory:"));
    const f = new Flow(store);
    const r = await f.handle({ text: "Mohan naya customer hai 9876543210" } as never);
    expect(r.reply).toBe("Mohan naya customer jod diya, number 98765 43210.");
    expect(store.customers().find((c) => c.name === "Mohan")?.phone).toBe("9876543210");
    for (const t of ["naya customer Mohan", "Mohan ko add karo", "new customer Mohan"]) {
      expect((await f.handle({ text: t } as never)).reply).toMatch(/Mohan pehle se khate mein hai/);
    }
    expect(store.customers().filter((c) => c.name === "Mohan")).toHaveLength(1);
    expect((await f.handle({ text: "Gopal naam se naya khata kholo" } as never)).reply).toBe("Gopal naya customer jod diya.");
    expect((await f.handle({ text: "naya customer" } as never)).reply).toMatch(/naam boliye/);
  });

  it("doesn't steal normal entries", async () => {
    const f = new Flow(new Store(openDb(":memory:")));
    expect((await f.handle({ text: "Ramesh ne 120 ka saaman liya udhaar" } as never)).type).toBe("saved");
    expect((await f.handle({ text: "Ramesh ka number 9822110772 hai" } as never)).reply).toMatch(/number 98221 10772 save/);
  });
});
