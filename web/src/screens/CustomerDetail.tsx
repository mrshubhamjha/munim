import { useEffect, useState } from "react";
import { api, type AppState, type Customer, type Entry } from "../api";
import { rupees } from "../format";
import { go } from "../App";
import { EntryCard } from "./EntryCard";

export function CustomerDetail({ id }: { id: number; state: AppState; refresh: () => Promise<void> }) {
  const [data, setData] = useState<{ customer: Customer; entries: Entry[] } | null>(null);
  useEffect(() => { api.get<{ customer: Customer; entries: Entry[] }>(`/api/customers/${id}`).then(setData); }, [id]);
  if (!data) return <div className="empty">Khul raha hai…</div>;
  const c = data.customer;
  return (
    <>
      <header className="topbar"><button className="back-btn" onClick={() => go({ name: "customers" })}>← Customers</button></header>
      <main className="content">
        <div className="detail-head">
          <div className="name">{c.name}</div>
          {c.tag && <div className="muted">{c.tag}</div>}
          <div className={`bal ${c.balance_paise > 0 ? "credit-text" : "zero"}`}>{rupees(c.balance_paise)} baaki</div>
        </div>
        <div className="section-title">Entries</div>
        {data.entries.map((e) => <EntryCard key={e.id} e={e} showName={false} showDate />)}
      </main>
    </>
  );
}
