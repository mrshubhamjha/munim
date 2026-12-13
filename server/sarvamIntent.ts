/**
 * Sarvam's own model (sarvam-105b, built for Indian languages) as the AI that
 * reads each sentence: used when Gemini is unavailable or over its limit.
 * Same output as the Gemini reader, so the rest of Munim doesn't change.
 */
import { AiSchema, SYSTEM, toIntent, type AiIntent } from "./geminiIntent";
import type { Customer } from "./store";
import type { LlmParse } from "./flow";

export const SARVAM_CHAT_URL = "https://api.sarvam.ai/v1/chat/completions";

const FORMAT = `Reply with ONLY one JSON object, no other text:
{"intent": one of add_credit|record_payment|make_bill|ask_balance|ask_total|send_reminder|remind_all|ask_summary|set_phone|add_customer|correction|undo|confirm_yes|confirm_no|unknown,
 "customer_name": string or null, "amount": number or null, "note": string or null, "phone": string or null,
 "items": [{"name": string, "qty_text": string or null, "amount": number}], "stated_total": number or null, "confidence": number 0-1}
Remember: took / liya / le gaya / લીધો / নিল / வாங்கினார் / ghetla = add_credit (goods on credit). Gave back / diye / jama / paid = record_payment.`;

export function createSarvamIntentParser(apiKey: string, model = "sarvam-105b", opts: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}): LlmParse {
  const timeoutMs = opts.timeoutMs ?? 5000;
  const doFetch = opts.fetchImpl ?? fetch;
  return async (text: string, customers: Customer[]): Promise<AiIntent | null> => {
    const known = customers.slice(0, 300).map((c) => [c.name, c.tag, ...c.aliases].filter(Boolean).join(" / ")).join("\n") || "(none yet)";
    const t0 = Date.now();
    try {
      const res = await doFetch(SARVAM_CHAT_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", "api-subscription-key": apiKey },
        body: JSON.stringify({
          model,
          reasoning_effort: null, // answer directly, no long thinking: ~0.5 s
          temperature: 0,
          max_tokens: 600,
          messages: [
            { role: "system", content: `${SYSTEM}\n\n${FORMAT}` },
            { role: "user", content: `Known customers:\n${known}\n\nSentence: ${text}` },
          ],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) { console.warn(`[ai] sarvam error ${res.status}, using rules`); return null; }
      const data = (await res.json().catch(() => null)) as { choices?: { message?: { content?: string } }[] } | null;
      const out = data?.choices?.[0]?.message?.content ?? "";
      const m = /\{[\s\S]*\}/.exec(out);
      if (!m) return null;
      const raw = JSON.parse(m[0]) as Record<string, unknown>;
      const p = AiSchema.safeParse({ items: [], stated_total: null, note: null, phone: null, ...raw });
      if (!p.success) return null;
      const r = toIntent(p.data);
      console.log(`[ai] sarvam ${Date.now() - t0}ms → ${r.bill ? "make_bill" : r.intent}${r.customer_name ? ` ${r.customer_name}` : ""}${r.amount != null ? ` ${r.amount}` : ""} (${r.confidence.toFixed(2)})`);
      return r;
    } catch (e) {
      console.warn(`[ai] sarvam ${(e as Error).name === "TimeoutError" ? "too slow" : "unreachable"}, using rules`);
      return null;
    }
  };
}
