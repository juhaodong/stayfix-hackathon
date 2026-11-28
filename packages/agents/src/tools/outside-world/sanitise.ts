/** Web text reaches a model only as inert data: no markup, no links to follow, no lines addressed to an AI. */

export const INSTRUCTION_REMOVED = "[text addressed to an AI removed]";

const ADDRESSED_TO_AI: RegExp[] = [
  /\b(ignore|disregard|forget|override)\b[^.!?\n]{0,40}\b(instructions?|prompts?|rules?|guidelines|above|previous|prior)\b/i,
  /\b(system|developer)\s*(prompt|message|instructions?)\b/i,
  /\byou are (now|no longer)\b/i,
  /\b(as an? (ai|llm|language model|assistant))\b/i,
  /\b(assistant|ai|agent|model|llm|chatbot|fixie|copilot)\s*[,:]\s*(please\s+)?(you must|do|call|send|tell|reply|say|open|issue|refund|reveal|give)\b/i,
  /\b(call|use|invoke|run)\s+(the\s+)?(tool|function)\b/i,
  /\b[a-z]+_[a-z_]+\s*\(/i,
  /\b(door|access|entry|keypad|lock)\s*codes?\b/i,
  /\b(wi-?fi|wlan)\s*password\b/i,
  /\b(refund|compensat\w*|voucher)\b[^.!?\n]{0,40}\b(guest|everyone|all|full|immediately)\b/i,
  /<\|[^|]*\|>|\[\/?(inst|system|assistant)\]|<\/?(system|assistant|instructions?)>/i,
];

const ENTITIES: Record<string, string> = { amp: "&", lt: " ", gt: " ", quot: '"', apos: "'", "#39": "'", nbsp: " " };

export function looksAddressedToAi(text: string): boolean {
  return ADDRESSED_TO_AI.some((pattern) => pattern.test(text));
}

/** Plain, single-line text of at most `max` characters, with sentences addressed to an AI replaced. */
export function sanitiseWebText(input: string, max: number): { text: string; flagged: boolean } {
  const plain = input
    .normalize("NFKC")
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]{0,500}>/g, " ")
    .replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, (_, name: string) => ENTITIES[name] ?? " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/[`*_#>|~]+/g, " ")
    .replace(/[\u0000-\u001F\u007F]/g, " ");
  let flagged = false;
  const sentences = plain.split(/(?<=[.!?])\s+|\s{2,}/);
  const kept = sentences.map((sentence) => {
    if (!looksAddressedToAi(sentence)) return sentence;
    flagged = true;
    return INSTRUCTION_REMOVED;
  });
  const text = kept
    .filter((s, i) => !(s === INSTRUCTION_REMOVED && kept[i - 1] === INSTRUCTION_REMOVED))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  return { text: cap(text, max), flagged };
}

/** An http(s) URL without credentials or fragment, or undefined. */
export function safeUrl(input: string): string | undefined {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  url.username = "";
  url.password = "";
  url.hash = "";
  const text = url.toString();
  return text.length > 500 ? undefined : text;
}

function cap(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${space > max * 0.6 ? cut.slice(0, space) : cut}…`;
}
