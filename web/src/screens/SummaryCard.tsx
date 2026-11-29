import { rupees } from "../format";
import { go } from "../App";

export interface DaySummary {
  credit_paise: number; credit_count: number; payment_paise: number; payment_count: number; customers_today: number;
  total_paise: number; customers_with_due: number;
  top_due: { id: number; name: string; balance_paise: number }[];
}

/** Today's numbers: credit given, money back, total due, biggest dues. */
export function SummaryStats({ s }: { s: DaySummary }) {
  return (
    <>
      <div className="sum-grid">
        <div className="sum-cell"><div className="sum-label">Aaj udhaar gaya</div><div className="sum-val credit">{rupees(s.credit_paise)}</div><div className="sum-sub">{s.credit_count} entry</div></div>
        <div className="sum-cell"><div className="sum-label">Aaj wapas aaya</div><div className="sum-val payment">{rupees(s.payment_paise)}</div><div className="sum-sub">{s.payment_count} entry</div></div>
        <div className="sum-cell wide"><div className="sum-label">Kul baaki</div><div className="sum-val">{rupees(s.total_paise)}</div><div className="sum-sub">{s.customers_with_due} logon par</div></div>
      </div>
      {s.top_due.length > 0 && (
        <div className="sum-top">
          <div className="sum-label">Sabse zyada baaki</div>
          {s.top_due.map((c) => (
            <button key={c.id} className="sum-row" onClick={() => go({ name: "customer", id: c.id })}>
              <span>{c.name}</span><span>{rupees(c.balance_paise)}</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}
