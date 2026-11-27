/**
 * Devanagari → lowercase Roman (Hinglish-style) transliteration, with Hindi
 * schwa deletion so "रमेश" → "ramesh", "उनतीस" → "untees", "कमल" → "kamal".
 * Devanagari digits become Western digits. Non-Devanagari text passes through.
 */

const CONSONANTS: Record<string, string> = {
  "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "n",
  "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "n",
  "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n",
  "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
  "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m",
  "य": "y", "र": "r", "ल": "l", "ळ": "l", "व": "v",
  "श": "sh", "ष": "sh", "स": "s", "ह": "h",
  // precomposed nukta forms
  "क़": "q", "ख़": "kh", "ग़": "g", "ज़": "z", "ड़": "d", "ढ़": "dh", "फ़": "f", "य़": "y",
};

// Consonant + nukta (U+093C) combinations
const NUKTA_MAP: Record<string, string> = { "क": "q", "ख": "kh", "ग": "g", "ज": "z", "ड": "d", "ढ": "dh", "फ": "f", "य": "y" };

const VOWELS: Record<string, string> = {
  "अ": "a", "आ": "aa", "इ": "i", "ई": "ee", "उ": "u", "ऊ": "oo", "ऋ": "ri",
  "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au", "ऑ": "o", "ॲ": "e",
};

const MATRAS: Record<string, string> = {
  "ा": "aa", "ि": "i", "ी": "ee", "ु": "u", "ू": "oo", "ृ": "ri",
  "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ॉ": "o", "ॅ": "e",
};

const VIRAMA = "्";
const NUKTA = "़";
const ANUSVARA = "ं";
const CHANDRABINDU = "ँ";
const VISARGA = "ः";

const DEV_DIGITS = "०१२३४५६७८९";

type Unit =
  | { kind: "cons"; text: string; vowel: string | null; schwa: boolean } // schwa=true → inherent 'a'
  | { kind: "vowel"; text: string }
  | { kind: "nasal" }
  | { kind: "other"; text: string };

function isDevanagari(ch: string): boolean {
  const c = ch.codePointAt(0)!;
  return c >= 0x0900 && c <= 0x097f;
}

function translitWord(word: string): string {
  const chars = Array.from(word);
  const units: Unit[] = [];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (CONSONANTS[ch] !== undefined) {
      let text = CONSONANTS[ch];
      if (chars[i + 1] === NUKTA) {
        text = NUKTA_MAP[ch] ?? text;
        i++;
      }
      const next = chars[i + 1];
      if (next === VIRAMA) {
        units.push({ kind: "cons", text, vowel: null, schwa: false });
        i++;
      } else if (next !== undefined && MATRAS[next] !== undefined) {
        units.push({ kind: "cons", text, vowel: MATRAS[next], schwa: false });
        i++;
      } else {
        units.push({ kind: "cons", text, vowel: "a", schwa: true });
      }
    } else if (VOWELS[ch] !== undefined) {
      units.push({ kind: "vowel", text: VOWELS[ch] });
    } else if (ch === ANUSVARA || ch === CHANDRABINDU) {
      units.push({ kind: "nasal" });
    } else if (ch === VISARGA) {
      units.push({ kind: "other", text: "h" });
    } else if (ch === NUKTA) {
      // stray nukta: ignore
    } else {
      const d = DEV_DIGITS.indexOf(ch);
      units.push({ kind: "other", text: d >= 0 ? String(d) : isDevanagari(ch) ? "" : ch });
    }
  }

  // Schwa deletion, right to left (Ohala's rule): drop the final schwa, and a
  // medial schwa in the context V C _ C V where the following vowel is kept.
  const hasVowel = (u: Unit | undefined): boolean =>
    !!u && ((u.kind === "cons" && u.vowel !== null) || u.kind === "vowel");
  const consCount = units.filter((u) => u.kind === "cons").length;
  for (let i = units.length - 1; i >= 0; i--) {
    const u = units[i];
    if (u.kind !== "cons" || !u.schwa) continue;
    const isLast = units.slice(i + 1).every((x) => x.kind === "nasal" || x.kind === "other");
    if (isLast) {
      if (consCount > 1 || i > 0) u.vowel = null; // keep schwa on single-letter words like "न"
      continue;
    }
    const prev = units[i - 1];
    const next = units[i + 1];
    if (hasVowel(prev) && next && next.kind === "cons" && next.vowel !== null && i > 0) {
      u.vowel = null;
    }
  }

  let out = "";
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (u.kind === "cons") out += u.text + (u.vowel ?? "");
    else if (u.kind === "vowel") out += u.text;
    else if (u.kind === "nasal") {
      const next = units[i + 1];
      out += next && next.kind === "cons" && /^(p|ph|b|bh|m)$/.test(next.text) ? "m" : "n";
    } else out += u.text;
  }
  return out;
}

/** Transliterate any Devanagari in `text` to Roman; leave other text alone. */
export function transliterate(text: string): string {
  return text.replace(/[ऀ-ॿ]+/g, (w) => {
    // Danda and double danda are punctuation.
    if (/^[।॥]+$/.test(w)) return " ";
    return translitWord(w.replace(/[।॥]/g, " "));
  });
}
