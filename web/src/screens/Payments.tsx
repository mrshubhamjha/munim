import { useCallback, useEffect, useState } from "react";
import { api, type AppState, type Customer, type Entry } from "../api";
import { rupees } from "../format";
import { speak } from "../voice";
import { EntryCard } from "./EntryCard";

interface Sms { amount: number | null; payer: string | null; vpa: string | null; utr: string | null }
interface Match { customer: Customer; via: "alias" | "name" | "due"; score: number }
type Result =
  | { status: "unreadable" | "duplicate"; reply: string; sms: Sms }
  | { status: "match" | "choose"; reply: string; sms: Sms; matches: Match[] };

const VIA: Record<Match["via"], string> = { alias: "saved UPI naam", name: "naam se", due: "baaki udhaar" };

export function Payments({ state, refresh }: { state: AppState; refresh: () => Promise<void> }) {
  const [text, setText] = useState("");
  const [samples, setSamples] = useState<Array<{ label: string; text: string }>>([]);
  const [showSamples, setShowSamples] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [recent, setRecent] = useState<Entry[]>([]);
  const lang = state.shop.reply_language;

  const loadRecent = useCallback(async () => setRecent(await api.get<Entry[]>("/api/payments/recent")), []);
  useEffect(() => {
    api.get<Array<{ label: string; text: string }>>("/api/payments/samples").then(setSamples);
    loadRecent();
  }, [loadRecent]);

  const check = async (sms: string) => {
    setDone(null);
    setText(sms);
    const r = await api.post<Result>("/api/payments/sms", { text: sms });
    setResult(r);
    speak(r.reply, lang);
  };

  const confirm = async (m: Match) => {
    if (!result || !result.sms.amount) return;
    try {
      const r = await api.post<{ ok: boolean; reply: string }>("/api/payments/confirm", {
        customer_id: m.customer.id, amount: result.sms.amount, payer: result.sms.payer, vpa: result.sms.vpa, utr: result.sms.utr,
      });
      setDone(r.reply);
      speak(r.reply, lang);
    } catch (e) {
      const reply = (e as { data?: { reply?: string } }).data?.reply ?? (e as Error).message;
      setDone(reply);
      speak(reply, lang);
    }
    setResult(null);
    setText("");
    await Promise.all([loadRecent(), refresh()]);
  };

  return (
    <>
      <header className="topbar"><h1>Payments</h1></header>
      <main className="content">
        <div className="field">
          <label htmlFor="sms">Paste payment SMS</label>
          <textarea id="sms" className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Rs.120.00 credited to your A/c … by UPI from R KUMAR (UPI Ref No 6334…)" />
        </div>
        <div className="btn-row">
          <button className="btn primary" onClick={() => check(text)} disabled={!text.trim()}>Match karein</button>
          <button className="btn" onClick={() => setShowSamples((v) => !v)} aria-expanded={showSamples}>Simulate UPI payment</button>
        </div>
        {showSamples && (
          <div className="sample-list">
            {samples.map((s) => (
              <button key={s.label} className="cust-row sample" onClick={() => { setShowSamples(false); check(s.text); }}>
                <div className="name">{s.label}</div>
                <div className="tag sample-text">{s.text}</div>
              </button>
            ))}
          </div>
        )}

        {result && (
          <div className={`step-card ${result.status === "duplicate" || result.status === "unreadable" ? "step-noise" : "step-question"}`} role="status">
            <div className="step-reply">{result.reply}</div>
            <div className="small muted">
              {[result.sms.amount != null && rupees(result.sms.amount * 100), result.sms.payer, result.sms.vpa, result.sms.utr && `UTR ${result.sms.utr}`].filter(Boolean).join(" · ")}
            </div>
            {result.status === "match" && (
              <div className="options big">
                <button className="btn option-btn primary" onClick={() => confirm(result.matches[0])}>Haan</button>
                <button className="btn option-btn" onClick={() => setResult({ ...result, status: "choose", reply: "Kiska hai?" })}>Nahi</button>
              </div>
            )}
            {result.status === "choose" && (
              <div className="options">
                {result.matches.map((m) => (
                  <button key={m.customer.id} className="btn option-btn" onClick={() => confirm(m)}>
                    <span>{m.customer.name}</span>
                    <span className="opt-sub">{rupees(m.customer.balance_paise)} baaki · {VIA[m.via]}</span>
                  </button>
                ))}
                {result.matches.length === 0 && <div className="muted">Koi customer nahi mila.</div>}
                <button className="btn ghost" onClick={() => setResult(null)}>Cancel</button>
              </div>
            )}
          </div>
        )}
        {done && <div className="notice" role="status">{done}</div>}

        <div className="section-title">Recent UPI matches</div>
        {recent.length === 0 && <div className="empty">Abhi koi UPI payment match nahi hua.</div>}
        {recent.map((e) => <EntryCard key={e.id} e={e} showDate />)}
      </main>
    </>
  );
}
