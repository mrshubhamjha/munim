/** Shared building blocks for list-style pages (Settings, Import/Export, Payments, customer page). */
import { useState, type ReactNode } from "react";

/* ------------------------------ building blocks ------------------------------ */

export function Section({ title, children, label, action }: { title: string; children: ReactNode; label?: string; action?: ReactNode }) {
  return (
    <section className="st-section" aria-label={label}>
      <h2 className="st-title"><span>{title}</span>{action}</h2>
      <div className="st-rows">{children}</div>
    </section>
  );
}

/** One setting: name (and a short line under it) on the left, its control on the right. */
export function Row({ label, hint, children, htmlFor, stack }: { label: string; hint?: ReactNode; children?: ReactNode; htmlFor?: string; stack?: boolean }) {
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

export function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className={`st-switch${on ? " on" : ""}`} onClick={() => onChange(!on)}>
      <span className="st-knob" />
    </button>
  );
}

export function Choice<T extends string | number>({ value, options, onChange, label }: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="st-choice" role="group" aria-label={label}>
      {options.map(([v, l]) => <button key={String(v)} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  );
}

/** Long instructions stay folded until asked for. */
export function More({ children, label = "Kaise?" }: { children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="st-more" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? "Band karein" : label}</button>
      {open && <div className="st-help">{children}</div>}
    </>
  );
}

export function Status({ on, warn, children }: { on: boolean; warn?: boolean; children: ReactNode }) {
  return <span className={`st-status${on ? (warn ? " warn" : " on") : ""}`}><span className="st-dot" aria-hidden />{children}</span>;
}

