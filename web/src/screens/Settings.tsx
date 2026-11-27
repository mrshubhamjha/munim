import { useState } from "react";
import { api, type AppState } from "../api";
import { go } from "../App";

export function Settings({ state, refresh }: { state: AppState; refresh: () => Promise<void> }) {
  const [name, setName] = useState(state.shop.name);
  const [upi, setUpi] = useState(state.shop.upi_id ?? "");
  const [msg, setMsg] = useState<string | null>(null);

  const save = async (patch: Record<string, unknown>) => {
    await api.put("/api/shop", patch);
    await refresh();
    setMsg("Save ho gaya");
    setTimeout(() => setMsg(null), 1500);
  };

  const reset = async () => {
    if (!confirm("Saari entries hata kar demo data wapas laayein?")) return;
    await api.post("/api/reset");
    await refresh();
    setMsg("Demo data reset ho gaya");
  };

  const lang = state.shop.reply_language;
  const engine = state.shop.stt_engine;
  return (
    <>
      <header className="topbar"><button className="back-btn" onClick={() => go({ name: "home" })}>← Home</button><h1>Settings</h1></header>
      <main className="content">
        <div className="field">
          <label htmlFor="shopname">Dukaan ka naam (Shop name)</label>
          <input id="shopname" className="input" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name !== state.shop.name && save({ name })} />
        </div>
        <div className="field">
          <label htmlFor="upi">Shop UPI ID</label>
          <input id="upi" className="input" value={upi} onChange={(e) => setUpi(e.target.value)} onBlur={() => upi !== (state.shop.upi_id ?? "") && save({ upi_id: upi })} placeholder="shop@okaxis" />
        </div>
        <div className="field">
          <label>Jawab ki bhasha (Reply language)</label>
          <div className="seg" role="group">
            {([["hi", "Hindi"], ["mr", "Marathi"], ["en", "English"]] as const).map(([k, l]) => (
              <button key={k} aria-pressed={lang === k} onClick={() => save({ reply_language: k })}>{l}</button>
            ))}
          </div>
        </div>
        <div className="field">
          <label>Speech engine</label>
          <div className="seg" role="group">
            <button aria-pressed={engine === "wispr"} onClick={() => save({ stt_engine: "wispr" })}>Wispr Flow</button>
            <button aria-pressed={engine === "browser"} onClick={() => save({ stt_engine: "browser" })}>Browser</button>
          </div>
          {!state.keys.wispr && <div className="notice">Wispr key not set: browser speech chalega.</div>}
        </div>
        <div className="field">
          <label>Smart parsing (LLM)</label>
          <div className="muted small">{state.keys.llm ? "LLM key set: mushkil vaakya LLM se samjhe jayenge." : "LLM key not set: sirf rule-based parser."}</div>
        </div>
        <button className="btn danger" onClick={reset}>Reset demo data</button>
        {msg && <div className="notice" role="status">{msg}</div>}
      </main>
    </>
  );
}
