/**
 * Text with its codes masked (a message from the history, a knowledge entry, a mail): every code and password the seed knows, a digit run
 * after a code word, and the password after a Wi-Fi network's name ("Wifi: Lindenhof-31 / ****").
 */
/** The words right before a number that say it is a year ("changed in 2026"), not a code. */
const YEAR_SAID = /\b(?:in|since|from|until|of|year|seit|im|jahr)\s*$/i;

export function maskSecrets(text: string, known: readonly string[]): string {
  let out = text;
  for (const k of [...known].filter((x) => x.length >= 4).sort((a, b) => b.length - a.length)) out = out.split(k).join("••••");
  out = out.replace(/(\b(?:code|pin|password|passwort)\b[^\n\d]{0,40})(\d{4,8})(#?)/gi, (m, a: string, digits: string) => (YEAR_SAID.test(a) && /^(?:19|20)\d{2}$/.test(digits) ? m : `${a}••••`));
  out = out.replace(/(\bwi-?fi\b[^\n/]{0,40}\/\s*)(\S+)/gi, (_m, a: string) => `${a}••••`);
  return out;
}

const DIGIT_WORDS = ["zero|oh", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const GAP = "[\\s,.\\-\\u2013]*";
const charPattern = (c: string) => (/\d/.test(c) ? `(?:${c}|${DIGIT_WORDS[Number(c)]})` : c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
const ANY_DIGIT = `(?:\\d|${DIGIT_WORDS.join("|")})`;

/**
 * Words said on a call with their codes masked: a code read out one character at a time ("4, 7, 1, 9",
 * "four seven one nine", "4-7-1-9") is still the code.
 */
export function maskSaidSecrets(text: string, known: readonly string[]): string {
  let out = maskSecrets(text, known);
  for (const k of [...known].filter((x) => x.length >= 4).sort((a, b) => b.length - a.length)) {
    const chars = [...k].filter((c) => !/[\s,.\-\u2013]/.test(c));
    if (chars.length >= 4) out = out.replace(new RegExp(chars.map(charPattern).join(GAP), "gi"), "••••");
  }
  return out.replace(new RegExp(`(\\b(?:code|pin|password|passwort)\\b[^\\n\\d]{0,40}?)${ANY_DIGIT}(?:${GAP}${ANY_DIGIT}){3,7}\\b`, "gi"), (_m, a: string) => `${a}••••`);
}
