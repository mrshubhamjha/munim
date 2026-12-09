import { api, type AppState } from "../api";
import { go } from "../App";
import { ICONS, Icon, useAppearance } from "../appearance";

/** Top-right of Home: phone/wide view (computers only), light/dark, logout (or leave demo), settings. */
export function HeaderActions({ state, refresh }: { state: AppState; refresh: () => Promise<void> }) {
  const { theme, view, toggleTheme, toggleView } = useAppearance();
  const leave = async () => {
    const msg = state.account ? "Logout karein? Aapka khata safe rahega, dobara login karke wapas milega." : "Demo band karke login page par jaayein?";
    if (!confirm(msg)) return;
    await api.post("/api/auth/logout");
    await refresh();
  };
  const sampleData = async () => {
    const has = !!state.sample_data;
    const msg = has
      ? "Demo data hatayein? Sirf sample bikri aur sample customers hatenge; aapki asli entries waise hi rahengi."
      : "3 mahine ka demo data daalein? Sample bikri, 12 sample customers aur unka chuka hua udhaar judega, taaki Insights mein graphs dikhein. Aapki asli entries aur baaki udhaar nahi badlega. Baad mein isi button se hata sakte hain.";
    if (!confirm(msg)) return;
    await api.post("/api/sample-data", { action: has ? "remove" : "add" });
    await refresh();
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
