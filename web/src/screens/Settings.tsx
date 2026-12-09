import { useEffect, useState } from "react";
import { api, type AppState } from "../api";
import { go } from "../App";
import { getAutoListen, isNative, setAutoListen } from "../native";
import { DEFAULT_CLOSING, getClosingTime, setClosingTime } from "../closing";
import { flowSeen, getFlowAutoSend, getFlowMode, setFlowAutoSend, setFlowMode } from "../flowapp";
import { localMidnightIso } from "../format";
import { getRate, getVoicePref, onVoicesChanged, pickVoice, rankVoices, serverSpeechText, serverTtsAvailable, setRate, setVoiceEngine, setVoicePref, speak, speechTextFor, usingServerVoice, type Lang } from "../voice";
import { ask } from "../dialog";

const SAMPLE: Record<Lang, string> = {
  hi: "Ramesh ke 120 rupaye udhaar likh diye. Ab kul 460 baaki.",
  mr: "Ramesh yanche 120 rupaye udhaar lihile. Ata ekun 460 baaki.",
  en: "Added 120 rupees credit for Ramesh. Total due now 460.",
};

function HandsFree() {
  const [on, setOn] = useState(getAutoListen());
  return (
    <div className="field">
      <label>Bina app khole bolna (Hands-free)</label>
      <div className="seg" role="group">
        <button aria-pressed={on} onClick={() => { setAutoListen(true); setOn(true); }}>Kholte hi suno</button>
        <button aria-pressed={!on} onClick={() => { setAutoListen(false); setOn(false); }}>Band</button>
      </div>
      <div className="small muted">
        • Upar se swipe karke <b>“Munim bolo”</b> tile dabaiye (Quick Settings mein edit karke tile jodiye).<br />
        • Munim icon ko dabaa ke rakhiye → <b>“Bolkar likhein”</b>, ya use home screen par rakh lijiye.<br />
        • Samsung: Settings → Advanced features → Side button → Double press → Open app → Munim.<br />
        • Pixel: Settings → System → Gestures → Quick Tap → Open app → Munim.<br />
        “Kholte hi suno” on ho to in gestures se Munim khulte hi sunna shuru karega.
      </div>
    </div>
  );
}

function FlowApp() {
  const [on, setOn] = useState(getFlowAutoSend());
  const [mode, setMode] = useState(getFlowMode());
  const set = (v: boolean) => { setFlowAutoSend(v); setOn(v); };
  const setM = (m: "auto" | "off") => { setFlowMode(m); setMode(m); };
  return (
    <div className="field">
      <label>Mic button aur Wispr Flow app</label>
      <div className="seg" role="group">
        <button aria-pressed={mode === "auto"} onClick={() => setM("auto")}>Auto (Flow mila to Flow)</button>
        <button aria-pressed={mode === "off"} onClick={() => setM("off")}>Hamesha Munim ka mic</button>
      </div>
      <div className="small muted">{flowSeen() ? "Is device par Wispr Flow app mila hai: mic dabaane par text box khulega, fn dabaa ke boliye." : "Wispr Flow app abhi nahi mila. Ek baar text box mein fn dabaa ke boliye, Munim yaad rakh lega."}</div>
      <label>Wispr Flow se likha vaakya</label>
      <div className="seg" role="group">
        <button aria-pressed={on} onClick={() => set(true)}>Apne aap bhejo</button>
        <button aria-pressed={!on} onClick={() => set(false)}>Main bhejunga</button>
      </div>
      <div className="small muted">Mac/Windows par Wispr Flow chalu ho to “⌨️ Type karein” box mein click karke fn dabaa kar boliye. Flow pura vaakya likhega aur Munim use khud bhej dega (entry par “via Wispr Flow” likha aayega). API key ki zaroorat nahi.</div>
    </div>
  );
}

function ClosingTime({ lang }: { lang: Lang }) {
  const [t, setT] = useState(getClosingTime());
  const update = (v: string) => { setT(v); setClosingTime(v); };
  const hear = async () => {
    const s = await api.get<{ reply: string }>(`/api/summary?since=${encodeURIComponent(localMidnightIso())}`);
    speak(s.reply, lang);
  };
  return (
    <div className="field">
      <label htmlFor="closing">Dukaan band hone ka time (Closing summary)</label>
      <div className="row">
        <input id="closing" type="time" className="input" value={t} disabled={!t} onChange={(e) => update(e.target.value)} />
        <div className="seg" role="group">
          <button aria-pressed={!!t} onClick={() => update(t || DEFAULT_CLOSING)}>On</button>
          <button aria-pressed={!t} onClick={() => update("")}>Off</button>
        </div>
      </div>
      <div className="small muted">Is time ke baad app khula ho to Munim aaj ka hisaab bolega (din mein ek baar). Kabhi bhi “Aaj ka hisaab batao” boliye.</div>
      <button className="btn" onClick={hear}>🔊 Abhi suniye</button>
    </div>
  );
}

