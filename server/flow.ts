import { z } from "zod";
import { parseCommand, parseAmount, parsePhone, matchCustomer, rankCustomers, pickAmount, tokenize, key, parseBill, looksLikeBill, type Intent, type BillItem } from "./parser";
import { R, reminderMessage, billMessage, payPageUrl, upiLink, waLink, type Lang } from "./replies";
import type { Customer, DaySummary, EntryRow, Store } from "./store";

/* ------------------------------------------------------------------------ *
 * A Draft is the command being worked on. When Munim has to ask a question,
 * the draft goes to the client with `pending` set, and comes back with the
 * answer (spoken text or a tapped option). The server holds no session state.
 * ------------------------------------------------------------------------ */

export const PendingSchema = z.enum(["amount_choice", "amount_value", "customer_choice", "who", "new_customer", "unusual", "confirm", "transcript", "phone", "bill"]);

export const BillSchema = z.object({
  items: z.array(z.object({ name: z.string(), qty_text: z.string().nullable(), qty: z.number().nullable(), unit: z.string().nullable(), amount: z.number() })).max(50),
  total: z.number(),
  stated_total: z.number().nullable().optional(),
  upi_link: z.string(),
  wa_link: z.string(),
  message: z.string(),
  /** Razorpay payment link for this bill (when Razorpay keys are set). */
  pay_link_id: z.string().nullable().optional(),
  pay_url: z.string().nullable().optional(),
  /** False when Razorpay couldn't make a link: payment won't be detected, the shop taps "Paise mil gaye". */
  auto_check: z.boolean().optional(),
});
export type Bill = z.infer<typeof BillSchema>;
export type Pending = z.infer<typeof PendingSchema>;

export const DraftSchema = z.object({
  intent: z.enum(["add_credit", "record_payment", "ask_balance", "send_reminder", "set_phone", "make_bill"]),
  transcript: z.string(),
  voice_command_id: z.number().nullable(),
  customer_id: z.number().nullable(),
  customer_name: z.string().nullable(),
  customer_tag: z.string().nullable(),
  amount: z.number().nullable(),
  amount_options: z.array(z.number()),
  customer_options: z.array(z.number()),
  note: z.string().nullable(),
  confirmed: z.boolean(),
  unusual_ok: z.boolean(),
  pending: PendingSchema.nullable(),
  bill: BillSchema.nullable().optional(),
});
export type Draft = z.infer<typeof DraftSchema>;

export interface Option {
  label: string;
  value: string;
  sub?: string;
}

export type Step =
  | { type: "saved"; reply: string; entry: EntryRow; customer: Customer; created_customer: boolean }
  | { type: "answer"; reply: string; customer?: Customer; total_paise?: number; people?: number }
  | { type: "reminder"; reply: string; customer: Customer; wa_link: string; upi_link: string; message: string; from_bill?: boolean }
  | { type: "bulk_reminder"; reply: string; items: BulkItem[]; missing: { id: number; name: string; balance_paise: number }[]; min_amount: number | null }
  | { type: "summary"; reply: string; summary: DaySummary }
  | { type: "bill"; reply: string; bill: Bill; customer_name: string | null; options: Option[]; draft: Draft }
  | { type: "undone"; reply: string; entry: EntryRow }
  | { type: "corrected"; reply: string; entry: EntryRow }
  | { type: "question"; reply: string; options: Option[]; draft: Draft; big?: boolean }
  | { type: "noise"; reply: string }
  | { type: "unknown"; reply: string; transcript: string }
  | { type: "info"; reply: string };

export interface BulkItem { customer_id: number; name: string; balance_paise: number; wa_link: string; message: string }

export interface CommandInput {
  /** This server's public address ("https://munim…"), for pay-page links in messages. */
  origin?: string | null;
  /** Client's local midnight as an ISO timestamp, for "today" in the summary. */
  day_start?: string | null;
  text: string;
  engine?: string;
  latency_ms?: number | null;
  /** Speech engine confidence 0–1, if it reports one. */
  stt_confidence?: number | null;
  /** Set when answering a question. */
  draft?: Draft | null;
  /** A tapped option's value, when answering by tap. */
  choice?: string | null;
  /** False when the LLM rate limit is reached. Defaults to true. */
  allow_llm?: boolean;
}

/** Optional LLM fallback: same intent schema, used only when rules are unsure. */
/** Ask each AI in turn; the next one only if the one before gave no answer (error, limit, too slow). */
export function chainParsers(parsers: LlmParse[]): LlmParse {
  return async (text, customers) => {
    for (const p of parsers) {
      const r = await p(text, customers).catch(() => null);
      if (r) return r;
    }
    return null;
  };
}

export type LlmParse = (text: string, customers: Customer[]) => Promise<(Intent & { bill?: { items: BillItem[]; stated_total: number | null } | null; phone?: string | null }) | null>;

const UNUSUAL_MAX = 10_000;
const UNUSUAL_FACTOR = 5;
const LOW_STT_CONFIDENCE = 0.5;

