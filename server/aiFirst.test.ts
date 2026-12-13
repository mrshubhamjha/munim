import { describe, it, expect } from "vitest";
import { openDb } from "./db";
import { Store } from "./store";
import { Flow, type LlmParse } from "./flow";
import { createGeminiIntentParser } from "./geminiIntent";

const flowWith = (ai: LlmParse) => new Flow(new Store(openDb(":memory:")), Object.assign(ai, { aiFirst: true }));
const say = (f: Flow, text: string) => f.handle({ text } as never);
const base = { customer_tag: null, amount_alternatives: [], note: null };

describe("AI first, rules as fallback", () => {
  it("uses the AI's reading for a sentence the rules don't understand (Gujarati)", async () => {
    let seen = "";
    const f = flowWith(async (t) => { seen = t; return { ...base, intent: "add_credit", customer_name: "Ramesh", amount: 200, confidence: 0.92 }; });
    const r = await say(f, "રમેશે 200 રૂપિયાનો સામાન લીધો");
    expect(seen).toBe("રમેશે 200 રૂપિયાનો સામાન લીધો");
    expect(r.type).toBe("saved");
    expect(r.reply).toMatch(/Ramesh ke 200 rupaye udhaar likh diye/);
  });

  it("falls back to the rules when the AI fails, is slow, or isn't sure", async () => {
    for (const ai of [async () => null, async () => { throw new Error("boom"); }, async () => ({ ...base, intent: "unknown" as const, customer_name: null, amount: null, confidence: 0.2 })]) {
      const r = await say(flowWith(ai as LlmParse), "Ramesh ne 120 ka saaman liya udhaar");
      expect(r.reply).toMatch(/Ramesh ke 120 rupaye udhaar likh diye/);
    }
  });

  it("doesn't wait long for a slow AI when the rules are sure; waits for hard sentences", async () => {
    const slow = (ms: number, r: unknown) => async () => { await new Promise((x) => setTimeout(x, ms)); return r as never; };
    Flow.AI_WAIT_WHEN_SURE_MS = 100;
    try {
      let t = Date.now();
      const r1 = await say(flowWith(slow(800, null)), "Ramesh ne 120 ka saaman liya udhaar");
      expect(r1.reply).toMatch(/Ramesh ke 120/);
      expect(Date.now() - t).toBeLessThan(500);
      t = Date.now();
      const r2 = await say(flowWith(slow(400, { ...base, intent: "add_credit", customer_name: "Ramesh", amount: 200, confidence: 0.9 })), "રમેશે 200 રૂપિયાનો સામાન લીધો");
      expect(r2.reply).toMatch(/Ramesh ke 200/);
      expect(Date.now() - t).toBeGreaterThanOrEqual(350);
    } finally { Flow.AI_WAIT_WHEN_SURE_MS = 2000; }
  });

  it("asks when the AI and the rules hear different amounts", async () => {
    const f = flowWith(async () => ({ ...base, intent: "add_credit", customer_name: "Ramesh", amount: 210, confidence: 0.9 }));
    const r = await say(f, "Ramesh ne 120 ka saaman liya udhaar");
    expect(r.type).toBe("question");
    expect(r.reply).toMatch(/210 ya 120|120 ya 210/);
  });

  it("guards: two amounts make Munim ask; a named entry is never read as 'fix the last one'", async () => {
    const twoAmounts = flowWith(async () => ({ ...base, intent: "record_payment", customer_name: "Sunita didi", amount: 200, confidence: 0.9 }));
    const r1 = await say(twoAmounts, "Ramesh ne 120 liya aur Sunita ne 200 diye");
    expect(r1.type).toBe("question");
    expect(r1.reply).toMatch(/120 ya 200|200 ya 120/);
    const fix = flowWith(async () => ({ ...base, intent: "correction", customer_name: "Ramesh", amount: 130, confidence: 0.9 }));
    const r2 = await say(fix, "ramesh ne 120 udhaar liya, nahi 130");
    expect(r2.type).toBe("saved");
    expect(r2.reply).toMatch(/Ramesh ke 130 rupaye udhaar/);
  });

  it("an AI-read bill becomes a bill with its items", async () => {
    const f = flowWith(async () => ({ ...base, intent: "unknown", customer_name: "Ramesh", amount: null, confidence: 0.9,
      bill: { items: [{ name: "Aloo", qty_text: "2 kg", qty: null, unit: null, amount: 80 }, { name: "Tamatar", qty_text: "1 kg", qty: null, unit: null, amount: 50 }], stated_total: null } }));
    const r = await say(f, "রমেশকে ২ কেজি আলু ৮০, ১ কেজি টমেটো ৫০, বিল বানাও");
    expect(r.type).toBe("bill");
    expect((r as { bill: { total: number; items: { name: string }[] } }).bill.total).toBe(130);
  });

  it("keeps the safety checks: a phone number is never saved as an amount", async () => {
    const f = flowWith(async () => ({ ...base, intent: "add_credit", customer_name: "Ramesh", amount: 9822110772, confidence: 0.9 }));
    const r = await say(f, "Ramesh 9822110772");
    expect(r.type).not.toBe("saved");
  });
});

