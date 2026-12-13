export type Lang = "hi" | "mr" | "en";

/** Indian digit grouping: 4560 → "4,560", 120000 → "1,20,000". */
export function inr(rupees: number): string {
  const r = Math.round(rupees * 100) / 100;
  return r.toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

const or = (lang: Lang, items: string[]): string => {
  const word = lang === "en" ? "or" : lang === "mr" ? "ki" : "ya";
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} ${word} ${items[items.length - 1]}`;
};

type Bal = { name: string; amount?: number; balance: number };

export const R = {
  credit: (l: Lang, { name, amount, balance }: Bal) =>
    ({
      hi: `${name} ke ${inr(amount!)} rupaye udhaar likh diye. Ab kul ${inr(balance)} baaki.`,
      mr: `${name} yanche ${inr(amount!)} rupaye udhaar lihile. Ata ekun ${inr(balance)} baaki.`,
      en: `Added ${inr(amount!)} rupees credit for ${name}. Total due now ${inr(balance)}.`,
    })[l],
  payment: (l: Lang, { name, amount, balance }: Bal) => {
    const head = { hi: `${name} ke ${inr(amount!)} jama.`, mr: `${name} yanche ${inr(amount!)} jama.`, en: `${inr(amount!)} received from ${name}.` }[l];
    return `${head} ${R.balanceTail(l, name, balance)}`;
  },
  balanceTail: (l: Lang, name: string, balance: number) => {
    if (balance > 0) return { hi: `${inr(balance)} baaki.`, mr: `${inr(balance)} baaki.`, en: `${inr(balance)} still due.` }[l];
    if (balance === 0) return { hi: `Hisaab clear.`, mr: `Hisheb clear.`, en: `Account is clear.` }[l];
    return { hi: `${inr(-balance)} advance hai.`, mr: `${inr(-balance)} advance aahe.`, en: `${inr(-balance)} paid in advance.` }[l];
  },
  balance: (l: Lang, name: string, balance: number) =>
    balance > 0
      ? { hi: `${name} ke ${inr(balance)} rupaye baaki hain.`, mr: `${name} yanchi ${inr(balance)} rupaye baaki aahe.`, en: `${name} owes ${inr(balance)} rupees.` }[l]
      : balance === 0
        ? { hi: `${name} ka koi udhaar baaki nahi.`, mr: `${name} yanchi kahi baaki nahi.`, en: `${name} owes nothing.` }[l]
        : { hi: `${name} ke ${inr(-balance)} rupaye advance hain.`, mr: `${name} yanche ${inr(-balance)} rupaye advance aahet.`, en: `${name} has ${inr(-balance)} rupees in advance.` }[l],
  total: (l: Lang, total: number, people: number) =>
    ({
      hi: `Kul ${inr(total)} rupaye udhaar baaki hai, ${people === 1 ? "1 customer" : `${people} logon`} par.`,
      mr: `Ekun ${inr(total)} rupaye udhaar baaki aahe, ${people === 1 ? "1 customer var" : `${people} lokanvar`}.`,
      en: `Total ${inr(total)} rupees due from ${people} ${people === 1 ? "person" : "people"}.`,
    })[l],
  reminder: (l: Lang, name: string) => ({ hi: `${name} ko reminder bhej rahe hain.`, mr: `${name} yanna reminder pathvat aahe.`, en: `Sending a reminder to ${name}.` })[l],
  noReminderNeeded: (l: Lang, name: string) => ({ hi: `${name} ka koi udhaar baaki nahi, reminder ki zaroorat nahi.`, mr: `${name} yanchi kahi baaki nahi, reminder nako.`, en: `${name} owes nothing, no reminder needed.` })[l],
  noPhone: (l: Lang, name: string) => ({ hi: `${name} ka number nahi hai. Number boliye ya skip boliye.`, mr: `${name} yancha number nahi. Number sanga kiva skip mhana.`, en: `No number for ${name}. Say the number or say skip.` })[l],
  phoneSaved: (l: Lang) => ({ hi: "Number save ho gaya.", mr: "Number save zala.", en: "Number saved." })[l],
  corrected: (l: Lang, amount: number) => ({ hi: `Theek hai, ${inr(amount)} kar diya.`, mr: `Theek aahe, ${inr(amount)} kele.`, en: `OK, changed to ${inr(amount)}.` })[l],
  undone: (l: Lang) => ({ hi: "Pichli entry hata di.", mr: "Magchi entry kadhli.", en: "Removed the last entry." })[l],
  nothingToUndo: (l: Lang) => ({ hi: "Hatane ke liye koi entry nahi hai.", mr: "Kadhnyasathi kahi entry nahi.", en: "There is no entry to remove." })[l],
  noise: (l: Lang) => ({ hi: "Awaaz saaf nahi aayi, dobara boliye.", mr: "Aawaj spashta aala nahi, punha bola.", en: "Couldn't hear clearly, please say it again." })[l],
  unknown: (l: Lang) => ({ hi: "Samjha nahi. Aise boliye: Ramesh ne 120 udhaar liya.", mr: "Samajla nahi. Asa bola: Ramesh ne 120 udhaar ghetla.", en: "Didn't understand. Try: Ramesh took 120 on credit." })[l],
  askAmountChoice: (l: Lang, options: number[]) => `${or(l, options.map(inr))}?`,
  askCustomerChoice: (l: Lang, names: string[]) => `${or(l, names)}?`,
  askNewCustomer: (l: Lang, name: string) => ({ hi: `${name} naya customer hai? Number boliye ya skip boliye.`, mr: `${name} navin customer aahe ka? Number sanga kiva skip mhana.`, en: `Is ${name} a new customer? Say the number or say skip.` })[l],
  askUnusual: (l: Lang, amount: number) => ({ hi: `Pakka ${inr(amount)}?`, mr: `Nakki ${inr(amount)}?`, en: `Sure, ${inr(amount)}?` })[l],
  askConfirm: (l: Lang, type: "credit" | "payment", name: string, amount: number) =>
    type === "credit"
      ? { hi: `${name} ke ${inr(amount)} rupaye udhaar likhoon?`, mr: `${name} yanche ${inr(amount)} rupaye udhaar lihu ka?`, en: `Add ${inr(amount)} rupees credit for ${name}?` }[l]
      : { hi: `${name} ke ${inr(amount)} rupaye jama karoon?`, mr: `${name} yanche ${inr(amount)} rupaye jama karu ka?`, en: `Record ${inr(amount)} rupees paid by ${name}?` }[l],
  askWho: (l: Lang) => ({ hi: "Kiske naam par?", mr: "Konachya naavane?", en: "For which customer?" })[l],
  askHowMuch: (l: Lang) => ({ hi: "Kitne rupaye?", mr: "Kiti rupaye?", en: "How many rupees?" })[l],
  askTranscript: (l: Lang, t: string) => ({ hi: `Yeh suna: ${t}. Sahi hai?`, mr: `He aikla: ${t}. Barobar aahe ka?`, en: `I heard: ${t}. Is that right?` })[l],
  cancelled: (l: Lang) => ({ hi: "Theek hai, kuch save nahi kiya.", mr: "Theek aahe, kahi save kele nahi.", en: "OK, nothing saved." })[l],
  notFound: (l: Lang, name: string) => ({ hi: `${name} naam ka koi customer nahi mila.`, mr: `${name} navacha customer sapadla nahi.`, en: `No customer named ${name}.` })[l],
  didNotGet: (l: Lang) => ({ hi: "Samjha nahi.", mr: "Samajla nahi.", en: "Didn't get that." })[l],
  duplicateUtr: (l: Lang) => ({ hi: "Yeh payment pehle se darj hai.", mr: "He payment adhich nondle aahe.", en: "This payment is already recorded." })[l],
  smsMatch: (l: Lang, name: string, amount: number) => ({ hi: `${name} ka ${inr(amount)} aaya, udhaar clear karein?`, mr: `${name} yanche ${inr(amount)} aale, udhaar clear karayche ka?`, en: `${inr(amount)} received from ${name}. Clear the due?` })[l],
  smsWho: (l: Lang, amount: number) => ({ hi: `Yeh ${inr(amount)} kiska hai?`, mr: `He ${inr(amount)} konache aahet?`, en: `Whose payment is this ${inr(amount)}?` })[l],
  smsUnreadable: (l: Lang) => ({ hi: "Is SMS mein amount nahi mila.", mr: "Ya SMS madhe amount sapadli nahi.", en: "Couldn't find an amount in this SMS." })[l],
  bill: (l: Lang, name: string | null, items: { name: string; qty_text: string | null; amount: number }[], total: number, canCredit: boolean) => {
    const lines = items.map((i) => `${i.qty_text ? `${i.qty_text} ` : ""}${i.name} ${inr(i.amount)}`).join(", ");
    return {
      hi: `${name ? `${name} ka bill` : "Bill"}: ${lines}. Kul ${inr(total)} rupaye. QR se pay karein${canCredit ? ", ya udhaar mein likhoon?" : "."}`,
      mr: `${name ? `${name} yanche bill` : "Bill"}: ${lines}. Ekun ${inr(total)} rupaye. QR ne pay kara${canCredit ? ", ki udhaar lihu?" : "."}`,
      en: `${name ? `Bill for ${name}` : "Bill"}: ${lines}. Total ${inr(total)} rupees. Pay with the QR${canCredit ? ", or shall I add it to credit?" : "."}`,
    }[l];
  },
  notAnAmount: (l: Lang) => ({ hi: "Yeh phone number jaisa lagta hai, amount nahi. Kitne rupaye?", mr: "He phone number sarkha vatte, amount nahi. Kiti rupaye?", en: "That sounds like a phone number, not an amount. How many rupees?" })[l],
  billTotalDiffers: (l: Lang, said: number, sum: number) => ({ hi: `Aapne kul ${inr(said)} bola, par items ka jod ${inr(sum)} hai.`, mr: `Tumhi ekun ${inr(said)} mhanalat, pan items cha jod ${inr(sum)} aahe.`, en: `You said ${inr(said)} in total, but the items add up to ${inr(sum)}.` })[l],
  billPaid: (l: Lang, total: number) => ({ hi: `${inr(total)} rupaye mil gaye. Dhanyavaad!`, mr: `${inr(total)} rupaye milale. Dhanyavaad!`, en: `${inr(total)} rupees received. Thank you!` })[l],
  askNewPhone: (l: Lang, name: string) => ({ hi: `${name} ka naya number boliye.`, mr: `${name} yancha navin number sanga.`, en: `Say ${name}’s new number.` })[l],
  phoneSetTo: (l: Lang, name: string, phone: string) => ({ hi: `${name} ka number ${spacedPhone(phone)} save kar diya.`, mr: `${name} yancha number ${spacedPhone(phone)} save kela.`, en: `Saved ${name}’s number as ${spacedPhone(phone)}.` })[l],
  phoneIs: (l: Lang, name: string, phone: string) => ({ hi: `${name} ka number ${spacedPhone(phone)} hai.`, mr: `${name} yancha number ${spacedPhone(phone)} aahe.`, en: `${name}’s number is ${spacedPhone(phone)}.` })[l],
  phoneNoneYet: (l: Lang, name: string) => ({ hi: `${name} ka number abhi nahi hai. Number boliye.`, mr: `${name} yancha number ajun nahi. Number sanga.`, en: `No number for ${name} yet. Say the number.` })[l],
  bulkReminder: (l: Lang, n: number, total: number, missing: string[]) => {
    const head = {
      hi: `${n} logon ko reminder, kul ${inr(total)} rupaye. Har naam par WhatsApp dabaiye.`,
      mr: `${n} lokanna reminder, ekun ${inr(total)} rupaye. Pratyek navavar WhatsApp dabaa.`,
      en: `Reminders for ${n} ${n === 1 ? "person" : "people"}, ${inr(total)} rupees in all. Tap WhatsApp on each name.`,
    }[l];
    if (missing.length === 0) return head;
    const list = missing.join(", ");
    return `${head} ${{ hi: `${list} ka number nahi hai.`, mr: `${list} yancha number nahi.`, en: `No number for ${list}.` }[l]}`;
  },
  nobodyToRemind: (l: Lang, min: number | null) =>
    min
      ? { hi: `${inr(min)} se zyada kisi ka udhaar baaki nahi.`, mr: `${inr(min)} peksha jasta konachi baaki nahi.`, en: `Nobody owes more than ${inr(min)}.` }[l]
      : { hi: "Kisi ka udhaar baaki nahi, reminder ki zaroorat nahi.", mr: "Konachi baaki nahi, reminder nako.", en: "Nobody owes anything, no reminders needed." }[l],
  customerAdded: (l: Lang, name: string, phone: string | null) => {
    const num = phone ? spacedPhone(phone) : null;
    return ({
      hi: `${name} naya customer jod diya${num ? `, number ${num}` : ""}.`,
      mr: `${name} navin customer jodla${num ? `, number ${num}` : ""}.`,
      en: `Added ${name} as a new customer${num ? `, number ${num}` : ""}.`,
    })[l];
  },
  customerExists: (l: Lang, name: string) => ({ hi: `${name} pehle se khate mein hai.`, mr: `${name} aadhich khatyat aahe.`, en: `${name} is already in the khata.` })[l],
  askNewName: (l: Lang) => ({ hi: "Naye customer ka naam boliye. Jaise: Mohan naya customer, 98765 43210.", mr: "Navin customer che naav sanga. Jase: Mohan navin customer, 98765 43210.", en: "Say the new customer's name. Like: new customer Mohan, 98765 43210." })[l],
  whoOwes: (l: Lang, people: { name: string; balance: number }[]) => {
    const list = people.map((p) => `${p.name} ${inr(p.balance)}`).join(", ");
    return ({ hi: `Sabse zyada: ${list}.`, mr: `Sarvat jast: ${list}.`, en: `Most: ${list}.` })[l];
  },
  summary: (l: Lang, s: { credit: number; creditCount: number; payment: number; paymentCount: number; total: number; people: number; top: { name: string; balance: number } | null }, yesterday = false) =>
    yesterday ? toYesterday(l, summaryText(l, s)) : summaryText(l, s),
  summaryToday: (l: Lang, s: { credit: number; creditCount: number; payment: number; paymentCount: number; total: number; people: number; top: { name: string; balance: number } | null }) => {
    const parts: string[] = [];
    if (s.creditCount === 0 && s.paymentCount === 0) {
      parts.push({ hi: "Aaj koi entry nahi hui.", mr: "Aaj kahi entry zali nahi.", en: "No entries today." }[l]);
    } else {
      const credit = s.creditCount > 0
        ? { hi: `Aaj ${inr(s.credit)} rupaye udhaar gaye`, mr: `Aaj ${inr(s.credit)} rupaye udhaar gele`, en: `Today ${inr(s.credit)} rupees went on credit` }[l]
        : { hi: "Aaj koi udhaar nahi gaya", mr: "Aaj kahi udhaar gela nahi", en: "No credit given today" }[l];
      const back = s.paymentCount > 0
        ? { hi: `${inr(s.payment)} rupaye wapas aaye.`, mr: `${inr(s.payment)} rupaye parat aale.`, en: `and ${inr(s.payment)} rupees came back.` }[l]
        : { hi: "wapas kuch nahi aaya.", mr: "parat kahi aale nahi.", en: "and nothing came back." }[l];
      parts.push(`${credit}, ${back}`);
    }
    parts.push({ hi: `Kul ${inr(s.total)} baaki, ${s.people === 1 ? "1 customer" : `${s.people} logon`} par.`, mr: `Ekun ${inr(s.total)} baaki, ${s.people === 1 ? "1 customer var" : `${s.people} lokanvar`}.`, en: `${inr(s.total)} due in all from ${s.people} ${s.people === 1 ? "person" : "people"}.` }[l]);
    if (s.top) parts.push({ hi: `Sabse zyada ${s.top.name} ke ${inr(s.top.balance)}.`, mr: `Sarvat jasta ${s.top.name} yanche ${inr(s.top.balance)}.`, en: `Most due: ${s.top.name}, ${inr(s.top.balance)}.` }[l]);
    return parts.join(" ");
  },
  options: {
    yes: (l: Lang) => ({ hi: "Haan", mr: "Ho", en: "Yes" })[l],
    no: (l: Lang) => ({ hi: "Nahi", mr: "Nahi", en: "No" })[l],
    skip: (l: Lang) => ({ hi: "Skip (bina number)", mr: "Skip (number nako)", en: "Skip (no number)" })[l],
    newCustomer: (l: Lang) => ({ hi: "Naya customer", mr: "Navin customer", en: "New customer" })[l],
  },
};

/** WhatsApp reminder text in the customer's language. */
export function reminderMessage(lang: Lang, name: string, shop: string, amount: number, upi: string): string {
  // No UPI ID set yet: a plain reminder, no broken pay link.
  if (!upi) return {
    hi: `Namaste ${name}, ${shop} mein aapka ₹${inr(amount)} udhaar baaki hai. Jab ho sake chuka dijiye. Dhanyavaad!`,
    mr: `Namaskar ${name}, ${shop} madhye tumche ₹${inr(amount)} udhaar baaki aahe. Jamel tevha bharun dya. Dhanyavaad!`,
    en: `Hello ${name}, ₹${inr(amount)} is due at ${shop}. Please pay when you can. Thank you!`,
  }[lang];
  return {
    hi: `Namaste ${name}, ${shop} mein aapka ₹${inr(amount)} udhaar baaki hai. Is link par QR scan karein ya UPI app se pay karein: ${upi} Dhanyavaad!`,
    mr: `Namaskar ${name}, ${shop} madhye tumche ₹${inr(amount)} udhaar baaki aahe. Ya link var QR scan kara kiva UPI app ne pay kara: ${upi} Dhanyavaad!`,
    en: `Hello ${name}, ₹${inr(amount)} is due at ${shop}. Open this link to scan the QR or pay with your UPI app: ${upi} Thank you!`,
  }[lang];
}

/**
 * WhatsApp shows upi:// links as plain text, so messages link to Munim's pay
 * page instead: amount, a QR for exactly that amount, and an "open UPI app" button.
 */
export function payPageUrl(origin: string | null, upi: string, shorten?: ((upi: string) => string) | null): string {
  if (!origin) return upi;
  if (shorten) {
    try { return `${origin.replace(/\/+$/, "")}/p/${shorten(upi)}`; } catch { /* fall back to the long form */ }
  }
  return `${origin.replace(/\/+$/, "")}${payPagePath(upi)}`;
}

/** "/#/pay?pa=shop@okaxis&am=80.00&pn=Sharma+Kirana+Store&tn=MUNIM-4": readable, no double encoding. */
export function payPagePath(upi: string): string {
  const q = new URLSearchParams(upi.slice(upi.indexOf("?") + 1));
  const enc = (v: string) => encodeURIComponent(v).replace(/%40/g, "@").replace(/%20/g, "+");
  const parts = ["pa", "am", "pn", "tn"].filter((k) => q.get(k)).map((k) => `${k}=${enc(q.get(k)!)}`);
  return `/#/pay?${parts.join("&")}`;
}

