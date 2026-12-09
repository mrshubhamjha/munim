import { useCallback, useEffect, useState } from "react";
import { api, type AppState, type Entry } from "../api";
import { rupees, localMidnightIso } from "../format";
import { go, engineLabel } from "../App";
import { EntryCard } from "./EntryCard";
import { VoicePanel } from "./VoicePanel";
import { speak, usingServerVoice } from "../voice";
import { closingSummaryDue, markClosingSummaryShown } from "../closing";
import { SummaryStats, type DaySummary } from "./SummaryCard";

type SummaryStep = { type: "summary"; reply: string; summary: DaySummary };

export function Home({ state, refresh }: { state: AppState; refresh: () => Promise<void> }) {
  const [today, setToday] = useState<Entry[]>([]);
  const load = useCallback(async () => {
    try {
      setToday(await api.get<Entry[]>(`/api/activity?since=${encodeURIComponent(localMidnightIso())}`));
    } catch { /* logged out or offline: the app shell handles it */ }
  }, []);
  useEffect(() => { load(); }, [load, state]);

  // Closing time: show and speak today's hisaab once (checked every 30 s while open).
  const [closing, setClosing] = useState<SummaryStep | null>(null);
  useEffect(() => {
    const check = async () => {
      if (document.visibilityState !== "visible" || !closingSummaryDue()) return;
      markClosingSummaryShown();
      const s = await api.get<SummaryStep>(`/api/summary?since=${encodeURIComponent(localMidnightIso())}`);
      setClosing(s);
      void speak(s.reply, state.shop.reply_language); // may be blocked until the first tap; the card has a button
    };
    check();
    const t = setInterval(check, 30_000);
    return () => clearInterval(t);
  }, [state.shop.reply_language]);

  const badge = engineLabel(state);
  const voice = !state.keys.tts
    ? { text: "Awaaz: Browser (Sarvam key not set)", on: false }
    : usingServerVoice() ? { text: "Awaaz: Sarvam AI", on: true } : { text: "Awaaz: Browser", on: false };
  const engine = state.keys.wispr && state.shop.stt_engine === "wispr" ? "wispr" : "browser";
  return (
    <>
      <header className="topbar">
        <div>
          <h1>Munim</h1>
          <div className="shop">{state.shop.name}</div>
        </div>
        <button className="icon-btn" aria-label="Settings" onClick={() => go({ name: "settings" })}>⚙️</button>
      </header>
      <main className="content">
        {!state.account && state.login && (
          <div className="login-card">
            <span>🏪 Yeh demo dukaan hai. Apna khata shuru karne ke liye login karein.</span>
            <button className="btn primary" onClick={() => go({ name: "login" })}>Login / Sign up</button>
          </div>
        )}
        {closing && (
          <div className="closing-card" role="status">
            <div className="closing-head">
              <span>🌙 Dukaan band · Aaj ka hisaab</span>
              <button className="icon-btn" aria-label="Close" onClick={() => setClosing(null)}>✕</button>
            </div>
            <div className="closing-reply">{closing.reply}</div>
            <SummaryStats s={closing.summary} />
            <button className="btn" onClick={() => speak(closing.reply, state.shop.reply_language)}>🔊 Suniye</button>
          </div>
        )}
        <div className="total-card">
          <div className="label">Kul udhaar baaki</div>
          <div className="amount">{rupees(state.totals.total_paise)}</div>
          <div className="sub">{state.totals.customers_with_due} logon par · {state.totals.customer_count} customers</div>
        </div>
        {state.private_demo && <div className="small muted demo-note">🔒 Yeh aapki apni demo copy hai. Jo bhi entry karein, sirf aapko dikhegi. (Your private demo copy.)</div>}
        <div className="badges">
          {state.keys.wispr && <span className={`badge ${badge.on ? "on" : ""}`}><span className="dot" />{badge.text}</span>}
          <span className={`badge ${voice.on ? "on" : ""}`}><span className="dot" />{voice.text}</span>
        </div>
        <div className="section-title">Aaj ki entries</div>
        {today.length === 0 && <div className="empty">Aaj abhi koi entry nahi.</div>}
        {today.map((e) => <EntryCard key={e.id} e={e} />)}
      </main>
      <VoicePanel lang={state.shop.reply_language} engine={engine} onChanged={refresh} />
    </>
  );
}
