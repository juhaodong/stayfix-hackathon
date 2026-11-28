/**
 * What must not leave the team about a guest: their name, a phone number, an email address.
 * Playbooks (checked before a proposal is stored and again before it is published; what a
 * model reads is redacted first) and documents (a paper for someone outside the team that
 * waits for a person warns when it mentions any of these) use the same rules.
 */

const PHONE = /\+?\d[\d\s\-/().]{5,}\d/g;
const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
const digits = (s: string) => s.replace(/\D/g, "").length;

/** A name part of one character in a script that writes names that short ("王", "김"); a Latin or Cyrillic initial is not one. */
const ONE_CHARACTER_NAME = /^[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]$/u;

/** The parts of guests' names worth looking for: "Anna Test" → ["Anna", "Test"], "王 芳" → ["王", "芳"]. */
export function nameParts(names: (string | null | undefined)[]): string[] {
  return [...new Set(names.flatMap((n) => (n ?? "").split(/[\s\-,.]+/)).map((w) => w.trim()).filter((w) => w.length >= 2 || ONE_CHARACTER_NAME.test(w)))];
}

const nameRegex = (part: string) => new RegExp(`(^|[^\\p{L}])${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^\\p{L}]|$)`, "iu");

/** What in these texts looks like a guest's name, a phone number or an email address. */
export function privacyProblems(texts: string[], guestNames: (string | null | undefined)[]): string[] {
  const parts = nameParts(guestNames);
  const problems = new Set<string>();
  for (const t of texts) {
    for (const part of parts) if (nameRegex(part).test(t)) problems.add(`a guest's name ("${part}")`);
    if ([...t.matchAll(PHONE)].some((m) => digits(m[0]) >= 7)) problems.add("a phone number");
    if (EMAIL.test(t)) problems.add("an email address");
    EMAIL.lastIndex = 0;
  }
  return [...problems];
}

/** Every string in a value (a playbook as JSON, a list of lines). */
export function allTexts(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(allTexts);
  if (value && typeof value === "object") return Object.values(value).flatMap(allTexts);
  return [];
}

const TITLE = "(?:(?:mr|mrs|ms|miss|dr|herr|frau)\\.?\\s+)?";

/**
 * Guests' names become "the guest": each part of a name on its own (first name, surname), with "Ms",
 * "Herr" … before it, case-insensitive, as whole words in any script ("Chloé", "Ms Tanaka").
 * The owner portal and the redaction for models use this one rule.
 */
export function maskNames(text: string, guestNames: (string | null | undefined)[]): string {
  let out = text;
  for (const part of nameParts(guestNames).sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(`(^|[^\\p{L}])${TITLE}${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=[^\\p{L}]|$)`, "giu"), "$1the guest");
  }
  return out.replace(/\bthe guest(?:\s+the guest)+\b/gi, "the guest");
}

/** For a model: guests' names become "the guest", contact details go. */
export function redact(text: string, guestNames: (string | null | undefined)[]): string {
  return maskNames(text.replace(EMAIL, "[email]").replace(PHONE, (m) => (digits(m) >= 7 ? "[phone]" : m)), guestNames);
}
