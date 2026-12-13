/**
 * AI-first understanding with Google Gemini (GEMINI_API_KEY): every spoken or
 * typed sentence goes to Gemini first, in any wording and most Indian languages,
 * and comes back as the same intent the rule parser produces (or a bill with
 * items). If Gemini is slow, fails or isn't sure, Munim's rules take over.
 */
import { z } from "zod";
import { INTENTS, type Intent } from "./parser";
import type { BillItem } from "./parser/bill";
import type { Customer } from "./store";
import type { LlmParse } from "./flow";

export const GEMINI_INTENT_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";
export const AI_INTENTS = [...INTENTS, "make_bill"] as const;

export const AiSchema = z.object({
  intent: z.enum(AI_INTENTS),
  customer_name: z.string().nullable(),
  amount: z.number().nullable(),
  note: z.string().nullable(),
  phone: z.string().nullable(),
  items: z.array(z.object({ name: z.string(), qty_text: z.string().nullable(), amount: z.number() })),
  stated_total: z.number().nullable(),
  confidence: z.number(),
});

const SCHEMA = {
  type: "object",
  properties: {
    intent: { type: "string", enum: AI_INTENTS },
    customer_name: { type: ["string", "null"] },
    amount: { type: ["number", "null"] },
    note: { type: ["string", "null"] },
    phone: { type: ["string", "null"] },
    items: { type: "array", items: { type: "object", properties: { name: { type: "string" }, qty_text: { type: ["string", "null"] }, amount: { type: "number" } }, required: ["name", "qty_text", "amount"] } },
    stated_total: { type: ["number", "null"] },
    confidence: { type: "number" },
  },
  required: ["intent", "customer_name", "amount", "note", "phone", "items", "stated_total", "confidence"],
};

export const SYSTEM = `You understand one spoken sentence from an Indian kirana shopkeeper talking to their credit ledger app (khata).
It can be in any Indian language or English, in any script, mixed freely (Hinglish, Marathi, Gujarati, Bengali, Tamil, Telugu, Kannada, Punjabi…), with filler words and odd word order.
Choose one intent:
- add_credit: a customer took goods or money on credit / udhaar (liya, le gaya, udhaar, khate mein likho, owes, ghetla, lidhu, nilo).
- record_payment: a customer paid money back (diye, jama, chukaya, return kiye, paid, GPay/PhonePe se bheje, dile, aapya).
- make_bill: the shopkeeper lists items with prices and wants a bill ("… bill banao"). Fill items (name in Roman script, qty_text as said, amount in rupees for that line) and stated_total if a total was said.
- ask_balance: how much one customer owes. ask_total: how much everyone owes in total.
- send_reminder: remind one customer to pay. remind_all: remind everyone who owes.
- ask_summary: today's hisaab / summary (put "yesterday" in note for yesterday's: "kal ka hisaab").
- ask_total with note "list": who owes / "kis kis ka baaki hai".
- set_phone: save or ask an existing customer's phone number (put the 10-digit number in phone if said).
- add_customer: add a NEW customer ("Mohan naya customer hai 98…", "naya khata kholo Mohan ka"); name in customer_name, number in phone.
- correction: fix the amount of the last entry ("nahi, 120 nahi 210"), no customer named.
- undo: remove the last entry. confirm_yes / confirm_no: a bare yes / no.
- unknown: not about the shop's ledger (chatter, questions to someone else).
customer_name: the customer's name as said, written in Roman script, matching one of the known customers when it clearly refers to them (keep honorifics like "didi", "bhai" only if part of the known name).
amount: rupees as a number (dedh sau = 150, dhai sau = 250, sava = +1/4, saade = +1/2, paune = −1/4, hazaar = 1000). A 10-digit mobile number is never an amount.
note: the items or reason if said (e.g. "atta, doodh"), else null.
Never invent a customer, amount or item that was not said; use null / empty. confidence 0–1: how sure you are.`;

type Interaction = { status?: string; steps?: { type?: string; content?: { type?: string; text?: string }[] }[] };

/** Intent plus, for a bill, its items. */
export type AiIntent = Intent & { bill?: { items: BillItem[]; stated_total: number | null } | null; phone?: string | null };

/** Thrown when Gemini says "too many requests" for a model; carries how long to wait. */
class Limited extends Error { constructor(public waitMs: number) { super("rate limited"); } }

