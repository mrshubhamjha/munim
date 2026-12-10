import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, type AppState } from "../api";
import { go } from "../App";
import { getAutoListen, isNative, setAutoListen } from "../native";
import { DEFAULT_CLOSING, getClosingTime, setClosingTime } from "../closing";
import { flowSeen, getFlowAutoSend, getFlowMode, setFlowAutoSend, setFlowMode } from "../flowapp";
import { localMidnightIso } from "../format";
import { getRate, getVoicePref, onVoicesChanged, pickVoice, rankVoices, serverSpeechText, serverTtsAvailable, setRate, setVoiceEngine, setVoicePref, speak, speechTextFor, usingServerVoice, type Lang } from "../voice";
import { ask } from "../dialog";
import { HeaderActions } from "./HeaderActions";

const SAMPLE: Record<Lang, string> = {
  hi: "Ramesh ke 120 rupaye udhaar likh diye. Ab kul 460 baaki.",
  mr: "Ramesh yanche 120 rupaye udhaar lihile. Ata ekun 460 baaki.",
  en: "Added 120 rupees credit for Ramesh. Total due now 460.",
};

/* ------------------------------ building blocks ------------------------------ */

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="st-section">
      <h2 className="st-title">{title}</h2>
      <div className="st-rows">{children}</div>
    </section>
  );
}

/** One setting: name (and a short line under it) on the left, its control on the right. */
function Row({ label, hint, children, htmlFor, stack }: { label: string; hint?: ReactNode; children?: ReactNode; htmlFor?: string; stack?: boolean }) {
  return (
    <div className={`st-row${stack ? " stack" : ""}`}>
      <div className="st-text">
        {htmlFor ? <label htmlFor={htmlFor} className="st-label">{label}</label> : <span className="st-label">{label}</span>}
        {hint && <span className="st-hint">{hint}</span>}
      </div>
      {children && <div className="st-control">{children}</div>}
    </div>
  );
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className={`st-switch${on ? " on" : ""}`} onClick={() => onChange(!on)}>
      <span className="st-knob" />
    </button>
  );
}

function Choice<T extends string | number>({ value, options, onChange, label }: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="st-choice" role="group" aria-label={label}>
      {options.map(([v, l]) => <button key={String(v)} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  );
}

/** Long instructions stay folded until asked for. */
function More({ children, label = "Kaise?" }: { children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="st-more" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? "Band karein" : label}</button>
      {open && <div className="st-help">{children}</div>}
    </>
  );
}

function Status({ on, warn, children }: { on: boolean; warn?: boolean; children: ReactNode }) {
  return <span className={`st-status${on ? (warn ? " warn" : " on") : ""}`}><span className="st-dot" aria-hidden />{children}</span>;
}

/* --------------------------------- sections --------------------------------- */

function VoiceRows({ lang }: { lang: Lang }) {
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
    <>
      <Row label="Awaaz" hint={serverTtsAvailable() ? (server ? "Sarvam AI: asli insaan jaisi awaaz" : "Browser ki apni awaaz") : "Sarvam key nahi hai: browser ki awaaz"}>
        <Choice label="Awaaz" value={server ? "sarvam" : "browser"} onChange={(v) => { setVoiceEngine(v); bump((n) => n + 1); }}
          options={serverTtsAvailable() ? [["sarvam", "Sarvam"], ["browser", "Browser"]] as const : [["browser", "Browser"]] as const} />
      </Row>
      {!server && (
        <Row label="Browser voice" htmlFor="st-voice" stack hint={!hasNative && lang !== "en" ? "Is browser mein Hindi awaaz nahi mili. Chrome ya Edge mein behtar milegi." : undefined}>
          <select id="st-voice" className="input st-select" value={pref ?? ""} onChange={(e) => { setVoicePref(lang, e.target.value || null); bump((n) => n + 1); }}>
            <option value="">Auto: {voices[0] ? `${voices[0].name}` : "browser default"}</option>
            {voices.map((v) => <option key={v.name} value={v.name}>{v.name} ({v.lang})</option>)}
          </select>
        </Row>
      )}
      <Row label="Bolne ki speed">
        <Choice label="Speed" value={rate >= 1.05 ? 1.1 : rate <= 0.9 ? 0.85 : 0.95} onChange={(r) => { setRate(r); bump((n) => n + 1); }}
          options={[[0.85, "Dheere"], [0.95, "Normal"], [1.1, "Tez"]] as const} />
      </Row>
      <Row label="Sun kar dekhiye" hint={<>“{spoken}”</>}>
        <button type="button" className="st-btn" onClick={() => speak(SAMPLE[lang], lang)}>▶ Play</button>
      </Row>
    </>
  );
}

