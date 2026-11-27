import { useEffect, useMemo, useState } from "react";
import { api, type Customer } from "../api";
import { rupees, ageLabel } from "../format";
import { go } from "../App";

export function Customers() {
  const [list, setList] = useState<Customer[]>([]);
  const [q, setQ] = useState("");
  useEffect(() => { api.get<Customer[]>("/api/customers").then(setList); }, []);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return list.filter((c) => !s || c.name.toLowerCase().includes(s) || (c.tag ?? "").toLowerCase().includes(s));
  }, [list, q]);

  return (
    <>
      <header className="topbar"><h1>Customers</h1></header>
      <main className="content">
        <input className="input" type="search" placeholder="Naam ya tag se dhoondhein" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search customers" />
        {shown.map((c) => (
          <button key={c.id} className="cust-row" onClick={() => go({ name: "customer", id: c.id })}>
            <div className="name">{c.name}</div>
            <div className={`bal ${c.balance_paise > 0 ? "credit-text" : "zero"}`}>{rupees(c.balance_paise)}</div>
            <div className="tag">{c.tag ?? (c.phone ? "" : "number nahi")}</div>
            <div className="age">{c.balance_paise > 0 ? ageLabel(c.oldest_due_at) : "clear"}</div>
          </button>
        ))}
        {shown.length === 0 && <div className="empty">Koi customer nahi mila.</div>}
      </main>
    </>
  );
}
