import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { go } from "../App";

type OtpReply = { ok: true; phone: string; mode: "test" | "sms"; dev_code?: string };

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
      const r = await api.post<OtpReply>("/api/auth/otp", { phone });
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
      go({ name: r.new_shop ? "settings" : "home" });
      await refresh();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <>
      <header className="topbar">
        {standalone ? <>
            <div><h1>Munim</h1><div className="shop">Aapka hisaab, aapki awaaz mein</div></div>
            <button className="btn demo-btn" disabled={busy} onClick={tryDemo} aria-label="Demo dekhein">Demo →</button>
          </>
          : <><button className="back-btn" onClick={() => go({ name: "home" })}>← Demo</button><h1>Apni dukaan</h1></>}
      </header>
      <main className="content">
        <p className="muted">Mobile number se login karein. Naya number ho to nayi dukaan ban jaayegi. Aapka khata sirf aapko dikhega, aur har phone par wahi rahega.</p>
        {!sent ? (
          <form className="field" onSubmit={(e) => { e.preventDefault(); void send(); }}>
            <label htmlFor="phone">Mobile number</label>
            <input id="phone" className="input" type="tel" inputMode="numeric" autoComplete="tel-national" placeholder="98201 44321"
              value={phone} onChange={(e) => setPhone(e.target.value)} autoFocus />
            <button className="btn primary" disabled={busy || phone.replace(/\D/g, "").length < 10}>OTP bhejein</button>
          </form>
        ) : (
          <form className="field" onSubmit={(e) => { e.preventDefault(); void verify(); }}>
            <label htmlFor="otp">{sent.phone.replace(/(\d{5})(\d{5})/, "$1 $2")} par aaya 6 digit OTP</label>
            <input id="otp" ref={codeRef} className="input otp" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
              value={code} onChange={(e) => { const c = e.target.value.replace(/\D/g, "").slice(0, 6); setCode(c); if (c.length === 6) void verify(c); }} />
            {sent.mode === "test" && sent.dev_code && (
              <div className="notice small" role="status">
                Test mode (SMS abhi band hai): aapka OTP <b>{sent.dev_code}</b> hai.{" "}
                <button type="button" className="link-btn" onClick={() => { setCode(sent.dev_code!); void verify(sent.dev_code!); }}>Bharein</button>
              </div>
            )}
            <button className="btn primary" disabled={busy || code.length !== 6}>Login</button>
            <div className="btn-row">
              <button type="button" className="btn" disabled={busy || wait > 0} onClick={send}>{wait > 0 ? `Dobara bhejein (${wait}s)` : "Dobara bhejein"}</button>
              <button type="button" className="btn" disabled={busy} onClick={() => { setSent(null); setError(null); }}>Number badlein</button>
            </div>
          </form>
        )}
        {error && <div className="notice" role="alert">{error}</div>}
        {!standalone && <p className="small muted">Login nahi karna? Demo dukaan mein sab kuch try kar sakte hain.</p>}
      </main>
    </>
  );
}