export class Flow {
  /** Public address for pay-page links (set from each request; PUBLIC_URL wins). */
  private origin: string | null = (process.env.PUBLIC_URL || "").trim() || null;

  /** aiFirst: the AI reads every sentence first and the rules are the fallback (else rules first, AI only when unsure). */
  /** How long to wait for the AI when the rules have already understood the sentence. */
  static AI_WAIT_WHEN_SURE_MS = 2000;

  constructor(private store: Store, private llm: LlmParse | null = null, private aiFirst = !!(llm as { aiFirst?: boolean } | null)?.aiFirst) {}

  /** Makes /p/<code> short links for pay pages (set by the server). */
  private shorten: ((upi: string) => string) | null = null;
  setShortener(fn: ((upi: string) => string) | null): void {
    this.shorten = fn;
  }

  setOrigin(origin: string | null | undefined): void {
    if (!process.env.PUBLIC_URL && origin) this.origin = origin;
  }

  private lang(): Lang {
    return this.store.shop().reply_language;
  }

  async handle(input: CommandInput): Promise<Step> {
    this.setOrigin(input.origin);
    const text = (input.text ?? "").trim();
    if (input.draft && input.draft.pending) {
      const draft = DraftSchema.parse(input.draft);
      if (input.choice != null) return this.answerChoice(draft, String(input.choice));
      if (text) {
        const answered = await this.answerText(draft, text, input);
        if (answered) return answered;
      } else {
        return this.noise();
      }
    }
    return this.command(text, input);
  }

  /* ---------------------------- new command ---------------------------- */

  private async command(text: string, input: CommandInput): Promise<Step> {
    const l = this.lang();
    if (!text) {
      this.log(text, input, "noise", 0);
      return this.noise();
    }
    const customers = this.store.customers();
    const names = customers.flatMap((c) => [c.name, ...c.aliases]);
    const rules = parseCommand(text, names);
    let parsed = rules;
    let aiBill: { items: BillItem[]; stated_total: number | null } | null = null;

    if (this.llm && this.aiFirst && input.allow_llm !== false) {
      // AI first: Gemini reads the sentence; the rules are the fallback.
      try {
        // The rules are already sure: don't keep the shop waiting if the AI is slow today.
        const rulesSure = rules.intent !== "unknown" && rules.confidence >= 0.8;
        const aiCall = this.llm(text, customers);
        const ai = rulesSure
          ? await Promise.race([aiCall, new Promise<null>((r) => setTimeout(() => r(null), Flow.AI_WAIT_WHEN_SURE_MS))])
          : await aiCall;
        if (rulesSure && ai === null) aiCall.catch(() => undefined);
        if (ai?.bill && ai.bill.items.length) {
          aiBill = ai.bill;
          parsed = { ...rules, customer_name: ai.customer_name ?? rules.customer_name };
        } else if (ai && ai.intent === "correction" && rules.intent !== "correction" && (ai.customer_name || rules.customer_name) && rules.confidence >= 0.8) {
          // "Ramesh ne 120 liya, nahi 130" is a new entry of 130, not a fix to an older one.
          parsed = rules;
        } else if (ai && ai.intent !== "unknown" && ai.confidence >= 0.5) {
          parsed = { ...ai };
          // Two amounts said ("Ramesh ne 120 liya aur Sunita ne 200 diye"): ask, never drop one silently.
          if (rules.amount_alternatives.length > 1 && (ai.amount == null || rules.amount_alternatives.includes(ai.amount))) {
            parsed.amount_alternatives = [...rules.amount_alternatives];
            if (ai.amount == null) parsed.amount = rules.amount;
          }
          // Two readings of the amount disagree: ask instead of guessing.
          if (ai.amount != null && rules.amount != null && Math.abs(ai.amount - rules.amount) > 0.001 && rules.intent === ai.intent && rules.confidence >= 0.8) {
            parsed.amount_alternatives = [ai.amount, rules.amount];
          }
          if ((ai.intent === "set_phone" || ai.intent === "add_customer") && ai.phone) parsed.note = ai.phone.replace(/\D/g, "").slice(-10);
          else if (ai.intent === "add_customer") parsed.note = rules.intent === "add_customer" ? rules.note : null;
        }
      } catch (e) {
        console.warn("AI parse failed, using rules:", (e as Error).message);
      }
    } else if (this.llm && input.allow_llm !== false && (rules.intent === "unknown" || rules.confidence < 0.8)) {
      try {
        const better = await this.llm(text, customers);
        if (better && better.intent !== "unknown" && better.confidence >= rules.confidence) parsed = better;
      } catch (e) {
        console.warn("LLM parse failed, using rules:", (e as Error).message);
      }
    }

    if (aiBill) {
      const id = this.log(text, input, "make_bill", 0.9);
      return this.makeBill(text, parsed.customer_name, aiBill.items, id, aiBill.stated_total);
    }

    // A spoken bill: "Ramesh ko adha kilo kanda 30 rupya, ek kilo tamatar 50 rupya, bill bana dijiye".
    const bill = parseBill(text, [...names, ...(parsed.customer_name ? [parsed.customer_name] : [])]);
    if (looksLikeBill(bill)) {
      const id = this.log(text, input, "make_bill", 0.9);
      return this.makeBill(text, parsed.customer_name, bill.items, id, bill.stated_total);
    }

    const words = tokenize(text).length;
    const vcId = this.log(text, input, parsed.intent, parsed.confidence);

    const shortOk = ["undo", "confirm_yes", "confirm_no"].includes(parsed.intent);
    if (words < 2 && !shortOk) return this.noise();
    if (parsed.intent === "unknown") return { type: "unknown", reply: R.unknown(l), transcript: text };
    if (parsed.intent === "confirm_yes" || parsed.intent === "confirm_no") {
      // A stray yes/no with nothing pending.
      return { type: "info", reply: R.unknown(l) };
    }

    switch (parsed.intent) {
      case "ask_total": {
        const t = this.store.totals();
        let reply = R.total(l, t.total_paise / 100, t.customers_with_due);
        // "Kis kis ka baaki hai?": name the people, biggest first.
        if (parsed.note === "list" || /\b(kis kis|kaun kaun|kin kin|who owes|kon kon)\b/i.test(text)) {
          const top = this.store.customers().filter((c) => c.balance_paise > 0).sort((a, b) => b.balance_paise - a.balance_paise).slice(0, 5);
          if (top.length) reply += " " + R.whoOwes(l, top.map((c) => ({ name: c.name, balance: c.balance_paise / 100 })));
        }
        return { type: "answer", reply, total_paise: t.total_paise, people: t.customers_with_due };
      }
      case "remind_all":
        return this.remindAll(parsed.amount);
      case "add_customer":
        return this.addNewCustomer(parsed.customer_name, parsed.note);
      case "ask_summary":
        return this.summary(input.day_start ?? null, parsed.note === "yesterday" || /\b(kal|kaal|yesterday)\b/i.test(text));
      case "undo":
        return this.undoLast();
      case "correction":
        return this.correctLast(parsed.amount!);
    }

    const draft: Draft = {
      intent: parsed.intent as Draft["intent"],
      transcript: text,
      voice_command_id: vcId,
      customer_id: null,
      customer_name: parsed.customer_name,
      customer_tag: parsed.customer_tag,
      amount: parsed.amount,
      amount_options: parsed.amount_alternatives.length > 1 ? parsed.amount_alternatives : [],
      customer_options: [],
      note: parsed.note,
      confirmed: parsed.confidence >= 0.8,
      unusual_ok: false,
      pending: null,
    };

    // Low speech-engine confidence: show what was heard before acting on a ledger entry.
    const isLedger = draft.intent === "add_credit" || draft.intent === "record_payment";
    if (isLedger && input.stt_confidence != null && input.stt_confidence > 0 && input.stt_confidence < LOW_STT_CONFIDENCE) {
      return this.ask(draft, "transcript", R.askTranscript(l, text), [
        { label: R.options.yes(l), value: "yes" },
        { label: R.options.no(l), value: "no" },
      ]);
    }
    return this.advance(draft);
  }