function FlowRows() {
  const [auto, setAuto] = useState(getFlowAutoSend());
  const [mode, setMode] = useState(getFlowMode());
  return (
    <>
      <Row label="Wispr Flow app" hint={flowSeen() ? "Is computer par mila hai" : "Abhi nahi mila. Box mein click karke fn dabaa kar ek baar boliye."}>
        <Status on={flowSeen()}>{flowSeen() ? "Mila" : "Nahi mila"}</Status>
      </Row>
      <Row label="Mic button se Wispr Flow" hint="Flow mile to mic button Flow ka box kholega">
        <Switch label="Mic button se Wispr Flow" on={mode === "auto"} onChange={(v) => { const m = v ? "auto" : "off"; setFlowMode(m); setMode(m); }} />
      </Row>
      <Row label="Flow ka likha apne aap bhejo" hint="Band ho to Bhejein dabana hoga">
        <Switch label="Apne aap bhejo" on={auto} onChange={(v) => { setFlowAutoSend(v); setAuto(v); }} />
      </Row>
      <Row label="Kaise istemal karein" stack>
        <More label="Dekhiye">
          <ol>
            <li>Neeche wale box mein click karein.</li>
            <li><b>fn</b> dabaa kar boliye: “Ramesh ne 120 ka saaman liya”.</li>
            <li>Flow likhega aur Munim apne aap bhej dega (entry par “via Wispr Flow”).</li>
            <li>Mac par Munim chala rahe hon to <b>Hands-free</b> dabaiye: bas boliye, rukte hi bhej dega. Band karne ke liye “hands free off”.</li>
          </ol>
        </More>
      </Row>
    </>
  );
}

function ClosingRows({ lang }: { lang: Lang }) {
  const [t, setT] = useState(getClosingTime());
  const update = (v: string) => { setT(v); setClosingTime(v); };
  const hear = async () => {
    const s = await api.get<{ reply: string }>(`/api/summary?since=${encodeURIComponent(localMidnightIso())}`);
    speak(s.reply, lang);
  };
  return (
    <>
      <Row label="Dukaan band hone par hisaab" hint="Din mein ek baar, sirf jab entries hui hon">
        <Switch label="Closing summary" on={!!t} onChange={(v) => update(v ? t || DEFAULT_CLOSING : "")} />
      </Row>
      {!!t && (
        <Row label="Kitne baje" htmlFor="st-closing">
          <input id="st-closing" type="time" className="input st-time" value={t} onChange={(e) => update(e.target.value)} />
        </Row>
      )}
      <Row label="Aaj ka hisaab" hint="Kabhi bhi “Aaj ka hisaab batao” boliye">
        <button type="button" className="st-btn" onClick={hear}>▶ Suniye</button>
      </Row>
    </>
  );
}

function PhoneHandsFree() {
  const [on, setOn] = useState(getAutoListen());
  return (
    <Row label="App khulte hi suno" hint="Tile, shortcut ya side button se Munim khole to turant sunega">
      <Switch label="App khulte hi suno" on={on} onChange={(v) => { setAutoListen(v); setOn(v); }} />
    </Row>
  );
}

/* ---------------------------------- screen ---------------------------------- */