export function createGeminiIntentParser(apiKey: string, model: string | string[], opts: { timeoutMs?: number; hedgeMs?: number; fetchImpl?: typeof fetch; now?: () => number } = {}): LlmParse {
  const timeoutMs = opts.timeoutMs ?? 6000;
  const hedgeMs = opts.hedgeMs ?? 2500;
  const doFetch = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;
  const models = (Array.isArray(model) ? model : [model]).filter(Boolean);
  /** Model → time until which Google said "too many requests" (each model has its own limit). */
  const coolUntil = new Map<string, number>();
  const ready = () => models.filter((m) => (coolUntil.get(m) ?? 0) <= now());

  /** One request. Resolves with the reading, null if not usable; throws Limited, or if Gemini is busy / unreachable. */
  const attempt = async (m: string, text: string, known: string, signal: AbortSignal): Promise<AiIntent | null> => {
    const res = await doFetch(GEMINI_INTENT_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey, "Api-Revision": "2026-05-20" },
      body: JSON.stringify({
        model: m, store: false,
        input: [{ type: "text", text: `${SYSTEM}\n\nKnown customers:\n${known}\n\nSentence: ${text}` }],
        response_format: { type: "text", mime_type: "application/json", schema: SCHEMA },
      }),
      signal,
    });
    if (res.status === 429) {
      const body = await res.text().catch(() => "");
      const secs = Number(/retry in (\d+(?:\.\d+)?)s/i.exec(body)?.[1] ?? res.headers.get("retry-after") ?? 30);
      throw new Limited(Math.min(120, Math.max(5, Number.isFinite(secs) ? secs : 30)) * 1000);
    }
    if (res.status >= 500) throw new Error(`busy ${res.status}`);
    if (!res.ok) {
      // No credit / billing problem on this key: don't ask again for 10 minutes.
      if (/payment_required|prepayment|billing/i.test(await res.text().catch(() => ""))) throw new Limited(600_000);
      return null;
    }
    const data = (await res.json().catch(() => null)) as Interaction | null;
    const out = (data?.steps ?? []).filter((s) => s.type === "model_output").flatMap((s) => s.content ?? []).map((c) => c.text ?? "").join("");
    let json: unknown;
    try { json = JSON.parse(out); } catch { return null; }
    const p = AiSchema.safeParse(json);
    return p.success ? toIntent(p.data) : null;
  };

  return async (text: string, customers: Customer[]): Promise<AiIntent | null> => {
    if (!ready().length) return null; // every model is cooling down: rules answer right away
    const known = customers.slice(0, 300).map((c) => [c.name, c.tag, ...c.aliases].filter(Boolean).join(" / ")).join("\n") || "(none yet)";
    const t0 = now();
    const ctl = new AbortController();
    const overall = setTimeout(() => ctl.abort(), timeoutMs);
    let used = "";
    // Ask once; if there's no answer within hedgeMs, or Gemini is busy, ask again (another model if this one hit its limit).
    const result = await new Promise<AiIntent | null>((resolve) => {
      let pending = 0, done = false, tries = 0;
      const finish = (r: AiIntent | null) => { if (!done) { done = true; resolve(r); } };
      const launch = (): boolean => {
        const m = ready()[tries % Math.max(1, ready().length)] ?? ready()[0];
        if (!m || tries >= 3 || ctl.signal.aborted) return false;
        tries++; pending++;
        attempt(m, text, known, ctl.signal)
          .then((r) => { pending--; if (r) { used = m; finish(r); } else if (pending === 0) finish(null); })
          .catch((e) => {
            pending--;
            if (e instanceof Limited) coolUntil.set(m, now() + e.waitMs);
            if (!launch() && pending === 0) finish(null);
          });
        return true;
      };
      if (!launch()) finish(null);
      const hedge = setTimeout(() => { if (!done && tries < 2) launch(); }, hedgeMs);
      ctl.signal.addEventListener("abort", () => { clearTimeout(hedge); finish(null); });
    });
    clearTimeout(overall);
    ctl.abort();
    const ms = now() - t0;
    if (!result) console.warn(`[ai] gemini gave no answer in ${ms}ms${ready().length ? "" : " (free-tier limit reached; rules for now)"}, using rules`);
    else console.log(`[ai] gemini ${ms}ms${models.length > 1 ? ` (${used})` : ""} → ${result.bill ? "make_bill" : result.intent}${result.customer_name ? ` ${result.customer_name}` : ""}${result.amount != null ? ` ${result.amount}` : ""} (${result.confidence.toFixed(2)})`);
    return result;
  };
}

export function toIntent(a: z.infer<typeof AiSchema>): AiIntent {
  const bill = a.intent === "make_bill" && a.items.length
    ? { items: a.items.filter((i) => i.name && i.amount > 0).map((i) => ({ name: i.name, qty_text: i.qty_text, qty: null, unit: null, amount: Math.round(i.amount * 100) / 100 })), stated_total: a.stated_total }
    : null;
  return {
    intent: a.intent === "make_bill" ? "unknown" : a.intent,
    customer_name: a.customer_name?.trim() || null,
    customer_tag: null,
    amount: a.amount != null && a.amount > 0 ? Math.round(a.amount * 100) / 100 : null,
    amount_alternatives: [],
    note: a.note?.trim() || null,
    confidence: Math.max(0, Math.min(1, a.confidence)),
    bill: bill && bill.items.length ? bill : null,
    phone: a.phone,
  };
}
