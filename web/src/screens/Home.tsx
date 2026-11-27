import { useCallback, useEffect, useState } from "react";
import { api, type AppState, type Entry } from "../api";
import { rupees, localMidnightIso } from "../format";
import { go, engineLabel } from "../App";
import { EntryCard } from "./EntryCard";
import { VoicePanel } from "./VoicePanel";
import { usingServerVoice } from "../voice";

export function Home({ state, refresh }: { state: AppState; refresh: () => Promise<void> }) {
  const [today, setToday] = useState<Entry[]>([]);
  const load = useCallback(async () => {
    setToday(await api.get<Entry[]>(`/api/activity?since=${encodeURIComponent(localMidnightIso())}`));
  }, []);
  useEffect(() => { load(); }, [load, state]);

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
        <div className="total-card">
          <div className="label">Kul udhaar baaki</div>
          <div className="amount">{rupees(state.totals.total_paise)}</div>
          <div className="sub">{state.totals.customers_with_due} logon par · {state.totals.customer_count} customers</div>
        </div>
        <div className="badges">
          <span className={`badge ${badge.on ? "on" : ""}`}><span className="dot" />{badge.text}</span>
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
