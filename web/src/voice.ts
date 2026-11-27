/* Browser speech helpers: Web Speech recognition, speech synthesis, mic level. */

export type Lang = "hi" | "mr" | "en";
export const BCP47: Record<Lang, string> = { hi: "hi-IN", mr: "mr-IN", en: "en-IN" };

// Minimal typings for the Web Speech API (not in lib.dom for all TS versions).
interface SRAlternative { transcript: string; confidence: number }
interface SRResult { isFinal: boolean; length: number; [i: number]: SRAlternative }
interface SREvent { resultIndex: number; results: { length: number; [i: number]: SRResult } }
export interface SpeechRec {
  lang: string; continuous: boolean; interimResults: boolean; maxAlternatives: number;
  start(): void; stop(): void; abort(): void;
  onresult: ((e: SREvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}

export function getRecognitionCtor(): (new () => SpeechRec) | null {
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition || w.webkitSpeechRecognition || null) as (new () => SpeechRec) | null;
}

export interface BrowserSession {
  stop(): void;
  abort(): void;
}

/**
 * Start browser recognition. `onPartial` gets the live transcript; `onDone`
 * gets the final text and the engine's confidence when recognition ends.
 */
export function startBrowserRecognition(
  lang: Lang,
  onPartial: (text: string) => void,
  onDone: (text: string, confidence: number | null) => void,
  onError: (err: string) => void,
): BrowserSession | null {
  const Ctor = getRecognitionCtor();
  if (!Ctor) return null;
  const rec = new Ctor();
  rec.lang = BCP47[lang];
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  let finals: string[] = [];
  let interim = "";
  let confs: number[] = [];
  let ended = false;
  rec.onresult = (e) => {
    interim = "";
    finals = [];
    confs = [];
    for (let i = 0; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) {
        finals.push(r[0].transcript);
        if (r[0].confidence > 0) confs.push(r[0].confidence);
      } else interim += r[0].transcript;
    }
    onPartial([...finals, interim].join(" ").replace(/\s+/g, " ").trim());
  };
  rec.onerror = (e) => {
    if (e.error !== "no-speech" && e.error !== "aborted") onError(e.error);
  };
  rec.onend = () => {
    if (ended) return;
    ended = true;
    const text = [...finals, interim].join(" ").replace(/\s+/g, " ").trim();
    onDone(text, confs.length ? Math.min(...confs) : null);
  };
  try {
    rec.start();
  } catch (e) {
    onError((e as Error).message);
    return null;
  }
  return { stop: () => rec.stop(), abort: () => { ended = true; rec.abort(); } };
}

/* ------------------------------ speaking ------------------------------ */

let voicesCache: SpeechSynthesisVoice[] = [];
function loadVoices() {
  if (!("speechSynthesis" in window)) return;
  voicesCache = speechSynthesis.getVoices();
}
if (typeof window !== "undefined" && "speechSynthesis" in window) {
  loadVoices();
  speechSynthesis.onvoiceschanged = loadVoices;
}

function pickVoice(lang: Lang): SpeechSynthesisVoice | null {
  const want = BCP47[lang].toLowerCase();
  const byLang = (l: string) => voicesCache.find((v) => v.lang.toLowerCase().replace("_", "-") === l);
  // Marathi voices are rare; Hindi reads Roman Marathi acceptably, then English (India).
  return byLang(want) || (lang === "mr" ? byLang("hi-in") : null) || byLang("en-in") || voicesCache.find((v) => v.lang.toLowerCase().startsWith("en")) || null;
}

export function speak(text: string, lang: Lang) {
  if (!("speechSynthesis" in window) || !text) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const v = pickVoice(lang);
  if (v) { u.voice = v; u.lang = v.lang; } else u.lang = BCP47[lang];
  u.rate = 1;
  speechSynthesis.speak(u);
}

export function stopSpeaking() {
  if ("speechSynthesis" in window) speechSynthesis.cancel();
}

/* ---------------------------- mic level meter ---------------------------- */

export interface LevelMeter {
  stop(): void;
  stream: MediaStream;
}

/** Calls `onLevel` (0–1) about 20 times a second while the mic is open. */
export async function startLevelMeter(onLevel: (v: number) => void, stream?: MediaStream): Promise<LevelMeter | null> {
  try {
    const s = stream ?? (await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }));
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const src = ctx.createMediaStreamSource(s);
    const an = ctx.createAnalyser();
    an.fftSize = 512;
    src.connect(an);
    const buf = new Float32Array(an.fftSize);
    let raf = 0;
    let last = 0;
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      if (t - last < 50) return;
      last = t;
      an.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const x of buf) sum += x * x;
      const rms = Math.sqrt(sum / buf.length);
      onLevel(Math.min(1, rms * 6));
    };
    raf = requestAnimationFrame(tick);
    return {
      stream: s,
      stop: () => {
        cancelAnimationFrame(raf);
        ctx.close().catch(() => {});
        if (!stream) s.getTracks().forEach((tr) => tr.stop());
      },
    };
  } catch {
    return null;
  }
}
