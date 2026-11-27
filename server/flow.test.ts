import { describe, it, expect, beforeEach } from "vitest";
import { openDb } from "./db";
import { Store } from "./store";
import { Flow, type Step, type Draft } from "./flow";

let store: Store;
let flow: Flow;
const say = (text: string, draft?: Draft | null) => flow.handle({ text, engine: "test", draft });
const tap = (draft: Draft, choice: string) => flow.handle({ text: "", draft, choice });
const bal = (name: string) => store.customers().find((c) => c.name === name)!.balance_paise / 100;
function q(s: Step) {
  expect(s.type).toBe("question");
  if (s.type !== "question") throw new Error("not a question");
  return s;
}

beforeEach(() => {
  store = new Store(openDb(":memory:"));
  flow = new Flow(store);
});

describe("seed data", () => {
  it("has 5 customers with the spec balances", () => {
    expect(store.customers()).toHaveLength(5);
    expect(bal("Ramesh")).toBe(340);
    expect(bal("Rakesh")).toBe(150);
    expect(bal("Sunita didi")).toBe(1200);
    expect(bal("Pinky")).toBe(80);
    expect(bal("Imran bhai")).toBe(0);
  });
});

describe("acceptance: core voice flow", () => {
  it("adds ₹120 credit to Ramesh and speaks the new total", async () => {
    const s = await say("Ramesh ne 120 ka saaman liya, udhaar");
    expect(s.type).toBe("saved");
    expect(s.reply).toBe("Ramesh ke 120 rupaye udhaar likh diye. Ab kul 460 baaki.");
    expect(bal("Ramesh")).toBe(460);
    if (s.type === "saved") expect(s.entry.transcript).toBe("Ramesh ne 120 ka saaman liya, udhaar");
  });

  it("records a ₹150 payment from 'dedh sau de diye'", async () => {
    const s = await say("Ramesh ne dedh sau de diye");
    expect(s.type).toBe("saved");
    if (s.type === "saved") expect(s.entry).toMatchObject({ type: "payment", amount_paise: 15000 });
    expect(s.reply).toBe("Ramesh ke 150 jama. 190 baaki.");
  });

  it("saves 210 not 120 after a correction", async () => {
    const s = await say("Ramesh ne 120... nahi, 210 udhaar");
    if (s.type !== "saved") throw new Error(s.type);
    expect(s.entry.amount_paise).toBe(21000);
  });

  it("asks '17 ya 70?' for sattar and saves only after a choice", async () => {
    const s = q(await say("Ramesh ne sattar rupaye liye"));
    expect(s.reply).toBe("17 ya 70?");
    expect(bal("Ramesh")).toBe(340);
    const done = await say("sattar", s.draft);
    expect(done.type).toBe("saved");
    expect(bal("Ramesh")).toBe(410);
  });

  it("tapping the other number picks it", async () => {
    const s = q(await say("Ramesh ne sattar rupaye liye"));
    const done = await tap(s.draft, "17");
    expect(done.type).toBe("saved");
    expect(bal("Ramesh")).toBe(357);
  });

  it("'Rakes ne 50 liya' asks Ramesh or Rakesh", async () => {
    const s = q(await say("Rakes ne 50 liya"));
    expect(s.reply).toMatch(/^(Rakesh ya Ramesh|Ramesh ya Rakesh)\?$/);
    expect(s.options.map((o) => o.label)).toEqual(expect.arrayContaining(["Ramesh", "Rakesh"]));
    const done = await say("Rakesh", s.draft);
    expect(done.type).toBe("saved");
    expect(bal("Rakesh")).toBe(200);
  });

  it("'Naresh ne 80 liya' asks if Naresh is new, and saves with a spoken number", async () => {
    const s = q(await say("Naresh ne 80 liya"));
    expect(s.reply).toBe("Naresh naya customer hai? Number boliye ya skip boliye.");
    const done = await say("98765 43210", s.draft);
    expect(done.type).toBe("saved");
    const naresh = store.customers().find((c) => c.name === "Naresh")!;
    expect(naresh.phone).toBe("9876543210");
    expect(naresh.balance_paise).toBe(8000);
  });

  it("new customer: skip saves without a phone", async () => {
    const s = q(await say("Naresh ne 80 liya"));
    const done = await say("skip", s.draft);
    expect(done.type).toBe("saved");
    expect(store.customers().find((c) => c.name === "Naresh")!.phone).toBeNull();
  });

  it("empty or noisy input saves nothing", async () => {
    const before = store.totals().total_paise;
    expect((await say("")).reply).toBe("Awaaz saaf nahi aayi, dobara boliye.");
    expect((await say("hmm")).type).toBe("noise");
    expect(store.totals().total_paise).toBe(before);
  });

  it("answers balance and total", async () => {
    expect((await say("Ramesh ka kitna baaki hai?")).reply).toBe("Ramesh ke 340 rupaye baaki hain.");
    expect((await say("Total kitna udhaar hai?")).reply).toBe("Kul 1,770 rupaye udhaar baaki hai, 4 logon par.");
  });

  it("reminder opens wa.me with amount and UPI link", async () => {
    const s = await say("Ramesh ko reminder bhejo");
    if (s.type !== "reminder") throw new Error(s.type);
    expect(s.reply).toBe("Ramesh ko reminder bhej rahe hain.");
    expect(s.wa_link).toMatch(/^https:\/\/wa\.me\/919800000001\?text=/);
    expect(s.upi_link).toBe("upi://pay?pa=sharmakirana%40okaxis&pn=Sharma%20Kirana%20Store&am=340.00&tn=MUNIM-1");
    expect(decodeURIComponent(s.wa_link)).toContain("₹340");
    expect(decodeURIComponent(s.wa_link)).toContain("upi://pay");
  });

  it("Pinky (no phone) gets the no-number message and can add one", async () => {
    const s = q(await say("Pinky ko reminder bhejo"));
    expect(s.reply).toBe("Pinky ka number nahi hai. Number boliye ya skip boliye.");
    const done = await say("9 8 7 6 5 4 3 2 1 0", s.draft);
    expect(done.type).toBe("reminder");
    expect(done.reply).toMatch(/^Number save ho gaya\./);
  });

  it("undo removes the last entry", async () => {
    const s = await say("Ramesh ne 120 udhaar liya");
    if (s.type !== "saved") throw new Error(s.type);
    const u = flow.undo(s.entry.id);
    expect(u.reply).toBe("Pichli entry hata di.");
    expect(bal("Ramesh")).toBe(340);
  });

  it("'galat hai' undoes by voice", async () => {
    await say("Ramesh ne 120 udhaar liya");
    expect((await say("galat hai")).type).toBe("undone");
    expect(bal("Ramesh")).toBe(340);
  });

  it("'Nahi, 120 nahi, 210' corrects the last entry", async () => {
    await say("Ramesh ne 120 udhaar liya");
    const s = await say("Nahi, 120 nahi, 210");
    expect(s.reply).toBe("Theek hai, 210 kar diya.");
    expect(bal("Ramesh")).toBe(550);
  });

  it("asks 'Pakka …?' for an unusual amount", async () => {
    const s = q(await say("Ramesh ne 5000 udhaar liya"));
    expect(s.reply).toBe("Pakka 5,000?");
    expect(bal("Ramesh")).toBe(340);
    expect((await say("haan", s.draft)).type).toBe("saved");
    expect(bal("Ramesh")).toBe(5340);
  });

  it("'nahi' to an unusual amount saves nothing", async () => {
    const s = q(await say("Ramesh ne 15000 udhaar liya"));
    expect((await say("nahi", s.draft)).type).toBe("info");
    expect(bal("Ramesh")).toBe(340);
  });

  it("asks before saving when the verb is missing", async () => {
    const s = q(await say("Ramesh 120"));
    expect(s.reply).toBe("Ramesh ke 120 rupaye udhaar likhoon?");
    expect((await tap(s.draft, "yes")).type).toBe("saved");
  });

  it("low speech confidence shows the transcript first", async () => {
    const s = q(await flow.handle({ text: "Ramesh ne 120 udhaar liya", stt_confidence: 0.3 }));
    expect(s.reply).toBe("Yeh suna: Ramesh ne 120 udhaar liya. Sahi hai?");
    expect((await tap(s.draft, "yes")).type).toBe("saved");
  });

  it("unknown speech asks to rephrase", async () => {
    const s = await say("aaj mausam bahut accha hai");
    expect(s.type).toBe("unknown");
    expect(s.reply).toBe("Samjha nahi. Aise boliye: Ramesh ne 120 udhaar liya.");
  });

  it("a fresh command while a question is pending starts over", async () => {
    const s = q(await say("Ramesh ne sattar rupaye liye"));
    const next = await say("Pinky ka kitna baaki hai", s.draft);
    expect(next.reply).toBe("Pinky ke 80 rupaye baaki hain.");
  });

  it("replies in Marathi and English when set", async () => {
    store.updateShop({ reply_language: "mr" });
    expect((await say("Ramesh ka kitna baaki hai")).reply).toBe("Ramesh yanchi 340 rupaye baaki aahe.");
    store.updateShop({ reply_language: "en" });
    expect((await say("Ramesh ka kitna baaki hai")).reply).toBe("Ramesh owes 340 rupees.");
  });
});

describe("optional LLM fallback", () => {
  it("uses the LLM only when rules are unsure, and still applies the normal checks", async () => {
    let calls = 0;
    const llmFlow = new Flow(store, async () => {
      calls++;
      return { intent: "add_credit", customer_name: "Ramesh", customer_tag: null, amount: 60, amount_alternatives: [], note: null, confidence: 0.9 };
    });
    const s = await llmFlow.handle({ text: "woh chashme wale bhaiya saath rupaye ka le gaye the" });
    expect(s.type).toBe("saved");
    expect(bal("Ramesh")).toBe(400);
    await llmFlow.handle({ text: "Ramesh ne 120 udhaar liya" }); // clear: rules only
    expect(calls).toBe(1);
  });

  it("keeps the rule result when the LLM fails", async () => {
    const llmFlow = new Flow(store, async () => null);
    expect((await llmFlow.handle({ text: "aaj mausam accha hai" })).type).toBe("unknown");
  });

  it("skips the LLM when rate limited", async () => {
    let calls = 0;
    const llmFlow = new Flow(store, async () => { calls++; return null; });
    await llmFlow.handle({ text: "aaj mausam accha hai", allow_llm: false });
    expect(calls).toBe(0);
  });
});
