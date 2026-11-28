/** What a suggestion's reason may name instead of a key or a code. */
export interface ReasonContext {
  /** The case's tickets and the other open tickets of the apartment that the brief lists. */
  tickets: { key: string; title: string }[];
  /** The reservation of the guest in house (the case's stay), if any. */
  stayCode?: string | null;
  /** The next arrival's reservation, if any. */
  nextArrivalCode?: string | null;
  /** The time it is and the apartment's zone: an aside stating that time is dropped. */
  clock?: { now: Date; timeZone: string };
}

const OPEN = `[“"]`;
const CLOSE = `[”"]`;

/**
 * A suggestion's reason is read by a colleague on the case's Fix tab: jobs by their title, never a
 * ticket key, and never a reservation code. The prompt asks for it; this makes sure. Pure.
 * - "SF-427 is blocked" → "“No hot water at BER-MIT-101” is blocked" for a ticket the brief listed
 *   (a key already in quotes gets no second pair), else "The job is blocked";
 * - "the next guests (R-240103) check in" → "the next guests check in";
 * - a bare code is replaced, never deleted: "the next guests" (the next arrival's), "the guest" (the
 *   stay's), else "the booking"; "R-240103's check-in" → "the next guests' check-in".
 * Null when nothing is left to read.
 */
export function colleagueReason(reason: string, ctx: ReasonContext): string | null {
  const titles = new Map(ctx.tickets.map((t) => [t.key.toUpperCase(), t.title]));
  const known = [ctx.nextArrivalCode, ctx.stayCode].filter((c): c is string => !!c);
  const who = (code: string) => (code === ctx.nextArrivalCode ? "the next guests" : code === ctx.stayCode ? "the guest" : null);
  const owner = (name: string) => (name.endsWith("s") ? `${name}’` : `${name}’s`);
  // "R-1's check-in" → "the next guests’ check-in"; "R-1 booking" → "the next guests’ booking", and
  // for a code nobody is known by, "the booking" (never "the booking booking").
  const name = (code: string, s: string | undefined, noun: string | undefined) => {
    const person = who(code);
    if (noun) return person ? `${owner(person)} ${noun.toLowerCase()}` : `the ${noun.toLowerCase()}`;
    const base = person ?? "the booking";
    return s ? owner(base) : base;
  };
  // The two codes the brief's case knows, whatever their shape, then any R-<digits>.
  const codes = [...known.map(escape), "R-\\d+"].join("|");
  const out = reason
    // Ticket keys, quoted or not.
    .replace(new RegExp(`(${OPEN})?\\b(SF-\\d+)\\b(${CLOSE})?`, "gi"), (_m, open: string | undefined, key: string, close: string | undefined) => {
      const title = titles.get(key.toUpperCase());
      const job = title ? `“${title}”` : "the job";
      // Unbalanced quote: keep the one that was there.
      return open && close ? job : `${open ?? ""}${job}${close ?? ""}`;
    })
    // A code in brackets is an aside: drop it.
    .replace(new RegExp(`\\s*\\(\\s*${OPEN}?(?:${codes})${CLOSE}?\\s*\\)`, "g"), "")
    // A code in the sentence is someone: name them.
    .replace(new RegExp(`${OPEN}?\\b(${codes})\\b${CLOSE}?(?:(['’]s)\\b|\\s+([Bb]ooking|[Rr]eservation)\\b)?`, "g"), (_m, code: string, s: string | undefined, noun: string | undefined) =>
      name(code, s, noun),
    )
  const plain = withoutClockAsides(plainWords(out), ctx.clock)
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .trim();
  if (!/[\p{L}\p{N}]/u.test(plain)) return null;
  return plain[0]!.toUpperCase() + plain.slice(1);
}

/** Team kinds as a colleague says them: as the team, before a noun, and alone. */
const TEAM_WORDS: { kind: string; team: string; adjective: string; alone: string }[] = [
  { kind: "guest[_ ]comms?", team: "guest communication team", adjective: "guest communication", alone: "guest communication" },
  { kind: "property_management", team: "Property Management team", adjective: "Property Management", alone: "Property Management" },
];

/**
 * Internal words as a colleague reads them: team kinds in plain words ("only guest_communication
 * tickets are open" → "only guest communication tickets are open", "a property_management job" → "a Property
 * Management job", "the property_management team" → "the Property Management team", "give it to property_management"
 * → "give it to Property Management"), and any other snake_case word with spaces ("in_progress" → "in progress"). Pure.
 */
export function plainWords(text: string): string {
  let out = text;
  for (const t of TEAM_WORDS) {
    out = out
      .replace(new RegExp(`\\b(?:${t.kind})\\s+team\\b`, "gi"), t.team)
      .replace(new RegExp(`\\b(?:${t.kind})(?=\\s+(?:tickets?|jobs?|work|colleagues?|people|side)\\b)`, "gi"), t.adjective)
      .replace(new RegExp(`\\b(the\\s+)?(?:${t.kind})\\b`, "gi"), (_m, the: string | undefined) => (the ? `${the}${t.alone.replace(/^the /, "")}` : t.alone));
  }
  return out.replace(/\b[a-z]+(?:_[a-z]+)+\b/g, (w) => w.replace(/_/g, " "));
}

