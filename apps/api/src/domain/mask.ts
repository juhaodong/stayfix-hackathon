/**
 * Text with its codes masked (a message from the history, a knowledge entry, a mail): every code and password the seed knows, a digit run
 * after a code word, and the password after a Wi-Fi network's name ("Wifi: Lindenhof-31 / ****").
 */
export function maskSecrets(text: string, known: readonly string[]): string {
  let out = text;
  for (const k of [...known].filter((x) => x.length >= 4).sort((a, b) => b.length - a.length)) out = out.split(k).join("••••");
  out = out.replace(/(\b(?:code|pin|password|passwort)\b[^\n\d]{0,40})(?!(?:19|20)\d{2}(?!\d))(\d{4,8})(#?)/gi, (_m, a: string) => `${a}••••`);
  out = out.replace(/(\bwi-?fi\b[^\n/]{0,40}\/\s*)(\S+)/gi, (_m, a: string) => `${a}••••`);
  return out;
}
