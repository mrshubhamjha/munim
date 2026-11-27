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

/** "Munim, band karo" / "bas" / "stop": leave hands-free mode. */
export function isStopPhrase(command: string): boolean {
  return STOP.test(command.trim());
}