  /* ----------------------- move a draft forward ----------------------- */

  advance(draft: Draft): Step {
    const l = this.lang();
    draft.pending = null;
    const customers = this.store.customers();

    // 1. Customer
    let customer = draft.customer_id ? customers.find((c) => c.id === draft.customer_id) : undefined;
    if (!customer) {
      if (!draft.customer_name) return this.ask(draft, "who", R.askWho(l), []);
      const d = matchCustomer(draft.customer_name, customers, draft.customer_tag);
      if (d.kind === "match") {
        customer = d.match.customer;
        draft.customer_id = customer.id;
      } else if (d.kind === "ask") {
        draft.customer_options = d.options.map((o) => o.customer.id);
        const opts: Option[] = d.options.map((o) => ({
          label: o.customer.name,
          value: String(o.customer.id),
          sub: [o.customer.tag, `₹${(o.customer.balance_paise / 100).toLocaleString("en-IN")} baaki`].filter(Boolean).join(" · "),
        }));
        if (draft.intent === "add_credit" || draft.intent === "record_payment") opts.push({ label: R.options.newCustomer(l), value: "new", sub: draft.customer_name });
        return this.ask(draft, "customer_choice", R.askCustomerChoice(l, d.options.map((o) => o.customer.name)), opts, true);
      } else {
        if (draft.intent === "ask_balance" || draft.intent === "send_reminder" || draft.intent === "set_phone") {
          return { type: "info", reply: R.notFound(l, draft.customer_name) };
        }
        return this.ask(draft, "new_customer", R.askNewCustomer(l, draft.customer_name), [
          { label: R.options.skip(l), value: "skip" },
          { label: R.options.no(l), value: "no" },
        ]);
      }
    }

    if (draft.intent === "ask_balance") {
      return { type: "answer", reply: R.balance(l, customer.name, customer.balance_paise / 100), customer };
    }
    if (draft.intent === "send_reminder") return this.reminder(customer, draft);
    if (draft.intent === "set_phone") return this.phone(customer, draft);

    // 2. Amount
    if (draft.amount == null) return this.ask(draft, "amount_value", R.askHowMuch(l), []);
    if (draft.amount_options.length > 1) {
      const opts = [...draft.amount_options].sort((a, b) => a - b);
      return this.ask(
        draft,
        "amount_choice",
        R.askAmountChoice(l, opts),
        opts.map((n) => ({ label: `₹${n.toLocaleString("en-IN")}`, value: String(n) })),
        true,
      );
    }

    // 2b. A mobile number or a crore-plus figure is never an udhaar amount: ask again.
    if (looksLikePhoneOrHuge(draft.amount)) {
      draft.amount = null;
      draft.amount_options = [];
      return this.ask(draft, "amount_value", R.notAnAmount(l), []);
    }

    // 3. Unusual amount
    if (!draft.unusual_ok && this.isUnusual(customer, draft.amount)) {
      return this.ask(draft, "unusual", R.askUnusual(l, draft.amount), [
        { label: R.options.yes(l), value: "yes" },
        { label: R.options.no(l), value: "no" },
      ], true);
    }

    // 4. Unsure about the whole thing: confirm before saving
    const type = draft.intent === "add_credit" ? "credit" : "payment";
    if (!draft.confirmed) {
      return this.ask(draft, "confirm", R.askConfirm(l, type, customer.name, draft.amount), [
        { label: R.options.yes(l), value: "yes" },
        { label: R.options.no(l), value: "no" },
      ], true);
    }

    // 5. Save
    return this.save(draft, customer, false);
  }

