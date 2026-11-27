import { toDevanagariSpeech } from "./speechText";
import { isNative, nativeSpeak, nativeStopSpeaking } from "./native";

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

/**
 * Listen for one sentence (hands-free mode). Resolves with the transcript when
 * the speaker pauses, or "" after silence. Chrome ends the session by itself.
 */
export function listenOnceBrowser(lang: Lang, onPartial: (t: string) => void): { done: Promise<string>; abort(): void } | null {
  const Ctor = getRecognitionCtor();
  if (!Ctor) return null;
  const rec = new Ctor();
  rec.lang = BCP47[lang];
  rec.continuous = false;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  let text = "";
  const done = new Promise<string>((resolve) => {
    rec.onresult = (e) => {
      let all = "";
      for (let i = 0; i < e.results.length; i++) all += e.results[i][0].transcript;
      text = all.replace(/\s+/g, " ").trim();
      onPartial(text);
    };
    rec.onerror = () => { /* no-speech, aborted, network: just end */ };
    rec.onend = () => resolve(text);
  });
  try { rec.start(); } catch { return null; }
  return { done, abort: () => { try { rec.abort(); } catch { /* ignore */ } } };
}

/* ------------------------------ speaking ------------------------------ */

let voicesCache: SpeechSynthesisVoice[] = [];
const voiceListeners = new Set<() => void>();
function loadVoices() {
  if (!("speechSynthesis" in window)) return;
  voicesCache = speechSynthesis.getVoices();
  voiceListeners.forEach((f) => f());
}
if (typeof window !== "undefined" && "speechSynthesis" in window) {
  loadVoices();
  speechSynthesis.addEventListener?.("voiceschanged", loadVoices);
}

export function onVoicesChanged(f: () => void): () => void {
  voiceListeners.add(f);
  return () => voiceListeners.delete(f);
}

const norm = (l: string) => l.toLowerCase().replace("_", "-");
const QUALITY = /google|natural|neural|online|premium|enhanced|wavenet|siri/i;

/** Voices that suit a reply language, best first. */
export function rankVoices(lang: Lang): SpeechSynthesisVoice[] {
  const want = BCP47[lang].toLowerCase();
  const score = (v: SpeechSynthesisVoice) => {
    const l = norm(v.lang);
    let s = 0;
    if (l === want) s += 100;
    else if (lang === "mr" && l === "hi-in") s += 70; // Hindi voice reads Devanagari Marathi well
    else if (l === "en-in") s += lang === "en" ? 90 : 30;
    else if (l.startsWith(want.slice(0, 2))) s += 60;
    else if (l.startsWith("en")) s += 10;
    else return -1;
    if (QUALITY.test(v.name)) s += 25;
    if (!v.localService) s += 3;
    return s;
  };
  return voicesCache.map((v) => [v, score(v)] as const).filter(([, s]) => s >= 0).sort((a, b) => b[1] - a[1]).map(([v]) => v);
}

const PREF_KEY = (lang: Lang) => `munim.voice.${lang}`;
const RATE_KEY = "munim.rate";

export function getVoicePref(lang: Lang): string | null {
  try { return localStorage.getItem(PREF_KEY(lang)); } catch { return null; }
}
export function setVoicePref(lang: Lang, name: string | null) {
  try { name ? localStorage.setItem(PREF_KEY(lang), name) : localStorage.removeItem(PREF_KEY(lang)); } catch { /* ignore */ }
}
export function getRate(): number {
  try { return Number(localStorage.getItem(RATE_KEY)) || 0.95; } catch { return 0.95; }
}
export function setRate(r: number) {
  try { localStorage.setItem(RATE_KEY, String(r)); } catch { /* ignore */ }
}

export function pickVoice(lang: Lang): SpeechSynthesisVoice | null {
  const ranked = rankVoices(lang);
  const pref = getVoicePref(lang);
  return (pref && ranked.find((v) => v.name === pref)) || ranked[0] || null;
}

