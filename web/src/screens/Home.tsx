import { useCallback, useEffect, useState } from "react";
import { api, type AppState, type Entry } from "../api";
import { rupees, localMidnightIso } from "../format";
import { go, engineLabel } from "../App";
import { EntryCard } from "./EntryCard";
import { VoicePanel } from "./VoicePanel";
import { speak, usingServerVoice } from "../voice";
import { closingSummaryDue, markClosingSummaryShown } from "../closing";
import { SummaryStats, type DaySummary } from "./SummaryCard";
import { HeaderActions } from "./HeaderActions";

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
      const s = await api.get<SummaryStep>(`/api/summary?since=${encodeURIComponent(localMidnightIso())}`);
      // A day with no entries: nothing to report, so no popup and no voice (checked again in 30 s).
      if (s.summary.credit_count + s.summary.payment_count === 0) return;
      markClosingSummaryShown();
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
      <header className="topbar home-top">
        <div className="brand">
          <div className="lockup">munim<span className="dot">.</span><span className="x" aria-hidden>×</span><span className="partner">Wispr Flow</span></div>
          <h1 className="shop-name">{state.shop.name}</h1>
        </div>
        <HeaderActions state={state} refresh={refresh} />
      </header>
      <main className="content home-grid">
        <div className="home-left">
        {!state.account && state.login && (
          <div className="login-card">
            <span>Yeh demo dukaan hai. Apna khata shuru karne ke liye login karein.</span>
            <div className="btn-row">
              <button className="btn primary" onClick={() => go({ name: "login" })}>Login / Sign up</button>
              <button className="btn" onClick={async () => { await api.post("/api/auth/logout"); await refresh(); }}>Demo band karein</button>
            </div>
          </div>
        )}
        {closing && (
          <div className="closing-card" role="status">
            <div className="closing-head">
              <span>Dukaan band · <em>aaj ka hisaab</em></span>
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
          <div className="sub"><b>{state.totals.customers_with_due}</b> logon par · <b>{state.totals.customer_count}</b> customers</div>
        </div>
        {state.private_demo && <div className="small muted demo-note">Yeh aapki apni demo copy hai. Jo bhi entry karein, sirf aapko dikhegi.</div>}
        <div className="badges">
          {state.keys.wispr && <span className={`badge ${badge.on ? "on" : ""}`}><span className="dot" />{badge.text}</span>}
          <span className={`badge ${voice.on ? "on" : ""}`}><span className="dot" />{voice.text}</span>
          {state.keys.photo && state.photo_engine && <span className="badge on" title="Settings → Import mein khata ki photo"><span className="dot" />Photo: {state.photo_engine}</span>}
          {state.ai?.first && <span className="badge on" title="Har vaakya pehle AI samajhta hai, phir Munim ke rules"><span className="dot" />AI: {state.ai.engine}</span>}
          {state.razorpay && <span className={`badge on ${state.razorpay.test_mode ? "test" : ""}`} title="Bill ka QR Razorpay link hai; payment aate hi bill Paid ho jaata hai"><span className="dot" />UPI: Razorpay{state.razorpay.test_mode ? " · test mode" : ""}</span>}
        </div>
        </div>
        <div className="home-right">
        <div className="section-title">Aaj ki entries</div>
        {today.length === 0 && <div className="empty"><em>Aaj abhi koi entry nahi.</em><br />Mic dabaiye aur boliye: “Ramesh ne 120 ka saaman liya”.</div>}
        {today.map((e) => <EntryCard key={e.id} e={e} />)}
        </div>
      </main>
      <VoicePanel lang={state.shop.reply_language} engine={engine} onChanged={refresh} wisprBridge={!!state.wispr_bridge} shopKey={`${state.account?.phone ?? "demo"}:${state.shop.id}`} />
    </>
  );
}
