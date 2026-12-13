import { key, tokenize } from "./normalize";
import { findNumbers, pickAmount, parsePhone, SMALL_NUMBERS } from "./numbers";
import { TITLES, nameScore } from "./names";

export const INTENTS = [
  "add_credit", "record_payment", "ask_balance", "ask_total", "send_reminder",
  "remind_all", "ask_summary", "set_phone", "add_customer", "correction", "undo", "confirm_yes", "confirm_no", "unknown",
] as const;
export type IntentName = (typeof INTENTS)[number];

export interface Intent {
  intent: IntentName;
  customer_name: string | null;
  customer_tag: string | null;
  amount: number | null;
  amount_alternatives: number[];
  note: string | null;
  confidence: number;
}

/* ---------------- keyword lists (Hindi / Marathi / English) ---------------- */
// Single words are matched by spelling key; phrases are matched on the joined key string.

const KW = {
  credit: ["udhaar", "udhar", "udhari", "udhaari", "liya", "lia", "liye", "lie", "li", "le", "lena", "gaya", "gayi", "likh", "likho", "likhdo", "likhna", "khate", "khata", "khaate", "ghetla", "ghetle", "ghetli", "nela", "nele", "neli", "credit", "took", "taken", "account", "saaman", "saman", "kharida", "kharide", "purchase", "bought"],
  creditStrong: ["udhaar", "udhar", "udhari", "udhaari", "credit", "khate", "khata", "khaate", "likh", "likho", "likhdo"],
  payment: ["diye", "diya", "die", "dia", "dile", "jama", "chukaya", "chukaye", "chukta", "bhara", "bhare", "bhari", "bharle", "bharla", "paid", "pay", "gave", "given", "received", "payment", "wapas", "vapas", "lautaya", "mile", "mila", "aaye", "aaya", "aale", "dila", "receive", "recieve", "recieved", "gpay", "phonepe", "paytm", "upi", "online", "bheje", "bheja", "transfer", "transferred", "return", "returned", "lautaye", "lautai", "chukayi", "chukaa", "settle", "settled", "clear"],
  paymentStrong: ["jama", "chukaya", "chukaye", "chukta", "bhara", "bhare", "bharle", "bharla", "paid", "received", "payment", "wapas", "vapas", "lautaya", "receive", "recieve", "recieved", "bheje", "bheja", "transfer", "transferred", "return", "returned", "lautaye", "settle", "settled"],
  ask: ["kitna", "kitne", "kitni", "kiti", "kaitla", "balance", "baaki", "baki", "bakaya", "baakee", "much", "outstanding", "due", "dues", "hisaab", "hisab", "batao", "bata", "sangaa", "sanga"],
  askStrong: ["kitna", "kitne", "kitni", "kiti", "balance", "much", "hisaab", "hisab", "outstanding"],
  total: ["total", "kul", "ekun", "sab", "saara", "sara", "overall", "poora", "pura", "sabka", "sagla", "sagle"],
  reminder: ["reminder", "remind", "yaad", "pathva", "pathav", "aathvan", "athvan", "message", "whatsapp", "msg", "bhejo", "bhej", "bhejna", "dilao"],
  messageWords: ["message", "msg", "sms", "whatsapp", "text"],
  sendVerbs: ["bhejo", "bhej", "bhejiye", "bhejie", "bhejna", "bhejdo", "bhejdijiye", "pathva", "pathav", "pathvaa", "send", "karo"],
  reminderStrong: ["reminder", "remind", "yaad", "aathvan", "athvan", "pathva", "whatsapp"],
  // phone number: "Ramesh ka number badlo", "Ramesh ka phone 98… hai", "Ramesh ka number kya hai?"
  phoneWords: ["number", "nambar", "numbar", "nambr", "phone", "fone", "mobile", "mobail", "contact"],
  // "everyone": bulk reminders ("sabko reminder bhejo", "sagalyana aathvan pathva")
  everyone: ["customers", "customer", "grahak", "grahakon", "log", "logon", "sabko", "sabhi", "sabhiko", "sab", "sabka", "sabke", "saare", "sare", "saaron", "sagle", "sagalyana", "saglyanna", "saglyana", "sarvanna", "everyone", "everybody", "all", "jinka", "jinke", "jitne", "unko", "unhe"],
  // "today / day": daily summary ("aaj ka hisaab", "din ka summary", "aajcha hisheb")
  today: ["aaj", "aj", "aajka", "aajcha", "aajchi", "aajche", "today", "din", "divas", "divsacha", "todays"],
  summary: ["summary", "hisaab", "hisab", "hisheb", "report", "kamai", "kamaai", "galla", "dhanda", "dhandha", "bikri", "collection", "kitna", "kitne", "kiti", "kaisa", "kasa", "kaise"],
  undo: ["galat", "cancel", "hata", "hatao", "hatado", "chuk", "chukla", "rad", "wrong", "undo", "mitao", "delete", "remove"],
  yes: ["haan", "ha", "haa", "han", "ho", "hoy", "theek", "thik", "barobar", "yes", "ok", "okay", "sahi", "chalega", "bilkul", "pakka", "haanji", "ji"],
  no: ["nahi", "nahin", "nai", "na", "nako", "no", "mat", "nope", "naa"],
  correctionWords: ["nahi", "nahin", "nai", "galat", "matlab", "sorry", "nako", "no"],
};

