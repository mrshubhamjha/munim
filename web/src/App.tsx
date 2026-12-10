import { useCallback, useEffect, useRef, useState } from "react";
import { api, type AppState } from "./api";
import { Home } from "./screens/Home";
import { Customers } from "./screens/Customers";
import { CustomerDetail } from "./screens/CustomerDetail";
import { Payments } from "./screens/Payments";
import { Settings } from "./screens/Settings";
import { ImportExport } from "./screens/ImportExport";
import { Pay } from "./screens/Pay";
import { BillPage } from "./screens/BillPage";
import { Login } from "./screens/Login";
import { Insights } from "./screens/Insights";
import { setServerTts, speak } from "./voice";
import { ICONS, Icon } from "./appearance";
import { isNative, startUpiSmsWatcher, watchListenRequests, LISTEN_EVENT } from "./native";

export type Route =
  | { name: "home" }
  | { name: "customers" }
  | { name: "customer"; id: number }
  | { name: "payments" }
  | { name: "settings" }
  | { name: "import" }
  | { name: "login" }
  | { name: "insights" };

function parseHash(): Route {
  const h = location.hash.replace(/^#\/?/, "");
  const [a, b] = h.split("?")[0].split("/");
  if (a === "customers" && b) return { name: "customer", id: Number(b) };
  if (a === "customers") return { name: "customers" };
  if (a === "payments") return { name: "payments" };
  if (a === "settings") return { name: "settings" };
  if (a === "import") return { name: "import" };
  if (a === "login") return { name: "login" };
  if (a === "insights") return { name: "insights" };
  return { name: "home" };
}

export function go(r: Route) {
  location.hash = r.name === "home" ? "/" : r.name === "customer" ? `/customers/${r.id}` : `/${r.name}`;
}

export function App() {
  const [route, setRoute] = useState<Route>(parseHash);
  const [state, setState] = useState<AppState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needLogin, setNeedLogin] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const st = await api.get<AppState>("/api/state");
      setServerTts(!!st.keys.tts);
      setState(st);
      setNeedLogin(false);
      setError(null);
    } catch (e) {
      if ((e as { status?: number }).status === 401) { setNeedLogin(true); setState(null); setError(null); return; }
      setError((e as Error).message);
    }
  }, []);

  // Online payments (WhatsApp reminder links, Razorpay bills) while the app is open: a notice + voice.
  const [paidNotes, setPaidNotes] = useState<{ id: string; text: string }[]>([]);
  const seenPaid = useRef(new Set<string>());
  useEffect(() => {
    if (!state?.razorpay) return;
    let since = Date.now();
    try { since = Math.max(since - 60_000, Number(sessionStorage.getItem("munim.onlineSince")) || 0); } catch { /* ok */ }
    const seen = seenPaid.current;
    const tick = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const r = await api.get<{ now: number; paid: { link_id: string; kind: string; reply: string }[] }>(`/api/payments/online?since=${since}`);
        since = r.now - 5_000;
        try { sessionStorage.setItem("munim.onlineSince", String(since)); } catch { /* ok */ }
        const fresh = r.paid.filter((p) => !seen.has(p.link_id) && p.kind === "due");
        if (!fresh.length) return;
        fresh.forEach((p) => seen.add(p.link_id));
        setPaidNotes((n) => [...n.filter((x) => !fresh.some((p) => p.link_id === x.id)), ...fresh.map((p) => ({ id: p.link_id, text: p.reply }))].slice(-3));
        for (const p of fresh) window.setTimeout(() => setPaidNotes((n) => n.filter((x) => x.id !== p.link_id)), 12_000);
        void speak(fresh[fresh.length - 1].reply, state.shop.reply_language);
        void refresh();
      } catch { /* offline / logged out */ }
    };
    const t = window.setInterval(tick, 15_000);
    void tick();
    return () => window.clearInterval(t);
  }, [state?.razorpay, state?.shop.reply_language, refresh]);

  // Android app: a UPI credit SMS opens Payments and gets matched there.
  useEffect(() => {
    if (isNative()) startUpiSmsWatcher(() => go({ name: "payments" }));
    // Quick Settings tile, app shortcut, or "listen on open": go Home and start listening.
    watchListenRequests(() => {
      go({ name: "home" });
      setTimeout(() => window.dispatchEvent(new CustomEvent(LISTEN_EVENT)), 400);
    });
  }, []);

  useEffect(() => {
    refresh();
    const onHash = () => { setRoute(parseHash()); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", onHash);
    // Re-check keys (e.g. a Sarvam key added and the server restarted) when the tab is shown again.
    const onVisible = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      window.removeEventListener("hashchange", onHash);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [refresh]);

  // The customer-facing pay page needs nothing from the shop.
  if (/^#\/pay(\?|$)/.test(location.hash)) return <Pay />;
  if (/^#\/bill(\?|$)/.test(location.hash)) return <BillPage />;

  // No demo: until the shop owner logs in, only the login screen is shown.
  if (needLogin) return <Login account={null} refresh={refresh} standalone />;

  if (!state) {
    return <div className="app"><div className="empty">{error ? `Server se connect nahi hua: ${error}` : "Khul raha hai…"}</div></div>;
  }

  // Login from the demo: a full page of its own (no tab bar).
  if (route.name === "login") return <Login account={state.account ?? null} refresh={refresh} />;

  return (
    <div className={`app ${route.name === "home" ? "home" : "page"}`}>
      <OfflineStrip />
      {route.name === "home" && <Home state={state} refresh={refresh} />}
      {route.name === "customers" && <Customers state={state} refresh={refresh} />}
      {route.name === "customer" && <CustomerDetail id={route.id} state={state} refresh={refresh} />}
      {route.name === "payments" && <Payments refresh={refresh} state={state} />}
      {route.name === "settings" && <Settings state={state} refresh={refresh} />}
      {route.name === "insights" && <Insights state={state} refresh={refresh} />}
      {route.name === "import" && <ImportExport refresh={refresh} photo={!!state.keys.photo} />}
      {paidNotes.length > 0 && (
        <div className="paid-toasts" role="status" aria-live="polite">
          {paidNotes.map((n) => (
            <div key={n.id} className="paid-toast">
              <span className="paid-tick" aria-hidden>✓</span><span>{n.text}</span>
              <button aria-label="Band karein" onClick={() => setPaidNotes((x) => x.filter((y) => y.id !== n.id))}>✕</button>
            </div>
          ))}
        </div>
      )}
      <Nav route={route} />
    </div>
  );
}

/** Without internet: the khata shown is the last one seen on this phone. */
function OfflineStrip() {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const up = () => setOnline(true), down = () => setOnline(false);
    window.addEventListener("online", up); window.addEventListener("offline", down);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); };
  }, []);
  return online ? null : <div className="app-offline" role="status">Offline · aakhri dekha hua hisaab</div>;
}

