import { key, tokenize } from "./normalize";

/* ------------------------------------------------------------------------ *
 * Lookup tables. Hindi and Marathi number words are irregular, so every
 * number 1–99 is listed with its common Roman spellings. Devanagari input is
 * transliterated before lookup, so it needs no separate table.
 * ------------------------------------------------------------------------ */

const HINDI: Record<number, string[]> = {
  1: ["ek"], 2: ["do", "dho"], 3: ["teen", "tin"], 4: ["chaar", "char"], 5: ["paanch", "panch"],
  6: ["chhah", "chah", "chheh", "chhai"], 7: ["saat"], 8: ["aath", "aat"], 9: ["nau"], 10: ["das", "dus"],
  11: ["gyaarah", "gyarah", "gyara", "gyaara", "igyarah"], 12: ["baarah", "barah", "bara", "baara"],
  13: ["terah", "tera"], 14: ["chaudah", "chauda", "chodah", "choda"], 15: ["pandrah", "pandra", "pundrah", "pandhrah"],
  16: ["solah", "sola"], 17: ["satrah", "satra", "sattrah", "satraa"], 18: ["athaarah", "atharah", "athara", "attharah", "atharaa"],
  19: ["unnees", "unees", "unnis", "unis"], 20: ["bees", "bis"],
  21: ["ikkees", "ikkis", "ikis"], 22: ["baees", "bais", "baais", "baaees"], 23: ["teis", "teees", "teyis", "taees"],
  24: ["chaubees", "chaubis", "chobis", "chaubbis"], 25: ["pachchees", "pachees", "pachis", "pacchis", "pachchis"],
  26: ["chhabbees", "chhabbis", "chabbis", "chhabis"], 27: ["sattaees", "sattais", "satais", "sattaais"],
  28: ["atthaees", "atthais", "athais", "athaees"], 29: ["untees", "untis", "unatees", "unattees", "unatis"],
  30: ["tees", "tis"], 31: ["iktees", "ikattees", "iktis", "ikattis", "ikatis"], 32: ["battees", "battis", "batis"],
  33: ["taintees", "taintis", "tentis", "tetees"], 34: ["chauntees", "chauntis", "chautis", "chontis"],
  35: ["paintees", "paintis", "pentis", "paitis"], 36: ["chhattees", "chhattis", "chattis"],
  37: ["saintees", "saintis", "sentis"], 38: ["adtees", "adtis", "artees", "artis", "adhtis"],
  39: ["untaalees", "untalis", "unchalis", "untaalis"], 40: ["chaalees", "chalis", "chaalis"],
  41: ["iktaalees", "iktalis", "iktaalis"], 42: ["bayaalees", "bayalis", "byalis", "beyalis"],
  43: ["taintaalees", "taintalis", "tentalis"], 44: ["chauvaalees", "chauvalis", "chavalis", "chawalis"],
  45: ["paintaalees", "paintalis", "pentalis"], 46: ["chhiyaalees", "chhiyalis", "chiyalis"],
  47: ["saintaalees", "saintalis", "sentalis"], 48: ["adtaalees", "adtalis", "artalis"],
  49: ["unchaas", "unchas", "unanchas"], 50: ["pachaas", "pachas", "pachchas"],
  51: ["ikyaavan", "ikyavan", "ikkyavan"], 52: ["baavan", "bavan"], 53: ["tirpan", "tirepan", "trepan"],
  54: ["chauvan", "chovan", "chauvvan"], 55: ["pachpan"], 56: ["chhappan", "chappan"],
  57: ["sattaavan", "sattavan"], 58: ["atthaavan", "athavan", "atthavan"], 59: ["unsath", "unsaath", "unasath"],
  60: ["saath"], 61: ["iksath", "iksaath"], 62: ["baasath", "basath"], 63: ["tirsath", "tresath", "tiresath"],
  64: ["chausath", "chosath", "chaunsath"], 65: ["painsath", "pensath"], 66: ["chhiyaasath", "chhiyasath", "chiyasath"],
  67: ["sadsath", "sarsath", "sadasath"], 68: ["adsath", "arsath", "adasath"], 69: ["unhattar", "unattar", "unahattar"],
  70: ["sattar"], 71: ["ikhattar", "ikattar"], 72: ["bahattar", "behattar"], 73: ["tihattar", "tehattar"],
  74: ["chauhattar", "chohattar"], 75: ["pachhattar", "pachattar"], 76: ["chhihattar", "chihattar", "chhiyattar"],
  77: ["satattar", "sathattar", "sathhattar"], 78: ["athattar", "athhattar"], 79: ["unaasi", "unasi", "unyasi"],
  80: ["assi", "asi", "assee"], 81: ["ikyaasi", "ikyasi"], 82: ["bayaasi", "byasi", "bayasi"],
  83: ["tiraasi", "tirasi"], 84: ["chauraasi", "chaurasi"], 85: ["pachaasi", "pachasi"],
  86: ["chhiyaasi", "chhiyasi", "chiyasi"], 87: ["sataasi", "satasi", "sattasi"], 88: ["athaasi", "athasi", "atthasi"],
  89: ["navaasi", "navasi", "nevasi"], 90: ["nabbe", "nabe", "nabbey"], 91: ["ikyaanave", "ikyanve", "ikyanave"],
  92: ["baanave", "banve", "baanve"], 93: ["tiraanave", "tiranve"], 94: ["chauraanave", "chauranve"],
  95: ["pachaanave", "pachanve"], 96: ["chhiyaanave", "chhiyanve", "chiyanve"], 97: ["sattaanave", "sattanve"],
  98: ["atthaanave", "athanve", "atthanve"], 99: ["ninyaanave", "ninyanve", "ninnyanve"],
};

