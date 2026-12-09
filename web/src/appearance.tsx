/**
 * Look of the whole app, shared by the login page and the shop screens:
 * theme (dark by default, or light) and, on a computer, wide layout or phone view.
 * Saved on this device and applied as <html data-theme data-view>.
 */
import { useEffect, useState } from "react";

export type Theme = "dark" | "light";
export type View = "wide" | "phone";

const THEME_KEY = "munim.theme";
const VIEW_KEY = "munim.view";

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* private mode */ }
}

let theme: Theme = (read(THEME_KEY) ?? read("munim.loginTheme")) === "light" ? "light" : "dark";
let view: View = read(VIEW_KEY) === "phone" ? "phone" : "wide";
const listeners = new Set<() => void>();

export function applyAppearance() {
  const el = document.documentElement;
  el.dataset.theme = theme;
  el.dataset.view = view;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", theme === "dark" ? "#0e0e0d" : "#f3f1ec");
}

export function setTheme(t: Theme) { theme = t; write(THEME_KEY, t); applyAppearance(); listeners.forEach((f) => f()); }
export function setView(v: View) { view = v; write(VIEW_KEY, v); applyAppearance(); listeners.forEach((f) => f()); }

export function useAppearance() {
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((n) => n + 1);
    listeners.add(f);
    return () => { listeners.delete(f); };
  }, []);
  return {
    theme, view,
    toggleTheme: () => setTheme(theme === "dark" ? "light" : "dark"),
    toggleView: () => setView(view === "wide" ? "phone" : "wide"),
  };
}

/** Small line icons used in the header and tab bar. */
export const ICONS = {
  sun: "M12 7.8a4.2 4.2 0 1 0 0 8.4 4.2 4.2 0 0 0 0-8.4Zm0-5.3v2.3m0 14.4v2.3M4.6 4.6l1.6 1.6m11.6 11.6 1.6 1.6M2.5 12h2.3m14.4 0h2.3M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6",
  moon: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z",
  phone: "M8 2.5h8a1.5 1.5 0 0 1 1.5 1.5v16a1.5 1.5 0 0 1-1.5 1.5H8A1.5 1.5 0 0 1 6.5 20V4A1.5 1.5 0 0 1 8 2.5Zm3 16h2",
  wide: "M3.5 5h17a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-17a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm5 15h7m-3.5-3v3",
  logout: "M14 4.5h4a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5h-4M10 16.5 5.5 12 10 7.5M5.5 12H16",
  gear: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm7.4 3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.5 7.5 0 0 0-2-1.2L14.5 3h-4l-.4 2.6a7.5 7.5 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 0 0 2 1.2l.4 2.6h4l.4-2.6a7.5 7.5 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2Z",
  mic: "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Zm-6.5 9a6.5 6.5 0 0 0 13 0M12 18.5V21",
  users: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6 9a6 6 0 0 1 12 0m1.5-9a3 3 0 1 0-1-5.8M17.5 14.5A5.5 5.5 0 0 1 21 20",
  rupee: "M6 4h12M6 8.5h12M9 4c6 0 6 9 0 9H6.5L15 21",
  chart: "M4 20h16M7 16v-5m5 5V7m5 9v-8",
  data: "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3Zm0 0v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6",
} as const;

export function Icon({ d, size = 20 }: { d: string; size?: number }) {
  const filled = d === ICONS.moon;
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden fill={filled ? "currentColor" : "none"}
      stroke={filled ? "none" : "currentColor"} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
  );
}
