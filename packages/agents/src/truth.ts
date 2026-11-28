import type { GuestCaseView } from "@stayfix/contracts";

/**
 * How the concierge's words are checked by plain rules: the guest's language, the safety net
 * on claims that someone is coming or working before anyone accepted, no time for a colleague's
 * answer, short case titles, team notes with only new facts. Which requests call a person is policy
 * and lives in @stayfix/playbook (person-calls.ts).
 */

// ---------------------------------------------------------------------------------------------
// The guest's language

export type Lang = "en" | "de" | "ja" | "ko" | "fr" | "es" | "it" | "nl" | "ru";

const LANG_NAME: Record<Lang, string> = {
  en: "English",
  de: "German",
  ja: "Japanese",
  ko: "Korean",
  fr: "French",
  es: "Spanish",
  it: "Italian",
  nl: "Dutch",
  ru: "Russian",
};

export const languageName = (l: Lang) => LANG_NAME[l];

/** The name of any language code ("de" → "German"); an unknown code as it is. */
export const languageNameOf = (code: string): string => (code in LANG_NAME ? LANG_NAME[code as Lang] : code);

/** Short words that mark a language in a chat message. "no" is English, Spanish and Italian alike. */
const STOPWORDS: Partial<Record<Lang, string[]>> = {
  en: "the is i not and my it we you can please still when no to of have there this what how it's don't doesn't someone come water hot".split(" "),
  de: "ich nicht und ist die der das ein eine mein meine bitte kein keine wir mit schnell schon noch auch wann kommt geht habe haben es immer funktioniert wohnung jemand bin sind wasser warm".split(" "),
  fr: "je le la les est pas et un une mon nous vous il encore quand merci ne ça toujours eau chaude".split(" "),
  es: "el la es y un una mi por favor cuando todavía tengo hay que está sigue no agua caliente funciona gracias hola nada".split(" "),
  it: "il la è non e un una mio per quando ancora ho c'è sono funziona no acqua calda grazie".split(" "),
  nl: "het de een ik niet en is mijn wanneer nog werkt water warm".split(" "),
};

