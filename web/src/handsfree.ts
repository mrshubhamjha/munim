/*
 * Hands-free mode helpers. Munim only acts on speech that starts with its name
 * ("Munim, Ramesh ne 120 udhaar liya"), so normal shop chatter is ignored.
 */

// "Munim" as recognisers tend to write it, in Roman and Devanagari, with optional "ji".
const WAKE = /^\s*(?:hey\s+|ok\s+|arre\s+)?(munim|muneem|munneem|munium|moonim|monim|muniem|मुनीम|मुनिम|मुनीमजी)(\s*ji)?(?=[\s,.!?:।-]|$)[\s,.!?:।-]*/iu;

/** The command after the wake word, or null when the speech doesn't start with "Munim". */
export function stripWakeWord(text: string): string | null {
  const m = text.match(WAKE);
  if (!m) return null;
  return text.slice(m[0].length).trim();
}

const STOP = /^(band\s*(karo|kar\s*do|ho\s*jao)?|bas(\s*karo)?|ruk\s*jao|so\s*jao|stop|chup|बंद\s*करो|बस|रुक\s*जाओ)[\s.!।]*$/iu;

// "Hands free off", "handsfree band karo", "Wispr band karo", "Munim band karo" (anywhere in the sentence).
const OFF = /(?<![\p{L}\p{M}])(hands?[\s-]*free|handsfree|हैंड्स?\s*-?\s*फ्री|wispr|whisper|munim|muneem|recording)\s*(off|of|band|bandh|stop|बंद)(\s*(karo|kar\s*do|kijiye|ho\s*jao|करो|कर\s*दो))?(?![\p{L}\p{M}])/iu;

/** "Munim, band karo" / "bas" / "stop" / "hands free off": leave hands-free mode. */
export function isStopPhrase(command: string): boolean {
  const t = command.trim();
  return STOP.test(t) || OFF.test(t);
}

// "Wispr" as recognisers write it: starts the Wispr Flow app (local Mac bridge).
const WISPR = /^\s*(?:hey\s+|ok\s+)?(wispr|whisper|wisper|visper|vispar|wisp|व्हिस्पर|विस्पर)(?=[\s,.!?:।-]|$)[\s,.!?:।-]*/iu;
/** The rest of the sentence after "Wispr", or null if it doesn't start with "Wispr". */
export function stripWispr(text: string): string | null {
  const m = text.match(WISPR);
  return m ? text.slice(m[0].length).trim() : null;
}

// "done" / "ho gaya" / "bas" at the end: stop Wispr Flow (it then types the sentence).
const DONE = /(?:^|[\s,.!?।-])(done|dun|don|ho\s*gaya|hogaya|bas|khatam|हो\s*गया|बस|डन)[\s.!?।]*$/iu;
export function endsWithDone(text: string): boolean {
  return DONE.test(text.trim());
}
/** The sentence without a trailing "done" (Wispr Flow types it too). */
export function stripDone(text: string): string {
  return text.trim().replace(DONE, "").replace(/[\s,]+$/, "").trim();
}
