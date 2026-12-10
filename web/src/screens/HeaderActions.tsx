import { clearCachedData } from "../offline";
import { api, type AppState } from "../api";
import { go } from "../App";
import { ICONS, Icon, useAppearance } from "../appearance";
import { ask } from "../dialog";

/** Top-right of Home: phone/wide view (computers only), light/dark, logout (or leave demo), settings. */
export function HeaderActions({ state, refresh }: { state: AppState; refresh: () => Promise<void> }) {
  const { theme, view, toggleTheme, toggleView } = useAppearance();
  const leave = async () => {
    const ok = await ask(state.account
      ? { title: "Logout karein?", body: "Aapka khata safe rahega. Dobara login karke sab wapas milega.", ok: "Logout" }
      : { title: "Demo band karein?", body: "Login page par wapas chale jayenge.", ok: "Demo band karein" });
    if (!ok) return;
    await api.post("/api/auth/logout");
    clearCachedData();
    await refresh();
  };
  const sampleData = async () => {
    const has = !!state.sample_data;
    const ok = await ask(has
      ? { title: "Demo data hatayein?", body: "Sirf sample bikri aur sample customers hatenge.", points: ["Aapki asli entries waise hi rahengi", "Baaki udhaar nahi badlega"], ok: "Hatayein", tone: "danger" }
      : { title: "3 mahine ka demo data daalein?", body: "Insights mein graphs dikhane ke liye.", points: ["Sample bikri: cash, UPI aur udhaar", "12 sample customers, unka udhaar chuka hua", "Aapki asli entries aur baaki udhaar nahi badlega", "Isi button se baad mein hata sakte hain"], ok: "Demo data daalein" });
    if (!ok) return;
    try {
      await api.post("/api/sample-data", { action: has ? "remove" : "add" });
      await refresh();
    } catch {
      await ask({ title: "Abhi nahi ho paya", body: "Demo data mein dikkat aayi. Thodi der baad dobara koshish karein.", ok: "Theek hai", cancel: "Band karein" });
    }
  };
  return (
    <div className="hdr-actions">
      <button className={`hdr-btn${state.sample_data ? " on" : ""}`} onClick={sampleData} aria-label={state.sample_data ? "Demo data hatayein" : "Demo data daalein"} title={state.sample_data ? "Demo data hatayein" : "Demo data daalein (3 mahine)"}>
        <Icon d={ICONS.data} />
      </button>
      <button className="hdr-btn only-wide" onClick={toggleView} aria-label={view === "wide" ? "Phone view" : "Wide view"} title={view === "wide" ? "Phone view" : "Wide view"}>
        <Icon d={view === "wide" ? ICONS.phone : ICONS.wide} />
      </button>
      <button className="hdr-btn" onClick={toggleTheme} aria-label={theme === "dark" ? "Light mode" : "Dark mode"} title={theme === "dark" ? "Light mode" : "Dark mode"}>
        <Icon d={theme === "dark" ? ICONS.sun : ICONS.moon} />
      </button>
      {state.login && (
        <button className="hdr-btn" onClick={leave} aria-label={state.account ? "Logout" : "Demo band karein"} title={state.account ? "Logout" : "Demo band karein"}>
          <Icon d={ICONS.logout} />
        </button>
      )}
      <button className="hdr-btn" onClick={() => go({ name: "settings" })} aria-label="Settings" title="Settings">
        <Icon d={ICONS.gear} />
      </button>
    </div>
  );
}
