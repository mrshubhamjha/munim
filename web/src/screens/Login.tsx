import { useEffect, useRef, useState } from "react";
import { clearCachedData } from "../offline";
import { cleanMobile, showMobile, isMobile } from "../format";
import { api } from "../api";
import { go } from "../App";
import { useAppearance } from "../appearance";

type OtpReply = { ok: true; phone: string; mode: "test" | "sms"; dev_code?: string };

/** What the login page shows Munim doing: headline verb, what the shopkeeper says, and the row it becomes. */
type Scene = { head: string; said: string; who: string; kind: string; amt: string; tone: "hot" | "green" | "ink"; qr?: boolean };
export const SCENES: Scene[] = [
  { head: "Hisaab likhna,", said: "Ramesh ne 120 ka saaman liya", who: "Ramesh", kind: "udhaar", amt: "+₹120", tone: "hot" },
  { head: "Bill banana,", said: "Sunita ko 2 kilo aata 90, doodh 30, bill banao", who: "Sunita", kind: "bill + QR", amt: "₹120", tone: "ink", qr: true },
  { head: "Reminder bhejna,", said: "Sabko reminder bhejo", who: "5 customers", kind: "WhatsApp", amt: "₹1,770", tone: "ink" },
  { head: "Payment lena,", said: "Pinky ne 200 GPay se bheje", who: "Pinky", kind: "jama", amt: "−₹200", tone: "green" },
  { head: "Number likhna,", said: "Ramesh ka number 98201 44321", who: "Ramesh", kind: "number", amt: "98201 44321", tone: "ink" },
];

type Ticker = { i: number; head: string; said: string; row: boolean; typing: "head" | "said" | null };

/** Types each scene out (headline, then the sentence), shows its row, erases, and moves on. */
function useScenes(): Ticker {
  const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const [t, setT] = useState<Ticker>({ i: 0, head: reduced ? SCENES[0].head : "", said: reduced ? SCENES[0].said : "", row: reduced, typing: null });
  useEffect(() => {
    let alive = true;
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    (async () => {
      for (let i = 0; alive; i = (i + 1) % SCENES.length) {
        const s = SCENES[i];
        if (reduced) { setT({ i, head: s.head, said: s.said, row: true, typing: null }); await wait(3800); continue; }
        for (let k = 1; k <= s.head.length && alive; k++) { setT({ i, head: s.head.slice(0, k), said: "", row: false, typing: "head" }); await wait(55); }
        await wait(250);
        for (let k = 1; k <= s.said.length && alive; k++) { setT({ i, head: s.head, said: s.said.slice(0, k), row: false, typing: "said" }); await wait(30); }
        await wait(350);
        if (!alive) break;
        setT({ i, head: s.head, said: s.said, row: true, typing: null });
        await wait(2600);
        if (!alive) break;
        setT({ i, head: s.head, said: s.said, row: false, typing: null });
        await wait(250);
        for (let k = s.head.length - 1; k >= 0 && alive; k--) { setT({ i, head: s.head.slice(0, k), said: "", row: false, typing: "head" }); await wait(22); }
        await wait(220);
      }
    })();
    return () => { alive = false; };
  }, [reduced]);
  return t;
}

function MiniQr() {
  // A decorative QR-like mark (not a real code).
  const on = [0, 1, 2, 4, 6, 7, 8, 10, 12, 14, 16, 18, 19, 20, 22, 24];
  return <svg className="lx-qr" viewBox="0 0 5 5" width="18" height="18" aria-hidden>{on.map((n) => <rect key={n} x={n % 5} y={Math.floor(n / 5)} width="1" height="1" />)}</svg>;
}

