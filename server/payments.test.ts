import { describe, it, expect, beforeEach } from "vitest";
import { openDb } from "./db";
import { Store } from "./store";
import { Payments, parseSms, SAMPLE_SMS } from "./payments";

let store: Store;
let pay: Payments;
beforeEach(() => { store = new Store(openDb(":memory:")); pay = new Payments(store); });
const bal = (name: string) => store.customers().find((c) => c.name === name)!.balance_paise / 100;

describe("parseSms", () => {
  it("HDFC style", () => expect(parseSms(SAMPLE_SMS[0].text)).toEqual({ amount: 120, payer: "R KUMAR", vpa: null, utr: "633412345678" }));
  it("SBI Info style, skips available balance", () => expect(parseSms(SAMPLE_SMS[1].text)).toEqual({ amount: 500, payer: "SUNITA SHARMA", vpa: "sunita.s@okicici", utr: "633498765432" }));
  it("received from … via UPI", () => expect(parseSms(SAMPLE_SMS[2].text)).toMatchObject({ amount: 500, payer: "IMRAN KHAN", utr: "633455551111" }));
  it("VPA only", () => expect(parseSms("Your a/c is credited by Rs 80 by VPA pinky.k99@ybl UPI Ref 611122223333")).toMatchObject({ amount: 80, vpa: "pinky.k99@ybl", utr: "611122223333" }));
  it("₹ symbol and commas", () => expect(parseSms("₹1,200 received from Sunita. UTR 612345678901").amount).toBe(1200));
  it("no amount", () => expect(parseSms("hello").amount).toBeNull());
});

describe("payment matching", () => {
  it("R KUMAR ₹120 matches Ramesh by alias, then the same UTR is ignored", () => {
    const r = pay.check(SAMPLE_SMS[0].text);
    expect(r.status).toBe("match");
    if (r.status !== "match") return;
    expect(r.matches[0].customer.name).toBe("Ramesh");
    expect(r.matches[0].via).toBe("alias");
    expect(r.reply).toBe("Ramesh ka 120 aaya, udhaar clear karein?");
    const c = pay.confirm({ customer_id: r.matches[0].customer.id, amount: 120, payer: "R KUMAR", utr: r.sms.utr });
    expect(c.ok).toBe(true);
    expect(c.reply).toBe("Ramesh ke 120 jama. 220 baaki.");
    expect(bal("Ramesh")).toBe(220);
    const again = pay.check(SAMPLE_SMS[0].text);
    expect(again.status).toBe("duplicate");
    expect(again.reply).toBe("Yeh payment pehle se darj hai.");
  });

  it("partial payment for Sunita by fuzzy name, saves alias and VPA", () => {
    const r = pay.check(SAMPLE_SMS[1].text);
    if (r.status !== "match") throw new Error(r.status);
    expect(r.matches[0].customer.name).toBe("Sunita didi");
    pay.confirm({ customer_id: r.matches[0].customer.id, amount: 500, payer: "SUNITA SHARMA", vpa: "sunita.s@okicici", utr: r.sms.utr });
    expect(bal("Sunita didi")).toBe(700);
    const s = store.customers().find((c) => c.name === "Sunita didi")!;
    expect(s.aliases).toEqual(expect.arrayContaining(["SUNITA SHARMA", "sunita.s@okicici"]));
  });

  it("seeded UTR sample is a duplicate", () => {
    expect(pay.check(SAMPLE_SMS[2].text).status).toBe("duplicate");
  });

  it("unknown payer falls back to open dues with the exact balance first", () => {
    const r = pay.check("Rs 150 received from XYZ TRADERS via UPI. Ref 699988887777");
    expect(r.status).toBe("choose");
    if (r.status !== "choose") return;
    expect(r.matches[0].customer.name).toBe("Rakesh");
    expect(r.matches.every((m) => m.customer.balance_paise > 0)).toBe(true);
  });

  it("confirm refuses a duplicate UTR", () => {
    const id = store.customers()[0].id;
    expect(pay.confirm({ customer_id: id, amount: 10, utr: "633455551111" }).ok).toBe(false);
  });
});