/** A quoted passage (“…”, "…", „…“, «…»): the guest may quote an English app message. */
const QUOTE = /[“"„«‹][^”"“»›]{3,}[”"“»›]/u;

/** The language a message is written in, and whether that is clear (not a tie, not one word against another, no quote). */
export function detectLanguage(text: string): { lang: Lang | null; clear: boolean } {
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return { lang: "ja", clear: true };
  if (/\p{Script=Hangul}/u.test(text)) return { lang: "ko", clear: true };
  if (/[Ѐ-ӿ]/.test(text)) return { lang: "ru", clear: true };
  const quoted = QUOTE.test(text);
  const words = text.replace(new RegExp(QUOTE.source, "gu"), " ").toLowerCase().split(/[^\p{L}']+/u).filter(Boolean);
  const score = new Map<Lang, number>();
  for (const [lang, list] of Object.entries(STOPWORDS) as [Lang, string[]][]) {
    const set = new Set(list);
    score.set(lang, words.filter((w) => set.has(w)).length + (lang === "de" ? (text.match(/[äöüß]/gi)?.length ?? 0) : 0));
  }
  const [best, second] = [...score.entries()].sort((a, b) => b[1] - a[1]);
  if (!best || best[1] === 0 || (second && second[1] === best[1])) return { lang: null, clear: false };
  const clear = !quoted && best[1] >= 2 && best[1] >= 2 * (second?.[1] ?? 0);
  return { lang: best[0], clear };
}

/** The language a message is written in, or null when it does not say (too short, a tie). */
export const languageOf = (text: string): Lang | null => detectLanguage(text).lang;

/** The language of the guest's latest message, only when that is clear (for "answer in …"). */
export function clearLanguageOf(text: string | undefined): Lang | null {
  if (!text) return null;
  const d = detectLanguage(text);
  return d.clear ? d.lang : null;
}

/** The language the guest writes in: their latest message whose language is clear, else null. */
export function guestLanguage(guestTexts: string[]): Lang | null {
  for (const t of [...guestTexts].reverse()) {
    const l = clearLanguageOf(t);
    if (l) return l;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// The safety net: nobody is coming or working before somebody accepted

export type HelpView = Pick<GuestCaseView, "progress" | "playbookId"> | null | undefined;

/** The one state the net is for: a job the guest waits for was asked for and nobody has accepted it (`progress` "waiting"). */
export const netActive = (view: HelpView): boolean => view?.progress === "waiting";

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const L = "(?<![\\p{L}'])";
const R = "(?![\\p{L}])";

/** Claims, each with a person as the subject (never "the heating is coming on", "your confirmation will arrive"). */
function claimPatterns(names: string[]): { kind: "coming" | "working"; re: RegExp }[] {
  const n = names.filter((x) => x.length > 1).map(esc);
  const nameAlt = n.length ? `|${n.join("|")}` : "";
  const personEn = `${L}(?:(?:a|an|the|our|one|your)\\s+)?(?:colleague|technician|cleaner|locksmith|plumber|electrician|engineer|someone|somebody|person|team\\s+member|he|she|they${nameAlt})(?:\\s+from\\s+(?:our|the)\\s+team)?`;
  const auxEn = `(?:\\s*'ll|\\s*'s|\\s*'re|\\s+(?:is|are|will|should|would|has|have|can|could))?(?:\\s+(?:already|now|just|soon|right\\s+now))?`;
  const personDe = `${L}(?:(?:ein|eine|einen|der|die|den|unser|unsere|unseren)\\s+)?(?:kolleg\\w*|techniker\\w*|handwerker\\w*|mitarbeiter\\w*|monteur\\w*|schlüsseldienst|jemand|er${nameAlt})`;
  return [
    {
      kind: "coming",
      re: new RegExp(
        `${personEn}${auxEn}\\s+(?:be\\s+)?(?:coming|come\\s+(?:by|over|round|to\\s+you)|there|with\\s+you|at\\s+your\\s+door|over|on\\s+(?:the|their|his|her)\\s+way|heading\\s+(?:over|to\\s+you|your\\s+way)|en\\s+route|arriv\\w*|nearby|close\\s+by|stop\\s+by|been\\s+(?:sent|dispatched)|being\\s+sent)${R}`,
        "iu",
      ),
    },
    {
      kind: "coming",
      re: new RegExp(`${L}(?:i|we)(?:'m|'re|'ll|'ve|\\s+am|\\s+are|\\s+will|\\s+have)?(?:\\s+already)?\\s+(?:sending|send|sent|dispatching|dispatched)\\s+(?:you\\s+)?(?:(?:a|an|the|our)\\s+)?(?:colleague|technician|cleaner|locksmith|someone|somebody|person|help)${R}`, "iu"),
    },
    { kind: "working", re: new RegExp(`${personEn}${auxEn}\\s+(?:working\\s+on|checking|looking\\s+(?:at|into)|handling|dealing\\s+with|fixing|repairing|taking\\s+care|on\\s+it|on\\s+the\\s+case)${R}`, "iu") },
    {
      kind: "coming",
      re: new RegExp(`${personDe}(?:\\s+[\\p{L}\\d]+){0,5}?\\s+(?:unterwegs|auf\\s+dem\\s+weg|in\\s+der\\s+nähe|kommt|kommen|vorbeikommen|vorbei|gleich\\s+da|bald\\s+da)${R}`, "iu"),
    },
    { kind: "coming", re: new RegExp(`${L}(?:gleich|bald|jetzt|schon)\\s+(?:kommt|ist)\\s+(?:ein|eine|der|die|unser\\w*)\\s+(?:kolleg|techniker|mitarbeiter|handwerker)\\w*`, "iu") },
    { kind: "coming", re: new RegExp(`${L}(?:ich|wir)\\s+(?:schicke|schicken|sende|senden)\\s+(?:ihnen\\s+)?(?:jemanden|einen\\s+(?:kollegen|techniker|handwerker|mitarbeiter))${R}`, "iu") },
    { kind: "working", re: new RegExp(`${personDe}(?:\\s+[\\p{L}\\d]+){0,4}?\\s+(?:kümmert\\s+sich|kümmern\\s+sich|arbeitet\\s+daran|arbeiten\\s+daran|prüft|ist\\s+dabei|bearbeitet|schaut\\s+sich)${R}`, "iu") },
    {
      kind: "coming",
      re: new RegExp(`${L}(?:(?:un|une|le|la|notre)\\s+)?(?:collègue|technicien\\w*|quelqu'un|il|elle${nameAlt})\\s+(?:est\\s+en\\s+route|est\\s+en\\s+chemin|arrive|va\\s+arriver|viendra|passera|vient)${R}`, "iu"),
    },
    { kind: "coming", re: new RegExp(`${L}(?:(?:un|una|el|la|nuestro|nuestra)\\s+)?(?:compañer\\w*|técnic\\w*|alguien|él|ella${nameAlt})\\s+(?:está\\s+en\\s+camino|va\\s+de\\s+camino|llegará|vendrá|va\\s+a\\s+llegar|viene)${R}`, "iu") },
    { kind: "coming", re: new RegExp(`${L}(?:(?:un|una|il|la|il\\s+nostro)\\s+)?(?:collega|tecnico|qualcuno|lui|lei${nameAlt})\\s+(?:è\\s+in\\s+arrivo|sta\\s+arrivando|arriverà|verrà|è\\s+in\\s+viaggio)${R}`, "iu") },
  ];
}

/** A condition in the same clause, before the claim ("as soon as someone is on the way") makes it no claim. */
const CONDITION =
  /(?<![\p{L}])(as\s+soon\s+as|once|when|whenever|if|until|before|sobald|wenn|falls|bis|bevor|dès\s+que|quand|lorsque|si|en\s+cuanto|cuando|apenas|appena|quando)(?![\p{L}])/iu;
/** Where a clause ends inside a sentence. */
const CLAUSE_END = /[,;:]|\s(?:but|aber|mais|pero|ma)\s/giu;

/** The first claim in the sentence that stands in its own clause without a condition, if any. */
export function findClaim(sentence: string, names: string[] = []): { kind: "coming" | "working"; index: number; length: number } | null {
  for (const { kind, re } of claimPatterns(names)) {
    const m = re.exec(sentence);
    if (!m) continue;
    let start = 0;
    for (const c of sentence.slice(0, m.index).matchAll(CLAUSE_END)) start = (c.index ?? 0) + c[0].length;
    if (CONDITION.test(sentence.slice(start, m.index))) continue;
    return { kind, index: m.index, length: m[0].length };
  }
  return null;
}

/** The sentence claims someone is coming or working (a person is its subject; no condition before it). */
export const claimsComing = (sentence: string, names: string[] = []): boolean => !!findClaim(sentence, names);

/** The true sentences while nobody has accepted, in the guest's language: asked, and when we will tell them. */
export function askedLines(lang: Lang | null, kind: "coming" | "working", withKey: boolean): [string, string | null] {
  const key = (en: string, de: string, fr: string, es: string, it: string) => ({ en, de, fr, es, it });
  const k = key(" with a key", " mit einem Schlüssel", " avec une clé", " con una llave", " con una chiave");
  const l = (lang && lang in k ? lang : "en") as keyof typeof k;
  const keyed = withKey ? k[l] : "";
  if (kind === "working") {
    return [
      {
        en: "I've asked a colleague from our team to take care of it.",
        de: "Ich habe unser Team gebeten, sich darum zu kümmern.",
        fr: "J'ai demandé à un collègue de notre équipe de s'en occuper.",
        es: "He pedido a un compañero de nuestro equipo que se encargue.",
        it: "Ho chiesto a un collega del nostro team di occuparsene.",
      }[l],
      null,
    ];
  }
  return [
    {
      en: `I've asked the team to send someone${keyed}.`,
      de: `Ich habe das Team gebeten, jemanden${keyed} zu schicken.`,
      fr: `J'ai demandé à l'équipe d'envoyer quelqu'un${keyed}.`,
      es: `He pedido al equipo que envíe a alguien${keyed}.`,
      it: `Ho chiesto al team di mandare qualcuno${keyed}.`,
    }[l],
    {
      en: "I'll tell you here as soon as someone is on the way.",
      de: "Ich sage Ihnen hier Bescheid, sobald jemand unterwegs ist.",
      fr: "Je vous préviens ici dès que quelqu'un est en route.",
      es: "Le aviso aquí en cuanto alguien esté en camino.",
      it: "Le scrivo qui appena qualcuno è in viaggio.",
    }[l],
  ];
}

/** Kept for callers that want the whole true line at once. */
export const askedTeamLine = (lang: Lang | null, withKey: boolean) => askedLines(lang, "coming", withKey).join(" ");

/** The message already says it asked the team / will tell the guest: the net does not say it again. */
const SAID_ASKED = /\b(asked|told)\s+(the|our)\s+team|asked\s+a\s+colleague|gebeten|demandé|pedido|chiesto/iu;
const SAID_WILL_TELL = /as\s+soon\s+as\s+someone|sobald\s+jemand|dès\s+que\s+quelqu'un|en\s+cuanto\s+alguien|appena\s+qualcuno/iu;

/** Sentences, each with the space after it, so joining them gives the text back. */
export function sentencesOf(text: string): string[] {
  // A full stop ends a sentence only before a space or the end ("FRITZ!Box", "3.5" do not); new lines always.
  const out: string[] = [];
  const end = /[.!?]+(?=\s|$)\s*|\n+\s*/g;
  let from = 0;
  for (let m = end.exec(text); m; m = end.exec(text)) {
    if (!m[0].length) {
      end.lastIndex++;
      continue;
    }
    out.push(text.slice(from, m.index + m[0].length));
    from = m.index + m[0].length;
  }
  if (from < text.length) out.push(text.slice(from));
  return out.length ? out : [text];
}

/** No time for when a colleague answers ("will answer you here shortly" → "will answer you here"). */
export function withoutAnswerTime(sentence: string): string {
  if (/\b(reply|replies|answer|answers|respond|get\s+back|write)\b/i.test(sentence)) {
    sentence = sentence.replace(/\s+(?:very\s+)?(?:shortly|soon|in\s+a\s+(?:moment|minute|few\s+minutes)|right\s+away|quickly|asap)(?=\s*[.!?,]|\s*$)/gi, "");
  }
  if (/(antwortet|antworten|meldet\s+sich|melden\s+sich|schreibt|zurück)/i.test(sentence)) sentence = sentence.replace(/\s+(?:gleich|bald|in\s+kürze|sofort|schnell)(?=\s)/gi, "");
  return sentence;
}

const KEY_CASES = new Set(["locked_out", "lost_key"]);
const WITH_KEY = /(?<![\p{L}])(key|keys|schlüssel\w*|clé|llave|chiave)(?![\p{L}])/iu;
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** The line that says who answers the guest, in the five languages. */
const WHO_ANSWERS = /\b(?:will (?:answer|reply to|get back to) you here|antwortet Ihnen hier|vous répondra ici|le responderá aquí|os responderá por aquí|le risponderà qui)/iu;

const upperFirst = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/**
 * Checks a reply sentence by sentence, for the stream (one sentence at a time) and for a
 * whole text. In the one state it is for (asked, nobody accepted), a claim that a person is coming or
 * working is replaced by what is true, in the guest's language; the rest of the sentence stays, other
 * sentences are never dropped, and the true sentences are not said twice. In every state: no time for
 * a colleague's answer, and no sentence said twice in one message.
 */
export class TruthNet {
  private readonly emitted: string[] = [];
  private active = false;
  private withKey = false;
  fired = 0;

  constructor(
    view: HelpView,
    private opts: { lang?: Lang | null; names?: string[]; pending?: string[]; saidBefore?: string[] } = {},
  ) {
    this.setView(view);
  }

  /** The case as it is now (a tool may have changed it during the turn). */
  setView(view: HelpView): void {
    this.active = netActive(view);
    this.withKey = !!view && KEY_CASES.has(view.playbookId);
  }

  /** The colleagues in the room by first name (one may join during the turn); `pending`: those who have not written to the guest yet. */
  setNames(names: string[], pending: string[] = []): void {
    this.opts.names = names;
    this.opts.pending = pending;
  }

  /**
   * A colleague pulled in who has not written to the guest yet is not named: "<name> is handling it",
   * "<name> has your request" and "<name> will answer" become the team's line (untaken while nobody accepted).
   */
  private fixPending(sentence: string): string {
    for (const name of this.opts.pending ?? []) {
      const n = esc(name);
      const re = new RegExp(
        `${L}${n}(?:\\s+from\\s+our\\s+team|\\s+aus\\s+unserem\\s+team)?\\s+(?:(?:is|'s|has)\\s+(?:already\\s+)?(?:handling|working\\s+on|looking\\s+(?:at|into)|taking\\s+care|dealing\\s+with|on\\s+it)|(?:still\\s+|already\\s+)?has\\s+(?:(?:already|got)\\s+)?(?:your|the|this)\\s+(?:\\w+\\s+){0,2}(?:request|question|case|file)|(?:kümmert\\s+sich|bearbeitet|ist\\s+(?:schon\\s+)?dabei|hat\\s+(?:bereits\\s+|schon\\s+)?(?:Ihre|deine)\\s+(?:Anfrage|Frage)))[^.!?]*[.!?]?`,
        "iu",
      );
      const answers = new RegExp(
        `${L}${n}(?:\\s+from\\s+our\\s+team|\\s+aus\\s+unserem\\s+team)?\\s+(?:will|is\\s+going\\s+to)\\s+(?:answer|reply|respond|get\\s+back)[^.!?]*[.!?]?|${L}${n}\\b[^.!?]{0,40}?(?:antwortet|répondra|repondra|responderá|respondera|risponderà|rispondera)[^.!?]*[.!?]?`,
        "iu",
      );
      const m = re.exec(sentence) ?? answers.exec(sentence);
      if (!m) continue;
      this.fired++;
      const lang = this.opts.lang ?? languageOf(sentence);
      const untaken: Record<string, string> = {
        de: "Ihre Anfrage liegt bei unserem Team; noch hat sie niemand übernommen. Eine Kollegin oder ein Kollege antwortet Ihnen hier.",
        fr: "Votre demande est chez notre équipe ; personne ne l'a encore prise en charge. Un collègue vous répondra ici.",
        es: "Su solicitud está con nuestro equipo; nadie la ha asumido todavía. Un compañero le responderá aquí.",
        it: "La sua richiesta è al nostro team; nessuno l'ha ancora presa in carico. Un collega le risponderà qui.",
      };
      const unnamed: Record<string, string> = {
        de: "Eine Kollegin oder ein Kollege aus unserem Team antwortet Ihnen hier.",
        fr: "Un collègue de notre équipe vous répondra ici.",
        es: "Un compañero de nuestro equipo le responderá aquí.",
        it: "Un collega del nostro team le risponderà qui.",
      };
      const line = this.active
        ? (untaken[lang ?? ""] ?? "Your request is with our team; nobody has taken it yet. A colleague will answer you here.")
        : (unnamed[lang ?? ""] ?? "A colleague from our team will answer you here.");
      return sentence.slice(0, m.index) + line + sentence.slice(m.index + m[0].length);
    }
    return sentence;
  }

  private recent?: Set<string>;
  private recentSentences(): Set<string> {
    this.recent ??= new Set((this.opts.saidBefore ?? []).flatMap((t) => t.split(/(?<=[.!?])\s+/u)).map(norm).filter((k) => k.length > 20));
    return this.recent;
  }

  /** A claim the net would look at, so the caller knows when to read the case again. */
  mayClaim(sentence: string): boolean {
    return !!findClaim(sentence, this.opts.names);
  }

  check(sentence: string): string {
    let out = withoutAnswerTime(sentence);
    if (this.active) out = this.fix(out);
    out = this.fixPending(out);
    const key = norm(out);
    if (key && this.emitted.some((e) => norm(e) === key)) return "";
    // "A colleague will answer you here" once is enough: said in a recent reply, it is not said again after the answer.
    if (this.emitted.length && WHO_ANSWERS.test(out) && (this.opts.saidBefore ?? []).some((t) => WHO_ANSWERS.test(t))) return "";
    // A sentence of a recent reply, word for word, is not said again (the reply's first sentence always stays).
    if (this.emitted.length && key && this.recentSentences().has(key)) return "";
    if (out.trim()) this.emitted.push(out);
    return out;
  }

  private fix(sentence: string): string {
    const claim = findClaim(sentence, this.opts.names);
    if (!claim) return sentence;
    this.fired++;
    const space = sentence.match(/\s*$/)?.[0] ?? "";
    const body = sentence.slice(0, sentence.length - space.length);
    const lang = this.opts.lang ?? languageOf(body);
    // The clause with the claim goes; the clauses before and after it stay.
    let start = 0;
    for (const c of body.slice(0, claim.index).matchAll(CLAUSE_END)) start = (c.index ?? 0) + c[0].length;
    const tail = body.slice(claim.index + claim.length);
    const next = /[,;:]|\s(?:but|aber|mais|pero|ma)\s/u.exec(tail);
    const before = body.slice(0, start).replace(/(?:[\s,;:]+|\s(?:but|aber|mais|pero|ma))+$/u, "").trim();
    const after = next ? tail.slice(next.index + next[0].length).replace(/^\s*(?:and|und|et|y|e)\s+/iu, "").trim() : "";
    const end = body.match(/[.!?]+$/u)?.[0] ?? ".";
    const said = this.emitted.join(" ");
    const [asked, tell] = askedLines(lang, claim.kind, this.withKey || WITH_KEY.test(body));
    const lines = [SAID_ASKED.test(said) ? null : asked, tell && !SAID_WILL_TELL.test(said) ? tell : null].filter(Boolean) as string[];
    const parts = [before ? (/[.!?]$/u.test(before) ? before : before + ".") : "", ...lines, after ? upperFirst(after.replace(/[.!?]+$/u, "")) + end : ""].filter(Boolean);
    const fixed = parts.join(" ");
    // A second claim later in the same sentence.
    return (fixed && fixed !== body && findClaim(fixed, this.opts.names) ? this.fix(fixed) : fixed) + (fixed ? space : "");
  }
}

/** The same check on a whole text (the rules concierge's reply, a tool's guestMessage). */
export function truthful(text: string, view: HelpView, opts: { lang?: Lang | null; names?: string[] } = {}): { text: string; changed: boolean } {
  const net = new TruthNet(view, { lang: opts.lang ?? languageOf(text), names: opts.names });
  const out = sentencesOf(text)
    .map((s) => net.check(s))
    .join("")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
  return { text: out, changed: out !== text.trim() };
}

/**
 * Holds a streamed reply back sentence by sentence, so each sentence can be checked before the guest
 * sees it. `push` returns the sentences that are complete; `flush` the rest at the end.
 */
export class SentenceGate {
  private buffer = "";

  push(delta: string): string[] {
    this.buffer += delta;
    const out: string[] = [];
    for (;;) {
      const m = /[.!?]+(\s+)|\n+/.exec(this.buffer);
      if (!m) break;
      const end = m.index + m[0].length;
      out.push(this.buffer.slice(0, end));
      this.buffer = this.buffer.slice(end);
    }
    return out;
  }

  flush(): string {
    const rest = this.buffer;
    this.buffer = "";
    return rest;
  }
}

// ---------------------------------------------------------------------------------------------
// Urgency facts for the team

/** A number the team can act on: "8%" → "phone at 8%" when it is about a battery. */
export function urgentFact(text: string): string | null {
  const pct = /(\d{1,2})\s?%/.exec(text);
  if (pct && /\b(akku|battery|batterie|batería|phone|handy|telefon)\b/i.test(text)) return `phone at ${pct[1]}%`;
  if (pct) return `${pct[1]}%`;
  return null;
}

// ---------------------------------------------------------------------------------------------
// Short case titles

export const TITLE_MAX_WORDS = 6;
export const TITLE_MAX_CHARS = 48;
export const TITLE_MAX_CJK = 12;

const OPENERS =
  /^(?:(?:hi|hello|hey|hallo|guten\s+(?:morgen|tag|abend)|good\s+(?:morning|evening|afternoon)|dear\s+\w+|so|well|ok(?:ay)?|um+|sorry|please|also|last\s+night|this\s+morning|yesterday|today|tonight|gestern|heute|the|my|our|der|die|das|mein|meine|unser|unsere)\b[\s,.!:;-]*)+/iu;
/** Small words a title never ends on ("… und das", "… in the", "… is"). */
const TRAILING =
  /\s+(?:in|on|at|of|the|a|an|and|or|to|for|with|from|by|is|are|was|were|has|have|had|be|been|it|that|this|und|oder|das|der|die|den|dem|des|ein|eine|einen|mit|im|am|an|auf|zu|von|für|ist|sind|hat|aber|nicht|es|y|el|la|los|las|de|del|en|con|et|le|les|du|des|e|il|lo|di|che)$/iu;
/** "… is making" / "… ist am": the cut fell into a predicate; the predicate goes. */
const CUT_PREDICATE = /\s+(?:is|are|was|were|has|have|keeps|ist|sind|hat|war)\s+\S+$/iu;
/** A title is the problem, never the guest: "Priya asks when …" is no title. */
const NAME_LEAD = /^\p{Lu}\p{Ll}+\s+(?:asks|asked|says|said|wants|needs|is|reports|reported)\s+/u;

/**
 * A title the concierge writes for a case without a playbook title: the first clause, no
 * greeting, at most 6 words / 48 characters (12 characters in Chinese, Japanese or Korean), cut at a word,
 * no small word or end mark at the end. "Washing machine (Bosch Serie 6) leaked onto bathroom floor
 * last night; child's clothes ruined" → "Washing machine leaked onto bathroom floor".
 */
export function shortTitle(summary: string): string {
  let flat = summary.replace(/\s*\([^)]*\)/gu, "").replace(/\s+/g, " ").trim().replace(OPENERS, "").replace(NAME_LEAD, "");
  if (/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}\p{Script=Hangul}]/u.test(flat)) {
    const first = flat.split(/[,.;:!?\n]/u)[0]?.trim() || flat;
    return first.slice(0, TITLE_MAX_CJK);
  }
  const clause =
    flat.split(/\s*(?:[;:.!?\n–—]|,\s|\s-\s|\band\s+(?:the|my|our|his|her|it|she|he|they|we|i)\b|\bund\s+(?:das|der|die|ich|wir|es|mein|meine)\b|\bguest\s+(?:asks|wants|needs|would)\b)\s*/i)[0]?.trim() || flat;
  // Title style: no articles, no place within the flat, no "all night" / "again".
  const first = clause
    .replace(/\s+(?:in|on|at)\s+(?:the|my|our)\s+(?:kitchen|bathroom|bedroom|living\s+room|hallway|flat|apartment)\b/giu, "")
    .replace(/\s+(?:all\s+night|again|still|really|very|completely|totally|last\s+night|this\s+morning)\b/giu, "")
    .replace(/(?<![\p{L}])(?:a|an|the)\s+/giu, "")
    .trim();
  const words = first.split(" ").filter(Boolean);
  let title = "";
  for (const w of words.slice(0, TITLE_MAX_WORDS)) {
    const next = title ? `${title} ${w}` : w;
    if (next.length > TITLE_MAX_CHARS) break;
    title = next;
  }
  const cut = words.length > title.split(" ").length;
  title = title.replace(/[\s.,;:!?…\-–—]+$/u, "");
  if (cut) title = title.replace(CUT_PREDICATE, "");
  for (let i = 0; i < 3; i++) title = title.replace(TRAILING, "");
  flat = title.trim();
  return flat ? flat[0]!.toUpperCase() + flat.slice(1) : summary.trim().slice(0, TITLE_MAX_CHARS);
}

// ---------------------------------------------------------------------------------------------
// Team notes say only what is new

const NOTE_STOP = new Set(
  "the and for with that this from has have was were are is not but she he they her his their them guest guests says said asks asked wants still also again now just very into onto about after before there here which what when who will would can could should been being its it's our your you".split(
    " ",
  ),
);

/** Danger, health or urgency: never dropped, whatever was said before. */
const NEVER_DROP =
  /smoke|fire|gas\b|flood|spark|burn|injur|hurt|bleed|pregnan|baby|child|kid|sick|\bill\b|medic|ambulance|police|unsafe|danger|threat|urgent|battery|\d+\s?%|freez|cold outside|elderly|wheelchair|rauch|feuer|brand|verletz|schwanger|krank|notfall|akku/i;

const tokensOf = (text: string): string[] =>
  (text.toLowerCase().match(/\d+(?:[.,:]\d+)?%?|[\p{L}]{3,}/gu) ?? []).filter((w) => !NOTE_STOP.has(w)).map((w) => (/^\p{L}+$/u.test(w) && w.length > 4 ? w.replace(/(ing|ed|es|s)$/u, "") : w));

/**
 * The first hand-over note is the summary; a later sentence is dropped only when it says nothing an
 * earlier note did not (the same sentence, or every word of it in one earlier note). Danger, health
 * and urgency are never dropped. One line; null when nothing is new.
 */
export function newFactsOnly(note: string, earlier: string[]): string | null {
  const text = note.replace(/\s+/g, " ").trim();
  if (!text) return null;
  if (!earlier.length) return text;
  const before = earlier.map((e) => ({ text: norm(e), tokens: new Set(tokensOf(e)) }));
  const kept = sentencesOf(text).filter((s) => {
    if (NEVER_DROP.test(s)) return true;
    const words = tokensOf(s);
    if (!words.length) return false;
    const n = norm(s);
    return !before.some((e) => e.text.includes(n) || words.every((w) => e.tokens.has(w)));
  });
  if (!kept.length) return null;
  const line = kept.join("").replace(/\s+/g, " ").trim();
  return line.length > 220 ? `${line.slice(0, 217).replace(/\s+\S*$/, "")}…` : line;
}
