import { rankCustomers, tokenize } from "./parser";
import { R, type Lang } from "./replies";
import type { Customer, EntryRow, Store } from "./store";

export interface ParsedSms {
  amount: number | null;
  payer: string | null;
  vpa: string | null;
  utr: string | null;
}

/** Pull amount, payer name, VPA and 12-digit UTR out of a bank's UPI credit SMS. */
export function parseSms(text: string): ParsedSms {
  const t = text.replace(/\s+/g, " ").trim();
  // Amount: the first Rs/INR/₹ figure that isn't the available balance.
  let amount: number | null = null;
  const amtRe = /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)/gi;
  for (let m; (m = amtRe.exec(t)); ) {
    const before = t.slice(Math.max(0, m.index - 14), m.index).toLowerCase();
    if (/(avl|available|bal|balance)\b[\s.:]*$/.test(before)) continue;
    amount = Number(m[1].replace(/,/g, ""));
    break;
  }
  const utr = (t.match(/(?:ref(?:erence)?\.?\s*(?:no\.?|number)?|utr|rrn)[\s.:#-]*(\d{12})\b/i) ?? t.match(/\b(\d{12})\b/))?.[1] ?? null;
  const vpa = t.match(/\b([\w.-]+@[a-z][\w]*)\b/i)?.[1] ?? null;

  let payer: string | null = null;
  const patterns = [
    /UPI\/\d{12}\/([^/]+?)\//i, // Info: UPI/<utr>/<NAME>/...
    /\bfrom\s+(?:VPA\s+)?([A-Za-z][A-Za-z .]*?)(?=\s*(?:\(|via\b|on\b|UPI\b|ref\b|-|\.|,|$))/i,
    /\bby\s+([A-Z][A-Z .]+?)(?=\s*(?:\(|via\b|on\b|UPI\b|ref\b|-|\.|,|$))/,
    /\bsent by\s+([A-Za-z][A-Za-z .]+?)(?=\s*(?:\(|via\b|on\b|\.|,|$))/i,
  ];
  for (const re of patterns) {
    const m = t.match(re);
    if (m && !/^(upi|a\/?c|vpa|your|the|a)$/i.test(m[1].trim()) && !m[1].includes("@")) {
      payer = m[1].trim().replace(/\s+/g, " ");
      break;
    }
  }
  if (!payer && vpa) payer = vpa.split("@")[0].replace(/[._-]+/g, " ").replace(/\d+/g, "").trim() || null;
  return { amount, payer, vpa, utr };
}

export interface PaymentMatch {
  customer: Customer;
  via: "alias" | "name" | "due";
  score: number;
}

export type SmsResult =
  | { status: "unreadable"; reply: string; sms: ParsedSms }
  | { status: "duplicate"; reply: string; sms: ParsedSms }
  | { status: "match"; reply: string; sms: ParsedSms; matches: PaymentMatch[] }
  | { status: "choose"; reply: string; sms: ParsedSms; matches: PaymentMatch[] };

export class Payments {
  constructor(private store: Store) {}

  private lang(): Lang {
    return this.store.shop().reply_language;
  }

  check(text: string): SmsResult {
    const l = this.lang();
    const sms = parseSms(text);
    if (!sms.amount) return { status: "unreadable", reply: R.smsUnreadable(l), sms };
    if (sms.utr && this.store.utrExists(sms.utr)) return { status: "duplicate", reply: R.duplicateUtr(l), sms };
    const matches = this.match(sms);
    if (matches.length === 1) return { status: "match", reply: R.smsMatch(l, matches[0].customer.name, sms.amount), sms, matches };
    return { status: "choose", reply: R.smsWho(l, sms.amount), sms, matches };
  }

  /** Alias first, then fuzzy name, then open dues. */
  match(sms: ParsedSms): PaymentMatch[] {
    const customers = this.store.customers();
    const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9@.]/g, "");
    const byAlias = customers.filter((c) =>
      c.aliases.some((a) => (sms.payer && norm(a) === norm(sms.payer)) || (sms.vpa && norm(a) === norm(sms.vpa))),
    );
    if (byAlias.length) return byAlias.map((c) => ({ customer: c, via: "alias", score: 1 }));

    if (sms.payer) {
      // Try the full name and each word ("SUNITA SHARMA" → "Sunita didi").
      const best = new Map<number, number>();
      const tries = [sms.payer, ...tokenize(sms.payer).filter((w) => w.length > 2)];
      for (const t of tries) {
        for (const r of rankCustomers(t, customers)) {
          best.set(r.customer.id, Math.max(best.get(r.customer.id) ?? 0, r.score));
        }
      }
      const ranked = customers
        .map((c) => ({ customer: c, via: "name" as const, score: best.get(c.id) ?? 0 }))
        .filter((m) => m.score >= 0.75)
        .sort((a, b) => b.score - a.score);
      const strong = ranked.filter((m) => m.score >= 0.9);
      if (strong.length === 1) return strong;
      if (ranked.length) return ranked.slice(0, 4);
    }

    // Open dues: exact balance first, then everyone who owes money.
    const due = customers.filter((c) => c.balance_paise > 0);
    const exact = due.filter((c) => sms.amount != null && c.balance_paise === Math.round(sms.amount * 100));
    const list = exact.length ? [...exact, ...due.filter((c) => !exact.includes(c))] : due;
    return list
      .sort((a, b) => (exact.includes(b) ? 1 : 0) - (exact.includes(a) ? 1 : 0) || b.balance_paise - a.balance_paise)
      .slice(0, 4)
      .map((c) => ({ customer: c, via: "due" as const, score: 0 }));
  }

  confirm(input: { customer_id: number; amount: number; payer?: string | null; vpa?: string | null; utr?: string | null }):
    | { ok: true; reply: string; entry: EntryRow; customer: Customer }
    | { ok: false; reply: string } {
    const l = this.lang();
    const c = this.store.customer(input.customer_id);
    if (!c || !(input.amount > 0)) return { ok: false, reply: R.smsUnreadable(l) };
    if (input.utr && this.store.utrExists(input.utr)) return { ok: false, reply: R.duplicateUtr(l) };
    const entry = this.store.addEntry({
      customer_id: c.id,
      type: "payment",
      amount_paise: Math.round(input.amount * 100),
      note: input.payer ? `UPI: ${input.payer}` : "UPI",
      source: "upi_sms",
      utr: input.utr ?? null,
    });
    if (input.payer && input.payer.toUpperCase() !== c.name.toUpperCase()) this.store.addAlias(c.id, "upi_payer", input.payer);
    if (input.vpa) this.store.addAlias(c.id, "vpa", input.vpa);
    const after = this.store.customer(c.id)!;
    return { ok: true, reply: R.payment(l, { name: after.name, amount: input.amount, balance: after.balance_paise / 100 }), entry, customer: after };
  }
}

export const SAMPLE_SMS = [
  {
    label: "Ramesh (R KUMAR) ₹120",
    text: "Rs.120.00 credited to your A/c XX4321 on 27-11-26 by UPI from R KUMAR (UPI Ref No 633412345678). -HDFC Bank",
  },
  {
    label: "Sunita, partial ₹500",
    text: "Dear Customer, A/c XX4321 credited with INR 500.00 on 27-Nov-26. Info: UPI/633498765432/SUNITA SHARMA/sunita.s@okicici. Avl Bal INR 12,450.00 -SBI",
  },
  {
    label: "Duplicate UTR (Imran ₹500)",
    text: "INR 500.00 received from IMRAN KHAN via UPI on 23-11-26. UPI Ref 633455551111. -ICICI Bank",
  },
];
