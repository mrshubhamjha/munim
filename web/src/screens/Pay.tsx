import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { rupees } from "../format";

/** Reads a upi://pay link from the page address (#/pay?u=…). Only upi://pay links are accepted. */
export function readPayLink(hash: string): { upi: string; payee: string; name: string; amount: number | null } | null {
  const params = new URLSearchParams(hash.split("?")[1] ?? "");
  let u = params.get("u");
  // Short form: #/pay?pa=shop@okaxis&am=80.00&pn=Shop+Name&tn=MUNIM-4
  const pa = params.get("pa");
  if (!u && pa) {
    if (!/^[\w.-]+@[\w.-]+$/.test(pa)) return null;
    const am = params.get("am");
    if (am && !/^\d+(\.\d{1,2})?$/.test(am)) return null;
    u = `upi://pay?pa=${encodeURIComponent(pa)}&pn=${encodeURIComponent(params.get("pn") ?? "")}${am ? `&am=${am}` : ""}${params.get("tn") ? `&tn=${encodeURIComponent(params.get("tn")!)}` : ""}`;
  }
  if (!u || !/^upi:\/\/pay\?/i.test(u)) return null;
  const p = new URLSearchParams(u.slice(u.indexOf("?") + 1));
  const am = Number(p.get("am"));
  return { upi: u, payee: p.get("pa") ?? "", name: p.get("pn") ?? "", amount: Number.isFinite(am) && am > 0 ? am : null };
}

/**
 * The page a customer opens from a WhatsApp reminder or bill: the amount, a
 * QR for exactly that amount, and a button that opens their UPI app.
 * Everything comes from the link itself; nothing is loaded from the shop.
 */
export function Pay() {
  const link = readPayLink(location.hash);
  const [qr, setQr] = useState<string | null>(null);
  useEffect(() => {
    if (link) QRCode.toDataURL(link.upi, { margin: 1, width: 520 }).then(setQr).catch(() => setQr(null));
  }, [link?.upi]);

  if (!link) return <main className="billp"><p className="billp-shop">Munim</p><h1 className="billp-title">Yeh payment link sahi nahi hai.</h1></main>;
  const amt = link.amount !== null ? rupees(Math.round(link.amount * 100)) : null;
  return (
    <main className="billp">
      <header className="billp-head">
        <p className="billp-shop">{link.name || "Dukaan"}</p>
        <h1 className="billp-title">{amt ? "Baaki rakam" : "Payment"}</h1>
      </header>
      {amt && (
        <section className="billp-list">
          <div className="billp-row billp-total"><span>Kul</span><span className="pay-amt">{amt}</span></div>
        </section>
      )}
      <a className="billp-pay pay-btn" href={link.upi}>{amt ? `${amt} UPI se pay karein` : "UPI app se pay karein"} <span aria-hidden>→</span></a>
      <p className="billp-muted">GPay, PhonePe, Paytm ya koi bhi UPI app. Amount pehle se bhara hai.</p>
      {qr && (
        <figure className="billp-qr">
          <img className="pay-qr" src={qr} alt={`UPI QR code to pay ${amt ?? ""} to ${link.name}`} />
          <figcaption>Doosre phone se scan karke bhi pay kar sakte hain</figcaption>
        </figure>
      )}
      <p className="billp-muted billp-center">UPI ID: {link.payee}</p>
      <footer className="billp-foot">munim<span>.</span> · voice khata</footer>
    </main>
  );
}
