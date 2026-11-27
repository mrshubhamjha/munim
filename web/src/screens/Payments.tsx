import type { AppState } from "../api";

export function Payments(_: { state: AppState; refresh: () => Promise<void> }) {
  return (
    <>
      <header className="topbar"><h1>Payments</h1></header>
      <main className="content"><div className="empty">Jald aa raha hai.</div></main>
    </>
  );
}