const PHRASES = {
  credit: ["le gaya", "le gayi", "le gaye", "likh do", "likh lo", "likh dijiye", "khate mein", "khate me", "on account", "udhaar par", "udhaar pe"],
  payment: ["de diye", "de diya", "de gaya", "de gaye", "de gayi", "jama kiya", "jama kiye", "jama kar", "paise diye", "paise aaye", "paise mile"],
  reminder: ["reminder bhejo", "reminder bhej", "yaad dilao", "yaad dila", "reminder pathva", "aathvan kara", "send reminder", "send a reminder", "remind karo"],
  undo: ["hata do", "hata dijiye", "rad kara", "galat hai", "galat ho gaya", "cancel karo", "undo karo", "galti ho gayi", "chuk zali", "chuk jhali"],
  summary: ["aaj ka hisaab", "aaj ka hisab", "din ka hisaab", "aaj ki report", "aaj ka summary", "aajcha hisheb", "today summary", "today's summary", "daily summary", "din bhar", "closing summary", "dukaan band"],
  total: ["total kitna", "kul kitna", "ekun kiti", "sab ka", "sabka kitna", "total udhaar", "kul udhaar", "how much total", "total balance"],
};

const NAME_MARKERS = new Set(["ne", "ka", "ki", "ke", "ko", "la", "ni", "che", "chi", "cha", "se", "kade", "kadun"].map(key));
const POSSESSIVE_SUFFIXES = ["che", "chi", "cha", "la", "ne", "ni", "kade"];

const STOP = new Set(
  [
    "hai", "hain", "he", "ahe", "aahe", "tha", "the", "thi", "hua", "hue", "ho", "gaya", "gayi", "gaye", "kar", "karo", "karna", "kiya", "kiye", "diya",
    "rupaye", "rupay", "rupees", "rupee", "rupaya", "rupae", "rupe", "rupiya", "rupiye", "rupya", "rs", "₹", "naam", "nam", "inr", "paise", "paisa", "ka", "ki", "ke", "ko", "ne", "la", "ni", "che", "se", "mein", "me", "par", "pe",
    "aur", "and", "the", "a", "an", "of", "to", "for", "on", "is", "has", "abhi", "aaj", "ab", "bhi", "to", "toh", "please", "plz", "ji", "jo", "ek", "mujhe", "maine", "humne",
    "wala", "wali", "vala", "vali", "wale", "vale", "liye", "lie", "lia", "kitna", "kiti", "bhaiya",
    "do", "de", "lo", "dijiye", "dena", "lena", "dalo", "daal", "karna", "karo",
  ].map(key),
);

function has(keys: string[], list: string[]): string[] {
  const set = new Set(list.map(key));
  return keys.filter((k) => set.has(k));
}

function hasPhrase(joined: string, list: string[]): string[] {
  return list.filter((p) => ` ${joined} `.includes(` ${p.split(" ").map(key).join(" ")} `));
}

function cap(s: string): string {
  return s.replace(/\b\p{L}/gu, (c) => c.toUpperCase());
}

function isNumberWord(t: string): boolean {
  return /^\d/.test(t) || SMALL_NUMBERS[key(t)] !== undefined;
}

/** Words that can never be a customer's name. */
function notAName(k: string): boolean {
  return (
    STOP.has(k) || TITLES.has(k) || isNumberWord(k) ||
    Object.values(KW).some((l) => l.map(key).includes(k)) ||
    ["total", "kul", "sab", "ekun", "kisi", "kaun", "sabka", "mera", "meri", "tera", "uska", "iska", "unka", "inka", "aap", "tum", "main", "hum"].map(key).includes(k)
  );
}

interface NameGuess {
  name: string | null;
  tag: string | null;
  /** token indexes used by the name/tag */
  used: Set<number>;
  viaMarker: boolean;
}