describe("Gemini intent parser", () => {
  const reply = (obj: unknown) => new Response(JSON.stringify({ status: "completed", steps: [{ type: "model_output", content: [{ type: "text", text: JSON.stringify(obj) }] }] }));
  const ok = { intent: "record_payment", customer_name: "Sunita didi", amount: 300, note: null, phone: null, items: [], stated_total: null, confidence: 0.95 };

  it("sends the sentence with the known customers and reads the JSON answer", async () => {
    let body: { model: string; store: boolean; input: { text: string }[] } | null = null;
    const p = createGeminiIntentParser("GK", "gemini-3.5-flash-lite", { fetchImpl: (async (_u: string, init: RequestInit) => { body = JSON.parse(String(init.body)); return reply(ok); }) as unknown as typeof fetch });
    const r = await p("Sunita didi ne aaj 300 return kiye", [{ name: "Sunita didi", tag: null, aliases: [] } as never]);
    expect(body!.model).toBe("gemini-3.5-flash-lite");
    expect(body!.store).toBe(false);
    expect(body!.input[0].text).toContain("Sunita didi");
    expect(r).toMatchObject({ intent: "record_payment", customer_name: "Sunita didi", amount: 300 });
  });

  it("asks again when Gemini is busy or slow, and takes the first answer", async () => {
    let calls = 0;
    const busyThenOk = createGeminiIntentParser("GK", "m", { fetchImpl: (async () => (++calls === 1 ? new Response("{}", { status: 503 }) : reply(ok))) as unknown as typeof fetch });
    expect(await busyThenOk("x", [])).toMatchObject({ intent: "record_payment" });
    expect(calls).toBe(2);
    let n = 0;
    const slowFirst = createGeminiIntentParser("GK", "m", { hedgeMs: 30, fetchImpl: (async (_u: string, init: RequestInit) => (++n === 1
      ? new Promise((_r, rej) => init.signal!.addEventListener("abort", () => rej(new Error("aborted"))))
      : reply(ok))) as unknown as typeof fetch });
    const t = Date.now();
    expect(await slowFirst("x", [])).toMatchObject({ intent: "record_payment" });
    expect(Date.now() - t).toBeLessThan(1000);
  });

  it("on 'too many requests' switches to the next model, then skips the AI while all are cooling down", async () => {
    let t = 0;
    const seen: string[] = [];
    const limited = () => new Response('{"error":{"message":"Rate limit exceeded (limit: 15 requests per minute on Free Tier). Please retry in 40s"}}', { status: 429 });
    const p = createGeminiIntentParser("GK", ["a", "b"], { now: () => t, fetchImpl: (async (_u: string, init: RequestInit) => {
      const m = JSON.parse(String(init.body)).model; seen.push(m);
      return m === "a" ? limited() : reply(ok);
    }) as unknown as typeof fetch });
    expect(await p("x", [])).toMatchObject({ intent: "record_payment" });
    expect(seen).toEqual(["a", "b"]);
    seen.length = 0;
    expect(await p("x", [])).toMatchObject({ intent: "record_payment" });
    expect(seen).toEqual(["b"]); // a is cooling down: not asked again
    const allLimited = createGeminiIntentParser("GK", ["a"], { now: () => t, fetchImpl: (async () => { seen.push("call"); return limited(); }) as unknown as typeof fetch });
    seen.length = 0;
    expect(await allLimited("x", [])).toBeNull();
    expect(await allLimited("x", [])).toBeNull();
    expect(seen).toEqual(["call"]); // second time: no request at all
    t += 41_000;
    await allLimited("x", []);
    expect(seen).toEqual(["call", "call"]); // after the wait it tries again
  });

  it("returns null (→ rules) on errors, bad JSON or a timeout", async () => {
    const mk = (f: () => Promise<Response>, timeoutMs = 4000) => createGeminiIntentParser("GK", "m", { timeoutMs, fetchImpl: f as unknown as typeof fetch });
    expect(await mk(async () => new Response("{}", { status: 429 }))("x", [])).toBeNull(); // limit reached
    expect(await mk(async () => new Response("{}", { status: 400 }))("x", [])).toBeNull();
    expect(await mk(async () => new Response(JSON.stringify({ steps: [{ type: "model_output", content: [{ type: "text", text: "not json" }] }] })))("x", [])).toBeNull();
    const slow = mk((async (_u: string, init: RequestInit) => new Promise((_r, rej) => init.signal!.addEventListener("abort", () => rej(Object.assign(new Error("t"), { name: "TimeoutError" }))))) as never, 50);
    expect(await slow("x", [])).toBeNull();
  });
});

