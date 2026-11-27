/**
 * Wispr Flow REST transcription, per https://api-docs.wisprflow.ai
 *   POST https://platform-api.wisprflow.ai/api/v1/dash/api
 *   Authorization: Bearer <WISPR_API_KEY>
 *   { audio: base64 16 kHz mono PCM16 WAV, language: ["hi", ...], context: { app, dictionary_context } }
 *   → { id, text, detected_language, total_time, generated_tokens }
 */
export const WISPR_URL = process.env.WISPR_API_URL || "https://platform-api.wisprflow.ai/api/v1/dash/api";
export const WISPR_TIMEOUT_MS = 8000;

export interface WisprResult {
  text: string;
  detected_language: string | null;
  ms: number;
}

export class WisprError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

/** Language list: force the shop's language but allow English, since speech is often mixed. */
export function wisprLanguages(lang: string): string[] {
  if (lang === "hi" || lang === "mr") return [lang, "en"];
  return ["en"];
}

export async function transcribeWithWispr(
  apiKey: string,
  audioBase64: string,
  lang: string,
  dictionary: string[],
  fetchImpl: typeof fetch = fetch,
): Promise<WisprResult> {
  const t0 = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), WISPR_TIMEOUT_MS);
  try {
    const res = await fetchImpl(WISPR_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        audio: audioBase64,
        language: wisprLanguages(lang),
        context: {
          app: { name: "Munim khata", type: "other" },
          dictionary_context: dictionary,
        },
      }),
      signal: ctrl.signal,
    });
    const body = (await res.json().catch(() => ({}))) as { text?: string; detected_language?: string; detail?: string };
    if (!res.ok) throw new WisprError(body.detail || `Wispr HTTP ${res.status}`, res.status);
    return { text: (body.text ?? "").trim(), detected_language: body.detected_language ?? null, ms: Date.now() - t0 };
  } catch (e) {
    if ((e as Error).name === "AbortError") throw new WisprError("Wispr timeout", 504);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Words Wispr should spell our way: customer names, tags, aliases and khata terms. */
export function buildDictionary(customers: Array<{ name: string; tag: string | null; aliases: string[] }>): string[] {
  const words = new Set<string>();
  for (const c of customers) {
    words.add(c.name);
    if (c.tag) words.add(c.tag);
    for (const a of c.aliases) words.add(a);
  }
  for (const w of ["udhaar", "baaki", "jama", "khata", "Munim", "reminder", "dedh sau", "dhai sau", "saade", "paune", "sava"]) words.add(w);
  return [...words].slice(0, 200);
}
