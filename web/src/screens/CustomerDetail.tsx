import { useCallback, useEffect, useState, type FormEvent } from "react";
import QRCode from "qrcode";
import { api, type AppState, type Customer, type Entry } from "../api";
import { rupees, ageLabel, cleanMobile, showMobile, isMobile } from "../format";
import { go } from "../App";
import { speak } from "../voice";
import { EntryCard } from "./EntryCard";
import { Section } from "./ui";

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

  const owes = c.balance_paise > 0;
  return (
    <>
      <header className="topbar">
        <div className="st-head">
          <button className="back-btn" onClick={() => go({ name: "customers" })}>← Customers</button>
          <h1>{c.name}</h1>
        </div>
      </header>
      <main className="content st">
        <div className="cd-meta">
          {c.tag && <span>{c.tag}</span>}
          {c.phone ? <a href={`tel:+91${c.phone}`}>{c.phone.replace(/(\d{5})(\d{5})/, "$1 $2")}</a> : <span>number nahi</span>}
          {c.aliases.length > 0 && <span>UPI: {c.aliases.join(", ")}</span>}
        </div>

        <div className="total-card cd-balance">
          <div className="label">{owes ? "Baaki udhaar" : c.balance_paise < 0 ? "Advance (dukaan ko dena hai)" : "Hisaab"}</div>
          <div className={`amount ${owes ? "credit-text" : ""}`}>{rupees(Math.abs(c.balance_paise))}</div>
          <div className="sub">{owes ? `Sabse purana udhaar ${ageLabel(c.oldest_due_at)}` : c.balance_paise === 0 ? "Sab clear hai" : "Customer ne zyada diya hai"}</div>
        </div>

        {owes && (
          <div className="cd-actions">
            {c.phone ? (
              <a className="btn primary wa-btn" href={data.wa_link} target="_blank" rel="noopener noreferrer" onClick={(e) => { e.preventDefault(); sendReminder(); }}>
                WhatsApp reminder
              </a>
            ) : (
              <button className="btn primary" onClick={() => { setAskPhone(true); sendReminder(); }}>Send reminder</button>
            )}
            {c.phone && <a className="btn" href={`tel:+91${c.phone}`}>Call</a>}
          </div>
        )}
        {(askPhone || (owes && !c.phone)) && (
          <form className="cd-phone" onSubmit={savePhone}>
            <label htmlFor="phone">{c.name} ka mobile number</label>
            <div className="row">
              <input id="phone" className="input" type="tel" inputMode="numeric" placeholder="98765 43210" value={showMobile(phone)} onChange={(e) => setPhone(cleanMobile(e.target.value))} />
              <button className="st-btn primary" type="submit" disabled={!isMobile(phone)}>Save</button>
            </div>
          </form>
        )}
        {msg && <div className="imp-note ok" role="status">{msg}</div>}

        {owes && !state.shop.upi_id && (
          <div className="imp-note warn">QR aur pay link ke liye pehle <button type="button" className="lx-inline" onClick={() => go({ name: "settings" })}>Settings mein UPI ID daaliye</button>.</div>
        )}
        {owes && qr && (
          <Section title="UPI QR">
            <div className="qr cd-qr">
              <img src={qr} alt={`UPI QR code for ${rupees(c.balance_paise)}`} />
              <div className="cd-qr-text">Dukaan par dikhaiye: scan karke <b>{rupees(c.balance_paise)}</b> seedha aapke UPI mein.</div>
            </div>
          </Section>
        )}

        <Section title="Entries" action={<span className="imp-format">{data.entries.length}</span>}>
          {data.entries.length === 0 && <div className="empty">Koi entry nahi.</div>}
          {data.entries.map((e) => <EntryCard key={e.id} e={e} showName={false} showDate />)}
        </Section>
      </main>
    </>
  );
}
