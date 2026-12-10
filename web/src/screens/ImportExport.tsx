import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { api } from "../api";
import { go } from "../App";
import { rupees, dateOf } from "../format";
import { ask } from "../dialog";
import { Section, Row, More, Status } from "./ui";

interface Row { name: string; phone: string | null; type: "credit" | "payment" | null; amount: number; date: string | null; note: string | null }
interface Preview {
  format: keyof typeof FORMAT; kind: "balances" | "transactions";
  file_name: string; file_hash: string; as_of: string | null; rows: Row[];
  totals: { credit: number; payment: number }; expected: { credit: number; payment: number } | null; check: boolean | null;
  customers: number; existing: string[]; warnings: string[]; already_imported: { id: number; created_at: string } | null;
}
interface ImportRec { id: number; source: string; file_name: string; customers_created: number; entries_created: number; undone_at: string | null; created_at: string }

const FORMAT = { khatabook_pdf: "Khatabook PDF", pdf: "PDF table", csv: "CSV", xlsx: "Excel", xls: "Excel (.xls)", tally_xml: "Tally XML", vcf: "Phone contacts", photo: "Khata photo" } as const;
const paise = (r: number) => Math.round(r * 100);

/** Photos are shrunk on the phone (max 2000 px, JPEG) so the upload stays small. */
async function shrinkImage(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("Photo khul nahi payi (HEIC ho to JPEG mein lein)."));
      i.src = url;
    });
    const scale = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.85).replace(/^data:[^,]*,/, "");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).replace(/^data:[^,]*,/, ""));
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(file);
  });
}

