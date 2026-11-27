import { useCallback, useEffect, useState } from "react";
import { api, type AppState, type Entry } from "../api";
import { rupees, localMidnightIso } from "../format";
import { go, engineLabel } from "../App";
import { EntryCard } from "./EntryCard";

export function Home({ state, refresh }: { state: AppState; refresh: () => Promise<void> }) {
  const [today, setToday] = useState<Entry[]>([]);
  const load = useCallback(async () => {
    setToday(await api.get<Entry[]>(`/api/activity?since=${encodeURIComponent(localMidnightIso())}`));
  }, []);
  useEffect(() => { load(); }, [load, state]);

  const badge = engineLabel(state);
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
        <div><span className={`badge ${badge.on ? "on" : ""}`}><span className="dot" />{badge.text}</span></div>
        <div className="section-title">Aaj ki entries</div>
        {today.length === 0 && <div className="empty">Aaj abhi koi entry nahi.</div>}
        {today.map((e) => <EntryCard key={e.id} e={e} />)}
      </main>
    </>
  );
}