const MARATHI: Record<number, string[]> = {
  1: ["ek"], 2: ["don"], 3: ["teen"], 4: ["chaar"], 5: ["paach", "pach"], 6: ["saha"], 7: ["saat"], 8: ["aath"],
  9: ["nau"], 10: ["daha"], 11: ["akra", "akara"], 12: ["bara"], 13: ["tera"], 14: ["chauda"], 15: ["pandhra"],
  16: ["sola", "sol"], 17: ["satra"], 18: ["athra", "athara"], 19: ["ekonis", "ekonees"], 20: ["vees", "vis"],
  21: ["ekvis", "ekvees"], 22: ["bavis", "baavees"], 23: ["tevis", "tevees"], 24: ["chovis", "chovees"],
  25: ["panchvis", "panchvees"], 26: ["savvis", "savvees"], 27: ["sattavis", "sattavees"], 28: ["atthavis", "atthavees"],
  29: ["ekonatis", "ekunatis"], 30: ["tees"], 31: ["ekatis", "ekatees"], 32: ["battis"], 33: ["tetis", "tehetis"],
  34: ["chautis"], 35: ["pastis", "pastees"], 36: ["chattis"], 37: ["sadotis", "sadatis"], 38: ["adotis", "adatis"],
  39: ["ekonchalis", "ekunchalis"], 40: ["chalis", "chaalees"], 41: ["ekechalis"], 42: ["bechalis"],
  43: ["tretalis", "trechalis"], 44: ["chavvechalis"], 45: ["pantalis"], 46: ["sehechalis"], 47: ["sattechalis"],
  48: ["attechalis"], 49: ["ekonpannas"], 50: ["pannas"], 51: ["ekkavanna"], 52: ["bavanna"], 53: ["trepanna"],
  54: ["chopanna"], 55: ["pachpanna"], 56: ["chappanna"], 57: ["sattavanna"], 58: ["atthavanna"], 59: ["ekonsath"],
  60: ["saath"], 61: ["eksashth", "eksath"], 62: ["basashth", "basath"], 63: ["tresashth"], 64: ["chausashth"],
  65: ["pasashth"], 66: ["sahasashth"], 67: ["sadusashth"], 68: ["adusashth"], 69: ["ekunsattar"], 70: ["sattar"],
  71: ["ekahattar"], 72: ["bahattar"], 73: ["tryahattar"], 74: ["chauryahattar"], 75: ["pachhattar"],
  76: ["shahattar"], 77: ["sattyahattar"], 78: ["atthyahattar"], 79: ["ekonainshi"], 80: ["aenshi", "ainshi"],
  81: ["ekyaanshi"], 82: ["byaanshi"], 83: ["tryaanshi"], 84: ["chauryaanshi"], 85: ["pachyaanshi"],
  86: ["shahaanshi"], 87: ["sattyaanshi"], 88: ["atthyaanshi"], 89: ["ekonnavvad"], 90: ["navvad"],
  91: ["ekyaannav"], 92: ["byaannav"], 93: ["tryaannav"], 94: ["chauryaannav"], 95: ["pachyaannav"],
  96: ["shahaannav"], 97: ["sattyaannav"], 98: ["atthyaannav"], 99: ["navvyaannav"],
};