export function Settings({ state, refresh }: { state: AppState; refresh: () => Promise<void> }) {
  const [name, setName] = useState(state.shop.name);
  const [upi, setUpi] = useState(state.shop.upi_id ?? "");
  const [saved, setSaved] = useState(false);
  const timer = useRef(0);

  const save = async (patch: Record<string, unknown>) => {
    await api.put("/api/shop", patch);
    await refresh();
    setSaved(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setSaved(false), 1600);
  };

  const reset = async () => {
    if (!(await ask({ title: "Demo data reset karein?", body: state.private_demo ? "Aapki demo copy ki saari entries hata kar shuru se laayenge. Doosron ka data nahi badlega." : "Saari entries hata kar demo data wapas laayenge.", ok: "Reset karein", tone: "danger" }))) return;
    await api.post("/api/reset");
    await refresh();
  };
  const logout = async () => {
    if (!(await ask({ title: "Logout karein?", body: "Aapka khata safe rahega. Dobara login karke sab wapas milega.", ok: "Logout" }))) return;
    await api.post("/api/auth/logout");
    await refresh();
    go({ name: "home" });
  };
  const sampleData = async () => {
    const has = !!state.sample_data;
    if (!(await ask(has
      ? { title: "Demo data hatayein?", body: "Sirf sample bikri aur sample customers hatenge. Aapki asli entries nahi badlengi.", ok: "Hatayein", tone: "danger" }
      : { title: "3 mahine ka demo data daalein?", body: "Insights mein graphs dikhane ke liye. Aapki asli entries aur baaki udhaar nahi badlega.", ok: "Daalein" }))) return;
    await api.post("/api/sample-data", { action: has ? "remove" : "add" });
    await refresh();
  };

  const lang = state.shop.reply_language;
  const upiOk = /^[\w.-]+@[\w.-]+$/.test(upi.trim());
  return (
    <>
      <header className="topbar">
        <div className="st-head">
          <button className="back-btn" onClick={() => go({ name: "home" })}>← Home</button>
          <h1>Settings</h1>
        </div>
        <HeaderActions state={state} refresh={refresh} />
      </header>
      <main className="content st">
        {state.account && state.shop.name === "Meri Dukaan" && (
          <div className="st-welcome" role="status"><b>Swagat hai!</b> Dukaan ka naam aur UPI ID daaliye, taaki bill aur reminder mein sahi naam jaaye.</div>
        )}
        <div className="st-grid">
          <div className="st-col">
            <Section title="Dukaan">
              <Row label="Dukaan ka naam" htmlFor="st-name" stack>
                <input id="st-name" className="input" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== state.shop.name && save({ name })} />
              </Row>
              <Row label="UPI ID" htmlFor="st-upi" stack hint={upi && !upiOk ? "Aisa dikhna chahiye: dukaan@okaxis" : "Bill aur reminder ke QR mein yahi jaata hai"}>
                <input id="st-upi" className="input" value={upi} placeholder="dukaan@okaxis" onChange={(e) => setUpi(e.target.value)} onBlur={() => upi !== (state.shop.upi_id ?? "") && save({ upi_id: upi })} />
              </Row>
            </Section>

            <Section title="Bhasha aur awaaz">
              <Row label="Jawab ki bhasha">
                <Choice label="Jawab ki bhasha" value={lang} onChange={(v) => save({ reply_language: v })} options={[["hi", "Hindi"], ["mr", "Marathi"], ["en", "English"]] as const} />
              </Row>
              <VoiceRows lang={lang} />
            </Section>

            <Section title="Roz ka hisaab">
              <ClosingRows lang={lang} />
            </Section>
          </div>

          <div className="st-col">
            <Section title="Bolna · Wispr Flow">
              <FlowRows />
              {isNative() && <PhoneHandsFree />}
              {state.keys.wispr && (
                <Row label="Mic ki speech engine">
                  <Choice label="Speech engine" value={state.shop.stt_engine} onChange={(v) => save({ stt_engine: v })} options={[["wispr", "Wispr"], ["browser", "Browser"]] as const} />
                </Row>
              )}
            </Section>

            <Section title="Jude hue services">
              <Row label="Jawab ki awaaz"><Status on={!!state.keys.tts}>{state.keys.tts ? "Sarvam AI" : "Browser"}</Status></Row>
              <Row label="Khata ki photo padhna"><Status on={!!state.keys.photo}>{state.photo_engine ?? "Key nahi"}</Status></Row>
              <Row label="Online payment"><Status on={!!state.razorpay} warn={!!state.razorpay?.test_mode}>{state.razorpay ? (state.razorpay.test_mode ? "Razorpay · test" : "Razorpay") : "Sirf UPI QR"}</Status></Row>
              <Row label="Mushkil vaakya samajhna"><Status on={!!state.keys.llm}>{state.keys.llm ? "AI chalu" : "Sirf rules"}</Status></Row>
            </Section>

            <Section title="Data">
              <Row label="Import / Export" hint="Khatabook, OkCredit, Vyapar, Tally, Excel, photo">
                <button type="button" className="st-btn" onClick={() => go({ name: "import" })}>Kholiye →</button>
              </Row>
              <Row label="Demo data" hint={state.sample_data ? "3 mahine ka sample data juda hai" : "Insights dikhane ke liye 3 mahine ka sample"}>
                <button type="button" className={`st-btn${state.sample_data ? " danger" : ""}`} onClick={sampleData}>{state.sample_data ? "Hatayein" : "Daalein"}</button>
              </Row>
              {!state.account && (
                <Row label="Demo dukaan reset" hint="Saari demo entries shuru se">
                  <button type="button" className="st-btn danger" onClick={reset}>Reset</button>
                </Row>
              )}
            </Section>

            <Section title="Account">
              {state.account ? (
                <Row label={state.account.phone.replace(/(\d{5})(\d{5})/, "$1 $2")} hint="Is number se login">
                  <button type="button" className="st-btn" onClick={logout}>Logout</button>
                </Row>
              ) : (
                <Row label="Demo dukaan" hint="Apna khata shuru karne ke liye login karein">
                  {state.login && <button type="button" className="st-btn primary" onClick={() => go({ name: "login" })}>Login</button>}
                </Row>
              )}
            </Section>
          </div>
        </div>
        <p className="st-foot">munim<span>.</span> × <em>Wispr Flow</em> · voice khata</p>
      </main>
      {saved && <div className="st-saved" role="status">✓ Save ho gaya</div>}
    </>
  );
}