  private save(draft: Draft, customer: Customer, created: boolean): Step {
    const l = this.lang();
    const type = draft.intent === "add_credit" ? "credit" : "payment";
    const entry = this.store.addEntry({
      customer_id: customer.id,
      type,
      amount_paise: Math.round(draft.amount! * 100),
      note: draft.note,
      source: "voice",
      voice_command_id: draft.voice_command_id,
    });
    const after = this.store.customer(customer.id)!;
    const bal = after.balance_paise / 100;
    const reply = type === "credit" ? R.credit(l, { name: after.name, amount: draft.amount!, balance: bal }) : R.payment(l, { name: after.name, amount: draft.amount!, balance: bal });
    return { type: "saved", reply, entry, customer: after, created_customer: created };
  }

  private isUnusual(c: Customer, amount: number): boolean {
    if (amount > UNUSUAL_MAX) return true;
    const avg = c.avg_entry_paise / 100;
    return c.entry_count >= 2 && avg > 0 && amount > UNUSUAL_FACTOR * avg;
  }

  private reminder(customer: Customer, draft?: Draft): Step {
    const l = this.lang();
    if (customer.balance_paise <= 0) return { type: "info", reply: R.noReminderNeeded(l, customer.name) };
    if (!customer.phone) {
      const d: Draft = draft ?? this.blankDraft("send_reminder");
      d.customer_id = customer.id;
      d.customer_name = customer.name;
      return this.ask(d, "phone", R.noPhone(l, customer.name), [{ label: R.options.skip(l).split(" ")[0], value: "skip" }]);
    }
    const r = this.buildReminder(customer);
    this.store.addReminder({ customer_id: customer.id, amount_paise: customer.balance_paise, message: r.message, wa_link: r.wa_link, upi_link: r.upi_link });
    return { type: "reminder", reply: R.reminder(l, customer.name), customer, ...r };
  }

  /** Build a bill from spoken items, with a UPI link (QR) for the exact total. */
  private makeBill(text: string, spokenName: string | null, items: BillItem[], vcId: number | null, statedTotal: number | null = null): Step {
    const customers = this.store.customers();
    let customer: Customer | undefined;
    if (spokenName) {
      const d = matchCustomer(spokenName, customers, null);
      if (d.kind === "match") customer = d.match.customer;
    }
    const shop = this.store.shop();
    const total = Math.round(items.reduce((s, i) => s + i.amount, 0) * 100) / 100;
    const name = customer?.name ?? spokenName ?? null;
    const upi = shop.upi_id ? upiLink(shop.upi_id, shop.name, total, customer?.id ?? 0) : "";
    const message = billMessage(customer?.language ?? shop.reply_language, name, shop.name, items, total, upi ? payPageUrl(this.origin, upi, this.shorten) : "");
    const draft = this.blankDraft("make_bill");
    draft.transcript = text;
    draft.voice_command_id = vcId;
    draft.customer_id = customer?.id ?? null;
    draft.customer_name = name;
    draft.amount = total;
    draft.note = items.map((i) => `${i.qty_text ? `${i.qty_text} ` : ""}${i.name}`).join(", ").slice(0, 120);
    draft.bill = { items, total, stated_total: statedTotal, upi_link: upi, wa_link: customer?.phone ? waLink(customer.phone, message) : "", message };
    return this.billStep(draft);
  }