/** "Ramesh ne …", "Sunita didi ka …", "chashme wala Ramesh ko …", "Rameshla …" */
function findName(tokens: string[], keys: string[], knownNames: string[]): NameGuess {
  const used = new Set<number>();

  // 1) word(s) before a name marker
  for (let i = 1; i < tokens.length; i++) {
    let markerAt = -1;
    if (NAME_MARKERS.has(keys[i])) markerAt = i;
    if (markerAt < 0) continue;
    let j = markerAt - 1;
    const titleParts: string[] = [];
    let tag: string | null = null;
    // tag like "chashme wala"
    if (j >= 1 && ["wala", "wali", "vala", "vali", "wale", "vale"].includes(keys[j])) {
      tag = `${tokens[j - 1]} ${tokens[j]}`;
      used.add(j).add(j - 1);
      j -= 2;
    }
    while (j >= 0 && TITLES.has(keys[j])) { titleParts.unshift(tokens[j]); used.add(j); j--; }
    if (j < 0 || notAName(keys[j])) { used.clear(); continue; }
    used.add(j).add(markerAt);
    // A tag can also come before the name: "building 4 wala Rakesh ne"
    if (!tag && j >= 2 && ["wala", "wali", "vala", "vali"].includes(keys[j - 1])) {
      tag = `${tokens[j - 2]} ${tokens[j - 1]}`;
      used.add(j - 1).add(j - 2);
    }
    const name = [tokens[j], ...titleParts].join(" ");
    return { name: cap(name), tag, used, viaMarker: true };
  }

  // 2) Marathi suffix glued to the name: "rameshla", "sunitache", "rameshne"
  for (let i = 0; i < tokens.length; i++) {
    for (const suf of POSSESSIVE_SUFFIXES) {
      const t = tokens[i];
      if (t.length > suf.length + 2 && t.endsWith(suf)) {
        const base = t.slice(0, -suf.length);
        if (knownNames.some((n) => nameScore(base, n) >= 0.9)) {
          return { name: cap(base), tag: null, used: new Set([i]), viaMarker: true };
        }
      }
    }
  }

  // 3) any word that closely matches a known customer
  let best: { i: number; s: number } | null = null;
  for (let i = 0; i < tokens.length; i++) {
    if (notAName(keys[i])) continue;
    for (const n of knownNames) {
      const s = nameScore(tokens[i], n);
      if (s >= 0.9 && (!best || s > best.s)) best = { i, s };
    }
  }
  if (best) {
    used.add(best.i);
    let name = tokens[best.i];
    if (best.i + 1 < tokens.length && TITLES.has(keys[best.i + 1])) { name += ` ${tokens[best.i + 1]}`; used.add(best.i + 1); }
    return { name: cap(name), tag: null, used, viaMarker: false };
  }
  return { name: null, tag: null, used, viaMarker: false };
}

/**
 * Rule-based parser: transcript → intent JSON. Works with no keys at all.
 * `knownNames` (customer names and aliases) helps find a name with no marker.
 */
