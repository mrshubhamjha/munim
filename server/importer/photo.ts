/**
 * Photo of a paper khata (handwritten notebook page) → import rows, read by
 * Claude vision with a structured output schema. Only used when LLM_API_KEY is
 * set; the shopkeeper always checks the preview before anything is saved.
 */
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { ImportError, parseDate, parsePhoneText, round2, type ImportRow, type ParsedFile } from "./types";

export type PhotoReader = (imageBase64: string, mediaType: PhotoMediaType) => Promise<ParsedFile>;
export type PhotoMediaType = "image/jpeg" | "image/png" | "image/webp" | "image/gif";

export const KhataPageSchema = z.object({
  kind: z.enum(["balances", "transactions"]),
  rows: z.array(z.object({
    name: z.string(),
    phone: z.string().nullable(),
    type: z.enum(["credit", "payment"]).nullable(),
    amount: z.number(),
    date: z.string().nullable(),
    note: z.string().nullable(),
    unsure: z.boolean(),
  })),
  page_total: z.number().nullable(),
  readable: z.boolean(),
});

export const SYSTEM = `You read photos of handwritten credit ledgers (khata / bahi-khata) from Indian kirana shops.
Writing may be Hindi, Marathi or English, in Devanagari or Roman script, with Indian or Western digits.
Return every customer line you can see, top to bottom.
- name: as written; write it in Roman script if it is Devanagari, keeping it recognisable (रमेश → Ramesh).
- phone: a 10-digit mobile number if written, else null.
- If the page lists one balance per customer (a summary or "baaki" list): kind = "balances", type = "credit" for money the customer owes (udhaar, baaki, lena, Dr, +), "payment" for an advance the shop owes them (jama, advance, dena, Cr).
- If the page lists dated entries: kind = "transactions", one row per entry, type = "credit" for goods given on credit (udhaar, diya, -> customer), "payment" for money received (jama, mila, paid, crossed-off / "paid" marks).
- amount: rupees as a number. date: YYYY-MM-DD if written (Indian day/month order), else null. note: items written next to it (e.g. "atta 5kg"), else null.
- Rows that are struck through completely and marked paid are payments of that amount, not new credit.
- unsure: true if you could not read the name or amount with confidence.
- page_total: a total written on the page, if any.
- readable: false if this is not a ledger page or is too blurry to read.
Never invent names or amounts. Skip lines you cannot read at all.`;

export function createPhotoReader(apiKey: string, model: string): PhotoReader {
  const client = new Anthropic({ apiKey, timeout: 90_000, maxRetries: 1 });
  return async (imageBase64, mediaType) => {
    let response;
    try {
      response = await client.messages.parse({
        model,
        max_tokens: 16000,
        thinking: { type: "adaptive" },
        output_config: { effort: "medium", format: zodOutputFormat(KhataPageSchema) },
        system: SYSTEM,
        messages: [{
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mediaType, data: imageBase64 } },
            { type: "text", text: "Read this khata page." },
          ],
        }],
      });
    } catch (error) {
      if (error instanceof Anthropic.AuthenticationError) throw new ImportError("LLM_API_KEY galat hai, photo nahi padh sakte.");
      if (error instanceof Anthropic.RateLimitError) throw new ImportError("Abhi bahut requests hain, thodi der baad photo bhejein.");
      if (error instanceof Anthropic.APIError) throw new ImportError(`Photo padhne mein dikkat (${error.status}). Dobara koshish karein.`);
      throw new ImportError("Photo padhne mein dikkat. Dobara koshish karein.");
    }
    if (response.stop_reason === "refusal") throw new ImportError("Yeh photo padhi nahi ja sakti.");
    const parsed = KhataPageSchema.safeParse(response.parsed_output);
    if (!parsed.success) throw new ImportError("Photo se saaf list nahi bani. Seedhi aur roshni mein photo lein.");
    return photoResult(parsed.data);
  };
}

/** Clean the model's reading into import rows (also used by tests). */
export function photoResult(page: z.infer<typeof KhataPageSchema>): ParsedFile {
  if (!page.readable) throw new ImportError("Is photo mein khata page nahi dikha (ya bahut dhundhla hai). Seedhi aur roshni mein photo lein.");
  const rows: ImportRow[] = [];
  let unsure = 0;
  for (const r of page.rows) {
    const name = r.name.replace(/\s+/g, " ").trim().slice(0, 80);
    if (!name) continue;
    const amount = round2(Math.abs(r.amount));
    if (r.unsure) unsure++;
    rows.push({
      name,
      phone: parsePhoneText(r.phone),
      type: amount > 0 ? r.type ?? "credit" : null,
      amount: amount > 0 ? amount : 0,
      date: r.date ? parseDate(r.date) : null,
      note: [r.note?.trim(), r.unsure ? "(photo: check karein)" : null].filter(Boolean).join(" ").slice(0, 120) || (page.kind === "balances" ? "Khata photo se opening balance" : null),
    });
  }
  if (rows.length === 0) throw new ImportError("Photo mein koi naam aur amount nahi mila.");
  const warnings = ["Photo se padha gaya: har naam aur amount check karein."];
  if (unsure) warnings.push(`${unsure} line(s) saaf nahi padhi gayi, unke aage "(photo: check karein)" likha hai.`);
  // A written page total is checked only on a simple "who owes what" page.
  const expected = page.page_total != null && page.kind === "balances" && rows.every((r) => r.type !== "payment") ? { credit: page.page_total, payment: 0 } : null;
  return { format: "photo", kind: page.kind, rows, as_of: null, expected, warnings };
}

