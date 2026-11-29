import { key, tokenize } from "./normalize";
import { findNumbers, SMALL_NUMBERS } from "./numbers";

/** One line on a spoken bill: "adha kilo kanda 30 rupya". */
export interface BillItem {
  name: string;
  /** The quantity as it was said ("adha kilo"), for display and speech. */
  qty_text: string | null;
  qty: number | null;
  unit: string | null;
  /** Rupees for this line. */
  amount: number;
}

export interface ParsedBill {
  items: BillItem[];
  /** A total the shopkeeper said out loud ("kul 80", "saaman ka cost 70 hua"), if any. */
  stated_total: number | null;
  /** "bill", "raseed", "receipt"… was said. */
  bill_word: boolean;
}

const set = (words: string[]) => new Set(words.map(key));
const RUPEE = set(["rupya", "rupaya", "rupaye", "rupay", "rupees", "rupee", "rs", "rupiya", "rupiye", "rupae", "rupe", "₹", "inr", "rupaiya", "rupaiye"]);
const BILL = set(["bill", "bil", "raseed", "rasid", "receipt", "reciept", "invoice", "parchi"]);
const UNITS: Record<string, string> = {};
for (const [u, words] of Object.entries({
  kg: ["kilo", "kg", "kgs", "kilogram", "kilograms", "kila"],
  g: ["gram", "grams", "gm", "gms", "gr", "graam"],
  L: ["litre", "liter", "litres", "liters", "ltr", "lt", "leetar", "litar"],
  ml: ["ml"],
  packet: ["packet", "packets", "pkt", "paket", "pakit", "pack"],
  dozen: ["dozen", "darjan", "darjen", "dazan"],
  pc: ["piece", "pieces", "pc", "pcs", "nag", "peece"],
  bottle: ["bottle", "bottles", "botal"],
  box: ["box", "dabba", "dibba"],
})) for (const w of words) UNITS[key(w)] = u;
// Quantity words used with units: "adha kilo", "pav kilo", "dedh litre".
const QTY_WORDS: Record<string, number> = {};
for (const [v, words] of [[0.5, ["adha", "aadha", "aadhaa", "adhaa", "half", "aada"]], [0.25, ["pav", "paav", "pao", "paau", "quarter"]], [0.75, ["paun", "pauna"]], [1.5, ["dedh", "derh"]], [2.5, ["dhai", "dhaai", "adhai"]]] as const) {
  for (const w of words) QTY_WORDS[key(w)] = v;
}
// Words that make a priced line a spoken total, not an item.
const TOTAL_WORDS = set(["kul", "total", "cost", "milake", "milakar", "sab", "sabka", "jod", "ekun", "overall", "bill"]);
const GENERIC = set(["saaman", "saman", "maal", "unka", "uska", "inka", "iska", "hua", "hue", "hui", "ho", "gaya", "sab", "cost", "total", "kul"]);
const FILLER = set([
  "dia", "diya", "diye", "die", "diyaa", "liya", "liye", "lia", "lie", "le", "li", "gaya", "gayi", "gaye", "aur", "and", "plus", "ko", "ne", "ka", "ki", "ke",
  "aaj", "today", "abhi", "bana", "banao", "banaiye", "banado", "banana", "bnao", "dijiye", "dijie", "karo", "kar", "kariye", "kardo", "de", "dena", "dedo", "please", "plz",
  "ji", "wala", "wali", "sath", "saath", "bhi", "total", "kul", "ek", "hai", "hain", "tha", "the", "se", "mein", "me", "par", "pe", "udhaar", "udhar", "likho", "likh", "do",
]);

function qtyValue(k: string): number | null {
  if (QTY_WORDS[k] !== undefined) return QTY_WORDS[k];
  if (/^\d+(\.\d+)?$/.test(k)) return Number(k);
  if (SMALL_NUMBERS[k] !== undefined) return SMALL_NUMBERS[k];
  return null;
}

/**
 * A spoken bill → items with prices. Each item ends at its price ("… 30
 * rupya"); a quantity before a unit ("adha kilo", "do packet", "250 gram")
 * becomes the quantity, the rest is the item's name. `nameWords` (the
 * customer's name) are left out of item names.
 */