export function parseCommand(text: string, knownNames: string[] = []): Intent {
  const tokens = tokenize(text);
  const keys = tokens.map(key);
  const joined = keys.join(" ");
  const empty: Intent = { intent: "unknown", customer_name: null, customer_tag: null, amount: null, amount_alternatives: [], note: null, confidence: 0 };
  if (tokens.length === 0) return empty;

  const phrases = findNumbers(tokens);
  const amt = pickAmount(tokens, phrases);
  const nm = findName(tokens, keys, knownNames);

  const credit = has(keys, KW.credit).length + hasPhrase(joined, PHRASES.credit).length * 2;
  const creditStrong = has(keys, KW.creditStrong).length + hasPhrase(joined, PHRASES.credit).length;
  const payment = has(keys, KW.payment).length + hasPhrase(joined, PHRASES.payment).length * 2;
  const paymentStrong = has(keys, KW.paymentStrong).length;
  const ask = has(keys, KW.ask).length;
  const askStrong = has(keys, KW.askStrong).length;
  const total = has(keys, KW.total).length + hasPhrase(joined, PHRASES.total).length;
  // "WhatsApp/message/SMS" + a send verb ("Ramesh ko message bhej do") is a reminder too.
  const messageAndSend = has(keys, KW.messageWords).length > 0 && has(keys, KW.sendVerbs).length > 0 && amt.amount === null ? 1 : 0;
  const reminder = has(keys, KW.reminderStrong).length + hasPhrase(joined, PHRASES.reminder).length + messageAndSend;
  const everyone = has(keys, KW.everyone).length;
  const today = has(keys, KW.today).length;
  const summaryWord = has(keys, KW.summary).length;
  const summaryPhrase = hasPhrase(joined, PHRASES.summary).length + (keys.includes(key("summary")) ? 1 : 0);
  const yesterday = has(keys, ["kal", "kaal", "kalka", "kalcha", "kalchi", "kalche", "yesterday", "yesterdays"]).length;
  const whoAll = has(keys, ["kis", "kin", "kaun", "kon", "who", "kunacha", "kunala"]).length;
  const undo = has(keys, KW.undo).length + hasPhrase(joined, PHRASES.undo).length;
  const yes = has(keys, KW.yes).length;
  const no = has(keys, KW.no).length;
  const corrWord = has(keys, KW.correctionWords).length > 0;

  const note = extractNote(tokens, keys, nm.used, phrases);
  const base = {
    customer_name: nm.name,
    customer_tag: nm.tag,
    amount: amt.amount,
    amount_alternatives: amt.alternatives,
    note,
  };

  // --- new customer: "Mohan naya customer hai 98…", "naya customer Mohan", "Mohan ko add karo", "Mohan naam se naya khata kholo"
  const newWord = has(keys, ["naya", "nayi", "naye", "new", "navin", "nava"]).length > 0;
  const custWord = has(keys, ["customer", "grahak", "khata", "account", "giraak", "graahak"]).length > 0;
  const addVerb = has(keys, ["add", "jodo", "jod", "joddo", "jodiye", "banao", "kholo", "khol", "open", "create"]).length > 0;
  if ((newWord && custWord) || (addVerb && (custWord || nm.name) && amt.amount === null && payment === 0)) {
    const name = newCustomerName(tokens, keys);
    if (name || newWord) return { ...empty, intent: "add_customer", customer_name: name, note: saidPhoneOf(text), confidence: name ? 0.92 : 0.7 };
  }

  // --- phone number: change, add or ask. The number (if said) is read again by the flow.
  // "WhatsApp number" talk with a send verb stays a reminder ("Ramesh ko WhatsApp par message bhejo").
  const phoneWord = has(keys, KW.phoneWords).length > 0;
  const saidPhone = parsePhone(text);
  if (phoneWord && nm.name && (saidPhone || has(keys, KW.reminderStrong).length === 0)) {
    return { ...base, intent: "set_phone", amount: null, amount_alternatives: [], note: saidPhone, confidence: 0.92 };
  }

  // --- bulk reminder: "Sabko reminder bhejo", "Jinka 500 se zyada baaki hai unko reminder bhejo"
  // The amount, if any, is the minimum due to include.
  if (reminder > 0 && !nm.name && (everyone > 0 || amt.amount !== null)) {
    return { ...empty, intent: "remind_all", amount: amt.amount, confidence: 0.9 };
  }

  // --- reminder
  if (reminder > 0) {
    return { ...base, intent: "send_reminder", amount: null, amount_alternatives: [], note: null, confidence: nm.name ? 0.92 : 0.6 };
  }

  // --- yesterday's summary: "kal ka hisaab" ("kal" is not the customer Kallu here)
  if (yesterday > 0 && summaryWord > 0 && amt.amount === null && credit + payment === 0 && (!nm.name || key(nm.name).startsWith(key("kal")))) {
    return { ...empty, intent: "ask_summary", note: "yesterday", confidence: 0.9 };
  }

  // --- who owes: "kis kis ka baaki hai", "kaun kaun dena hai", "who owes"
  if (whoAll > 0 && (ask > 0 || owesWord(keys)) && amt.amount === null && payment === 0) {
    return { ...empty, intent: "ask_total", note: "list", confidence: 0.9 };
  }

  // --- daily summary: "Aaj ka hisaab batao", "Aaj kitna hua?", "Din ka summary"
  if (!nm.name && amt.amount === null && (summaryPhrase > 0 || (today > 0 && summaryWord > 0)) && credit + payment <= 2) {
    return { ...empty, intent: "ask_summary", confidence: 0.9 };
  }

  // --- questions: balance / total
  if ((askStrong > 0 || (ask > 0 && amt.amount === null)) && !(paymentStrong > 0 && amt.amount !== null)) {
    if (nm.name && !(total > 0 && !nm.viaMarker)) {
      return { ...base, intent: "ask_balance", amount: null, amount_alternatives: [], note: null, confidence: 0.92 };
    }
    return { ...base, intent: "ask_total", customer_name: null, customer_tag: null, amount: null, amount_alternatives: [], note: null, confidence: total > 0 ? 0.92 : 0.82 };
  }

  // --- correction of the last entry: "Nahi, 120 nahi, 210" (no customer named)
  if (!nm.name && amt.amount !== null && corrWord && credit === 0 && payment === 0) {
    return { ...base, intent: "correction", confidence: 0.88 };
  }

  // --- undo
  if (undo > 0 && amt.amount === null && creditStrong === 0 && paymentStrong === 0) {
    return { ...base, intent: "undo", confidence: 0.9 };
  }

  // --- ledger entries
  if (credit > 0 || payment > 0) {
    let intent: IntentName;
    if (paymentStrong > 0 && creditStrong === 0) intent = "record_payment";
    else if (creditStrong > 0 && paymentStrong === 0) intent = "add_credit";
    else if (paymentStrong > 0 && creditStrong > 0) intent = paymentStrong >= creditStrong ? "record_payment" : "add_credit";
    else intent = payment > credit ? "record_payment" : "add_credit";
    // "Ramesh ko saaman diya" = goods given on credit
    if (intent === "record_payment" && paymentStrong === 0 && keys.includes(key("ko")) && has(keys, ["saaman", "saman", "maal"]).length > 0) intent = "add_credit";

    let confidence = 0.6;
    if (nm.name && amt.amount !== null) confidence = 0.92;
    else if (nm.name || amt.amount !== null) confidence = 0.7;
    if (amt.multiple) confidence = Math.min(confidence, 0.6);
    if (amt.alternatives.length > 1) confidence = Math.min(confidence, 0.7);
    if (credit > 0 && payment > 0 && !(paymentStrong || creditStrong)) confidence = Math.min(confidence, 0.7);
    return { ...base, intent, confidence };
  }

  // --- short yes/no answers
  if (tokens.length <= 4 && amt.amount === null) {
    if (no > 0 && yes === 0) return { ...empty, intent: "confirm_no", confidence: 0.9 };
    if (yes > 0 && no === 0) return { ...empty, intent: "confirm_yes", confidence: 0.9 };
  }

  // --- a name and an amount with no verb: probably credit, but ask.
  if (nm.name && amt.amount !== null) {
    return { ...base, intent: "add_credit", confidence: 0.55 };
  }

  return { ...empty, ...base, intent: "unknown", confidence: 0.2 };
}