describe("Sarvam reader and the AI chain", async () => {
  const { createSarvamIntentParser } = await import("./sarvamIntent");
  const { chainParsers } = await import("./flow");
  const chat = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content } }] }));

  it("asks sarvam-105b without long thinking and reads its JSON (even with text around it)", async () => {
    let body: { model: string; reasoning_effort: unknown; messages: { content: string }[] } | null = null;
    const p = createSarvamIntentParser("SK", "sarvam-105b", { fetchImpl: (async (_u: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return chat('\n{"intent":"add_credit","customer_name":"Ramesh","amount":200,"confidence":0.9}');
    }) as unknown as typeof fetch });
    const r = await p("રમેશે 200 રૂપિયાનો સામાન લીધો", [{ name: "Ramesh", tag: null, aliases: [] } as never]);
    expect(body!.model).toBe("sarvam-105b");
    expect(body!.reasoning_effort).toBeNull();
    expect(body!.messages[1].content).toContain("Ramesh");
    expect(r).toMatchObject({ intent: "add_credit", customer_name: "Ramesh", amount: 200 });
  });

  it("gives null (→ next AI / rules) on errors or no JSON", async () => {
    expect(await createSarvamIntentParser("SK", "m", { fetchImpl: (async () => new Response("{}", { status: 429 })) as unknown as typeof fetch })("x", [])).toBeNull();
    expect(await createSarvamIntentParser("SK", "m", { fetchImpl: (async () => chat("sorry")) as unknown as typeof fetch })("x", [])).toBeNull();
  });

  it("the chain asks the next AI only when the one before gives nothing", async () => {
    const calls: string[] = [];
    const a = async () => { calls.push("a"); return null; };
    const b = async () => { calls.push("b"); return { intent: "undo", customer_name: null, customer_tag: null, amount: null, amount_alternatives: [], note: null, confidence: 0.9 } as never; };
    const c = async () => { calls.push("c"); return null; };
    expect(await chainParsers([a, b, c])("x", [])).toMatchObject({ intent: "undo" });
    expect(calls).toEqual(["a", "b"]);
  });

  it("a Gemini key without credit is skipped for a while instead of asked every time", async () => {
    let n = 0;
    const p = createGeminiIntentParser("GK", "m", { fetchImpl: (async () => { n++; return new Response('{"error":{"code":"payment_required","message":"Your prepayment credits are depleted."}}', { status: 402 }); }) as unknown as typeof fetch });
    expect(await p("x", [])).toBeNull();
    expect(await p("x", [])).toBeNull();
    expect(n).toBe(1);
  });
});