  private billStep(draft: Draft): Step {
    const l = this.lang();
    const bill = draft.bill!;
    const canCredit = draft.customer_id != null;
    draft.pending = "bill";
    const options: Option[] = [
      ...(canCredit ? [{ label: l === "en" ? "Add to credit" : l === "mr" ? "Udhaar liha" : "Udhaar mein likho", value: "credit" }] : []),
      { label: l === "en" ? "Paid" : l === "mr" ? "Paise milale" : "Paise mil gaye", value: "paid" },
    ];
    let reply = R.bill(l, draft.customer_name, bill.items, bill.total, canCredit);
    if (bill.stated_total != null && Math.abs(bill.stated_total - bill.total) >= 0.01) reply = `${R.billTotalDiffers(l, bill.stated_total, bill.total)} ${reply}`;
    return { type: "bill", reply, bill, customer_name: draft.customer_name, options, draft };
  }

  /** "WhatsApp bill" / "bill bhejo": open WhatsApp with the bill (and its pay link) for this customer. */
  private billWhatsapp(draft: Draft): Step {
    const l = this.lang();
    const bill = draft.bill;
    const c = draft.customer_id ? this.store.customer(draft.customer_id) : undefined;
    if (!bill || !c) return { type: "info", reply: l === "en" ? "Whose bill is it? Make the bill with the customer's name, then send it." : "Bill kiske naam par hai? Naam ke saath bill banaiye, phir bhejiye." };
    if (!c.phone || !bill.wa_link) return { type: "info", reply: l === "en" ? `${c.name} has no number yet. Say "${c.name} ka number 98…", then send the bill.` : `${c.name} ka number nahi hai. "${c.name} ka number 98… hai" boliye, phir bill bhejiye.` };
    return { type: "reminder", reply: l === "en" ? `Sending the bill to ${c.name} on WhatsApp.` : `${c.name} ko bill WhatsApp par bhej rahe hain.`, customer: c, wa_link: bill.wa_link, upi_link: bill.upi_link, message: bill.message, from_bill: true };
  }

  /** "Paise mil gaye": the bill was paid at the counter, so it's a sale (not udhaar). */
  private billPaidCash(draft: Draft): Step {
    const bill = draft.bill;
    if (bill && !bill.pay_link_id) this.store.addSale({ amount_paise: Math.round(bill.total * 100), method: "cash", items: bill.items, customer_id: draft.customer_id, source: "bill" });
    else if (bill) this.store.addSale({ amount_paise: Math.round(bill.total * 100), method: "cash", items: bill.items, customer_id: draft.customer_id, source: "bill", ref: bill.pay_link_id });
    return { type: "info", reply: R.billPaid(this.lang(), bill?.total ?? 0) };
  }

  private billCredit(draft: Draft): Step {
    const l = this.lang();
    if (!draft.customer_id || !draft.bill) return { type: "info", reply: R.askWho(l) };
    const entry = this.store.addEntry({ customer_id: draft.customer_id, type: "credit", amount_paise: Math.round(draft.bill.total * 100), note: draft.note, source: "voice", voice_command_id: draft.voice_command_id });
    const after = this.store.customer(draft.customer_id)!;
    return { type: "saved", reply: R.credit(l, { name: after.name, amount: draft.bill.total, balance: after.balance_paise / 100 }), entry, customer: after, created_customer: false };
  }

  /** "Ramesh ka number badlo / 98… hai / kya hai?" */
  private phone(customer: Customer, draft: Draft): Step {
    const l = this.lang();
    const said = draft.note && /^[6-9]\d{9}$/.test(draft.note) ? draft.note : parsePhone(draft.transcript);
    if (said) {
      this.store.setPhone(customer.id, said);
      return { type: "answer", reply: R.phoneSetTo(l, customer.name, said), customer: this.store.customer(customer.id)! };
    }
    const keys = tokenize(draft.transcript).map(key);
    const asking = ["kya", "kaunsa", "konsa", "kaun", "batao", "bata", "bataiye", "kiti", "what", "kay", "sanga"].map(key).some((k) => keys.includes(k));
    const changing = ["change", "badlo", "badal", "badalna", "badliye", "update", "naya", "navin", "new", "save", "add", "jodo", "likho", "daalo", "dalo", "set"].map(key).some((k) => keys.includes(k));
    if (asking && !changing) {
      if (customer.phone) return { type: "answer", reply: R.phoneIs(l, customer.name, customer.phone), customer };
      draft.customer_id = customer.id;
      draft.customer_name = customer.name;
      return this.ask(draft, "phone", R.phoneNoneYet(l, customer.name), [{ label: R.options.skip(l).split(" ")[0], value: "skip" }]);
    }
    draft.customer_id = customer.id;
    draft.customer_name = customer.name;
    return this.ask(draft, "phone", R.askNewPhone(l, customer.name), [{ label: R.options.no(l), value: "skip" }]);
  }

  buildReminder(customer: Customer): { message: string; wa_link: string; upi_link: string } {
    const shop = this.store.shop();
    const amount = customer.balance_paise / 100;
    const upi = shop.upi_id ? upiLink(shop.upi_id, shop.name, amount, customer.id) : "";
    const message = reminderMessage(customer.language, customer.name, shop.name, amount, upi ? payPageUrl(this.origin, upi, this.shorten) : "");
    return { message, upi_link: upi, wa_link: customer.phone ? waLink(customer.phone, message) : "" };
  }