/** Shop login: mobile number, then the 6-digit code. */
export function Login({ account, refresh, standalone = false }: { account: { phone: string } | null; refresh: () => Promise<void>; standalone?: boolean }) {
  const [phone, setPhone] = useState("");
  const [sent, setSent] = useState<OtpReply | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  if (account) {
    return (
      <>
        <header className="topbar"><button className="back-btn" onClick={() => go({ name: "home" })}>← Home</button><h1>Login</h1></header>
        <main className="content"><div className="notice" role="status">Aap {account.phone} se login hain.</div></main>
      </>
    );
  }

  const send = async () => {
    setBusy(true); setError(null);
    try {
      const r = await api.post<OtpReply>("/api/auth/otp", { phone: cleanMobile(phone) });
      setSent(r); setCode(""); setWait(30);
      setTimeout(() => codeRef.current?.focus(), 50);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const tryDemo = async () => {
    setBusy(true); setError(null);
    try {
      await api.post("/api/auth/demo");
      clearCachedData();
      go({ name: "home" });
      await refresh();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const verify = async (c = code) => {
    if (!sent) return;
    setBusy(true); setError(null);
    try {
      const r = await api.post<{ ok: true; new_shop: boolean }>("/api/auth/verify", { phone: sent.phone, code: c });
      clearCachedData();
      go({ name: r.new_shop ? "settings" : "home" });
      await refresh();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const { theme, toggleTheme: flip } = useAppearance();

  const tick = useScenes();
  const scene = SCENES[tick.i];
  const digits = phone.replace(/\D/g, "");
  const pretty = sent?.phone.replace(/(\d{5})(\d{5})/, "$1 $2");

  return (
    <div className="lx-root" data-theme={theme}>
    <div className="lx">
      <header className="lx-bar">
        <span className="lx-logo">munim<span className="lx-dot">.</span><span className="lx-x" aria-hidden>×</span><span className="lx-partner">Wispr Flow</span></span>
        <span className="lx-actions">
        <button type="button" className="lx-theme" onClick={flip} aria-label={theme === "dark" ? "Light mode" : "Dark mode"} title={theme === "dark" ? "Light mode" : "Dark mode"}>
          {theme === "dark"
            ? <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden><circle cx="12" cy="12" r="4.2" fill="currentColor" /><g stroke="currentColor" strokeWidth="2" strokeLinecap="round">{[0, 45, 90, 135, 180, 225, 270, 315].map((a) => <line key={a} x1="12" y1="2.5" x2="12" y2="4.8" transform={`rotate(${a} 12 12)`} />)}</g></svg>
            : <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" fill="currentColor" /></svg>}
        </button>
        {standalone
          ? <button className="lx-textbtn" disabled={busy} onClick={tryDemo} aria-label="Demo dekhein"><span className="lx-long">Demo dekhein </span><span className="lx-short">Demo </span>↗</button>
          : <button className="lx-textbtn" onClick={() => go({ name: "home" })}>← Demo</button>}
        </span>
      </header>

      <section className="lx-intro">
        <h1 className="lx-h1" aria-label="Hisaab likhna, bill banana, reminder bhejna: ab bolna hai.">
          <span className="lx-type" aria-hidden>{tick.head}<i className={`lx-caret ${tick.typing === "head" ? "on" : ""}`} /></span>
          <em aria-hidden>ab bolna hai.</em>
        </h1>
        <div className="lx-live" aria-hidden>
          <div className={`lx-rec ${tick.typing === "said" ? "talking" : ""}`}>
            <span className="lx-recdot" />
            <span className="lx-wave">{Array.from({ length: 14 }, (_, i) => <i key={i} style={{ animationDelay: `${(i * 97) % 700}ms` }} />)}</span>
            <span className="lx-said">{tick.said ? <>“{tick.said}{tick.typing === "said" ? <i className="lx-caret on" /> : "”"}</> : <span className="lx-hint">bol rahe hain…</span>}</span>
            <span className="lx-via">via Wispr Flow</span>
          </div>
          <div className={`lx-row ${tick.row ? "show" : ""}`}>
            <span className="lx-who">{scene.qr && <MiniQr />}{scene.who}</span><span className="lx-kind">{scene.kind}</span><span className={`lx-amt ${scene.tone}`}>{scene.amt}</span>
          </div>
        </div>
      </section>

      <section className="lx-form">
        {!sent ? (
          <form onSubmit={(e) => { e.preventDefault(); void send(); }}>
            <label htmlFor="phone" className="lx-label">Mobile number se login · naya number, nayi dukaan</label>
            <div className="lx-phone">
              <span className="lx-cc">+91</span>
              <input id="phone" type="tel" inputMode="numeric" autoComplete="tel-national" placeholder="98201 44321"
                value={showMobile(phone)} onChange={(e) => setPhone(cleanMobile(e.target.value))} autoFocus />
            </div>
            {digits.length === 10 && !isMobile(digits) && <p className="lx-phone-err" role="alert">Mobile number 6, 7, 8 ya 9 se shuru hota hai.</p>}
            <button className="lx-btn" disabled={busy || !isMobile(digits)}><span>{busy ? "Bhej rahe hain…" : "OTP bhejein"}</span><span aria-hidden>→</span></button>
          </form>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); void verify(); }}>
            <label htmlFor="otp" className="lx-label">{pretty} par bheja gaya code · <button type="button" className="lx-inline" disabled={busy} onClick={() => { setSent(null); setError(null); }}>badlein</button></label>
            <div className="lx-otp" onClick={() => codeRef.current?.focus()}>
              {Array.from({ length: 6 }, (_, i) => (
                <span key={i} className={`lx-digit ${i === code.length ? "cur" : ""} ${code[i] ? "on" : ""}`}>{code[i] ?? "0"}</span>
              ))}
              <input id="otp" ref={codeRef} type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} aria-label="6 digit OTP"
                value={code} onChange={(e) => { const c = e.target.value.replace(/\D/g, "").slice(0, 6); setCode(c); if (c.length === 6) void verify(c); }} />
            </div>
            {sent.mode === "test" && sent.dev_code && (
              <p className="lx-test" role="status">
                Test mode, SMS band hai. Code: <b>{sent.dev_code}</b> · <button type="button" className="lx-inline" onClick={() => { setCode(sent.dev_code!); void verify(sent.dev_code!); }}>bharein</button>
              </p>
            )}
            <button className="lx-btn" disabled={busy || code.length !== 6}><span>{busy ? "Khul raha hai…" : "Khata kholiye"}</span><span aria-hidden>→</span></button>
            <button type="button" className="lx-inline lx-resend" disabled={busy || wait > 0} onClick={send}>{wait > 0 ? `Dobara bhejein (${wait}s)` : "Dobara bhejein"}</button>
          </form>
        )}
        {error && <p className="lx-err" role="alert">{error}</p>}
        <p className="lx-foot">Sirf aapka khata · har phone par wahi · Hindi, Marathi, English<br />Built for <b>India Runs on Voice</b> · Wispr Flow × Scaler</p>
      </section>
    </div>
    </div>
  );
}