function extractNote(tokens: string[], keys: string[], used: Set<number>, phrases: ReturnType<typeof findNumbers>): string | null {
  const inNumber = new Set<number>();
  for (const p of phrases) for (let i = p.start; i < p.end; i++) inNumber.add(i);
  const allKw = new Set(Object.values(KW).flat().map(key));
  const NOTE_OK = new Set(["saaman", "saman"].map(key));
  const words = tokens.filter((_, i) => {
    const k = keys[i];
    if (used.has(i) || inNumber.has(i)) return false;
    if (NOTE_OK.has(k)) return true;
    return !STOP.has(k) && !allKw.has(k) && !TITLES.has(k) && !NAME_MARKERS.has(k);
  });
  if (words.length === 0) return null;
  return words.slice(0, 4).join(" ");
}

/** "owes", "dena", "dene" also ask who owes money. */
function owesWord(keys: string[]): boolean {
  return keys.some((k) => ["owe", "owes", "dena", "dene", "deni", "udhaar", "udhar", "baaki", "baki"].map((w) => key(w)).includes(k));
}

const NOT_A_NAME = new Set([
  "naya", "nayi", "naye", "new", "navin", "nava", "customer", "grahak", "giraak", "graahak", "khata", "account", "add", "jodo", "jod", "joddo", "jodiye",
  "banao", "bana", "kholo", "khol", "open", "create", "karo", "kar", "kariye", "kijiye", "do", "dijiye", "hai", "he", "ka", "ki", "ke", "ko", "ne", "se",
  "naam", "name", "number", "phone", "mobile", "nambar", "ek", "a", "an", "the", "is", "please", "plz", "bhai", "aur", "and", "with", "wala", "wali", "mera", "uska",
].map((w) => key(w)));

/** The name in "Mohan naya customer hai 98…": what's left after the command words and the number. */
function newCustomerName(tokens: string[], keys: string[]): string | null {
  const words = tokens.filter((t, i) => !/\d/.test(t) && !NOT_A_NAME.has(keys[i]));
  if (!words.length) return null;
  return words.slice(0, 3).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
}

function saidPhoneOf(text: string): string | null {
  return parsePhone(text);
}