  /** Reminders for everyone who owes (optionally more than `min` rupees). One WhatsApp tap each. */
  remindAll(min: number | null): Step {
    const l = this.lang();
    const due = this.store.customers()
      .filter((c) => c.balance_paise > 0 && (min == null || c.balance_paise > min * 100))
      .sort((a, b) => b.balance_paise - a.balance_paise);
    if (due.length === 0) return { type: "info", reply: R.nobodyToRemind(l, min) };
    const items: BulkItem[] = [];
    const missing: { id: number; name: string; balance_paise: number }[] = [];
    for (const c of due) {
      if (!c.phone) { missing.push({ id: c.id, name: c.name, balance_paise: c.balance_paise }); continue; }
      const r = this.buildReminder(c);
      this.store.addReminder({ customer_id: c.id, amount_paise: c.balance_paise, message: r.message, wa_link: r.wa_link, upi_link: r.upi_link });
      items.push({ customer_id: c.id, name: c.name, balance_paise: c.balance_paise, wa_link: r.wa_link, message: r.message });
    }
    const total = items.reduce((s, i) => s + i.balance_paise, 0) / 100;
    return { type: "bulk_reminder", reply: R.bulkReminder(l, items.length, total, missing.map((m) => m.name)), items, missing, min_amount: min };
  }

  /** Closing-time summary of today's entries. */
  summary(dayStart: string | null, yesterday = false): Step {
    const start = toSqlTime(dayStart);
    const s = yesterday
      ? this.store.daySummary(toSqlTime(new Date(Date.parse(start.replace(" ", "T") + "Z") - 86_400_000).toISOString()), start)
      : this.store.daySummary(start);
    const top = s.top_due[0];
    const reply = R.summary(this.lang(), {
      credit: s.credit_paise / 100, creditCount: s.credit_count,
      payment: s.payment_paise / 100, paymentCount: s.payment_count,
      total: s.total_paise / 100, people: s.customers_with_due,
      top: top ? { name: top.name, balance: top.balance_paise / 100 } : null,
    }, yesterday);
    return { type: "summary", reply, summary: s };
  }

  /** "Mohan naya customer hai 98…": add Mohan (with the number, if said). */
  private addNewCustomer(name: string | null, phoneSaid: string | null): Step {
    const l = this.lang();
    if (!name) return { type: "info", reply: R.askNewName(l) };
    const phone = phoneSaid ? phoneSaid.replace(/\D/g, "").slice(-10) : null;
    const same = this.store.customers().find((c) => key(c.name) === key(name));
    if (same) {
      if (phone && !same.phone) {
        this.store.setPhone(same.id, phone);
        return { type: "answer", reply: R.phoneSetTo(l, same.name, phone), customer: this.store.customer(same.id)! };
      }
      return { type: "answer", reply: R.customerExists(l, same.name), customer: same };
    }
    const c = this.store.addCustomer({ name, tag: null, phone });
    return { type: "answer", reply: R.customerAdded(l, c.name, phone), customer: c };
  }

  sendReminder(customerId: number): Step {
    const c = this.store.customer(customerId);
    if (!c) return { type: "info", reply: R.notFound(this.lang(), String(customerId)) };
    return this.reminder(c);
  }

  /* ------------------------------ answers ------------------------------ */

  private answerChoice(draft: Draft, choice: string): Step {
    const l = this.lang();
    switch (draft.pending) {
      case "amount_choice": {
        const n = Number(choice);
        if (!draft.amount_options.includes(n)) return this.repeat(draft);
        draft.amount = n;
        draft.amount_options = [];
        draft.confirmed = true;
        return this.advance(draft);
      }
      case "customer_choice": {
        if (choice === "new") return this.createAndContinue(draft, null);
        const id = Number(choice);
        if (!draft.customer_options.includes(id)) return this.repeat(draft);
        draft.customer_id = id;
        draft.confirmed = true;
        return this.advance(draft);
      }
      case "new_customer":
        if (choice === "skip" || choice === "yes") return this.createAndContinue(draft, null);
        return this.cancel();
      case "unusual":
        if (choice === "yes") { draft.unusual_ok = true; draft.confirmed = true; return this.advance(draft); }
        return this.cancel();
      case "confirm":
      case "transcript":
        if (choice === "yes") { draft.confirmed = true; return this.advance(draft); }
        return this.cancel();
      case "phone":
        return { type: "info", reply: R.cancelled(l) };
      case "bill":
        if (choice === "credit") return this.billCredit(draft);
        if (choice === "paid") return this.billPaidCash(draft);
        return this.repeat(draft);
      default:
        return this.repeat(draft);
    }
  }

