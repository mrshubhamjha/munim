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
    expect(store.customers()).toHaveLength(17); // 5 with balances + 12 regulars whose udhaar is settled (demo history)
    expect(store.customers().filter((c) => c.balance_paise !== 0)).toHaveLength(4);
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

describe("bulk reminders", () => {
  it("'Sabko reminder bhejo' gives a WhatsApp link per customer with a number, highest due first", async () => {
    const s = await say("Sabko reminder bhejo");
    expect(s.type).toBe("bulk_reminder");
    if (s.type !== "bulk_reminder") return;
    expect(s.items.map((i) => i.name)).toEqual(["Sunita didi", "Ramesh", "Rakesh"]);
    expect(s.items.every((i) => i.wa_link.startsWith("https://wa.me/91"))).toBe(true);
    expect(s.missing.map((m) => m.name)).toEqual(["Pinky"]);
    expect(s.reply).toBe("3 logon ko reminder, kul 1,690 rupaye. Har naam par WhatsApp dabaiye. Pinky ka number nahi hai.");
    const n = (store.db.prepare("SELECT COUNT(*) AS n FROM reminders").get() as { n: number }).n;
    expect(n).toBe(3);
  });
  it("uses a minimum amount", async () => {
    const s = await say("Jinka 300 se zyada baaki hai unko reminder bhejo");
    if (s.type !== "bulk_reminder") throw new Error(s.type);
    expect(s.items.map((i) => i.name)).toEqual(["Sunita didi", "Ramesh"]);
    expect(s.min_amount).toBe(300);
  });
  it("says so when nobody qualifies", async () => {
    const s = await say("Jinka 5000 se zyada baaki hai unko reminder bhejo");
    expect(s).toMatchObject({ type: "info", reply: "5,000 se zyada kisi ka udhaar baaki nahi." });
  });
});