/** KhataPageSchema as JSON Schema, for Gemini's structured output. */
const STR_OR_NULL = { type: ["string", "null"] };
export const GEMINI_SCHEMA = {
  type: "object",
  properties: {
    kind: { type: "string", enum: ["balances", "transactions"] },
    rows: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          phone: STR_OR_NULL,
          type: { type: ["string", "null"], enum: ["credit", "payment", null] },
          amount: { type: "number" },
          date: STR_OR_NULL,
          note: STR_OR_NULL,
          unsure: { type: "boolean" },
        },
        required: ["name", "phone", "type", "amount", "date", "note", "unsure"],
      },
    },
    page_total: { type: ["number", "null"] },
    readable: { type: "boolean" },
  },
  required: ["kind", "rows", "page_total", "readable"],
};

export const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";

type GeminiInteraction = {
  status?: string;
  steps?: { type?: string; content?: { type?: string; text?: string }[] }[];
};

/**
 * The same khata reader on Google Gemini (GEMINI_API_KEY), via the Interactions
 * REST API with a JSON response schema. store: false, so Google keeps no copy of the page.
 */
export function createGeminiPhotoReader(apiKey: string, model: string | string[], fetchImpl: typeof fetch = fetch, perModelMs = 20_000, pauseMs = 2000): PhotoReader {
  const models = (Array.isArray(model) ? model : [model]).filter(Boolean);
  /** One model. Throws Busy if Google says it's overloaded / over its limit (then the next model is tried). */
  class Busy extends Error {}
  const readWith = async (m: string, imageBase64: string, mediaType: string) => {
    let res: Response;
    try {
      res = await fetchImpl(GEMINI_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey, "Api-Revision": "2026-05-20" },
        body: JSON.stringify({
          model: m,
          store: false,
          input: [
            { type: "text", text: SYSTEM },
            { type: "image", data: imageBase64, mime_type: mediaType },
            { type: "text", text: "Read this khata page." },
          ],
          response_format: { type: "text", mime_type: "application/json", schema: GEMINI_SCHEMA },
        }),
        signal: AbortSignal.timeout(perModelMs),
      });
    } catch {
      throw new Busy("too slow / unreachable");
    }
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      const body = await res.text().catch(() => "");
      if (/API_KEY|api key|PERMISSION_DENIED/i.test(body) || res.status !== 400) throw new ImportError("GEMINI_API_KEY galat hai, photo nahi padh sakte.");
      throw new ImportError(`Photo padhne mein dikkat (${res.status}). Dobara koshish karein.`);
    }
    if (res.status === 429 || res.status >= 500) throw new Busy(String(res.status));
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      if (/payment_required|prepayment|billing/i.test(body)) throw new Busy("billing");
      throw new ImportError(`Photo padhne mein dikkat (${res.status}). Dobara koshish karein.`);
    }
    const data = await res.json().catch(() => null) as GeminiInteraction | null;
    if (!data || (data.status && data.status !== "completed")) throw new ImportError("Yeh photo padhi nahi ja sakti.");
    const text = (data.steps ?? []).filter((st) => st.type === "model_output")
      .flatMap((st) => st.content ?? []).filter((c) => c.type === "text" && c.text).map((c) => c.text).join("");
    let json: unknown;
    try { json = JSON.parse(text); } catch { json = null; }
    const parsed = KhataPageSchema.safeParse(json);
    if (!parsed.success) throw new ImportError("Photo se saaf list nahi bani. Seedhi aur roshni mein photo lein.");
    return photoResult(parsed.data);
  };
  return async (imageBase64, mediaType) => {
    // First model first; if Google says it's busy (or it hangs), the next one reads the page.
    // All busy: one more round after a short pause.
    for (let round = 0; round < 2; round++) {
      if (round) await new Promise((r) => setTimeout(r, pauseMs));
      for (const m of models) {
        try {
          const t0 = Date.now();
          const r = await readWith(m, imageBase64, mediaType);
          console.log(`[photo] read with ${m} in ${Date.now() - t0}ms${round ? " (second round)" : ""}`);
          return r;
        } catch (e) {
          if (!(e instanceof Busy)) throw e;
          console.warn(`[photo] ${m} busy (${e.message}), trying the next model`);
        }
      }
    }
    throw new ImportError("Google ke photo model abhi busy hain. Ek minute baad dobara koshish karein.");
  };
}