  /** Spoken answer. Returns null if the text looks like a new command instead. */
  private async answerText(draft: Draft, text: string, input: CommandInput): Promise<Step | null> {
    const keys = tokenize(text).map(key);
    const yes = ["haan", "ha", "han", "haa", "ho", "hoy", "theek", "thik", "barobar", "yes", "ok", "okay", "sahi", "pakka", "bilkul", "chalega", "haanji"].map(key);
    const no = ["nahi", "nahin", "nai", "na", "nako", "no", "mat", "cancel", "galat", "rehne"].map(key);
    const skip = ["skip", "chhodo", "chodo", "nahi", "bina", "no", "nako"].map(key);
    const isYes = keys.some((k) => yes.includes(k)) && !keys.some((k) => no.includes(k));
    const isNo = keys.some((k) => no.includes(k)) && !isYes;

    // If this is clearly a fresh, complete command, treat it as one.
    const fresh = parseCommand(text, this.store.customers().flatMap((c) => [c.name, ...c.aliases]));
    const looksNew = fresh.confidence >= 0.8 && fresh.customer_name && ["add_credit", "record_payment", "ask_balance", "ask_total", "send_reminder"].includes(fresh.intent);

    this.log(text, input, `answer:${draft.pending}`, 1);

    switch (draft.pending) {
      case "amount_choice": {
        const r = pickAmount(tokenize(text));
        const said = r.amount;
        if (said != null && draft.amount_options.includes(said)) return this.answerChoice(draft, String(said));
        if (isNo && said == null) return this.cancel();
        if (looksNew) return null;
        return this.repeat(draft);
      }
      case "amount_value": {
        const n = parseAmount(text);
        if (n != null) {
          const r = pickAmount(tokenize(text));
          draft.amount = n;
          draft.amount_options = r.alternatives.length > 1 ? r.alternatives : [];
          draft.confirmed = true;
          return this.advance(draft);
        }
        if (isNo) return this.cancel();
        return this.repeat(draft);
      }
      case "customer_choice": {
        const opts = this.store.customers().filter((c) => draft.customer_options.includes(c.id));
        const ranked = rankCustomers(text, opts);
        // Look at each word too: "Rakesh wala" / "haan Rakesh"
        let best = ranked[0];
        for (const w of tokenize(text)) {
          const r = rankCustomers(w, opts)[0];
          if (r && (!best || r.score > best.score)) best = r;
        }
        if (best && best.score >= 0.9) return this.answerChoice(draft, String(best.customer.id));
        if (keys.includes(key("naya")) || keys.includes(key("new")) || keys.includes(key("navin"))) return this.createAndContinue(draft, null);
        if (isNo) return this.cancel();
        if (looksNew) return null;
        return this.repeat(draft);
      }
      case "who": {
        if (isNo) return this.cancel();
        const p = parseCommand(text, this.store.customers().map((c) => c.name));
        const name = p.customer_name ?? cap(tokenize(text).filter((t) => !/^\d/.test(t))[0] ?? "");
        if (!name) return this.repeat(draft);
        draft.customer_name = name;
        if (draft.amount == null && p.amount != null) draft.amount = p.amount;
        draft.confirmed = true;
        return this.advance(draft);
      }
      case "new_customer": {
        const phone = parsePhone(text);
        if (phone) return this.createAndContinue(draft, phone);
        if (keys.some((k) => skip.includes(k) || yes.includes(k))) return this.createAndContinue(draft, null);
        if (looksNew) return null;
        return this.repeat(draft);
      }
      case "unusual":
      case "confirm":
      case "transcript": {
        // "Nahi, 500" corrects the amount.
        const r = pickAmount(tokenize(text));
        if (r.amount != null && (isNo || draft.pending !== "transcript") && r.amount !== draft.amount) {
          draft.amount = r.amount;
          draft.amount_options = r.alternatives.length > 1 ? r.alternatives : [];
          draft.confirmed = true;
          draft.unusual_ok = draft.pending === "unusual" ? false : draft.unusual_ok;
          return this.advance(draft);
        }
        if (isYes) return this.answerChoice(draft, "yes");
        if (isNo) return this.cancel();
        if (looksNew) return null;
        return this.repeat(draft);
      }
      case "bill": {
        const wa = ["whatsapp", "watsapp", "whatsap", "watsap", "vatsap", "bhejo", "bhej", "bhejiye", "bhejdo", "send", "share", "message"].map(key);
        if (keys.some((k) => wa.includes(k))) return this.billWhatsapp(draft);
        const credit = ["udhaar", "udhar", "likh", "likho", "likhdo", "credit", "khata", "khate", "baad"].map(key);
        const paid = ["paid", "mil", "mile", "mila", "jama", "cash", "scan", "diye", "de", "done", "milale"].map(key);
        if (keys.some((k) => credit.includes(k))) return this.billCredit(draft);
        if (keys.some((k) => paid.includes(k)) || isYes) return this.billPaidCash(draft);
        if (isNo) return this.cancel();
        if (looksNew) return null;
        return this.repeat(draft);
      }
      case "phone": {
        const phone = parsePhone(text);
        if (phone && draft.customer_id) {
          this.store.setPhone(draft.customer_id, phone);
          const c = this.store.customer(draft.customer_id)!;
          if (draft.intent === "set_phone") return { type: "answer", reply: R.phoneSetTo(this.lang(), c.name, phone), customer: c };
          const step = this.reminder(c);
          return { ...step, reply: `${R.phoneSaved(this.lang())} ${step.reply}` } as Step;
        }
        if (keys.some((k) => skip.includes(k))) return this.cancel();
        if (looksNew) return null;
        return this.repeat(draft);
      }
    }
    return null;
  }

