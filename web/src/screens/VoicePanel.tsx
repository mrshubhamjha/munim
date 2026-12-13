import { useCallback, useEffect, useRef, useState, type PointerEvent, type FormEvent } from "react";
import { ICONS, Icon } from "../appearance";
import { enqueue, dequeue, pendingFor, onOutboxChange, isOfflineError } from "../offline";
import { api } from "../api";
import { getRecognitionCtor, listenOnceBrowser, speak, startBrowserRecognition, startLevelMeter, stopSpeaking, type BrowserSession, type Lang, type LevelMeter } from "../voice";
import { isStopPhrase, stripWakeWord, stripWispr, endsWithDone, stripDone } from "../handsfree";
import { startWisprRecording, type WisprRecording } from "../wispr";
import { nativeSpeechAvailable, startNativeSpeech, LISTEN_EVENT, type NativeListening } from "../native";
import { BCP47 } from "../voice";
import { localMidnightIso, rupees } from "../format";
import { go } from "../App";
import { SummaryStats, type DaySummary } from "./SummaryCard";
import QRCode from "qrcode";
import { FLOW_ENGINE, FLOW_SEND_DELAY_MS, getFlowAutoSend, isBulkInsert, markFlowSeen, setFlowMode, useFlowForMic } from "../flowapp";

/* Server step types (see server/flow.ts) */
interface Option { label: string; value: string; sub?: string }
type Step =
  | { type: "saved"; reply: string; entry: { id: number; customer_name: string; type: string; amount_paise: number }; created_customer: boolean }
  | { type: "answer"; reply: string }
  | { type: "reminder"; reply: string; wa_link: string; upi_link: string; message: string }
  | { type: "bulk_reminder"; reply: string; items: { customer_id: number; name: string; balance_paise: number; wa_link: string }[]; missing: { id: number; name: string; balance_paise: number }[] }
  | { type: "summary"; reply: string; summary: DaySummary }
  | { type: "bill"; reply: string; customer_name: string | null; options: Option[]; draft: unknown; bill: { items: { name: string; qty_text: string | null; amount: number }[]; total: number; upi_link: string; wa_link: string; pay_link_id?: string | null; pay_url?: string | null; auto_check?: boolean } }
  | { type: "undone"; reply: string }
  | { type: "corrected"; reply: string }
  | { type: "question"; reply: string; options: Option[]; draft: unknown; big?: boolean }
  | { type: "noise"; reply: string }
  | { type: "unknown"; reply: string; transcript: string }
  | { type: "info"; reply: string };

const UNDO_MS = 10_000;
const EXAMPLES = ["Ramesh ne 120 udhaar liya", "Ramesh ko adha kilo kanda 30 rupaye, ek kilo tamatar 50 rupaye, bill banao", "Sabko reminder bhejo", "Aaj ka hisaab batao"];

export type EngineChoice = "wispr" | "browser";