const ENGLISH: Record<number, string[]> = {
  1: ["one"], 2: ["two"], 3: ["three"], 4: ["four"], 5: ["five"], 6: ["six"], 7: ["seven"], 8: ["eight"],
  9: ["nine"], 10: ["ten"], 11: ["eleven"], 12: ["twelve"], 13: ["thirteen"], 14: ["fourteen"], 15: ["fifteen"],
  16: ["sixteen"], 17: ["seventeen"], 18: ["eighteen"], 19: ["nineteen"], 20: ["twenty"], 30: ["thirty"],
  40: ["forty", "fourty"], 50: ["fifty"], 60: ["sixty"], 70: ["seventy"], 80: ["eighty"], 90: ["ninety"],
};

const MULTIPLIERS: Record<string, number> = {};
for (const w of ["sau", "sao", "shambhar", "shembhar", "hundred"]) MULTIPLIERS[key(w)] = 100;
for (const w of ["hazaar", "hajar", "hazar", "hajaar", "thousand"]) MULTIPLIERS[key(w)] = 1000;
for (const w of ["lakh", "lac", "laakh", "lakhs", "lacs"]) MULTIPLIERS[key(w)] = 100000;

/** Fractions that modify the number that follows ("saade teen" = 3.5). */
const PREFIX_FRACTIONS: Record<string, number> = {};
for (const w of ["sava", "savva", "sawa"]) PREFIX_FRACTIONS[key(w)] = 0.25;
for (const w of ["saade", "sade", "saadhe", "sadhe", "saadey"]) PREFIX_FRACTIONS[key(w)] = 0.5;
for (const w of ["paune", "pone", "paun", "pauney"]) PREFIX_FRACTIONS[key(w)] = -0.25;

/** Fractions that are numbers by themselves. */
const STANDALONE_FRACTIONS: Record<string, number> = {};
for (const w of ["dedh", "derh", "dedd", "deed", "did", "dirh"]) STANDALONE_FRACTIONS[key(w)] = 1.5;
for (const w of ["dhai", "dhaai", "adhai", "adich", "adhich", "adeech"]) STANDALONE_FRACTIONS[key(w)] = 2.5;

/** "adha" (half) is a number only right before sau/hazaar ("adha sau" = 50); "adha kilo" stays a quantity. */
const HALF = new Set(["adha", "aadha", "aadhaa", "adhaa", "aadhe", "adhe", "aada", "half"].map((w) => key(w)));

/** "do" (2) is also the verb "give/do" ("likh do", "hata do"); only count it next to a multiplier or fraction. */
const WEAK_NUMBERS = new Set([key("do"), key("dho")]);

export const SMALL_NUMBERS: Record<string, number> = {};
function addTable(t: Record<number, string[]>) {
  for (const [n, words] of Object.entries(t)) {
    for (const w of words) {
      const k = key(w);
      const prev = SMALL_NUMBERS[k];
      if (prev !== undefined && prev !== Number(n)) {
        throw new Error(`number table collision: "${w}" is ${prev} and ${n}`);
      }
      SMALL_NUMBERS[k] = Number(n);
    }
  }
}
addTable(HINDI);
addTable(MARATHI);
addTable(ENGLISH);

/** Easily confused pairs (by word): heard word → the other value it could be. */
const CONFUSABLE_PAIRS: Array<[number, number, string[], string[]]> = [
  [17, 70, ["satrah", "satra", "sattrah", "satraa", "seventeen"], ["sattar", "seventy"]],
  [15, 50, ["pandrah", "pandra", "pundrah", "pandhrah", "pandhra", "fifteen"], ["pachaas", "pachas", "pachchas", "pannas", "fifty"]],
  [19, 29, ["unnees", "unees", "unnis", "unis"], ["untees", "untis", "unatees", "unattees", "unatis"]],
  [19, 90, ["nineteen"], ["ninety"]],
  [13, 30, ["thirteen"], ["thirty"]],
  [14, 40, ["fourteen"], ["forty", "fourty"]],
  [16, 60, ["sixteen"], ["sixty"]],
  [18, 80, ["eighteen"], ["eighty"]],
];
const CONFUSABLE: Record<string, number> = {};
for (const [a, b, aw, bw] of CONFUSABLE_PAIRS) {
  for (const w of aw) CONFUSABLE[key(w)] = b;
  for (const w of bw) CONFUSABLE[key(w)] = a;
}

const CORRECTION_WORDS = new Set(["nahi", "nahin", "nai", "nako", "no", "not", "galat", "matlab", "sorry"].map(key));
const FILLER_IN_NUMBER = new Set(["and", "aur"].map(key));

/* ------------------------------------------------------------------------ */

