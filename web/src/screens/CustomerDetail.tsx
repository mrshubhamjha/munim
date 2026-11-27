import { useCallback, useEffect, useState, type FormEvent } from "react";
import QRCode from "qrcode";
import { api, type AppState, type Customer, type Entry } from "../api";
import { rupees, ageLabel } from "../format";
import { go } from "../App";
import { speak } from "../voice";
import { EntryCard } from "./EntryCard";

interface Detail { customer: Customer; entries: Entry[]; upi_link: string; wa_link: string; message: string }
type Step = { type: string; reply: string; wa_link?: string };

export function CustomerDetail({ id, state, refresh }: { id: number; state: AppState; refresh: () => Promise<void> }) {
  const [data, setData] = useState<Detail | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [phone, setPhone] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [askPhone, setAskPhone] = useState(false);

  const load = useCallback(async () => {
    const d = await api.get<Detail>(`/api/customers/${id}`);
    setData(d);
    setQr(d.customer.balance_paise > 0 && d.upi_link ? await QRCode.toDataURL(d.upi_link, { margin: 1, width: 440 }) : null);
  }, [id]);
  useEffect(() => { load(); }, [load]);

  if (!data) return <div className="empty">Khul raha hai…</div>;
  const c = data.customer;
  const lang = state.shop.reply_language;

  const sendReminder = async () => {
    const s = await api.post<Step>("/api/reminders", { customer_id: c.id });
    setMsg(s.reply);
    speak(s.reply, lang);
    if (s.type === "reminder" && s.wa_link) window.open(s.wa_link, "_blank", "noopener");
    if (s.type === "question") setAskPhone(true);
  };

  const savePhone = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const s = await api.patch<Step>(`/api/customers/${c.id}`, { phone });
      setMsg(s.reply);
      setAskPhone(false);
      setPhone("");
      await load();
      await refresh();
    } catch (err) {
      setMsg((err as Error).message);
    }
  };

  return (
    <>
      <header className="topbar"><button className="back-btn" onClick={() => go({ name: "customers" })}>← Customers</button></header>
      <main className="content">
        <div className="detail-head">
          <div className="name">{c.name}</div>
          <div className="muted">{[c.tag, c.phone ? `📞 ${c.phone}` : "number nahi", c.aliases.length ? `UPI: ${c.aliases.join(", ")}` : null].filter(Boolean).join(" · ")}</div>
          <div className={`bal ${c.balance_paise > 0 ? "credit-text" : "zero"}`}>{rupees(c.balance_paise)} baaki</div>
          {c.balance_paise > 0 && <div className="small muted">Sabse purana udhaar {ageLabel(c.oldest_due_at)}</div>}
        </div>

        {c.balance_paise > 0 && (
          <>
            <div className="btn-row">
              {c.phone ? (
                <a className="btn primary wa-btn" href={data.wa_link} target="_blank" rel="noopener noreferrer" onClick={(e) => { e.preventDefault(); sendReminder(); }}>
                  Send reminder (WhatsApp)
                </a>
              ) : (
                <button className="btn primary" onClick={() => { setAskPhone(true); sendReminder(); }}>Send reminder</button>
              )}
            </div>
            {(askPhone || !c.phone) && (
              <form className="type-form" onSubmit={savePhone}>
                <label htmlFor="phone" className="small muted">{c.name} ka mobile number</label>
                <div className="row">
                  <input id="phone" className="input" inputMode="tel" placeholder="98765 43210" value={phone} onChange={(e) => setPhone(e.target.value)} />
                  <button className="btn" type="submit">Save</button>
                </div>
              </form>
            )}
            {msg && <div className="notice" role="status">{msg}</div>}
            {qr && (
              <div className="card qr">
                <div className="small muted">UPI se {rupees(c.balance_paise)} bharne ke liye scan karein</div>
                <img src={qr} alt={`UPI QR code for ${rupees(c.balance_paise)}`} />
                <div className="upi">{data.upi_link}</div>
              </div>
            )}
          </>
        )}

        <div className="section-title">Entries</div>
        {data.entries.length === 0 && <div className="empty">Koi entry nahi.</div>}
        {data.entries.map((e) => <EntryCard key={e.id} e={e} showName={false} showDate />)}
      </main>
    </>
  );
}
