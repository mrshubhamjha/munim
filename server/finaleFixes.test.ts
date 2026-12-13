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

describe("settings and request input checks", async () => {
  const http = await import("node:http");
  const { createApp } = await import("./app");
  const start = async () => {
    const { app } = createApp(openDb(":memory:"), { wisprKey: "", llmKey: "", llmModel: "x" });
    const srv = http.createServer(app);
    await new Promise<void>((r) => srv.listen(0, r));
    const base = `http://localhost:${(srv.address() as { port: number }).port}`;
    const put = (b: unknown) => fetch(`${base}/api/shop`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
    return { base, put, srv };
  };

  it("rejects a junk UPI ID and an empty name; trims a long name and strips tags", async () => {
    const { put, srv } = await start();
    try {
      for (const bad of ["abc", "my shop@okaxis", "a@", "@okaxis"]) expect((await put({ upi_id: bad })).status).toBe(400);
      expect((await put({ upi_id: "sharma.kirana@okaxis" })).status).toBe(200);
      expect((await put({ name: "   " })).status).toBe(400);
      const r = await (await put({ name: "<b>Gupta</b> " + "X".repeat(100) })).json();
      expect(r.name.startsWith("bGupta/b")).toBe(true);
      expect(r.name.length).toBeLessThanOrEqual(60);
    } finally { srv.close(); }
  });

  it("broken JSON is a 400, not a server error", async () => {
    const { base, srv } = await start();
    try {
      const r = await fetch(`${base}/api/command`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{not json" });
      expect(r.status).toBe(400);
    } finally { srv.close(); }
  });
});

describe("a new shop without a UPI ID", () => {
  it("reminders and bills have no broken pay link; '1 customer' reads right", async () => {
    const store = new Store(openDb(":memory:", { seed: false }));
    expect(store.shop().upi_id).toBeFalsy();
    const f = new Flow(store);
    await f.handle({ text: "Mohan naya customer hai 9876543210" } as never);
    const saved = await f.handle({ text: "Mohan ne 120 ka saaman liya udhaar" } as never);
    expect(saved.type).toBe("saved");
    const mohan = store.customers().find((c) => c.name === "Mohan")!;
    const r = f.buildReminder(mohan);
    expect(r.upi_link).toBe("");
    expect(r.message).not.toMatch(/upi:|pa=|http/);
    expect(r.message).toMatch(/120/);
    expect((await f.handle({ text: "sabka total batao" } as never)).reply).toMatch(/1 customer par/);
    const bill = await f.handle({ text: "Mohan ko bill banao 2 kilo chawal 120" } as never);
    expect(bill.type).toBe("bill");
    expect(JSON.stringify(bill)).not.toMatch(/pa=&|upi:\/\/pay\?pa=&/);
  });
});
