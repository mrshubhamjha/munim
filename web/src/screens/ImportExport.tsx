import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { api } from "../api";
import { go } from "../App";
import { rupees, dateOf } from "../format";

interface Row { name: string; phone: string | null; type: "credit" | "payment" | null; amount: number; date: string | null; note: string | null }
interface Preview {
  format: "khatabook_pdf" | "csv" | "xlsx"; kind: "balances" | "transactions";
  file_name: string; file_hash: string; as_of: string | null; rows: Row[];
  totals: { credit: number; payment: number }; expected: { credit: number; payment: number } | null; check: boolean | null;
  customers: number; existing: string[]; warnings: string[]; already_imported: { id: number; created_at: string } | null;
}
interface ImportRec { id: number; source: string; file_name: string; customers_created: number; entries_created: number; undone_at: string | null; created_at: string }

const FORMAT: Record<Preview["format"], string> = { khatabook_pdf: "Khatabook PDF", csv: "CSV", xlsx: "Excel" };
const paise = (r: number) => Math.round(r * 100);

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).replace(/^data:[^,]*,/, ""));
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(file);
  });
}

/** Import a ledger from Khatabook / OkCredit / Vyapar / Tally / Excel, and export Munim's data. */
export function ImportExport({ refresh }: { refresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [done, setDone] = useState<ImportRec | null>(null);
  const [history, setHistory] = useState<ImportRec[]>([]);
  const input = useRef<HTMLInputElement>(null);

  const loadHistory = () => api.get<ImportRec[]>("/api/imports").then(setHistory).catch(() => {});
  useEffect(() => { loadHistory(); }, []);

  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null); setPreview(null); setDone(null);
    if (file.size > 5 * 1024 * 1024) { setError("File 5 MB se badi hai."); return; }
    setBusy(true);
    try {
      setPreview(await api.post<Preview>("/api/import/preview", { file_name: file.name, data: await toBase64(file) }));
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
    if (!confirm("Is import ki saari entries aur naye customers hata dein?")) return;
    await api.post(`/api/imports/${id}/undo`);
    setDone(null);
    await refresh(); loadHistory();
  };

  const p = preview;
  return (
    <>
      <header className="topbar"><button className="back-btn" onClick={() => go({ name: "settings" })}>← Settings</button><h1>Import / Export</h1></header>
      <main className="content">
        <section className="imp-card">
          <h2>📥 Doosre app se laayein</h2>
          <div className="small muted">
            <b>Khatabook:</b> Customers → Report/PDF → <i>Customer List Report</i> download karein.<br />
            <b>OkCredit, Vyapar, Tally, Excel:</b> Excel (.xlsx) ya CSV export. Columns jaise Name, Phone, You'll Get / You'll Give, Balance (Dr/Cr), ya Date + Amount + Type khud pehchaane jaate hain.
          </div>
          <input ref={input} type="file" accept=".pdf,.csv,.txt,.xlsx,application/pdf,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={pick} hidden aria-label="Import file" />
          <button className="btn primary" disabled={busy} onClick={() => input.current?.click()}>{busy ? "Padh raha hoon…" : "File chuniye (PDF / Excel / CSV)"}</button>
          {error && <div className="notice warn" role="alert">{error}</div>}
        </section>

        {p && (
          <section className="imp-card" aria-label="Import preview">
            <h2>Yeh milega</h2>
            <div className="imp-meta small">{FORMAT[p.format]} · {p.kind === "balances" ? "har customer ka balance" : "har entry alag"}{p.as_of ? ` · ${dateOf(p.as_of + " 06:30:00")} tak` : ""}</div>
            <div className="sum-grid">
              <div className="sum-cell"><div className="sum-label">Customers</div><div className="sum-val">{p.customers}</div><div className="sum-sub">{p.existing.length ? `${p.existing.length} pehle se hain` : "sab naye"}</div></div>
              <div className="sum-cell"><div className="sum-label">{p.kind === "balances" ? "Udhaar (You'll Get)" : "Udhaar entries"}</div><div className="sum-val credit">{rupees(paise(p.totals.credit))}</div></div>
              <div className="sum-cell wide"><div className="sum-label">{p.kind === "balances" ? "Advance (You'll Give)" : "Jama entries"}</div><div className="sum-val payment">{rupees(paise(p.totals.payment))}</div></div>
            </div>
            {p.check === true && <div className="notice ok">✓ File ke Grand Total se milaan ho gaya.</div>}
            {p.check === false && <div className="notice warn">⚠ File ka total ({rupees(paise(p.expected!.credit))} / {rupees(paise(p.expected!.payment))}) is preview se alag hai. Neeche list check karein.</div>}
            {p.already_imported && <div className="notice warn">Yeh file pehle hi import ho chuki hai.</div>}
            {p.existing.length > 0 && <div className="small muted">Pehle se hain (inme jod denge, naye nahi banenge): {p.existing.join(", ")}</div>}
            {p.warnings.map((w) => <div key={w} className="small muted">⚠ {w}</div>)}
            <div className="imp-table" role="table">
              {p.rows.slice(0, 200).map((r, i) => (
                <div key={i} className="imp-row" role="row">
                  <span className="imp-name">{r.name}{r.phone && <span className="imp-sub">{r.phone}</span>}</span>
                  {p.kind === "transactions" && <span className="imp-sub">{r.date ?? ""}</span>}
                  <span className={`imp-amt ${r.type ?? ""}`}>{r.type ? `${r.type === "credit" ? "+" : "−"}${rupees(paise(r.amount))}` : "₹0"}</span>
                </div>
              ))}
              {p.rows.length > 200 && <div className="small muted">…aur {p.rows.length - 200}</div>}
            </div>
            <div className="row">
              <button className="btn primary" disabled={busy || !!p.already_imported} onClick={commit}>{p.customers} customers import karein</button>
              <button className="btn ghost" onClick={() => setPreview(null)}>Cancel</button>
            </div>
          </section>
        )}

        {done && (
          <section className="imp-card" role="status">
            <div className="notice ok">✓ Import ho gaya: {done.customers_created} naye customers, {done.entries_created} entries.</div>
            <div className="row">
              <button className="btn" onClick={() => go({ name: "customers" })}>Customers dekhiye</button>
              <button className="btn ghost" onClick={() => undo(done.id)}>↶ Undo import</button>
            </div>
          </section>
        )}

        <section className="imp-card">
          <h2>📤 Apna data download karein</h2>
          <div className="small muted">Excel mein khulta hai, aur Munim mein wapas import bhi ho jaata hai.</div>
          <div className="row">
            <a className="btn" href="/api/export/customers.csv" download>Customers + balance (CSV)</a>
            <a className="btn" href="/api/export/entries.csv" download>Saari entries (CSV)</a>
          </div>
        </section>

        {history.length > 0 && (
          <section className="imp-card">
            <h2>Pichhle imports</h2>
            {history.map((h) => (
              <div key={h.id} className="imp-row">
                <span className="imp-name">{h.file_name}<span className="imp-sub">{h.source} · {dateOf(h.created_at)} · {h.customers_created} customers, {h.entries_created} entries</span></span>
                {h.undone_at ? <span className="imp-sub">hataya gaya</span> : <button className="btn ghost" onClick={() => undo(h.id)}>Undo</button>}
              </div>
            ))}
          </section>
        )}
      </main>
    </>
  );
}
