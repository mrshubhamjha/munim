/*
 * Wispr Flow path: record with MediaRecorder while the mic is held, then
 * convert to 16 kHz mono PCM16 WAV in the browser (Web Audio API, no ffmpeg)
 * and send it to POST /api/stt. The server holds the Wispr key.
 */
import { startLevelMeter, type LevelMeter } from "./voice";

const MAX_MS = 60_000;
const CLIENT_TIMEOUT_MS = 9_000; // server gives Wispr 8 s

export type WisprOutcome = { ok: true; text: string; ms: number } | { ok: false; reason: string };

export interface WisprRecording {
  finish(): Promise<WisprOutcome>;
  cancel(): void;
}

export async function startWisprRecording(onLevel: (v: number) => void, lang: string): Promise<WisprRecording | null> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  } catch {
    return null;
  }
  const meter: LevelMeter | null = await startLevelMeter(onLevel, stream);
  const chunks: Blob[] = [];
  let rec: MediaRecorder;
  try {
    rec = new MediaRecorder(stream);
  } catch {
    meter?.stop();
    stream.getTracks().forEach((t) => t.stop());
    return null;
  }
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const stopped = new Promise<void>((resolve) => { rec.onstop = () => resolve(); });
  rec.start(250);
  const cap = setTimeout(() => rec.state === "recording" && rec.stop(), MAX_MS);

  const cleanup = () => {
    clearTimeout(cap);
    meter?.stop();
    stream.getTracks().forEach((t) => t.stop());
  };

  return {
    cancel() {
      if (rec.state === "recording") rec.stop();
      cleanup();
    },
    async finish() {
      if (rec.state === "recording") rec.stop();
      await stopped;
      cleanup();
      try {
        const blob = new Blob(chunks, { type: rec.mimeType || "audio/webm" });
        if (blob.size < 1000) return { ok: true, text: "", ms: 0 };
        const wav = await toWav16k(blob);
        const audio = await toBase64(wav);
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), CLIENT_TIMEOUT_MS);
        const t0 = performance.now();
        const res = await fetch("/api/stt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ audio, lang }),
          signal: ctrl.signal,
        }).finally(() => clearTimeout(timer));
        const data = (await res.json().catch(() => ({}))) as { text?: string; ms?: number; error?: string };
        if (res.status === 501) return { ok: false, reason: "Wispr key not set" };
        if (res.status === 429) return { ok: false, reason: "Wispr limit poori ho gayi" };
        if (!res.ok) return { ok: false, reason: data.error === "wispr timeout" ? "Wispr Flow slow hai" : "Wispr Flow se jawab nahi aaya" };
        return { ok: true, text: data.text ?? "", ms: data.ms ?? Math.round(performance.now() - t0) };
      } catch (e) {
        return { ok: false, reason: (e as Error).name === "AbortError" ? "Wispr Flow slow hai" : "Wispr Flow se jawab nahi aaya" };
      }
    },
  };
}

/** Decode any recorded format and resample to 16 kHz mono 16-bit PCM WAV. */
async function toWav16k(blob: Blob): Promise<ArrayBuffer> {
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
  ctx.close().catch(() => {});
  const rate = 16000;
  const off = new OfflineAudioContext(1, Math.ceil(decoded.duration * rate), rate);
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.connect(off.destination);
  src.start();
  const out = await off.startRendering();
  return encodeWav(out.getChannelData(0), rate);
}

function encodeWav(samples: Float32Array, rate: number): ArrayBuffer {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, samples.length * 2, true);
  let o = 44;
  for (const x of samples) { const s = Math.max(-1, Math.min(1, x)); v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); o += 2; }
  return buf;
}

function toBase64(buf: ArrayBuffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(new Blob([buf], { type: "audio/wav" }));
  });
}
