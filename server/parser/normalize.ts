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
  return t.split(/\s+/).filter(Boolean);
}