  private createAndContinue(draft: Draft, phone: string | null): Step {
    const c = this.store.addCustomer({ name: draft.customer_name || "Customer", tag: draft.customer_tag, phone });
    draft.customer_id = c.id;
    draft.confirmed = true;
    const step = this.advance(draft);
    if (step.type === "saved") step.created_customer = true;
    return step;
  }

  /** Add a phone number to a customer (tap from the "no number" prompt). */
  setPhone(customerId: number, phone: string): { ok: boolean; type: "info"; reply: string } {
    const p = parsePhone(phone);
    if (!p) return { ok: false, type: "info", reply: this.lang() === "en" ? "That is not a valid 10-digit mobile number." : "Yeh 10 ank ka sahi mobile number nahi hai." };
    this.store.setPhone(customerId, p);
    return { ok: true, type: "info", reply: R.phoneSaved(this.lang()) };
  }

  /* ------------------------- undo / correction ------------------------- */

  undoLast(): Step {
    const last = this.store.lastUserEntry();
    if (!last) return { type: "info", reply: R.nothingToUndo(this.lang()) };
    return this.undo(last.id);
  }

  undo(entryId: number): Step {
    const e = this.store.entry(entryId);
    if (!e || e.deleted_at) return { type: "info", reply: R.nothingToUndo(this.lang()) };
    this.store.softDelete(entryId);
    return { type: "undone", reply: R.undone(this.lang()), entry: this.store.entry(entryId)! };
  }

  private correctLast(amount: number): Step {
    const last = this.store.lastUserEntry();
    if (!last) return { type: "info", reply: R.nothingToUndo(this.lang()) };
    this.store.setAmount(last.id, Math.round(amount * 100));
    return { type: "corrected", reply: R.corrected(this.lang(), amount), entry: this.store.entry(last.id)! };
  }

  /* ------------------------------ helpers ------------------------------ */

  private ask(draft: Draft, pending: Pending, reply: string, options: Option[], big = false): Step {
    draft.pending = pending;
    return { type: "question", reply, options, draft, big };
  }

  private repeat(draft: Draft): Step {
    const pending = draft.pending;
    const step = this.advanceFrom(draft, pending);
    if (step.type === "question") step.reply = `${R.didNotGet(this.lang())} ${step.reply}`;
    return step;
  }

  /** Re-ask the same question. */
  private advanceFrom(draft: Draft, pending: Pending | null): Step {
    if (pending === "bill" && draft.bill) return this.billStep(draft);
    if (pending === "phone" && draft.customer_id) {
      const c = this.store.customer(draft.customer_id)!;
      if (draft.intent === "set_phone") return this.ask(draft, "phone", R.askNewPhone(this.lang(), c.name), [{ label: R.options.no(this.lang()), value: "skip" }]);
      return this.reminder(c, draft);
    }
    if (pending === "transcript") {
      const l = this.lang();
      return this.ask(draft, "transcript", R.askTranscript(l, draft.transcript), [
        { label: R.options.yes(l), value: "yes" },
        { label: R.options.no(l), value: "no" },
      ]);
    }
    if (pending === "confirm") draft.confirmed = false;
    if (pending === "unusual") draft.unusual_ok = false;
    return this.advance(draft);
  }

  private cancel(): Step {
    return { type: "info", reply: R.cancelled(this.lang()) };
  }

  private noise(): Step {
    return { type: "noise", reply: R.noise(this.lang()) };
  }

  private blankDraft(intent: Draft["intent"]): Draft {
    return {
      intent, transcript: "", voice_command_id: null, customer_id: null, customer_name: null, customer_tag: null,
      amount: null, amount_options: [], customer_options: [], note: null, confirmed: true, unusual_ok: false, pending: null, bill: null,
    };
  }

  private log(text: string, input: CommandInput, intent: string, confidence: number): number {
    return this.store.logCommand({
      transcript: text,
      engine: input.engine || "text",
      intent,
      confidence,
      latency_ms: input.latency_ms ?? null,
    });
  }
}

/** 9822101772 (a mobile number) or ₹1 crore and more: not a shop's udhaar amount. */
export function looksLikePhoneOrHuge(amount: number): boolean {
  return amount >= 10_000_000 || (Number.isInteger(amount) && /^[6-9]\d{9}$/.test(String(amount)));
}

function cap(s: string): string {
  return s.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
}

/**
 * ISO timestamp → SQLite "YYYY-MM-DD HH:MM:SS" (UTC). Without one, use
 * midnight in India (UTC+5:30), since Munim's shops are Indian.
 */
export function toSqlTime(iso: string | null): string {
  let d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) {
    const ist = new Date(Date.now() + 330 * 60_000);
    ist.setUTCHours(0, 0, 0, 0);
    d = new Date(ist.getTime() - 330 * 60_000);
  }
  return d.toISOString().replace("T", " ").slice(0, 19);
}
