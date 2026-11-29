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

  if (!link) return <main className="pay"><p className="pay-shop">Yeh payment link sahi nahi hai.</p></main>;
  return (
    <main className="pay">
      <p className="pay-shop">{link.name || "Payment"}</p>
      {link.amount !== null && <p className="pay-amt">{rupees(Math.round(link.amount * 100))}</p>}
      {qr && <img className="pay-qr" src={qr} alt={`UPI QR code to pay ${link.amount !== null ? rupees(Math.round(link.amount * 100)) : ""} to ${link.name}`} />}
      <p className="pay-hint">Kisi bhi UPI app (GPay, PhonePe, Paytm) se scan karein. Amount pehle se bhara hai.</p>
      <a className="btn primary pay-btn" href={link.upi}>UPI app se pay karein</a>
      <p className="pay-vpa">UPI ID: {link.payee}</p>
      <p className="pay-foot">Munim · voice khata</p>
    </main>
  );
}
