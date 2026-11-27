/**
 * Optional LLM intent parsing. Used only when LLM_API_KEY is set and the rule
 * parser returns unknown or confidence below 0.8 (see flow.ts). The reply is
 * constrained to the intent schema with structured outputs and validated with
 * zod; on any failure the caller keeps the rule result.
 */
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { INTENTS, type Intent } from "./parser";
import type { LlmParse } from "./flow";
import type { Customer } from "./store";

export const IntentSchema = z.object({
  intent: z.enum(INTENTS),
  customer_name: z.string().nullable(),
  customer_tag: z.string().nullable(),
  amount: z.number().nullable(),
  amount_alternatives: z.array(z.number()),
  note: z.string().nullable(),
  confidence: z.number(),
});

const SYSTEM = `You parse one spoken command for an Indian kirana shop's credit ledger (khata).
The speech can mix Hindi, Marathi and English, in Roman or Devanagari script.
Intents:
- add_credit: a customer took goods on credit (udhaar, liya, le gaya, ghetla, took).
- record_payment: a customer paid money (diye, jama, chukaya, dile, paid).
- ask_balance: how much one customer owes. ask_total: how much all customers owe.
- send_reminder: send a payment reminder to a customer.
- correction: fix the amount of the last entry ("nahi, 120 nahi, 210"), no customer named.
- undo: remove the last entry (galat, cancel, hata do).
- confirm_yes / confirm_no: a bare yes or no.
- unknown: anything else.
Amounts are in rupees as a number. Hindi fractions: dedh = 1.5, dhai = 2.5, sava = +1/4, saade = +1/2, paune = -1/4; sau = 100, hazaar = 1000, lakh = 100000.
If the speaker corrects themselves, use the amount after "nahi". customer_name is the name as spoken, in Roman script.
If a heard number could be a commonly confused pair (17/70, 15/50, 19/29), list both in amount_alternatives, the heard value first; otherwise use an empty list.
Never invent a customer or amount that was not said; use null. confidence is 0 to 1.`;

export function createLlmParser(apiKey: string, model: string): LlmParse {
  const client = new Anthropic({ apiKey, timeout: 6000, maxRetries: 0 });
  return async (text: string, customers: Customer[]): Promise<Intent | null> => {
    const known = customers.map((c) => [c.name, c.tag, ...c.aliases].filter(Boolean).join(" / ")).join("\n");
    try {
      const response = await client.messages.parse({
        model,
        max_tokens: 2000,
        output_config: { effort: "low", format: zodOutputFormat(IntentSchema) },
        system: SYSTEM,
        messages: [{ role: "user", content: `Known customers:\n${known}\n\nTranscript: ${text}` }],
      });
      if (response.stop_reason === "refusal") return null;
      const parsed = IntentSchema.safeParse(response.parsed_output);
      if (!parsed.success) return null;
      // The LLM is a helper: cap its confidence so a clear rule result still wins ties.
      return { ...parsed.data, confidence: Math.max(0, Math.min(0.9, parsed.data.confidence)) };
    } catch (error) {
      if (error instanceof Anthropic.AuthenticationError) console.warn("[llm] invalid LLM_API_KEY, using rules only");
      else if (error instanceof Anthropic.RateLimitError) console.warn("[llm] rate limited, using rules");
      else if (error instanceof Anthropic.APIError) console.warn(`[llm] API error ${error.status}, using rules`);
      else console.warn("[llm] failed, using rules:", (error as Error).message);
      return null;
    }
  };
}