export interface NumberPhrase {
  value: number;
  /** Token index range [start, end) in the token list. */
  start: number;
  end: number;
  /** Values this phrase could be if a confusable word was misheard. */
  alternatives: number[];
}

type Tok =
  | { t: "num"; v: number; small: boolean; digits: boolean; word: string; weak: boolean }
  | { t: "mul"; v: number }
  | { t: "pre"; v: number }
  | { t: "frac"; v: number }
  | { t: "and" }
  | { t: "other" };

function classify(tok: string): Tok {
  if (/^\d+(\.\d+)?$/.test(tok)) {
    const v = Number(tok);
    return { t: "num", v, small: v < 100 && !tok.includes("."), digits: true, word: tok, weak: false };
  }
  const k = key(tok);
  if (SMALL_NUMBERS[k] !== undefined) return { t: "num", v: SMALL_NUMBERS[k], small: true, digits: false, word: k, weak: WEAK_NUMBERS.has(k) };
  if (MULTIPLIERS[k] !== undefined) return { t: "mul", v: MULTIPLIERS[k] };
  if (PREFIX_FRACTIONS[k] !== undefined) return { t: "pre", v: PREFIX_FRACTIONS[k] };
  if (STANDALONE_FRACTIONS[k] !== undefined) return { t: "frac", v: STANDALONE_FRACTIONS[k] };
  if (FILLER_IN_NUMBER.has(k)) return { t: "and" };
  return { t: "other" };
}

/** Evaluate a run of number tokens with Indian place values. */
function evaluate(toks: Tok[]): number | null {
  let total = 0;
  let current = 0;
  let pending = 0; // prefix fraction waiting for its number
  let prevSmall = false; // previous token was a bare small number (for "one twenty")
  let lastWasNum = false; // previous token was a number with no multiplier after it
  let any = false;
  for (const tk of toks) {
    if (tk.t === "num" || tk.t === "frac") {
      let v = tk.v;
      if (pending) { v += pending; pending = 0; }
      if (tk.t === "num" && prevSmall && current > 0 && current < 10 && tk.v >= 10 && tk.v < 100 && Number.isInteger(current)) {
        current = current * 100 + v; // "one twenty" = 120, "do pachaas" = 250
      } else if (tk.t === "num" && current > 0 && current % 10 === 0 && current < 100 && tk.v < 10 && prevSmall) {
        current += v; // "twenty five"
      } else if (lastWasNum) {
        return null; // two unrelated numbers in a row ("120 210")
      } else {
        current += v;
      }
      prevSmall = tk.t === "num" && tk.small && !tk.digits;
      lastWasNum = true;
      any = true;
    } else if (tk.t === "mul") {
      let base = current || 1;
      if (pending) { base = (current || 1) + pending; pending = 0; }
      if (tk.v === 100) {
        current = base * 100;
      } else {
        total += base * tk.v;
        current = 0;
      }
      prevSmall = false;
      lastWasNum = false;
      any = true;
    } else if (tk.t === "pre") {
      if (lastWasNum) return null; // "120 saade teen sau": a new number starts
      pending = tk.v;
      prevSmall = false;
    }
  }
  if (!any) return null;
  const v = total + current;
  return Math.round(v * 100) / 100;
}

