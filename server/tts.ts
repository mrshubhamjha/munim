/**
 * Natural voice replies through Sarvam AI Bulbul, per https://docs.sarvam.ai
 *   POST https://api.sarvam.ai/text-to-speech
 *   api-subscription-key: <SARVAM_API_KEY>
 *   { text, language_code: "hi-IN" | "mr-IN" | "en-IN", model, speaker?, pace, output_audio_codec, speech_sample_rate }
 *   → { request_id, audios: [<base64 audio>] }
 * Sarvam recommends native script, so the browser sends Devanagari text for
 * Hindi and Marathi. Without a key the browser's own voice is used.
 */
export const SARVAM_URL = "https://api.sarvam.ai/text-to-speech";
const sarvamUrl = () => process.env.SARVAM_API_URL || SARVAM_URL;
export const TTS_TIMEOUT_MS = 8000;
export const TTS_MAX_CHARS = 500;

const LANG: Record<string, string> = { hi: "hi-IN", mr: "mr-IN", en: "en-IN" };

export class TtsError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export interface SarvamOptions {
  apiKey: string;
  model: string;
  speaker?: string;
}

export async function synthesizeSarvam(
  opts: SarvamOptions,
  text: string,
  lang: string,
  pace: number,
  fetchImpl: typeof fetch = fetch,
): Promise<Buffer> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TTS_TIMEOUT_MS);
  try {
    const res = await fetchImpl(sarvamUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json", "api-subscription-key": opts.apiKey },
      body: JSON.stringify({
        text,
        language_code: LANG[lang] ?? "hi-IN",
        model: opts.model,
        ...(opts.speaker ? { speaker: opts.speaker } : {}),
        pace: Math.min(2, Math.max(0.5, pace)),
        output_audio_codec: "mp3",
        speech_sample_rate: 22050,
        enable_preprocessing: true, // Sarvam reads numbers as words ("120" → "एक सौ बीस")
      }),
      signal: ctrl.signal,
    });
    const body = (await res.json().catch(() => ({}))) as { audios?: string[]; error?: { message?: string; code?: string } };
    if (!res.ok) throw new TtsError(body.error?.code || body.error?.message || `Sarvam HTTP ${res.status}`, res.status);
    const b64 = body.audios?.[0];
    if (!b64) throw new TtsError("Sarvam returned no audio", 502);
    return Buffer.from(b64, "base64");
  } catch (e) {
    if ((e as Error).name === "AbortError") throw new TtsError("Sarvam timeout", 504);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Small LRU cache so repeated replies ("Pichli entry hata di.") aren't paid for twice. */
export class AudioCache {
  private map = new Map<string, Buffer>();
  constructor(private max = 300) {}
  get(k: string): Buffer | undefined {
    const v = this.map.get(k);
    if (v) { this.map.delete(k); this.map.set(k, v); }
    return v;
  }
  set(k: string, v: Buffer) {
    this.map.set(k, v);
    if (this.map.size > this.max) this.map.delete(this.map.keys().next().value!);
  }
}
