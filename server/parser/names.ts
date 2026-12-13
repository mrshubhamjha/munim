import { key } from "./normalize";
import { transliterate } from "./translit";

export const TITLES = new Set(
  ["ji", "jee", "bhai", "bhaiya", "bhaiyya", "didi", "di", "aunty", "auntie", "anti", "uncle", "seth", "sethji", "saab", "sahab", "sir", "madam", "tai", "kaka", "mama", "chacha", "bhau", "dada", "bai"].map(key),
);

/** Lowercase Roman key for a name with titles removed: "Sunita didi" → "sunita". */
export function nameKey(name: string): string {
  const words = transliterate(name).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const kept = words.filter((w) => !TITLES.has(key(w)));
  return (kept.length ? kept : words).map(key).join(" ");
}

export function jaroWinkler(a: string, b: string): number {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  const window = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const aM = new Array(a.length).fill(false);
  const bM = new Array(b.length).fill(false);
  let m = 0;
  for (let i = 0; i < a.length; i++) {
    const lo = Math.max(0, i - window);
    const hi = Math.min(b.length - 1, i + window);
    for (let j = lo; j <= hi; j++) {
      if (!bM[j] && a[i] === b[j]) { aM[i] = bM[j] = true; m++; break; }
    }
  }
  if (m === 0) return 0;
  let t = 0;
  let k = 0;
  for (let i = 0; i < a.length; i++) {
    if (!aM[i]) continue;
    while (!bM[k]) k++;
    if (a[i] !== b[k]) t++;
    k++;
  }
  const jaro = (m / a.length + m / b.length + (m - t / 2) / m) / 3;
  let prefix = 0;
  while (prefix < 4 && a[prefix] === b[prefix]) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}

export function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

/** Indic phonetic key: first letter, then consonant classes with vowels dropped. */
export function phoneticKey(s: string): string {
  const w = key(s).replace(/\s+/g, "");
  if (!w) return "";
  const first = w[0];
  const rest = w
    .slice(1)
    .replace(/chh|ch/g, "c")
    .replace(/sh/g, "s")
    .replace(/([kgtdpbj])h/g, "$1")
    .replace(/[aeiouy]/g, "")
    .replace(/h/g, "")
    .replace(/q/g, "k")
    .replace(/(.)\1+/g, "$1");
  return first + rest;
}

/**
 * Similarity 0–1 between a heard name and a known name. Exact (after
 * normalisation) is 1. Otherwise the mean of Jaro-Winkler and normalised edit
 * similarity, raised to 0.9 when the phonetic keys agree.
 */
export function nameScore(heard: string, known: string): number {
  const a = nameKey(heard);
  const b = nameKey(known);
  if (!a || !b) return 0;
  if (a === b) return 1;
  // Compare against the first word too, so "Sunita" matches "Sunita Sharma".
  const candidates = [b, b.split(" ")[0]];
  let best = 0;
  for (const c of candidates) {
    const jw = jaroWinkler(a, c);
    const lev = 1 - levenshtein(a, c) / Math.max(a.length, c.length);
    let s = (jw + lev) / 2;
    // Same sound ("Pinki" / "Pinky"). With only two consonants ("Mohan" / "Munna" are both M-N)
    // that's too little to go on: ask instead of matching.
    const pk = phoneticKey(a);
    if (pk === phoneticKey(c)) s = Math.max(s, pk.length >= 3 ? 0.9 : 0.8);
    if (a === c) s = c === b ? 1 : 0.97;
    best = Math.max(best, s);
  }
  return Math.round(best * 1000) / 1000;
}

export interface NamedCustomer {
  id: number;
  name: string;
  tag?: string | null;
  aliases?: string[];
}

export interface NameMatch<C extends NamedCustomer = NamedCustomer> {
  customer: C;
  score: number;
  via: string;
}

export const MATCH = 0.9;
export const ASK = 0.75;

export type MatchDecision<C extends NamedCustomer = NamedCustomer> =
  | { kind: "match"; match: NameMatch<C> }
  | { kind: "ask"; options: NameMatch<C>[] }
  | { kind: "new" };

/** Score every customer (by name and aliases), best first. */
export function rankCustomers<C extends NamedCustomer>(heard: string, customers: C[], tag?: string | null): NameMatch<C>[] {
  const out: NameMatch<C>[] = [];
  for (const c of customers) {
    let best = { score: nameScore(heard, c.name), via: c.name };
    for (const a of c.aliases ?? []) {
      const s = nameScore(heard, a);
      if (s > best.score) best = { score: s, via: a };
    }
    // A matching tag ("chashme wala") breaks ties between similar names.
    if (tag && c.tag && nameScore(tag, c.tag) >= 0.85) best.score = Math.min(1, best.score + 0.05);
    out.push({ customer: c, ...best });
  }
  return out.sort((x, y) => y.score - x.score);
}

/**
 * ≥ 0.9 is a match, 0.75–0.9 means ask, below 0.75 is a new customer. A
 * non-exact match with another candidate ≥ 0.75 also asks ("Rakes" → Ramesh
 * or Rakesh?), so Munim never guesses silently between similar names.
 */
export function matchCustomer<C extends NamedCustomer>(heard: string, customers: C[], tag?: string | null): MatchDecision<C> {
  const ranked = rankCustomers(heard, customers, tag);
  const best = ranked[0];
  if (!best || best.score < ASK) return { kind: "new" };
  const close = ranked.filter((r) => r.score >= ASK);
  if (best.score >= 1) {
    const exact = ranked.filter((r) => r.score >= 1);
    return exact.length === 1 ? { kind: "match", match: best } : { kind: "ask", options: exact };
  }
  if (best.score >= MATCH && close.length === 1) return { kind: "match", match: best };
  return { kind: "ask", options: close.slice(0, 3) };
}