export function parseBill(text: string, nameWords: string[] = []): ParsedBill {
  const tokens = tokenize(text);
  const keys = tokens.map(key);
  // "dil banao" is a common mishearing of "bill banao".
  const bill_word = keys.some((k, i) => BILL.has(k) || (k === key("dil") && /^ban/.test(keys[i + 1] ?? "")));
  const skipName = new Set(nameWords.flatMap((n) => tokenize(n)).map(key));
  const phrases = findNumbers(tokens);

  const isUnit = (i: number) => i < keys.length && UNITS[keys[i]] !== undefined;
  const prices = phrases.filter((p) => {
    const after = keys[p.end];
    const before = keys[p.start - 1];
    if (RUPEE.has(after) || before === key("₹") || before === key("rs")) return true;
    // With "bill" said and no "rupaye": a number right after an item name is its price
    // ("kanda 30, tamatar 50"); one before a unit or a name is a quantity ("6 anda").
    if (!bill_word || isUnit(p.end) || p.start === 0) return false;
    const prev = keys[p.start - 1];
    return !FILLER.has(prev) && !BILL.has(prev) && UNITS[prev] === undefined && qtyValue(prev) === null && !skipName.has(prev);
  });

  const items: BillItem[] = [];
  let stated_total: number | null = null;
  let from = 0;
  for (const p of prices) {
    const seg: number[] = [];
    for (let i = from; i < p.start; i++) seg.push(i);
    from = p.end + (RUPEE.has(keys[p.end]) ? 1 : 0);

    let qty: number | null = null;
    let unit: string | null = null;
    let qtyText: string | null = null;
    const used = new Set<number>();
    // Quantity + unit: "adha kilo", "250 gram", "do packet", "dedh litre".
    for (let s = 0; s < seg.length; s++) {
      const i = seg[s];
      if (!isUnit(i)) continue;
      unit = UNITS[keys[i]];
      used.add(i);
      const parts: number[] = [];
      let j = s - 1;
      let value: number | null = null;
      // A whole number phrase right before the unit ("ek", "250", "do sau").
      const num = phrases.find((ph) => ph.end === i && ph.start >= (seg[0] ?? 0));
      if (num) { value = num.value; for (let k = num.start; k < num.end; k++) { used.add(k); parts.push(k); } }
      else if (j >= 0 && qtyValue(keys[seg[j]]) !== null) { value = qtyValue(keys[seg[j]]); used.add(seg[j]); parts.push(seg[j]); }
      qty = value ?? 1;
      qtyText = [...parts.map((k) => tokens[k]), tokens[i]].join(" ");
      break;
    }
    // No unit: a count before the name ("do anda", "3 Maggi").
    const words = seg.filter((i) => !FILLER.has(keys[i]) && !skipName.has(keys[i]) && !BILL.has(keys[i]));
    if (unit === null && words.length > 1 && qtyValue(keys[words[0]]) !== null) {
      qty = qtyValue(keys[words[0]]);
      qtyText = tokens[words[0]];
      used.add(words[0]);
    }
    // A spoken total: total words, or only generic words ("unka saaman") with the amount of the items so far.
    const segWords = seg.filter((i) => !FILLER.has(keys[i]) && !skipName.has(keys[i]) && !BILL.has(keys[i]) && !RUPEE.has(keys[i]));
    const sumSoFar = Math.round(items.reduce((t, it) => t + it.amount, 0) * 100) / 100;
    const hasTotalWord = seg.some((i) => TOTAL_WORDS.has(keys[i]) && !BILL.has(keys[i]));
    const onlyGeneric = segWords.every((i) => GENERIC.has(keys[i]));
    if (items.length > 0 && unit === null && qty === null && (hasTotalWord || (onlyGeneric && Math.abs(p.value - sumSoFar) < 0.01))) {
      stated_total = Math.round(p.value * 100) / 100;
      continue;
    }
    const name = seg
      .filter((i) => !used.has(i) && !FILLER.has(keys[i]) && !skipName.has(keys[i]) && !BILL.has(keys[i]) && !RUPEE.has(keys[i]))
      .map((i) => tokens[i])
      .join(" ")
      .trim();
    if (p.value <= 0) continue;
    const pretty = name.replace(/aa\b/g, "a").replace(/ii\b/g, "i"); // "kaandaa" → "kaanda"
    items.push({ name: pretty ? pretty[0].toUpperCase() + pretty.slice(1) : "Saaman", qty_text: qtyText, qty, unit, amount: Math.round(p.value * 100) / 100 });
  }
  return { items, bill_word, stated_total };
}

/** Is this sentence a bill? "bill" said with at least one priced item, or two or more priced items. */
export function looksLikeBill(b: ParsedBill): boolean {
  return b.items.length > 0 && (b.bill_word || b.items.length >= 2);
}
