import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { rupees } from "../format";

interface PayInfo {
  kind: "bill" | "due"; status: "created" | "paid" | "cancelled" | "expired";
  shop_name: string | null; customer_name: string | null; amount_paise: number;
  items: { name: string; qty_text?: string | null; amount: number }[] | null;
  entries: { date: string; note: string | null; amount: number }[] | null;
  pay_url: string; test_mode: boolean;
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shortDate = (s: string) => { const d = new Date(s.replace(" ", "T") + "Z"); return isNaN(d.getTime()) ? "" : `${d.getDate()} ${MON[d.getMonth()]}`; };

/**
 * What a customer opens from a WhatsApp bill or reminder: the shop, what it's for
 * (bill items or the pending udhaar), the total, a QR and a Pay button (Razorpay).
 * Shows "Paid" as soon as the payment is in. No login.
 */
export function BillPage() {
  const id = new URLSearchParams(location.hash.split("?")[1] ?? "").get("id") ?? "";
  const [info, setInfo] = useState<PayInfo | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch(`/api/pay/${encodeURIComponent(id)}`);
        const d = await r.json();
        if (!alive) return;
        if (!r.ok) { setErr(d.error || "Yeh link sahi nahi hai."); return; }
        setInfo(d);
      } catch { if (alive) setErr("Internet check karein."); }
    };
    void load();
    const t = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 5000);
    return () => { alive = false; window.clearInterval(t); };
  }, [id]);
  useEffect(() => { if (info?.pay_url) QRCode.toDataURL(info.pay_url, { margin: 1, width: 440 }).then(setQr).catch(() => setQr(null)); }, [info?.pay_url]);

  if (err) return <main className="billp"><p className="billp-shop">Munim</p><h1 className="billp-title">{err}</h1></main>;
  if (!info) return <main className="billp"><p className="billp-shop">Munim</p><p className="billp-muted">Khul raha hai…</p></main>;

  const total = rupees(info.amount_paise);
  const who = !info.customer_name ? "Aap" : /\b(ji|didi|bhai|bhaiya|aunty|uncle|bai|sahab|saheb)$/i.test(info.customer_name.trim()) ? info.customer_name : `${info.customer_name} ji`;
  const paid = info.status === "paid";
  const closed = info.status === "cancelled" || info.status === "expired";
  return (
    <main className="billp">
      <header className="billp-head">
        <p className="billp-shop">{info.shop_name || "Dukaan"}</p>
        <h1 className="billp-title">{info.kind === "bill" ? `${who} ka bill` : `${who} ka baaki udhaar`}</h1>
        {info.test_mode && <p className="billp-test">Test mode: asli paise nahi katenge</p>}
      </header>

      <section className="billp-list" aria-label={info.kind === "bill" ? "Bill ka saaman" : "Udhaar ki entries"}>
        {info.kind === "bill" && info.items?.map((i, k) => (
          <div key={k} className="billp-row"><span>{i.name}{i.qty_text && <span className="billp-qty"> · {i.qty_text}</span>}</span><span>{rupees(Math.round(i.amount * 100))}</span></div>
        ))}
        {info.kind === "due" && info.entries?.map((e, k) => (
          <div key={k} className="billp-row"><span><span className="billp-date">{shortDate(e.date)}</span>{e.note || "saaman"}</span><span>{rupees(Math.round(e.amount * 100))}</span></div>
        ))}
        <div className="billp-row billp-total"><span>Kul</span><span>{total}</span></div>
      </section>

      {paid ? (
        <section className="billp-paid" role="status">
          <span className="billp-tick" aria-hidden>✓</span>
          <div><b>{total} mil gaye</b><p>Dhanyavaad! {info.shop_name || "Dukaan"} ko payment pahunch gaya.</p></div>
        </section>
      ) : closed ? (
        <p className="billp-muted">Yeh link ab band hai. Dukaan se naya link maangein.</p>
      ) : (
        <>
          <a className="billp-pay" href={info.pay_url} target="_blank" rel="noopener noreferrer">{total} pay karein <span aria-hidden>→</span></a>
          <p className="billp-muted">UPI, card ya netbanking · Razorpay se surakshit</p>
          {qr && (
            <figure className="billp-qr">
              <img src={qr} alt={`${total} pay karne ka QR`} />
              <figcaption>Doosre phone se scan karke bhi pay kar sakte hain</figcaption>
            </figure>
          )}
          <p className="billp-wait">Pay karne ke baad yeh page apne aap “mil gaye” dikhayega.</p>
        </>
      )}
      <footer className="billp-foot">munim<span>.</span> · voice khata</footer>
    </main>
  );
}