const DAY = String.raw`(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\.?`;
/**
 * A bracket that only states the current time: "(it is 23:24 Thu local)", "(it's 23:24)", "(it is
 * Thursday 23:24 local time)". "it is"/"it's" directly before a clock time with a colon, an optional
 * weekday, an optional "local"/"local time", nothing else: "(it's due at 14:00)", "(since 23:10, now
 * 25 minutes over)", "(now €12.50)" do not match. With the spaces or tabs before it on its line.
 */
const NOW_ASIDE = new RegExp(String.raw`[ \t]*\(\s*(?:it\s+is|it['’]s)\s+(?:${DAY}\s+)?\d{1,2}:\d{2}(?:\s+${DAY})?(?:\s+local(?:\s+time)?)?\s*\)`, "gi");

// with the time it is, wider shapes, removed only when they say that time.
const MONTH = String.raw`(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?`;
/** A day as the models were given it: "Friday", "Fri", "27 November", "Nov 27", "27th", "today", "tonight". */
const DATE_PART = String.raw`(?:${DAY}|\d{1,2}(?:st|nd|rd|th)?\s+${MONTH}|${MONTH}\s+\d{1,2}(?:st|nd|rd|th)?|\d{4}|today|tonight)`;
/** "01:02", "1.02", "1:02 am", "1am", "01:02 a.m." */
const CLOCK_RE = String.raw`(\d{1,2})(?:[:.](\d{2}))?(?:\s*([ap])\.?m\.?)?`;
/** The clock with any days before or after it, in any order: "Friday 27 November, 01:02", "01:02 on Fri 27 Nov". */
const TIME_EXPR = String.raw`(?:${DATE_PART}[\s,]+(?:at\s+)?)*${CLOCK_RE}(?:,?\s+(?:on\s+)?${DATE_PART})*(?:\s+(?:local(?:\s+time)?|CET|CEST|Berlin\s+time))?`;
/** The words that put a time as "now". */
const NOW_WORD = String.raw`(?:it\s+is(?:\s+now)?|it['’]s(?:\s+now)?|now(?:\s+is)?|local\s+time(?:\s+is)?|current\s+time(?:\s+is)?|the\s+time\s+is|time\s+now(?:\s+is)?)`;
const TIMED_ASIDE = new RegExp(String.raw`[ \t]*\(\s*${NOW_WORD}\s*:?\s+${TIME_EXPR}\s*\)`, "gi");
const TIMED_SENTENCE = new RegExp(String.raw`(^|\n|[.!?…])([ \t]*)${NOW_WORD}\s*:?\s+${TIME_EXPR}[ \t]*(?:[.!]|(?=\n|$))([ \t]*)(\n)?`, "gi");

/** The clock time matched (h, m, am/pm) is within five minutes of `now` in that zone. */
function isNow(h: string, m: string | undefined, ap: string | undefined, clock: { now: Date; timeZone: string }): boolean {
  let hour = Number(h);
  const minute = m ? Number(m) : 0;
  if (hour > 23 || minute > 59 || (!m && !ap)) return false; // "now 3 people" is no clock
  if (ap) hour = (hour % 12) + (ap.toLowerCase() === "p" ? 12 : 0);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: clock.timeZone }).formatToParts(clock.now).map((x) => [x.type, x.value]));
  const diff = Math.abs(hour * 60 + minute - (Number(p.hour) * 60 + Number(p.minute)));
  return Math.min(diff, 24 * 60 - diff) <= 5;
}

/**
 * Model-written team text without an aside about the model's own clock. Without `clock`:
 * a bracket "(it is 23:24 Thu local)" goes.  With `clock` (the time it is and the
 * apartment's zone): a bracket or a whole sentence that only states a time under a now-word
 * ("local time", "now", "current time", "it is", "it's") goes when that time is within five minutes
 * of now — "… evening. Local time Fri 01:02. Check-out 12:00 tomorrow." → "… evening. Check-out 12:00
 * tomorrow." — and stays when it is another time ("Next guest check-in. Local time: 15:30."). Only
 * such a bracket or sentence goes, with the spaces around it; nothing else in the text changes. Pure.
 */
export function withoutClockAsides(text: string, clock?: { now: Date; timeZone: string }): string {
  if (!clock) return text.replace(NOW_ASIDE, "");
  return (
    text
      .replace(TIMED_ASIDE, (m: string, h: string, mm: string | undefined, ap: string | undefined) => (isNow(h, mm, ap, clock) ? "" : m))
      // On a line of its own the line goes; within a line the sentence and one space.
      .replace(TIMED_SENTENCE, (m: string, before: string, _lead: string, h: string, mm: string | undefined, ap: string | undefined, after: string, nl: string | undefined) =>
        !isNow(h, mm, ap, clock) ? m : before === "" || before === "\n" ? before : `${before}${nl ?? (after ? " " : "")}`,
      )
  );
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