describe("daily summary", () => {
  it("with no entries today", async () => {
    const s = await say("Aaj ka hisaab batao");
    expect(s.type).toBe("summary");
    expect(s.reply).toBe("Aaj koi entry nahi hui. Kul 1,770 baaki, 4 logon par. Sabse zyada Sunita didi ke 1,200.");
  });
  it("counts today's credit and payments, not seed data or undone entries", async () => {
    await say("Ramesh ne 120 udhaar liya");
    await say("Rakesh ne 50 de diye");
    const x = await say("Pinky ne 30 udhaar liya");
    if (x.type === "saved") flow.undo(x.entry.id);
    const s = await say("Aaj kitna hua?");
    if (s.type !== "summary") throw new Error(s.type);
    expect(s.summary).toMatchObject({ credit_paise: 12000, credit_count: 1, payment_paise: 5000, payment_count: 1 });
    expect(s.reply).toBe("Aaj 120 rupaye udhaar gaye, 50 rupaye wapas aaye. Kul 1,840 baaki, 4 logon par. Sabse zyada Sunita didi ke 1,200.");
  });
  it("says 'nothing came back' instead of 0", async () => {
    await say("Ramesh ne 120 udhaar liya");
    const s = await say("Aaj ka hisaab batao");
    expect(s.reply.startsWith("Aaj 120 rupaye udhaar gaye, wapas kuch nahi aaya.")).toBe(true);
  });
  it("respects the client's day start", () => {
    store.db.prepare("INSERT INTO entries (customer_id, type, amount_paise, source, created_at) VALUES (1,'credit',9900,'voice','2020-01-01 10:00:00')").run();
    const s = flow.summary(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
    if (s.type !== "summary") throw new Error(s.type);
    expect(s.summary.credit_count).toBe(0);
  });
  it("defaults to India midnight", async () => {
    const { toSqlTime } = await import("./flow");
    const t = toSqlTime(null);
    expect(t).toMatch(/^\d{4}-\d\d-\d\d 18:30:00$/);
  });
});

describe("phone numbers by voice", () => {
  const phone = (name: string) => store.customers().find((c) => c.name === name)!.phone;
  it("'Ramesh ka phone number change kijiye' asks, then saves the spoken number", async () => {
    const s1 = await say("Ramesh ka phone number change kijiye");
    const qq = q(s1);
    expect(qq.reply).toBe("Ramesh ka naya number boliye.");
    const s2 = await say("9811122233", qq.draft);
    expect(s2).toMatchObject({ type: "answer", reply: "Ramesh ka number 98111 22233 save kar diya." });
    expect(phone("Ramesh")).toBe("9811122233");
  });
  it("saves a number said in the same sentence", async () => {
    const s = await say("Pinky ka number 98111 44455 hai");
    expect(s.reply).toBe("Pinky ka number 98111 44455 save kar diya.");
    expect(phone("Pinky")).toBe("9811144455");
  });
  it("reads a number back, or asks for it when there is none", async () => {
    expect((await say("Ramesh ka number kya hai?")).reply).toBe("Ramesh ka number 98000 00001 hai.");
    const s = await say("Pinky ka number kya hai?");
    expect(q(s).reply).toBe("Pinky ka number abhi nahi hai. Number boliye.");
  });
  it("re-asks on an invalid number and never sends a reminder", async () => {
    const qq = q(await say("Ramesh ka number badlo"));
    const again = q(await say("12345", qq.draft));
    expect(again.reply).toBe("Samjha nahi. Ramesh ka naya number boliye.");
    expect((store.db.prepare("SELECT COUNT(*) AS n FROM reminders").get() as { n: number }).n).toBe(0);
  });
  it("an unknown customer is reported", async () => {
    expect((await say("Mahesh ka number badlo")).reply).toBe("Mahesh naam ka koi customer nahi mila.");
  });
});

describe("Hinglish conversations end to end", () => {
  it("credit, GPay payment, balance and reminder in mixed Hindi-English", async () => {
    expect((await say("Ramesh ne 120 ka credit liya")).reply).toBe("Ramesh ke 120 rupaye udhaar likh diye. Ab kul 460 baaki.");
    expect((await say("Ramesh ne GPay se 300 bheje")).reply).toBe("Ramesh ke 300 jama. 160 baaki.");
    expect((await say("Ramesh ka balance kitna hai")).reply).toBe("Ramesh ke 160 rupaye baaki hain.");
    expect((await say("Ramesh ko payment reminder send karo")).type).toBe("reminder");
  });
  it("undo and summary", async () => {
    await say("Rakesh ne 200 pay kar diye");
    expect((await say("galti ho gayi, cancel kar do")).type).toBe("undone");
    expect((await say("today ka summary do")).type).toBe("summary");
  });
});

describe("a phone number is never an amount", () => {
  it("answering 'Kitne rupaye?' with a mobile number asks again", async () => {
    const qq = q(await say("Ramesh ne udhaar liya"));
    expect(qq.reply).toBe("Kitne rupaye?");
    const again = q(await say("9082210772", qq.draft));
    expect(again.reply).toBe("Yeh phone number jaisa lagta hai, amount nahi. Kitne rupaye?");
    expect(bal("Ramesh")).toBe(340);
  });
  it("a crore-plus figure in one sentence is not saved", async () => {
    const s = q(await say("Ramesh ne 9082210772 udhaar liya"));
    expect(s.reply).toMatch(/phone number jaisa/);
    expect(bal("Ramesh")).toBe(340);
  });
});

describe("voice bill (POS)", () => {
  const SENT = "aaj ramesh ko adha kilo kanda dia 30 rupya ek kilo tamatar dia 50 rupya bill bana dijiye";
  it("builds the bill with items, total and a UPI link for the exact amount", async () => {
    const s = await say(SENT);
    expect(s.type).toBe("bill");
    if (s.type !== "bill") return;
    expect(s.bill.items.map((i) => [i.name, i.qty_text, i.amount])).toEqual([["Kanda", "adha kilo", 30], ["Tamatar", "ek kilo", 50]]);
    expect(s.bill.total).toBe(80);
    expect(s.bill.upi_link).toContain("am=80.00");
    expect(s.bill.wa_link).toMatch(/^https:\/\/wa\.me\/919800000001\?text=/);
    expect(s.reply).toBe("Ramesh ka bill: adha kilo Kanda 30, ek kilo Tamatar 50. Kul 80 rupaye. QR se pay karein, ya udhaar mein likhoon?");
    expect(s.options.map((o) => o.value)).toEqual(["credit", "paid"]);
    expect(bal("Ramesh")).toBe(340); // nothing saved until the shopkeeper chooses
  });
  it("'udhaar mein likho' adds the total to the khata with the items as the note", async () => {
    const s = await say(SENT);
    if (s.type !== "bill") throw new Error(s.type);
    const saved = await say("udhaar mein likh do", s.draft);
    expect(saved.type).toBe("saved");
    if (saved.type === "saved") expect(saved.entry.note).toBe("adha kilo Kanda, ek kilo Tamatar");
    expect(bal("Ramesh")).toBe(420);
  });
  it("'paise mil gaye' closes the bill without touching the khata", async () => {
    const s = await say(SENT);
    if (s.type !== "bill") throw new Error(s.type);
    const done = await tap(s.draft, "paid");
    expect(done.reply).toBe("80 rupaye mil gaye. Dhanyavaad!");
    expect(bal("Ramesh")).toBe(340);
  });
  it("a walk-in customer still gets a bill and QR, but no credit option", async () => {
    const s = await say("bill banao do packet Maggi 28 rupaye ek litre doodh 60 rupaye");
    if (s.type !== "bill") throw new Error(s.type);
    expect(s.bill.total).toBe(88);
    expect(s.customer_name).toBeNull();
    expect(s.options.map((o) => o.value)).toEqual(["paid"]);
  });
  it("one priced item without 'bill' stays a normal udhaar entry", async () => {
    expect((await say("Ramesh ne 120 rupaye ka saaman liya")).type).toBe("saved");
  });
});

describe("pay-page links in messages", () => {
  it("reminders and bills link to Munim's pay page, which carries the exact UPI amount", async () => {
    const s = await flow.handle({ text: "Ramesh ko reminder bhejo", origin: "https://munim.example" });
    if (s.type !== "reminder") throw new Error(s.type);
    expect(s.message).toContain("https://munim.example/#/pay?pa=sharmakirana@okaxis&am=340.00&pn=Sharma+Kirana+Store&tn=MUNIM-1");
    const b = await flow.handle({ text: "Ramesh ko adha kilo kanda 30 rupaye ek kilo tamatar 50 rupaye bill banao", origin: "https://munim.example" });
    if (b.type !== "bill") throw new Error(b.type);
    expect(b.bill.message).toContain("https://munim.example/#/pay?pa=sharmakirana@okaxis&am=80.00&pn=Sharma+Kirana+Store&tn=MUNIM-1");
  });
  it("without an origin it falls back to the plain UPI link", async () => {
    const s = await say("Ramesh ko reminder bhejo");
    if (s.type !== "reminder") throw new Error(s.type);
    expect(s.message).toContain("upi://pay?");
  });
});

describe("voice bill: spoken totals", () => {
  it("'unka saaman ka cost 70 rupya hua' is the total, not a third item", async () => {
    const s = await say("Pinky ko aadha kilo tamatar 30 rupaye, aadha kilo aloo 40 rupaye, unka saaman ka cost 70 rupya hua, bill banao");
    if (s.type !== "bill") throw new Error(s.type);
    expect(s.bill.items.map((i) => i.name)).toEqual(["Tamatar", "Aloo"]);
    expect(s.bill.total).toBe(70);
    expect(s.reply.startsWith("Pinky ka bill:")).toBe(true);
  });
  it("a spoken total that doesn't match is pointed out; the items' sum is used", async () => {
    const s = await say("Ramesh ko adha kilo kanda 30 rupaye ek kilo tamatar 50 rupaye total 90 rupaye bill banao");
    if (s.type !== "bill") throw new Error(s.type);
    expect(s.bill.total).toBe(80);
    expect(s.reply.startsWith("Aapne kul 90 bola, par items ka jod 80 hai. Ramesh ka bill:")).toBe(true);
  });
  it("'dil banao' (misheard) still makes a bill", async () => {
    expect((await say("Ramesh ko adha kilo kanda 30 rupaye dil banao")).type).toBe("bill");
  });
});

describe("bill: send on WhatsApp by voice", () => {
  it("'WhatsApp bill' opens WhatsApp with the bill instead of repeating it", async () => {
    const db = openDb(":memory:");
    const store = new Store(db);
    const flow = new Flow(store, null);
    const bill = await flow.handle({ text: "Ramesh ko adha kilo kanda 30 rupaye, ek kilo tamatar 50 rupaye, bill banao" } as never);
    expect(bill.type).toBe("bill");
    for (const said of ["WhatsApp bill", "bill bhejo", "send kar do"]) {
      const r = await flow.handle({ text: said, draft: (bill as { draft: unknown }).draft } as never);
      expect(r.type).toBe("reminder");
      expect(r.reply).toBe("Ramesh ko bill WhatsApp par bhej rahe hain.");
      expect((r as { wa_link: string }).wa_link).toMatch(/^https:\/\/wa\.me\/919800000001\?text=/);
      expect(decodeURIComponent((r as { wa_link: string }).wa_link)).toContain("Kanda");
    }
  });
  it("asks for the number when the customer has none", async () => {
    const db = openDb(":memory:");
    const flow = new Flow(new Store(db), null);
    const bill = await flow.handle({ text: "Pinky ko 2 packet maggi 28 rupaye, bill banao" } as never);
    const r = await flow.handle({ text: "WhatsApp bill", draft: (bill as { draft: unknown }).draft } as never);
    expect(r.reply).toMatch(/Pinky ka number nahi hai/);
  });
});