/** The text actually spoken: Devanagari for Hindi/Marathi voices. */
export function speechTextFor(text: string, lang: Lang, voice: SpeechSynthesisVoice | null): string {
  const vl = voice ? norm(voice.lang) : BCP47[lang].toLowerCase();
  if (lang !== "en" && (vl.startsWith("hi") || vl.startsWith("mr"))) return toDevanagariSpeech(text);
  return text;
}

/* ---- natural server voice (Sarvam) with the browser voice as fallback ---- */

let serverTts = false;
let currentAudio: HTMLAudioElement | null = null;
let speakSeq = 0;
const ENGINE_KEY = "munim.voiceEngine";

/** Called with /api/state: true when the server has a Sarvam key. */
export function setServerTts(available: boolean) {
  serverTts = available;
}
export function serverTtsAvailable(): boolean {
  return serverTts;
}
/** In the Android app the phone's own voice (free, usually Google's Hindi voice) is the default. */
export function getVoiceEngine(): "sarvam" | "browser" {
  const fallback = isNative() ? "browser" : "sarvam";
  try { return (localStorage.getItem(ENGINE_KEY) as "sarvam" | "browser" | null) ?? fallback; } catch { return fallback; }
}
export function setVoiceEngine(e: "sarvam" | "browser") {
  try { localStorage.setItem(ENGINE_KEY, e); } catch { /* ignore */ }
}
export function usingServerVoice(): boolean {
  return serverTts && getVoiceEngine() === "sarvam";
}

/** Text sent to the server voice: Devanagari for Hindi/Marathi (Sarvam recommends native script). */
export function serverSpeechText(text: string, lang: Lang): string {
  return lang === "en" ? text : toDevanagariSpeech(text);
}

function speakBrowser(text: string, lang: Lang): Promise<void> {
  if (!text) return Promise.resolve();
  if (isNative()) {
    // Android TTS engines read Devanagari Hindi/Marathi well. Resolves when speech ends.
    return nativeSpeak(lang === "en" ? text : toDevanagariSpeech(text), BCP47[lang], getRate() / 0.95).then(() => undefined);
  }
  if (!("speechSynthesis" in window)) return Promise.resolve();
  const v = pickVoice(lang);
  const u = new SpeechSynthesisUtterance(speechTextFor(text, lang, v));
  if (v) { u.voice = v; u.lang = v.lang; } else u.lang = BCP47[lang];
  u.rate = getRate();
  speechSynthesis.cancel();
  return new Promise((resolve) => {
    u.onend = () => resolve();
    u.onerror = () => resolve();
    // Chrome sometimes drops an utterance queued in the same tick as cancel().
    setTimeout(() => speechSynthesis.speak(u), 60);
    // Safety net: never wait forever (some engines skip onend).
    setTimeout(resolve, 4000 + text.length * 120);
  });
}

/** Plays Sarvam audio; resolves true when playback finishes, false if it could not play. */
async function speakServer(text: string, lang: Lang, seq: number): Promise<boolean> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const res = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: serverSpeechText(text, lang), lang, pace: Math.round((getRate() / 0.95) * 100) / 100 }),
      signal: ctrl.signal,
    });
    if (!res.ok) return false;
    const blob = await res.blob();
    if (seq !== speakSeq) return true; // a newer reply took over
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    currentAudio = audio;
    const ended = new Promise<void>((resolve) => {
      audio.onended = () => { URL.revokeObjectURL(url); resolve(); };
      audio.onpause = () => resolve();
      audio.onerror = () => resolve();
    });
    clearTimeout(timer);
    await audio.play();
    await ended;
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Speak a reply. The promise resolves when speaking has finished (or failed). */
export async function speak(text: string, lang: Lang): Promise<void> {
  if (!text) return;
  stopSpeaking();
  const seq = ++speakSeq;
  if (usingServerVoice()) {
    const ok = await speakServer(text, lang, seq);
    if (ok || seq !== speakSeq) return;
  }
  await speakBrowser(text, lang);
}

export function stopSpeaking() {
  if (currentAudio) { currentAudio.pause(); currentAudio = null; }
  nativeStopSpeaking();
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
