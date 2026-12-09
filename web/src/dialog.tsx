/**
 * In-app confirm dialog (instead of the browser's confirm() box), in the app's own look.
 *   if (!(await ask({ title: "Logout karein?", body: "…", ok: "Logout" }))) return;
 */
import { useEffect, useRef, useState } from "react";

export interface AskOptions { title: string; body?: string; ok?: string; cancel?: string; tone?: "primary" | "danger"; points?: string[] }
type Pending = AskOptions & { resolve: (v: boolean) => void };

let show: ((p: Pending) => void) | null = null;

export function ask(opts: AskOptions): Promise<boolean> {
  return new Promise((resolve) => {
    if (!show) { resolve(window.confirm([opts.title, opts.body].filter(Boolean).join("\n\n"))); return; }
    show({ ...opts, resolve });
  });
}

export function DialogHost() {
  const [p, setP] = useState<Pending | null>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const lastFocus = useRef<Element | null>(null);
  useEffect(() => { show = (x) => { lastFocus.current = document.activeElement; setP(x); }; return () => { show = null; }; }, []);
  const done = (v: boolean) => {
    p?.resolve(v); setP(null);
    (lastFocus.current as HTMLElement | null)?.focus?.();
  };
  useEffect(() => {
    if (!p) return;
    okRef.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); done(false); } };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p]);
  if (!p) return null;
  return (
    <div className="dlg-scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) done(false); }}>
      <div className="dlg" role="alertdialog" aria-modal="true" aria-labelledby="dlg-title" aria-describedby={p.body ? "dlg-body" : undefined}>
        <h2 id="dlg-title">{p.title}</h2>
        {p.body && <p id="dlg-body">{p.body}</p>}
        {p.points && <ul className="dlg-points">{p.points.map((x) => <li key={x}>{x}</li>)}</ul>}
        <div className="dlg-actions">
          <button className="btn" onClick={() => done(false)}>{p.cancel ?? "Rehne dein"}</button>
          <button ref={okRef} className={`btn ${p.tone === "danger" ? "dlg-danger" : "primary"}`} onClick={() => done(true)}>{p.ok ?? "Haan"}</button>
        </div>
      </div>
    </div>
  );
}
