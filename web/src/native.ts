/*
 * Android app (Capacitor) features. In a normal browser these are all inert.
 * - UPI SMS: the native MunimSms plugin hands incoming bank SMS to the app.
 * - Speech recognition: Android WebView has no Web Speech API, so the
 *   phone's own recognizer is used instead.
 * - Voice replies: the phone's own text-to-speech (Google's Hindi voice on most
 *   Android phones), free and on-device.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { SpeechRecognition } from "@capacitor-community/speech-recognition";
import { TextToSpeech } from "@capacitor-community/text-to-speech";

export const isNative = (): boolean => Capacitor.isNativePlatform();

/* ------------------------------- UPI SMS ------------------------------- */

export interface Sms { address: string; body: string; date: number }

interface MunimSmsPlugin {
  checkSmsPermission(): Promise<{ granted: boolean }>;
  requestSmsPermission(): Promise<{ granted: boolean }>;
  readRecent(opts: { limit: number }): Promise<{ messages: Sms[] }>;
  addListener(event: "smsReceived", cb: (sms: Sms) => void): Promise<PluginListenerHandle>;
}
const MunimSms = registerPlugin<MunimSmsPlugin>("MunimSms");

/** A bank SMS saying money came in by UPI (not a debit or an OTP). */
export function looksLikeUpiCredit(body: string): boolean {
  const t = body.toLowerCase();
  if (/\b(otp|one time password)\b/.test(t)) return false;
  if (/\b(debited|sent to|paid to|withdrawn|spent)\b/.test(t)) return false;
  return /\b(credited|received|deposited)\b/.test(t) && /(upi|imps|vpa|ref|utr|rrn)/.test(t) && /(rs\.?|inr|₹)\s*[\d,]+/.test(t);
}

export async function smsPermission(request: boolean): Promise<boolean> {
  if (!isNative()) return false;
  const r = request ? await MunimSms.requestSmsPermission() : await MunimSms.checkSmsPermission();
  return r.granted;
}

/* An SMS that arrived before the Payments screen was open waits here. */
let pendingSms: Sms | null = null;
export function takePendingSms(): Sms | null { const s = pendingSms; pendingSms = null; return s; }
export const UPI_SMS_EVENT = "munim:upi-sms";

/** Start the app-wide watcher: queue the SMS, tell any open Payments screen, then call `onArrive`. */
export async function startUpiSmsWatcher(onArrive: () => void): Promise<boolean> {
  return watchUpiSms((sms) => {
    pendingSms = sms;
    window.dispatchEvent(new CustomEvent(UPI_SMS_EVENT));
    onArrive();
  });
}

let smsHandle: PluginListenerHandle | null = null;
/** Calls `onUpi` for every UPI credit SMS that arrives while Munim is open. */
export async function watchUpiSms(onUpi: (sms: Sms) => void): Promise<boolean> {
  if (!isNative() || smsHandle) return !!smsHandle;
  if (!(await smsPermission(false))) return false;
  smsHandle = await MunimSms.addListener("smsReceived", (sms) => { if (looksLikeUpiCredit(sms.body)) onUpi(sms); });
  return true;
}

/** Recent UPI credit SMS from the inbox, newest first. */
export async function recentUpiSms(limit = 30): Promise<Sms[]> {
  if (!isNative() || !(await smsPermission(false))) return [];
  const { messages } = await MunimSms.readRecent({ limit });
  return messages.filter((m) => looksLikeUpiCredit(m.body)).slice(0, 10);
}

/* -------------------------- speech recognition -------------------------- */

export interface NativeListening {
  /** Stop listening and return the final transcript. */
  stop(): Promise<string>;
}

export async function nativeSpeechAvailable(): Promise<boolean> {
  if (!isNative()) return false;
  try { return (await SpeechRecognition.available()).available; } catch { return false; }
}

/**
 * Start the phone's recognizer. With `onAutoEnd` (hands-free mode), listening
 * finishes by itself when the speaker stops and `onAutoEnd` gets the text.
 */
export async function startNativeSpeech(bcp47: string, onPartial: (t: string) => void, onAutoEnd?: (t: string) => void): Promise<NativeListening | null> {
  try {
    const perm = await SpeechRecognition.checkPermissions();
    if (perm.speechRecognition !== "granted") {
      const r = await SpeechRecognition.requestPermissions();
      if (r.speechRecognition !== "granted") return null;
    }
    let last = "";
    let done = false;
    const handle = await SpeechRecognition.addListener("partialResults", (d) => {
      last = d.matches?.[0] ?? last;
      onPartial(last);
    });
    const stateHandle = await SpeechRecognition.addListener("listeningState", (d) => {
      if (d.status !== "stopped" || done || !onAutoEnd) return;
      done = true;
      setTimeout(async () => {
        await handle.remove();
        await stateHandle.remove();
        onAutoEnd(last.trim());
      }, 300);
    });
    await SpeechRecognition.start({ language: bcp47, maxResults: 1, partialResults: true, popup: false });
    return {
      async stop() {
        done = true;
        try { await SpeechRecognition.stop(); } catch { /* already stopped */ }
        await new Promise((r) => setTimeout(r, 300)); // let the last partial result arrive
        await handle.remove();
        await stateHandle.remove();
        return last.trim();
      },
    };
  } catch {
    return null;
  }
}

/* ---------------------------- voice replies ---------------------------- */

export async function nativeSpeak(text: string, bcp47: string, rate: number): Promise<boolean> {
  if (!isNative()) return false;
  try {
    await TextToSpeech.stop();
    await TextToSpeech.speak({ text, lang: bcp47, rate });
    return true;
  } catch {
    return false;
  }
}

export function nativeStopSpeaking() {
  if (isNative()) TextToSpeech.stop().catch(() => {});
}

/* ------------- hands-free start: Quick Settings tile, shortcut, gestures ------------- */

interface MunimLauncherPlugin {
  consumeListenRequest(): Promise<{ listen: boolean }>;
  addListener(event: "listenRequested", cb: () => void): Promise<PluginListenerHandle>;
}
const MunimLauncher = registerPlugin<MunimLauncherPlugin>("MunimLauncher");

export const LISTEN_EVENT = "munim:listen";
const AUTO_KEY = "munim.autoListen";

/** Setting: start listening whenever Munim is opened (for side-button / back-tap gestures). */
export function getAutoListen(): boolean {
  try { return localStorage.getItem(AUTO_KEY) === "1"; } catch { return false; }
}
export function setAutoListen(on: boolean) {
  try { localStorage.setItem(AUTO_KEY, on ? "1" : "0"); } catch { /* ignore */ }
}

/** Calls `onListen` when the tile/shortcut was used, or when the app opens with auto-listen on. */
export function watchListenRequests(onListen: () => void) {
  if (!isNative()) return;
  const consume = async () => {
    const { listen } = await MunimLauncher.consumeListenRequest();
    if (listen) onListen();
    return listen;
  };
  consume().then((listened) => { if (!listened && getAutoListen()) onListen(); });
  MunimLauncher.addListener("listenRequested", () => { void consume(); });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    consume().then((listened) => { if (!listened && getAutoListen()) onListen(); });
  });
}