export function VoicePanel({ lang, engine, onChanged, wisprBridge = false, shopKey = "shop" }: { lang: Lang; engine: EngineChoice; onChanged: () => void; wisprBridge?: boolean; shopKey?: string }) {
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [partial, setPartial] = useState("");
  const [level, setLevel] = useState(0);
  const [lowVolume, setLowVolume] = useState(false);
  const [step, setStep] = useState<Step | null>(null);
  const [heard, setHeard] = useState<string>("");
  const [undoLeft, setUndoLeft] = useState(0);
  const [typing, setTyping] = useState(false);
  /** The "correct what I heard" box when Munim didn't understand (kept apart from the main box). */
  const [fixText, setFixText] = useState("");
  const [typed, setTyped] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<number[]>([]);
  const [billQr, setBillQr] = useState<string | null>(null);
  // Wispr Flow's app was seen on this device: the mic button hands over to it.
  const [flowMic, setFlowMic] = useState(useFlowForMic);
  const typeBox = useRef<HTMLInputElement>(null);
  const wisprTyping = useRef(0); // time Wispr Flow was stopped by "done": its text may end with "done"
  const [used, setUsed] = useState(() => { try { return localStorage.getItem("munim.used") === "1"; } catch { return false; } });

  const draft = useRef<unknown>(null);
  const session = useRef<BrowserSession | null>(null);
  const wispr = useRef<WisprRecording | null>(null);
  const meter = useRef<LevelMeter | null>(null);
  const pressAt = useRef(0);
  const toggleMode = useRef(false);
  const levels = useRef<number[]>([]);
  const startedAt = useRef(0);

  const nativeSession = useRef<NativeListening | null>(null);
  const [nativeSR, setNativeSR] = useState(false);
  useEffect(() => { nativeSpeechAvailable().then(setNativeSR); }, []);
  // Android app: the phone's recognizer stands in for the Web Speech API.
  const hasBrowserSpeech = !!getRecognitionCtor() || nativeSR;
  const canWispr = engine === "wispr" && typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices;
  const noVoiceAtAll = !hasBrowserSpeech && !canWispr;

  // Undo countdown
  useEffect(() => {
    if (undoLeft <= 0) return;
    const t = setTimeout(() => setUndoLeft((v) => Math.max(0, v - 1000)), 1000);
    return () => clearTimeout(t);
  }, [undoLeft]);

  // Razorpay bills waiting for payment: checked every 3 s (webhook or not), for up to 30 min.
  const watching = useRef(new Map<string, number>());
  const [paidLinks, setPaidLinks] = useState<string[]>([]);
  const watchBill = useCallback((id: string) => { if (!watching.current.has(id)) watching.current.set(id, Date.now()); }, []);
  useEffect(() => {
    const t = window.setInterval(async () => {
      for (const [id, since] of [...watching.current]) {
        if (Date.now() - since > 30 * 60_000) { watching.current.delete(id); continue; }
        try {
          const r = await api.get<{ status: string; reply: string | null }>(`/api/bills/${encodeURIComponent(id)}/status`);
          if (r.status === "paid") {
            watching.current.delete(id);
            setPaidLinks((p) => [...p, id]);
            setStep({ type: "info", reply: `✓ ${r.reply ?? "Payment mil gaya."}` } as Step);
            draft.current = null;
            void speak(r.reply ?? "Payment mil gaya.", lang);
            onChanged();
          } else if (r.status !== "created") watching.current.delete(id);
        } catch { /* offline or logged out: try again next tick */ }
      }
    }, 3000);
    return () => window.clearInterval(t);
  }, [lang, onChanged]);

  const handleStep = useCallback(
    (s: Step): Promise<void> => {
      if (hfWispr.current && s.type === "unknown") { setStep(null); return Promise.resolve(); } // shop chatter: ignore
      setStep(s);
      if (s.type === "bulk_reminder") setSentTo([]);
      setBillQr(null);
      // Razorpay link when set up (Munim then learns when it's paid), else the shop's own UPI.
      const payTarget = s.type === "bill" ? (s.bill.pay_url || s.bill.upi_link) : "";
      if (payTarget) QRCode.toDataURL(payTarget, { margin: 1, width: 440 }).then(setBillQr).catch(() => setBillQr(null));
      if (s.type === "bill" && s.bill.pay_link_id) watchBill(s.bill.pay_link_id);
      const spoken = speak(s.reply, lang);
      draft.current = s.type === "question" || s.type === "bill" ? s.draft : null;
      if (s.type === "saved") setUndoLeft(UNDO_MS);
      else setUndoLeft(0);
      if (s.type === "saved" || s.type === "undone" || s.type === "corrected" || s.type === "reminder" || (s.type === "answer" && "customer" in s && !!s.customer)) onChanged();
      if (s.type === "reminder" && s.wa_link) {
        // Best effort: may be blocked as a popup; the card also shows a button.
        window.open(s.wa_link, "_blank", "noopener");
      }
      if (s.type === "unknown") setFixText(s.transcript);
      return spoken;
    },
    [lang, onChanged, watchBill],
  );

  /** said_at of the offline entry being synced now (kept for its follow-up questions). */
  const offlineAt = useRef<string | null>(null);
  const flushing = useRef(false);
  const [queued, setQueued] = useState(() => pendingFor(shopKey).length);
  const [online, setOnline] = useState(() => navigator.onLine);

  const send = useCallback(
    /** Resolves when the reply has been spoken; true if Munim got it. */
    async (body: { text?: string; choice?: string; engine?: string; latency_ms?: number | null; stt_confidence?: number | null; said_at?: string; offline_id?: string }): Promise<boolean> => {
      setBusy(true);
      let spoken: Promise<void> = Promise.resolve();
      let ok = false;
      const saidAt = body.said_at ?? (draft.current ? offlineAt.current : null);
      try {
        const s = await api.post<Step>("/api/command", { ...body, said_at: saidAt ?? undefined, draft: draft.current, day_start: localMidnightIso() });
        ok = true;
        if (body.offline_id) dequeue(body.offline_id); // Munim has it: never send it again
        spoken = handleStep(s);
        if (!draft.current) offlineAt.current = null;
        if (!used) { setUsed(true); try { localStorage.setItem("munim.used", "1"); } catch { /* ignore */ } }
      } catch (e) {
        if (isOfflineError(e)) {
          setOnline(false);
          if (body.said_at) { /* syncing: stays in the queue for next time */ }
          else if (body.text && !draft.current) {
            enqueue(body.text, body.engine ?? "typed", shopKey);
            const reply = lang === "en" ? "No internet. Noted it; it goes into the khata when the net is back." : "Net nahi hai. Likh liya, net aate hi khata mein jud jayega.";
            setStep({ type: "info", reply } as Step);
            spoken = speak(reply, lang);
          } else {
            setStep({ type: "info", reply: lang === "en" ? "No internet. Answer once the net is back." : "Net nahi hai. Net aane par jawab dijiye." } as Step);
          }
        } else {
          setStep({ type: "info", reply: `Server error: ${(e as Error).message}` });
        }
      } finally {
        setBusy(false);
      }
      await spoken;
      return ok;
    },
    [handleStep, used, lang, shopKey],
  );

  /** Send the oldest offline entry; then the next, unless Munim asked a question. */
  const flush = useCallback(async () => {
    if (flushing.current || draft.current || !navigator.onLine) return;
    const next = pendingFor(shopKey)[0];
    if (!next) return;
    flushing.current = true;
    offlineAt.current = next.said_at;
    setHeard(`Offline entry: ${next.text}`);
    const ok = await send({ text: next.text, engine: next.engine, said_at: next.said_at, offline_id: next.id });
    if (!ok) offlineAt.current = null;
    flushing.current = false;
    if (ok && !draft.current) window.setTimeout(() => void flush(), 400);
  }, [send, shopKey]);

  useEffect(() => {
    const sync = () => setQueued(pendingFor(shopKey).length);
    const up = () => { setOnline(true); void flush(); };
    const down = () => setOnline(false);
    const off = onOutboxChange(sync);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    const t = window.setInterval(() => { if (navigator.onLine) void flush(); }, 20000);
    sync();
    void flush();
    return () => { off(); window.removeEventListener("online", up); window.removeEventListener("offline", down); window.clearInterval(t); };
  }, [flush, shopKey]);
  // A question about an offline entry was answered: carry on with the rest.
  useEffect(() => { if (!step && queued && online) void flush(); }, [step, queued, online, flush]);
  useEffect(() => { if (step && !busy && !draft.current && queued && online) void flush(); }, [step, busy, queued, online, flush]);

  const onTranscript = useCallback(
    (text: string, conf: number | null, eng: string, ms: number | null) => {
      setHeard(text);
      setPartial("");
      void send({ text, engine: eng, latency_ms: ms, stt_confidence: conf });
    },
    [send],
  );

  /* --------------------------- listening control --------------------------- */

  const stopMeter = () => {
    meter.current?.stop();
    meter.current = null;
    setLevel(0);
  };

  const startBrowser = useCallback(async () => {
    const t0 = performance.now();
    if (nativeSR) {
      nativeSession.current = await startNativeSpeech(BCP47[lang], (p) => setPartial(p));
      if (!nativeSession.current) {
        setListening(false);
        setNotice("Mic ki permission nahi mili.");
        setTyping(true);
      }
      startedAt.current = t0;
      return;
    }
    // Android Chrome can't share the mic between getUserMedia and speech
    // recognition, so the level meter is skipped there.
    if (!/Android/i.test(navigator.userAgent)) meter.current = await startLevelMeter(onLevel);
    session.current = startBrowserRecognition(
      lang,
      (p) => setPartial(p),
      (text, conf) => {
        session.current = null;
        stopMeter();
        setListening(false);
        onTranscript(text, conf, "browser", Math.round(performance.now() - t0));
      },
      (err) => {
        setNotice(err === "not-allowed" ? "Mic ki permission nahi mili. Browser settings mein mic allow karein." : `Speech error: ${err}`);
      },
    );
    if (!session.current) {
      stopMeter();
      setListening(false);
      setTyping(true);
    }
  }, [lang, onTranscript, nativeSR]);

  const starting = useRef(false);
  const stopRequested = useRef(false);

  const start = useCallback(async () => {
    if (listening || busy || starting.current) return;
    starting.current = true;
    stopRequested.current = false;
    stopSpeaking();
    setNotice(null);
    setPartial("");
    setLowVolume(false);
    levels.current = [];
    startedAt.current = performance.now();
    setListening(true);
    try {
      if (canWispr) {
        wispr.current = await startWisprRecording(onLevel, lang);
        if (wispr.current) return;
        setNotice("Mic nahi khula, browser speech use kar rahe hain.");
      }
      if (hasBrowserSpeech) await startBrowser();
      else { setListening(false); setTyping(true); }
    } finally {
      starting.current = false;
      // Released while the mic was still opening.
      if (stopRequested.current) stopRef.current();
    }
  }, [listening, busy, canWispr, hasBrowserSpeech, startBrowser, lang]);

  const stop = useCallback(async () => {
    if (starting.current) { stopRequested.current = true; return; }
    if (wispr.current) {
      const rec = wispr.current;
      wispr.current = null;
      setListening(false);
      setLevel(0);
      setBusy(true);
      setPartial("Wispr Flow sun raha hai…");
      const r = await rec.finish();
      setBusy(false);
      setPartial("");
      if (r.ok) {
        onTranscript(r.text, null, "wispr", r.ms);
      } else {
        // Wispr failed or is slow: use browser speech for this attempt.
        setNotice(`${r.reason}. Browser speech se dobara boliye (rokne ke liye mic tap karein).`);
        if (hasBrowserSpeech) {
          setListening(true);
          toggleMode.current = true;
          await startBrowser();
        }
      }
      return;
    }
    if (nativeSession.current) {
      const s = nativeSession.current;
      nativeSession.current = null;
      setListening(false);
      const t0 = startedAt.current;
      const text = await s.stop();
      onTranscript(text, null, "android", Math.round(performance.now() - t0));
      return;
    }
    session.current?.stop();
  }, [onTranscript, hasBrowserSpeech, startBrowser]);
  const stopRef = useRef(stop);
  stopRef.current = stop;

  function onLevel(v: number) {
    setLevel(v);
    levels.current.push(v);
    if (levels.current.length > 30) levels.current.shift();
    const elapsed = performance.now() - startedAt.current;
    if (elapsed > 1200) setLowVolume(Math.max(...levels.current) < 0.06);
  }

  const openFlowBox = () => {
    setTyping(true);
    setNotice("Wispr Flow: box mein cursor hai. fn dabaa ke boliye, chhodte hi bhej denge.");
    setTimeout(() => typeBox.current?.focus(), 0);
  };
  const onDown = (e: PointerEvent) => {
    e.preventDefault();
    if (hfOn.current) { stopHandsFree(); return; }
    if (flowMic && !listening) { openFlowBox(); return; }
    if (listening && toggleMode.current) { toggleMode.current = false; stop(); return; }
    pressAt.current = Date.now();
    toggleMode.current = false;
    start();
  };
  const onUp = (e: PointerEvent) => {
    e.preventDefault();
    if (hfOn.current || flowMic) return;
    if (!listening && !starting.current && !wispr.current && !session.current && !nativeSession.current) return;
    if (Date.now() - pressAt.current < 350) { toggleMode.current = true; return; } // a tap: keep listening until the next tap
    if (!toggleMode.current) stop();
  };

  /* ----------------- hands-free mode: just talk, starting with "Munim" ----------------- */
  const [handsFree, setHandsFree] = useState(false);
  const [wisprListening, setWisprListening] = useState(false);
  const hfOn = useRef(false);
  const hfAbort = useRef<() => void>(() => {});
  const wakeLock = useRef<{ release(): Promise<void> } | null>(null);

  const listenOnce = useCallback((): Promise<string> => {
    if (nativeSR) {
      return new Promise((resolve) => {
        startNativeSpeech(BCP47[lang], (p) => setPartial(p), (t) => resolve(t)).then((sess) => {
          if (!sess) resolve("");
          else hfAbort.current = () => { sess.stop().then(resolve); };
        });
      });
    }
    const l = listenOnceBrowser(lang, (p) => setPartial(p));
    if (!l) return Promise.resolve("");
    hfAbort.current = l.abort;
    return l.done;
  }, [nativeSR, lang]);

  const stopHandsFree = useCallback(() => {
    if (hfWispr.current) { hfCancel.current.v = true; void wisprCallRef.current("stop"); }
    hfOn.current = false;
    setHandsFree(false);
    setListening(false);
    setPartial("");
    hfAbort.current();
    wakeLock.current?.release().catch(() => {});
    wakeLock.current = null;
  }, []);

  const startHandsFree = useCallback(async () => {
    if (hfOn.current) return;
    hfOn.current = true;
    setHandsFree(true);
    setTyping(false);
    setNotice(null);
    try {
      const wl = (navigator as unknown as { wakeLock?: { request(t: "screen"): Promise<{ release(): Promise<void> }> } }).wakeLock;
      wakeLock.current = (await wl?.request("screen")) ?? null; // keep the screen on at the counter
    } catch { /* not supported */ }
    await speak(lang === "en" ? "Hands-free on. Say Munim, then your entry." : lang === "mr" ? "Hands-free chalu. Munim mhanun bola." : "Hands-free chalu. Munim bolkar boliye.", lang);
    let armed = false; // after a bare "Munim", the next sentence needs no wake word
    while (hfOn.current) {
      setListening(true);
      const text = (await listenOnce()).trim();
      setListening(false);
      if (!hfOn.current) break;
      if (!text) continue;
      const awaitingAnswer = draft.current != null;
      let cmd = stripWakeWord(text);
      if (cmd === null) {
        if (!armed && !awaitingAnswer) { setPartial(""); continue; } // chatter: ignore
        cmd = text;
      }
      armed = false;
      if (isStopPhrase(cmd)) {
        stopHandsFree();
        void speak(lang === "en" ? "Hands-free off." : lang === "mr" ? "Hands-free band." : "Hands-free band.", lang);
        break;
      }
      if (!cmd) {
        armed = true;
        await speak(lang === "en" ? "Yes, go ahead." : lang === "mr" ? "Ho, bola." : "Haan ji, boliye.", lang);
        continue;
      }
      setHeard(cmd);
      setPartial("");
      await send({ text: cmd, engine: nativeSR ? "android-handsfree" : "browser-handsfree" });
    }
  }, [lang, listenOnce, send, stopHandsFree]);

  useEffect(() => () => { hfOn.current = false; hfAbort.current(); }, []);

  /* --------- hands-free with the Wispr Flow app (Mac, local): Wispr does all the listening --------- */
  const hfWispr = useRef(false);
  const wisprCallRef = useRef<(a: "start" | "stop") => Promise<boolean>>(async () => true);
  const typedNow = useRef("");
  const wisprCall = async (action: "start" | "stop") => {
    try { await api.post(`/api/wispr/${action}`); return true; }
    catch (e) { setNotice((e as Error).message); return false; }
  };
  wisprCallRef.current = wisprCall;
  /** Waits until you've said something and then paused (~1.5 s), using only the loudness of the mic. */
  const waitForPause = (an: AnalyserNode, cancel: { v: boolean }) => new Promise<"spoke" | "idle" | "cancel">((resolve) => {
    const buf = new Float32Array(an.fftSize);
    let floor = 0.006, calib = 0, speech = 0, silent = 0, idle = 0, started = false, total = 0;
    const t = window.setInterval(() => {
      if (cancel.v) { window.clearInterval(t); resolve("cancel"); return; }
      an.getFloatTimeDomainData(buf);
      let sum = 0; for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const rms = Math.sqrt(sum / buf.length);
      setLevel(Math.min(1, rms * 10));
      if (calib < 12) { floor = Math.max(0.003, floor * 0.7 + rms * 0.3); calib++; return; } // first ~0.6 s: room noise (and Wispr's start sound)
      const th = Math.max(0.012, floor * 2.8);
      if (rms > th) { speech += 50; silent = 0; if (speech >= 250) started = true; }
      else { silent += 50; if (!started) { speech = 0; idle += 50; floor = floor * 0.97 + rms * 0.03; } }
      if (started) total += 50;
      if ((started && silent >= 1500) || total > 25_000) { window.clearInterval(t); setLevel(0); resolve("spoke"); }
      else if (!started && idle >= 45_000) { window.clearInterval(t); setLevel(0); resolve("idle"); }
    }, 50);
  });
  /** What Wispr typed into the box, once it stops changing (up to 6 s). */
  const waitForWisprText = () => new Promise<string>((resolve) => {
    let last = typedNow.current, still = 0, waited = 0;
    const t = window.setInterval(() => {
      waited += 100;
      const v = typedNow.current;
      if (v && v === last) still += 100; else { still = 0; last = v; }
      if ((v && still >= 700) || waited >= 6000) { window.clearInterval(t); resolve(v.trim()); }
    }, 100);
  });
  const hfCancel = useRef({ v: false });
  // Wispr hands-free needs Munim running on this Mac (the server opens Wispr's links in the background);
  // from a browser, Chrome loses the text box after opening an app link, so Wispr can't type into it.
  const wisprHandsFree = wisprBridge;
  const startWisprHandsFree = useCallback(async () => {
    if (hfOn.current) return;
    hfOn.current = true; hfWispr.current = true; hfCancel.current = { v: false };
    setHandsFree(true); setTyping(false); setNotice(null);
    let stream: MediaStream | null = null, ctx: AudioContext | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      ctx = new AudioContext();
      const an = ctx.createAnalyser(); an.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(an);
      await speak(lang === "en" ? "Hands-free on. Just speak." : "Hands-free chalu. Bas boliye.", lang);
      while (hfOn.current) {
        typedNow.current = ""; setTyped("");
        typeBox.current?.focus();
        if (!(await wisprCall("start"))) break;
        setWisprListening(true);
        const keep = window.setInterval(() => { const el = typeBox.current; if (el && document.activeElement !== el && document.hasFocus()) el.focus({ preventScroll: true }); }, 400);
        const r = await waitForPause(an, hfCancel.current);
        window.clearInterval(keep);
        typeBox.current?.focus({ preventScroll: true });
        await wisprCall("stop");
        setWisprListening(false);
        if (r === "cancel" || !hfOn.current) break;
        if (r === "idle") continue;
        const said = await waitForWisprText();
        typedNow.current = ""; setTyped("");
        if (!said || !hfOn.current) continue;
        const cmd = stripWakeWord(said) ?? said;
        if (isStopPhrase(cmd)) { await speak(lang === "en" ? "Hands-free off." : "Hands-free band.", lang); break; }
        setHeard(cmd);
        await send({ text: cmd, engine: FLOW_ENGINE });
        await new Promise((res) => window.setTimeout(res, 250));
      }
    } catch {
      setNotice("Mic nahi mila. Chrome ko microphone ki permission dein.");
    } finally {
      stream?.getTracks().forEach((t) => t.stop());
      void ctx?.close();
      hfOn.current = false; hfWispr.current = false;
      setHandsFree(false); setWisprListening(false); setLevel(0);
    }
  }, [lang, send]);

  // Hands-free (tile / shortcut / listen on open): listen until the speaker stops.
  useEffect(() => {
    const handsFree = async () => {
      if (listening || busy || !nativeSR) return;
      stopSpeaking();
      setNotice(null);
      setPartial("");
      setListening(true);
      toggleMode.current = true;
      const t0 = performance.now();
      nativeSession.current = await startNativeSpeech(BCP47[lang], (p) => setPartial(p), (text) => {
        nativeSession.current = null;
        setListening(false);
        toggleMode.current = false;
        onTranscript(text, null, "android", Math.round(performance.now() - t0));
      });
      if (!nativeSession.current) { setListening(false); setNotice("Mic ki permission nahi mili."); }
    };
    window.addEventListener(LISTEN_EVENT, handsFree);
    return () => window.removeEventListener(LISTEN_EVENT, handsFree);
  }, [listening, busy, nativeSR, lang, onTranscript]);

  // Space bar = hold to talk on laptops (handy for the demo).
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.repeat || (e.target as HTMLElement)?.closest("input,textarea,select,button")) return;
      e.preventDefault();
      start();
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== "Space" || (e.target as HTMLElement)?.closest("input,textarea,select,button")) return;
      e.preventDefault();
      stop();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  }, [start, stop]);

  /* --------------------------------- actions -------------------------------- */

  const choose = (value: string) => send({ choice: value, engine: "tap" });
  const undo = async () => {
    if (step?.type !== "saved") return;
    const s = await api.post<Step>(`/api/entries/${step.entry.id}/undo`);
    handleStep(s);
  };
  // Wispr Flow's app dictates into the text box: a whole sentence at once is sent by itself.
  const flowTimer = useRef<number | null>(null);
  const fromFlow = useRef(false);
  const sendText = (raw: string) => {
    if (flowTimer.current) { clearTimeout(flowTimer.current); flowTimer.current = null; }
    const t = raw.trim();
    if (!t) return;
    const engine = fromFlow.current ? FLOW_ENGINE : "typed";
    fromFlow.current = false;
    setHeard(t);
    setTyped("");
    send({ text: t, engine });
  };
  const onTyped = (v: string) => {
    typedNow.current = v;
    if (hfWispr.current) { setTyped(v); return; }
    const bulk = isBulkInsert(typed, v);
    setTyped(v);
    if (flowTimer.current) { clearTimeout(flowTimer.current); flowTimer.current = null; }
    fromFlow.current = bulk || (fromFlow.current && v.length >= typed.length - 1 && v.length > 0);
    if (bulk) { markFlowSeen(); setFlowMic(useFlowForMic()); }
    if (bulk && getFlowAutoSend()) flowTimer.current = window.setTimeout(() => sendText(v), FLOW_SEND_DELAY_MS);
  };
  useEffect(() => () => { if (flowTimer.current) clearTimeout(flowTimer.current); }, []);
  const submitTyped = (e: FormEvent) => {
    e.preventDefault();
    sendText(typed);
  };
  const dismiss = () => { draft.current = null; setStep(null); setUndoLeft(0); stopSpeaking(); };

  /* --------------------------------- render --------------------------------- */

  const shownTranscript = listening || busy ? partial : heard;
  return (
    <section className="voice-panel" aria-label="Voice">
      {(!online || queued > 0) && (
        <div className={`offline-note ${online ? "syncing" : ""}`} role="status">
          <span className="dot" />
          {!online
            ? (queued ? `Offline · ${queued} ${queued === 1 ? "entry" : "entries"} net aane par judegi` : "Offline · boliye ya likhiye, net aane par khata mein judega")
            : `${queued} offline ${queued === 1 ? "entry" : "entries"} khata mein jud rahi hai…`}
        </div>
      )}
      <div className={`voice-inner ${step ? "has-step" : ""}`}>
        {step && (
          <div className={`step-card step-${step.type}`} role="status" aria-live="polite">
            <div className="step-reply">{step.reply}</div>

            {step.type === "saved" && undoLeft > 0 && (
              <button className="btn undo-btn" onClick={undo}>↶ Undo ({Math.ceil(undoLeft / 1000)})</button>
            )}

            {step.type === "question" && (
              <div className={`options ${step.big ? "big" : ""}`}>
                {step.options.map((o) => (
                  <button key={o.value} className="btn option-btn" onClick={() => choose(o.value)} disabled={busy}>
                    <span>{o.label}</span>
                    {o.sub && <span className="opt-sub">{o.sub}</span>}
                  </button>
                ))}
                <button className="btn ghost" onClick={dismiss}>Cancel</button>
              </div>
            )}

            {step.type === "reminder" && step.wa_link && (
              <a className="btn primary wa-btn" href={step.wa_link} target="_blank" rel="noopener noreferrer">WhatsApp kholein</a>
            )}

            {step.type === "bulk_reminder" && (
              <div className="bulk-list">
                {step.items.map((i) => (
                  <a
                    key={i.customer_id}
                    className={`bulk-row ${sentTo.includes(i.customer_id) ? "sent" : ""}`}
                    href={i.wa_link}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setSentTo((v) => [...v, i.customer_id])}
                  >
                    <span className="bulk-name">{i.name}</span>
                    <span className="bulk-amt">{rupees(i.balance_paise)}</span>
                    <span className="bulk-go">{sentTo.includes(i.customer_id) ? "✓ Bheja" : "WhatsApp"}</span>
                  </a>
                ))}
                {step.missing.map((m) => (
                  <button key={m.id} className="bulk-row missing" onClick={() => go({ name: "customer", id: m.id })}>
                    <span className="bulk-name">{m.name}</span>
                    <span className="bulk-amt">{rupees(m.balance_paise)}</span>
                    <span className="bulk-go">Number jodein</span>
                  </button>
                ))}
                {step.items.length > 0 && <div className="small muted">{sentTo.length}/{step.items.length} bheje</div>}
              </div>
            )}

            {step.type === "summary" && <SummaryStats s={step.summary} />}

            {step.type === "bill" && (
              <div className="bill">
                <div className="bill-items">
                  <div className="bill-head">{step.customer_name ? `${step.customer_name} · ` : ""}Bill</div>
                  {step.bill.items.map((i, k) => (
                    <div key={k} className="bill-row"><span>{i.name}{i.qty_text && <span className="bill-qty"> · {i.qty_text}</span>}</span><span>{rupees(Math.round(i.amount * 100))}</span></div>
                  ))}
                  <div className="bill-row bill-total"><span>Kul</span><span>{rupees(Math.round(step.bill.total * 100))}</span></div>
                </div>
                <div className="bill-pay">
                  {billQr && <img className="bill-qr" src={billQr} alt={`UPI QR code for ${rupees(Math.round(step.bill.total * 100))}`} />}
                  <div className="small muted bill-note">
                    {step.bill.pay_link_id
                      ? <>{paidLinks.includes(step.bill.pay_link_id) ? "✓ Paid" : <>Scan karke {rupees(Math.round(step.bill.total * 100))} pay karein · <span className="rzp-wait">payment ka intezaar…</span></>}</>
                      : step.bill.auto_check === false
                        ? <>Scan karke {rupees(Math.round(step.bill.total * 100))} pay karein · <span className="bill-manual">Payment apne aap check nahi hoga (Razorpay test limit). Paise milne par “Paise mil gaye” dabaiye.</span></>
                        : <>Scan karke exact {rupees(Math.round(step.bill.total * 100))} pay karein</>}
                  </div>
                </div>
                <div className="bill-actions">
                  {step.options.map((o) => <button key={o.value} className="btn option-btn" onClick={() => choose(o.value)} disabled={busy}>{o.label}</button>)}
                  {step.bill.wa_link && <a className="btn wa-btn" href={step.bill.wa_link} target="_blank" rel="noopener noreferrer">WhatsApp bill</a>}
                  <button className="btn ghost" onClick={dismiss}>Cancel</button>
                </div>
              </div>
            )}

            {step.type === "unknown" && (
              <form className="fix-form" onSubmit={(e) => { e.preventDefault(); sendText(fixText); }}>
                <label htmlFor="fix" className="small muted">Yeh suna — sahi karke bhejein:</label>
                <div className="row">
                  <input id="fix" className="input" value={fixText} onChange={(e) => setFixText(e.target.value)} />
                  <button className="btn primary" type="submit">Bhejein</button>
                </div>
              </form>
            )}
          </div>
        )}

        {notice && <div className="notice small">{notice}</div>}

        <div className="transcript" aria-live="polite">
          {wisprListening ? <span className="wispr-live">● Wispr Flow sun raha hai… boliye, rukte hi bhej denge · band: “hands free off”</span> : shownTranscript ? <>“{shownTranscript}”</> : handsFree ? <span className="muted">{wisprHandsFree ? "Wispr Flow se bas boliye" : "Bas boliye: “Munim, Ramesh ne 120 ka saaman liya”"}</span> : !used ? null : <span className="muted">Box mein Wispr Flow se boliye</span>}
        </div>

        {!used && !step && !listening && (
          <div className="examples">
            <div className="small muted">Aise boliye:</div>
            {EXAMPLES.map((x) => <div key={x} className="example">“{x}”</div>)}
          </div>
        )}

        {/* Wispr Flow first: a text box that Flow types into (fn on a computer, the Flow keyboard on a phone).
            The phone's own mic and hands-free stay below as the fallback. */}
        <form className="composer" onSubmit={submitTyped}>
          <div className={`composer-box ${listening ? "listening" : ""}`}>
            <input ref={typeBox} className="composer-input" value={typed} onChange={(e) => onTyped(e.target.value)}
              placeholder={handsFree ? (wisprHandsFree ? "Wispr Flow sun raha hai…" : "Hands-free: “Munim, …” boliye") : listening ? "Sun raha hoon…" : "Wispr Flow se boliye…"} aria-label="Bolkar ya likhkar bhejiye" autoFocus={typing || flowMic} />
            <button className="composer-send" type="submit" disabled={busy || !typed.trim()} aria-label="Bhejein">Bhejein <span aria-hidden>→</span></button>
          </div>
          {(listening || busy || handsFree) && (
            <div className="composer-status">
              <span>{handsFree
                ? (busy ? "Samajh raha hoon…" : wisprHandsFree ? (wisprListening ? "Wispr Flow sun raha hai" : "Wispr Flow likh raha hai…") : listening ? "Hands-free: “Munim, …” boliye" : "Bol raha hoon…")
                : listening ? (toggleMode.current ? "Sun raha hoon… rokne ke liye tap" : "Sun raha hoon… chhodiye") : "Samajh raha hoon…"}</span>
              <div className="meter" aria-hidden><div className="meter-fill" style={{ width: `${Math.round(level * 100)}%` }} /></div>
              {listening && lowVolume && <div className="low-vol">Phone paas laake boliye</div>}
            </div>
          )}
          <div className="composer-tools">
            <span className="composer-hint">{handsFree
              ? wisprHandsFree
                ? <><b>Hands-free + Wispr Flow:</b> bas boliye. Rukte hi Wispr likh dega aur Munim bhej dega. Band karne ke liye boliye: “hands free off”.</>
                : <><b>Hands-free chalu:</b> koi button nahi. “Munim” bolkar apni baat boliye.</>
              : <><b>Wispr Flow</b> se boliye: box mein click karke <kbd>fn</kbd> dabaaiye, apne aap bhej denge.</>}</span>
            {hasBrowserSpeech && (
              <>
                <button type="button" className={`hf-btn ${handsFree ? "on" : ""}`} aria-pressed={handsFree} onClick={() => (handsFree ? stopHandsFree() : wisprHandsFree ? startWisprHandsFree() : startHandsFree())}>
                  Hands-free {handsFree ? "ON" : "OFF"}
                </button>
                <button
                  type="button"
                  className={`mic mic-small ${listening ? "on" : ""} ${busy ? "busy" : ""}`}
                  onPointerDown={onDown}
                  onPointerUp={onUp}
                  onPointerLeave={(e) => { if (listening && !toggleMode.current && e.buttons) stop(); }}
                  onContextMenu={(e) => e.preventDefault()}
                  aria-label={listening ? "Sun raha hai, chhodiye" : "Phone ka mic: dabaakar boliye"}
                  title="Phone ka mic (Wispr Flow na ho to)"
                  aria-pressed={listening}
                  disabled={busy && !listening}
                  style={{ ["--level" as string]: String(level) }}
                >
                  <span className="mic-ring" aria-hidden />
                  <span className="mic-icon" aria-hidden>{busy ? "…" : <Icon d={ICONS.mic} size={20} />}</span>
                </button>
              </>
            )}
          </div>
          {noVoiceAtAll && <div className="small muted">Is browser mein speech recognition nahi hai. Wispr Flow se boliye ya likhiye.</div>}
          {flowMic && <button type="button" className="quiet-link" onClick={() => { setFlowMode("off"); setFlowMic(false); setTyping(false); setNotice(null); }}>Wispr Flow band karein</button>}
        </form>
      </div>
    </section>
  );
}
