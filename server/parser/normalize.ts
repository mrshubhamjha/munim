import { transliterate } from "./translit";

/**
 * Phonetic-ish spelling key used to compare words regardless of common Roman
 * spelling variants: "udhaar" = "udhar", "bees" = "bis", "hazaar" = "hajar".
 */
export function key(word: string): string {
  return word
    .toLowerCase()
    .replace(/aa/g, "a")
    .replace(/ee|ii/g, "i")
    .replace(/oo|uu/g, "u")
    .replace(/w/g, "v")
    .replace(/z/g, "j")
    .replace(/ph/g, "f")
    .replace(/(.)\1+/g, "$1");
}

/**
 * English words that speech engines write in Devanagari ("रिमाइंडर", "व्हाट्सएप").
 * After transliteration they look like "rimaaindar", so map them back to the
 * English spelling the intent keywords use.
 */
const LOANWORDS_DEV: Record<string, string> = {
  "रिमाइंडर": "reminder", "रिमाइन्डर": "reminder", "रिमांइडर": "reminder", "रिमाईंडर": "reminder",
  "व्हाट्सएप": "whatsapp", "व्हाट्सऐप": "whatsapp", "वॉट्सऐप": "whatsapp", "वाट्सएप": "whatsapp", "व्हाट्सअप": "whatsapp", "वाट्सऐप": "whatsapp", "वॉट्सएप": "whatsapp",
  "मैसेज": "message", "मेसेज": "message", "मेसेज़": "message", "एसएमएस": "sms",
  "टोटल": "total", "बैलेंस": "balance", "बैलेन्स": "balance", "कैंसल": "cancel", "कैंसिल": "cancel", "कैन्सल": "cancel",
  "पेमेंट": "payment", "पेमेन्ट": "payment", "क्रेडिट": "credit", "पेड": "paid", "ओके": "ok", "ओक": "ok", "येस": "yes",
  "स्टॉप": "stop", "डिलीट": "delete", "अनडू": "undo", "अंडू": "undo", "स्किप": "skip", "रिसीव": "received", "सेंड": "send", "भेजिये": "bhejiye",
};
const LOANWORDS = new Map<string, string>();
for (const [dev, en] of Object.entries(LOANWORDS_DEV)) LOANWORDS.set(key(transliterate(dev)), en);
// Common Roman misspellings from speech engines.
for (const [w, en] of Object.entries({ watsapp: "whatsapp", whatsap: "whatsapp", watsap: "whatsapp", vatsap: "whatsapp", remainder: "reminder", reminde: "reminder", rimainder: "reminder", messege: "message", massage: "message", mesage: "message" })) {
  LOANWORDS.set(key(w), en);
}

/**
 * Normalise a transcript to lowercase Roman tokens. Devanagari is
 * transliterated, digits are unified, "₹120"/"120rs" are split, thousands
 * separators are removed and punctuation becomes token boundaries.
 * A "." or "…" pause is kept as its own token "." is not needed: we drop it.
 */
export function tokenize(text: string): string[] {
  let t = transliterate(text).toLowerCase();
  t = t.replace(/(\d),(?=\d)/g, "$1"); // 1,200 → 1200
  t = t.replace(/₹/g, " ₹ ");
  t = t.replace(/(\d)(rs|rupaye|rupees|rupay|rupaya|\/-)/g, "$1 $2");
  t = t.replace(/\brs\.?(?=\d)/g, "rs ");
  t = t.replace(/(\d+)\.(\d+)/g, "$1#$2"); // protect decimals
  t = t.replace(/[^\p{L}\p{N}#₹]+/gu, " ");
  t = t.replace(/#/g, ".");
  return t.split(/\s+/).filter(Boolean).map((w) => LOANWORDS.get(key(w)) ?? w);
}