/** WhatsApp text for a spoken bill, with the UPI link for the exact total. */
export function billMessage(lang: Lang, name: string | null, shop: string, items: { name: string; qty_text: string | null; amount: number }[], total: number, upi: string): string {
  const lines = items.map((i) => `• ${i.name}${i.qty_text ? ` (${i.qty_text})` : ""}: ₹${inr(i.amount)}`).join("\n");
  const head = { hi: `Namaste${name ? ` ${name}` : ""}, ${shop} ka bill:`, mr: `Namaskar${name ? ` ${name}` : ""}, ${shop} che bill:`, en: `Hello${name ? ` ${name}` : ""}, your bill from ${shop}:` }[lang];
  const foot = upi
    ? { hi: `Kul: ₹${inr(total)}\nQR / UPI se pay karein: ${upi}`, mr: `Ekun: ₹${inr(total)}\nQR / UPI ne pay kara: ${upi}`, en: `Total: ₹${inr(total)}\nPay with the QR or UPI: ${upi}` }[lang]
    : { hi: `Kul: ₹${inr(total)}`, mr: `Ekun: ₹${inr(total)}`, en: `Total: ₹${inr(total)}` }[lang];
  return `${head}\n${lines}\n${foot}`;
}

/** 9811122233 → "98111 22233", easier to read and to hear. */
export function spacedPhone(p: string): string {
  return p.length === 10 ? `${p.slice(0, 5)} ${p.slice(5)}` : p;
}

export function upiLink(upiId: string, shopName: string, amount: number, customerId: number): string {
  // Built by hand to keep the field order from the spec.
  return `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(shopName)}&am=${amount.toFixed(2)}&tn=MUNIM-${customerId}`;
}

export function waLink(phone: string, message: string): string {
  const digits = phone.replace(/\D/g, "").replace(/^(91)?(?=\d{10}$)/, "");
  return `https://wa.me/91${digits}?text=${encodeURIComponent(message)}`;
}

function summaryText(l: Lang, s: Parameters<typeof R.summaryToday>[1]): string {
  return R.summaryToday(l, s);
}

/** The same summary, worded for yesterday ("Kal 300 rupaye udhaar gaye…"). */
function toYesterday(l: Lang, text: string): string {
  if (l === "en") return text.replace(/\bToday\b/g, "Yesterday").replace(/\btoday\b/g, "yesterday");
  return text.replace(/\bAaj\b/g, l === "mr" ? "Kaal" : "Kal");
}
