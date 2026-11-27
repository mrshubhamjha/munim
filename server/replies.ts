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
      hi: `Kul ${inr(total)} rupaye udhaar baaki hai, ${people} logon par.`,
      mr: `Ekun ${inr(total)} rupaye udhaar baaki aahe, ${people} lokanvar.`,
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
  options: {
    yes: (l: Lang) => ({ hi: "Haan", mr: "Ho", en: "Yes" })[l],
    no: (l: Lang) => ({ hi: "Nahi", mr: "Nahi", en: "No" })[l],
    skip: (l: Lang) => ({ hi: "Skip (bina number)", mr: "Skip (number nako)", en: "Skip (no number)" })[l],
    newCustomer: (l: Lang) => ({ hi: "Naya customer", mr: "Navin customer", en: "New customer" })[l],
  },
};

/** WhatsApp reminder text in the customer's language. */
export function reminderMessage(lang: Lang, name: string, shop: string, amount: number, upi: string): string {
  return {
    hi: `Namaste ${name}, ${shop} mein aapka ₹${inr(amount)} udhaar baaki hai. Kripya is link se UPI payment karein: ${upi} Dhanyavaad!`,
    mr: `Namaskar ${name}, ${shop} madhye tumche ₹${inr(amount)} udhaar baaki aahe. Krupaya ya link ne UPI payment kara: ${upi} Dhanyavaad!`,
    en: `Hello ${name}, ₹${inr(amount)} is due at ${shop}. Please pay by UPI using this link: ${upi} Thank you!`,
  }[lang];
}

export function upiLink(upiId: string, shopName: string, amount: number, customerId: number): string {
  // Built by hand to keep the field order from the spec.
  return `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(shopName)}&am=${amount.toFixed(2)}&tn=MUNIM-${customerId}`;
}

export function waLink(phone: string, message: string): string {
  const digits = phone.replace(/\D/g, "").replace(/^(91)?(?=\d{10}$)/, "");
  return `https://wa.me/91${digits}?text=${encodeURIComponent(message)}`;
}