function VoiceSettings({ lang }: { lang: Lang }) {
  const [, bump] = useState(0);
  useEffect(() => onVoicesChanged(() => bump((n) => n + 1)), []);
  const voices = rankVoices(lang);
  const pref = getVoicePref(lang);
  const current = pickVoice(lang);
  const rate = getRate();
  const server = usingServerVoice();
  const spoken = server ? serverSpeechText(SAMPLE[lang], lang) : speechTextFor(SAMPLE[lang], lang, current);
  const hasNative = voices.some((v) => v.lang.toLowerCase().replace("_", "-").startsWith(lang === "en" ? "en" : lang === "mr" ? "mr" : "hi"));
  return (
    <div className="field">
      <label htmlFor="voice">Jawab ki awaaz (Voice)</label>
      <div className="seg" role="group" aria-label="Voice engine">
        <button aria-pressed={server} disabled={!serverTtsAvailable()} onClick={() => { setVoiceEngine("sarvam"); bump((n) => n + 1); }}>Sarvam AI (natural)</button>
        <button aria-pressed={!server} onClick={() => { setVoiceEngine("browser"); bump((n) => n + 1); }}>Browser</button>
      </div>
      {!serverTtsAvailable() && <div className="small muted">Sarvam key not set: browser ki awaaz chalegi.</div>}
      {!server && <select id="voice" className="input" value={pref ?? ""} onChange={(e) => { setVoicePref(lang, e.target.value || null); bump((n) => n + 1); }}>
        <option value="">Auto: {voices[0] ? `${voices[0].name} (${voices[0].lang})` : "browser default"}</option>
        {voices.map((v) => <option key={v.name} value={v.name}>{v.name} ({v.lang}){v.localService ? "" : " · online"}</option>)}
      </select>}
      <div className="seg" role="group" aria-label="Speed">
        {([[0.85, "Dheere"], [0.95, "Normal"], [1.1, "Tez"]] as const).map(([r, l]) => (
          <button key={r} aria-pressed={Math.abs(rate - r) < 0.01} onClick={() => { setRate(r); bump((n) => n + 1); }}>{l}</button>
        ))}
      </div>
      <button className="btn" onClick={() => speak(SAMPLE[lang], lang)}>🔊 Awaaz test karein</button>
      <div className="small muted">Bolega: “{spoken}”</div>
      {!server && !hasNative && lang !== "en" && (
        <div className="notice small">
          Is browser mein {lang === "mr" ? "Marathi/Hindi" : "Hindi"} awaaz nahi mili. Behtar awaaz ke liye Chrome (Google हिन्दी) ya Edge (Microsoft Swara Natural) use karein.
        </div>
      )}
    </div>
  );
}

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
    if (!(await ask({ title: "Demo data reset karein?", body: state.private_demo ? "Aapki demo copy ki saari entries hata kar shuru se laayenge. Doosron ka data nahi badlega." : "Saari entries hata kar demo data wapas laayenge.", ok: "Reset karein", tone: "danger" }))) return;
    await api.post("/api/reset");
    await refresh();
    setMsg("Demo data reset ho gaya");
  };

  const logout = async () => {
    if (!(await ask({ title: "Logout karein?", body: "Aapka khata safe rahega. Dobara login karke sab wapas milega.", ok: "Logout" }))) return;
    await api.post("/api/auth/logout");
    await refresh(); // shows the login screen
    go({ name: "home" });
  };

  const lang = state.shop.reply_language;
  const engine = state.shop.stt_engine;
  return (
    <>
      <header className="topbar"><button className="back-btn" onClick={() => go({ name: "home" })}>← Home</button><h1>Settings</h1></header>
      <main className="content">
        {state.account && state.shop.name === "Meri Dukaan" && <div className="notice" role="status">Swagat hai! Apni dukaan ka naam aur UPI ID daalein, taaki bill aur reminder mein sahi naam jaaye.</div>}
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
        <VoiceSettings lang={lang} />
        <ClosingTime lang={lang} />
        {isNative() && <HandsFree />}
        {state.keys.wispr && <div className="field">
          <label>Speech engine</label>
          <div className="seg" role="group">
            <button aria-pressed={engine === "wispr"} onClick={() => save({ stt_engine: "wispr" })}>Wispr Flow</button>
            <button aria-pressed={engine === "browser"} onClick={() => save({ stt_engine: "browser" })}>Browser</button>
          </div>
        </div>}
        <FlowApp />
        <div className="field">
          <label>Smart parsing (LLM)</label>
          <div className="muted small">{state.keys.llm ? "LLM key set: mushkil vaakya LLM se samjhe jayenge." : "LLM key not set: sirf rule-based parser."}</div>
        </div>
        <div className="field">
          <label>Data import / export</label>
          <div className="small muted">Khatabook, OkCredit, Vyapar, Tally ya Excel se customer aur hisaab laayein. Apna data CSV mein download karein.</div>
          <button className="btn" onClick={() => go({ name: "import" })}>📥 Import / 📤 Export</button>
        </div>
        {state.account ? (
          <div className="field">
            <label>Account</label>
            <div className="small muted">Login: {state.account.phone.replace(/(\d{5})(\d{5})/, "$1 $2")}</div>
            <button className="btn" onClick={logout}>Logout</button>
          </div>
        ) : (
          <>
            {state.login && <button className="btn primary" onClick={() => go({ name: "login" })}>🏪 Apni dukaan: Login / Sign up</button>}
            <button className="btn danger" onClick={reset}>Reset demo data</button>
          </>
        )}
        {msg && <div className="notice" role="status">{msg}</div>}
      </main>
    </>
  );
}