function Nav({ route }: { route: Route }) {
  const tabs: Array<{ r: Route; label: string; ico: string; match: Route["name"][] }> = [
    { r: { name: "home" }, label: "Home", ico: ICONS.mic, match: ["home", "settings", "import"] },
    { r: { name: "customers" }, label: "Customers", ico: ICONS.users, match: ["customers", "customer"] },
    { r: { name: "insights" }, label: "Insights", ico: ICONS.chart, match: ["insights"] },
    { r: { name: "payments" }, label: "Payments", ico: ICONS.rupee, match: ["payments"] },
  ];
  return (
    <nav className="nav" aria-label="Main">
      <div className="nav-inner">
        {tabs.map((t) => (
          <button key={t.label} onClick={() => go(t.r)} aria-current={t.match.includes(route.name) ? "page" : undefined}>
            <span className="ico" aria-hidden><Icon d={t.ico} size={22} /></span>
            {t.label}
          </button>
        ))}
      </div>
    </nav>
  );
}

export function engineLabel(state: AppState): { text: string; on: boolean } {
  if (!state.keys.wispr) return { text: "Speech: Browser (Wispr key not set)", on: false };
  if (state.shop.stt_engine === "browser") return { text: "Speech: Browser", on: false };
  return { text: "Speech: Wispr Flow", on: true };
}