/** Import a ledger from Khatabook / OkCredit / Vyapar / Tally / Excel, and export Munim's data. */
export function ImportExport({ refresh, photo }: { refresh: () => Promise<void>; photo: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [done, setDone] = useState<ImportRec | null>(null);
  const [history, setHistory] = useState<ImportRec[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);

  const loadHistory = () => api.get<ImportRec[]>("/api/imports").then(setHistory).catch(() => {});
  useEffect(() => { loadHistory(); }, []);

  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null); setPreview(null); setDone(null);
    const isImage = file.type.startsWith("image/");
    if (!isImage && file.size > 5 * 1024 * 1024) { setError("File 5 MB se badi hai."); return; }
    setBusy(true);
    try {
      const data = isImage ? await shrinkImage(file) : await toBase64(file);
      setPreview(await api.post<Preview>("/api/import/preview", { file_name: isImage ? "khata-photo.jpg" : file.name, data }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const commit = async () => {
    if (!preview) return;
    setBusy(true); setError(null);
    try {
      const r = await api.post<{ import: ImportRec }>("/api/import/commit", {
        file_name: preview.file_name, file_hash: preview.file_hash, format: preview.format, as_of: preview.as_of, rows: preview.rows,
      });
      setDone(r.import); setPreview(null);
      await refresh(); loadHistory();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const undo = async (id: number) => {
    if (!(await ask({ title: "Yeh import hata dein?", body: "Is import ki saari entries aur naye customers hat jayenge.", ok: "Hata dein", tone: "danger" }))) return;
    await api.post(`/api/imports/${id}/undo`);
    setDone(null);
    await refresh(); loadHistory();
  };

  const p = preview;
  return (
    <>
      <header className="topbar">
        <div className="st-head">
          <button className="back-btn" onClick={() => go({ name: "settings" })}>← Settings</button>
          <h1>Import / Export</h1>
        </div>
      </header>
      <main className="content st">
        <input ref={input} type="file" accept=".pdf,.csv,.txt,.xlsx,.xls,.xml,.vcf,.jpg,.jpeg,.png,.webp,application/pdf,text/csv,text/vcard,text/x-vcard,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/xml,image/*" onChange={pick} hidden aria-label="Import file" />
        <input ref={camera} type="file" accept="image/*" capture="environment" onChange={pick} hidden aria-label="Khata photo" />

        <Section title="Doosre app se laayein">
          <p className="imp-lead">Purana khata ek minute mein Munim mein. Pehle preview dikhega, phir aap import karein; galti ho to Undo.</p>
          <div className="imp-actions">
            <button className="btn primary" disabled={busy} onClick={() => input.current?.click()}>{busy ? "Padh raha hoon…" : "File chuniye"}</button>
            <button className="btn" disabled={busy || !photo} onClick={() => camera.current?.click()} title={photo ? "" : "GEMINI_API_KEY set nahi hai"}>Khata ki photo{photo ? "" : " (key chahiye)"}</button>
          </div>
          {error && <div className="notice warn" role="alert">{error}</div>}
          <Row label="Khatabook" hint="Customer List Report (PDF)"><More label="Kaise?">Khatabook mein <b>Customers → Report/PDF → Customer List Report</b> download karke yahan chuniye.</More></Row>
          <Row label="OkCredit, Vyapar, Excel" hint="PDF, Excel (.xlsx / .xls) ya CSV"><More label="Kaise?">Report download karke chuniye. Name, Phone, <b>You'll Get / You'll Give</b>, Balance (Dr/Cr), ya Date + Amount + Type wale columns Munim khud pehchaan leta hai.</More></Row>
          <Row label="Tally" hint="Masters (XML)"><More label="Kaise?">Tally mein <b>Export → Masters (XML)</b>. Sundry Debtors customers ban jaate hain, unke balance ke saath.</More></Row>
          <Row label="Phone contacts" hint="Contacts file (.vcf)"><More label="Kaise?">Phone ke Contacts se <b>Export / Share contacts</b> karke .vcf file chuniye. Naam aur number se customers ban jaate hain.</More></Row>
          <Row label="Kaagaz ka khata" hint={photo ? "Page ki photo, Gemini padhega" : "Photo ke liye GEMINI_API_KEY chahiye"}><Status on={!!photo}>{photo ? "Chalu" : "Band"}</Status></Row>
        </Section>

        {p && (
          <Section title="Yeh milega" label="Import preview" action={<span className="imp-format">{FORMAT[p.format]}</span>}>
            <p className="imp-lead">{p.kind === "balances" ? "Har customer ka balance" : "Har entry alag"}{p.as_of ? ` · ${dateOf(p.as_of + " 06:30:00")} tak` : ""}</p>
            <div className="imp-stats">
              <div><span className="imp-stat-label">Customers</span><b>{p.customers}</b><span className="imp-stat-sub">{p.existing.length ? `${p.existing.length} pehle se hain` : "sab naye"}</span></div>
              <div><span className="imp-stat-label">{p.kind === "balances" ? "Udhaar (You'll Get)" : "Udhaar entries"}</span><b className="credit-text">{rupees(paise(p.totals.credit))}</b></div>
              <div><span className="imp-stat-label">{p.kind === "balances" ? "Advance (You'll Give)" : "Jama entries"}</span><b className="payment-text">{rupees(paise(p.totals.payment))}</b></div>
            </div>
            {p.check === true && <div className="imp-note ok">✓ File ke Grand Total se milaan ho gaya.</div>}
            {p.check === false && <div className="imp-note warn">⚠ File ka total ({rupees(paise(p.expected!.credit))} / {rupees(paise(p.expected!.payment))}) is preview se alag hai. Neeche list check karein.</div>}
            {p.already_imported && <div className="imp-note warn">Yeh file pehle hi import ho chuki hai.</div>}
            {p.existing.length > 0 && <div className="imp-note">Pehle se hain (inme jod denge, naye nahi banenge): {p.existing.join(", ")}</div>}
            {p.warnings.map((w) => <div key={w} className="imp-note warn">⚠ {w}</div>)}
            <div className="imp-table" role="table">
              {p.rows.slice(0, 200).map((r, i) => (
                <div key={i} className="imp-row" role="row">
                  <span className="imp-name">{r.name}{r.phone && <span className="imp-sub">{r.phone}</span>}</span>
                  {p.kind === "transactions" && <span className="imp-sub">{r.date ?? ""}</span>}
                  <span className={`imp-amt ${r.type ?? ""}`}>{r.type ? `${r.type === "credit" ? "+" : "−"}${rupees(paise(r.amount))}` : "₹0"}</span>
                </div>
              ))}
              {p.rows.length > 200 && <div className="imp-note">…aur {p.rows.length - 200}</div>}
            </div>
            <div className="imp-actions">
              <button className="btn primary" disabled={busy || !!p.already_imported} onClick={commit}>{p.customers} customers import karein</button>
              <button className="btn" onClick={() => setPreview(null)}>Cancel</button>
            </div>
          </Section>
        )}

        {done && (
          <section className="imp-done" role="status">
            <span className="imp-tick" aria-hidden>✓</span>
            <div>
              <b>Import ho gaya: {done.customers_created} naye customers, {done.entries_created} entries.</b>
              <div className="imp-actions">
                <button className="st-btn" onClick={() => go({ name: "customers" })}>Customers dekhiye</button>
                <button className="st-btn danger" onClick={() => undo(done.id)}>↶ Undo import</button>
              </div>
            </div>
          </section>
        )}

        <Section title="Apna data download karein">
          <Row label="Customers aur balance" hint="Excel mein khulta hai, Munim mein wapas import bhi hota hai">
            <a className="st-btn" href="/api/export/customers.csv" download>CSV ↓</a>
          </Row>
          <Row label="Saari entries" hint="Har udhaar aur jama, tareekh ke saath">
            <a className="st-btn" href="/api/export/entries.csv" download>CSV ↓</a>
          </Row>
        </Section>

        {history.length > 0 && (
          <Section title="Pichhle imports">
            {history.map((h) => (
              <Row key={h.id} label={h.file_name} hint={`${h.source} · ${dateOf(h.created_at)} · ${h.customers_created} customers, ${h.entries_created} entries`}>
                {h.undone_at ? <span className="imp-sub">hataya gaya</span> : <button className="st-btn" onClick={() => undo(h.id)}>Undo</button>}
              </Row>
            ))}
          </Section>
        )}
      </main>
    </>
  );
}