/** Find every number phrase in a token list. */
export function findNumbers(tokens: string[]): NumberPhrase[] {
  const cls = tokens.map(classify);
  for (let n = 0; n + 1 < cls.length; n++) {
    if (cls[n].t === "other" && HALF.has(key(tokens[n])) && cls[n + 1].t === "mul") cls[n] = { t: "frac", v: 0.5 };
  }
  const out: NumberPhrase[] = [];
  let i = 0;
  while (i < cls.length) {
    const c = cls[i];
    const starts = c.t === "num" || c.t === "mul" || c.t === "pre" || c.t === "frac";
    if (!starts) { i++; continue; }
    let j = i;
    // Greedily take number-ish tokens; "and" only between number tokens.
    while (j < cls.length) {
      const cj = cls[j];
      if (cj.t === "num" || cj.t === "mul" || cj.t === "pre" || cj.t === "frac") { j++; continue; }
      if (cj.t === "and" && j > i && j + 1 < cls.length && ["num", "mul", "frac"].includes(cls[j + 1].t) && cls[j - 1].t === "mul") { j++; continue; }
      break;
    }
    // Split runs where two complete numbers sit side by side ("120 210").
    let segStart = i;
    let k = i;
    const segments: Array<[number, number]> = [];
    while (k < j) {
      const run = cls.slice(segStart, k + 1);
      if (evaluate(run) === null && k > segStart) {
        segments.push([segStart, k]);
        segStart = k;
      }
      k++;
    }
    segments.push([segStart, j]);
    for (const [s, e] of segments) {
      const run = cls.slice(s, e);
      // A lone weak word ("do") is a verb, not a number.
      const meaningful = run.filter((x) => x.t !== "and");
      if (meaningful.length === 1 && meaningful[0].t === "num" && meaningful[0].weak) continue;
      if (meaningful.every((x) => x.t === "pre")) continue;
      // "do" right before a non-number word that is a verb context is still weak, unless next to a multiplier/fraction
      if (meaningful.some((x) => x.t === "num" && x.weak)) {
        const hasMulOrFrac = meaningful.some((x) => x.t === "mul" || x.t === "pre" || x.t === "frac");
        if (!hasMulOrFrac && meaningful.length > 1) {
          // e.g. "120 do" — drop the weak trailing word
          const idx = run.findIndex((x) => x.t === "num" && x.weak);
          const without = run.filter((_, n) => n !== idx);
          const v = evaluate(without);
          if (v !== null && v > 0) out.push({ value: v, start: s, end: e, alternatives: [] });
          continue;
        }
      }
      const value = evaluate(run);
      if (value === null || value <= 0) continue;
      // Alternatives for misheard confusable words.
      const alts: number[] = [];
      run.forEach((x, n) => {
        if (x.t === "num" && !x.digits && CONFUSABLE[x.word] !== undefined) {
          const swapped = run.slice();
          swapped[n] = { ...x, v: CONFUSABLE[x.word], small: true };
          const alt = evaluate(swapped);
          if (alt !== null && alt !== value && !alts.includes(alt)) alts.push(alt);
        }
      });
      out.push({ value, start: s, end: e, alternatives: alts });
    }
    i = j;
  }
  return out;
}

export interface AmountResult {
  amount: number | null;
  /** All candidate amounts (the chosen one first) when the choice is unsure. */
  alternatives: number[];
  /** True if the sentence corrected itself ("120 nahi, 210"). */
  corrected: boolean;
  /** True if several numbers appeared with no correction word to choose between them. */
  multiple: boolean;
  phrases: NumberPhrase[];
}

/**
 * Pick the amount from tokens: the last number after a correction word
 * ("nahi") if there is one, otherwise the only number.
 */
export function pickAmount(tokens: string[], phrases = findNumbers(tokens)): AmountResult {
  if (phrases.length === 0) return { amount: null, alternatives: [], corrected: false, multiple: false, phrases };
  let lastCorrection = -1;
  tokens.forEach((t, i) => { if (CORRECTION_WORDS.has(key(t))) lastCorrection = i; });
  const before = lastCorrection >= 0 ? phrases.filter((p) => p.start < lastCorrection) : [];
  const after = lastCorrection >= 0 ? phrases.filter((p) => p.start > lastCorrection) : [];
  if (after.length > 0) {
    const chosen = after[after.length - 1];
    return {
      amount: chosen.value,
      alternatives: chosen.alternatives.length ? [chosen.value, ...chosen.alternatives] : [],
      corrected: before.length > 0,
      multiple: false,
      phrases,
    };
  }
  if (phrases.length === 1) {
    const p = phrases[0];
    return { amount: p.value, alternatives: p.alternatives.length ? [p.value, ...p.alternatives] : [], corrected: false, multiple: false, phrases };
  }
  // Several numbers and no correction word: take the last one but flag it.
  const last = phrases[phrases.length - 1];
  const all = [last.value, ...phrases.slice(0, -1).map((p) => p.value).reverse()];
  return { amount: last.value, alternatives: Array.from(new Set(all)), corrected: false, multiple: true, phrases };
}

/** Parse the amount (in rupees) from free text, or null if there is none. */
export function parseAmount(text: string): number | null {
  return pickAmount(tokenize(text)).amount;
}

/**
 * Pull a 10-digit Indian mobile number from speech: digit strings and spoken
 * single digits ("nau aath saat ...") are concatenated.
 */
export function parsePhone(text: string): string | null {
  const tokens = tokenize(text);
  let digits = "";
  for (const t of tokens) {
    if (/^\d+$/.test(t)) { digits += t; continue; }
    const k = key(t);
    const n = SMALL_NUMBERS[k];
    if (n !== undefined && n < 10) { digits += String(n); continue; }
    if (k === key("zero") || k === key("shunya") || k === key("shoonya")) { digits += "0"; continue; }
  }
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}
