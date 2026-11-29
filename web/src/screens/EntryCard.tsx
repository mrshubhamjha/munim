import type { Entry } from "../api";
import { rupees, timeOf, dateOf } from "../format";

export function EntryCard({ e, showName = true, showDate = false }: { e: Entry; showName?: boolean; showDate?: boolean }) {
  const isCredit = e.type === "credit";
  return (
    <div className={`card entry-card ${e.deleted_at ? "deleted" : ""}`}>
      <div className="name">{showName ? e.customer_name : isCredit ? "Udhaar" : "Jama"}</div>
      <div className={`amt ${e.type}`}>{isCredit ? "+" : "−"}{rupees(e.amount_paise)}</div>
      <div className="meta">
        <span className={`pill ${e.type}`}>{isCredit ? "udhaar" : "jama"}</span>{" "}
        {showDate ? `${dateOf(e.created_at)}, ` : ""}{timeOf(e.created_at)}
        {e.note ? ` · ${e.note}` : ""}
        {e.deleted_at ? " · hataya gaya" : ""}
      </div>
      <div />
      {e.transcript && <div className="heard">heard{e.engine === "wispr" || e.engine === "wispr-app" ? " via Wispr Flow" : ""}: “{e.transcript}”</div>}
    </div>
  );
}
