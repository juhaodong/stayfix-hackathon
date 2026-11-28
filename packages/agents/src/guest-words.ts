import type { GuestChip } from "@stayfix/contracts";
import { getPlaybook, normaliseForSignals, playbookBySignals, playbooks, type Playbook } from "@stayfix/playbook";
import type { VisitAction, VisitTalk } from "./deps.js";

/** What a guest's words mean where the api reads them without a model: an answer, a tapped reply, a paper asked for, a visit time. */

const NEGATIVE = /\b(still|not|no|nope|didn'?t|doesn'?t|isn'?t|won'?t|cold|same|broken|nothing)\b/i;
const POSITIVE = /\b(works?|working|worked|fixed|yes|yeah|great|thanks|thank you|hot|warm|better|sorted|perfect)\b/i;
/** How a yes to our question after a move begins. */
const YES_WORDS = "yes|yeah|yep|yup|sure|correct|exactly|right|ja|genau|stimmt|richtig";
const YES_START = new RegExp(`^\\W*(${YES_WORDS})\\b`, "i");
/** A yes-word anywhere: "Thanks, yes please" is more than thanks. */
const YES_ANY = new RegExp(`\\b(${YES_WORDS})\\b`, "i");
/** A yes-word negated right after it: "Stimmt nicht", "Right, not the new one" is not a yes. */
const NEGATED_YES = new RegExp(`^\\W*(${YES_WORDS})\\W+(not|nicht|no)\\b`, "i");
/** How a no to it begins. */
const NO_START = /^\W*(no|nope|nein)\b/i;
/**
 * The guest says the old apartment is meant: "the old one", "the previous flat", "the other
 * apartment", "die alte Wohnung", "die alte". Checked before any yes-word ("Right, I meant the old apartment").
 */
const OLD_MEANT = /\b(old|previous|other|first)\s+(one|apartment|flat|place)\b|\b(alte[nmrs]?|vorherige[nmrs]?|andere[nmrs]?|erste[nmrs]?)\b/i;
const OLD_MEANT_ALL = new RegExp(OLD_MEANT.source, "gi");
/**
 * Words that carry nothing beyond the yes, the no or "I mean the old one". Anything left after them
 * ("No. The fridge is leaking") is content: main's code handles the message.
 */
const FILLER = new Set(
  `${YES_WORDS}|no|nope|nein|not|nicht|but|aber|i|i m|m|mean|meant|it|it s|s|was|is|the|that|this|one|thanks|thank|you|all|good|fine|ok|okay|sorry|please|apartment|flat|place|ich|meine|meinte|die|das|der|war|ist|alles|gut|danke|wohnung|doch`.split("|"),
);
const contentBeyondAnswer = (text: string) =>
  normalise(text.replace(OLD_MEANT_ALL, " "))
    .split(" ")
    .filter((w) => w && !FILLER.has(w)).length > 0;

/**
 * The guest's answer to MOVED_QUESTION, not by answerOf (built for "is it working now?":
 * "Yes, it's still cold" is a yes here). The old apartment meant, a no, or a negated yes: no, unless
 * the message says more ("No. The fridge is leaking": not an answer, main's code handles it). A
 * message that begins with a yes-word: yes. Null: not an answer.
 */
export function answerToMovedQuestion(text: string): "yes" | "no" | null {
  if (OLD_MEANT.test(text) || NO_START.test(text) || NEGATED_YES.test(text)) return contentBeyondAnswer(text) ? null : "no";
  if (YES_START.test(text)) return "yes";
  return null;
}

/** Thanks, also in German ("Danke", "Vielen Dank", "Dankeschön"). */
const THANKS = /\b(thanks|thank you|thx|cheers|danke|vielen dank)/i;
/** Says where: "it's happening here as well", "in the new apartment". */
const SAYS_WHERE = /\b(here|there|as well|too|also|either|new (apartment|flat|place|one)|hier|auch|neuen? wohnung)\b/i;

/** Nothing but thanks ("Thanks a lot!", "Danke"): no yes, no place, no problem, no question in it. */
export function onlyThanks(text: string): boolean {
  return THANKS.test(text) && !NEGATIVE.test(text) && !YES_ANY.test(text) && !SAYS_WHERE.test(text) && !classify(text) && !text.includes("?");
}

/**
 * What a tapped quick reply means, in the words the rules (and the model's note) read: the
 * guest saw it in their own language; the api passes the id.
 */
export const CHIP_MEANING: Record<GuestChip, string> = {
  worked: "That worked, it works now",
  not_working: "Still not working",
  person: "I'd like a person",
  how_long: "How long will it take?",
  confirm_yes: "Yes, it works",
  confirm_no: "No, still not working",
  start_hot_water: "There's no hot water",
  start_cant_get_in: "I can't get in",
  start_wifi: "The Wi-Fi isn't working",
  start_not_clean: "The apartment isn't clean",
};


/** "not working", "isn't hot": a positive word that is negated doesn't count as positive. */
const NEGATED = /\b(not|never|isn'?t|doesn'?t|didn'?t|won'?t|still)\s+(?:\w+\s+)?(works?|working|worked|fixed|hot|warm|better|sorted)\b/gi;
/** "no more problems", "no worries": a "no" that isn't a complaint. */
const HARMLESS_NO = /\bno\s+(more\s+)?(problems?|issues?|worries)\b/gi;

/** Did the guest say it works ("yes"), doesn't ("no"), both at once ("mixed"), or neither? */
export function answerOf(text: string): "yes" | "no" | "mixed" | "none" {
  const pos = POSITIVE.test(text.replace(NEGATED, " "));
  const neg = NEGATIVE.test(text.replace(HARMLESS_NO, " "));
  return pos && neg ? "mixed" : pos ? "yes" : neg ? "no" : "none";
}

/** Papers a guest can ask for (request_document). The landlord's confirmation first: it also says "confirmation". */
/**
 * A paper the guest asks for by its name: "a confirmation of my stay", "proof of stay", "a landlord
 * confirmation", "Wohnungsgeberbestätigung", "for the registration office". "I confirm it works" or
 * "written confirmation that someone is coming" are not one.
 */
const PAPERS: [RegExp, "stay_confirmation" | "landlord_confirmation"][] = [
  [/wohnungsgeberbest|wohnungsgeber|meldebest|\blandlord['’]?s? (confirmation|certificate|form|letter)|\b(confirmation|certificate|form|paper|letter)s? (for|from) (the )?(registration office|landlord|bürgeramt|anmeldung)|\bfor (the |my )?(registration office|anmeldung|bürgeramt)/i, "landlord_confirmation"],
  [/aufenthaltsbest|\b(confirmation|certificate|proof) (of|for) (my |our |the )?stay|\bstay (confirmation|certificate)|\bconfirm(ation)? (that )?(i|we) (stayed|am staying|are staying|stay)\b/i, "stay_confirmation"],
];

/** The paper the guest asks for, if they ask for one by its name. */
export function paperAsked(text: string): "stay_confirmation" | "landlord_confirmation" | null {
  return PAPERS.find(([re]) => re.test(text))?.[1] ?? null;
}

const NO_PAPER =
  /\b(?:don['’]?t|do not|doesn['’]?t|no longer|not)\s+(?:need|want)\s+(?:(?:a|an|the|my|our|that|this|any)\s+)?(?:written\s+)?(?:stay confirmation|confirmation of (?:my |our |the )?stay|proof of (?:my |our )?stay|landlord['’]?s? confirmation|wohnungsgeber\S*|confirmation|it)\b(?:\s+any ?more)?/i;

/**
 * The one detector both concierges use (the rules, and the model's note): a paper asked for by its
 * name, never in an answer to "is it working now?", never when the guest says they do not need one.
 */
export function paperRequested(text: string, activeStage: string | null | undefined): "stay_confirmation" | "landlord_confirmation" | null {
  if (activeStage === "confirm") return null;
  // A "no" counts only right before the paper's name, in the same clause ("I no longer need the stay
  // confirmation"), not anywhere in the message ("I don't want to bother you, but could I get …").
  if (NO_PAPER.test(text)) return null;
  return paperAsked(text);
}

/** Contractions written out, so "isn't clean" finds the signal "not clean" (one rule with the playbooks'). */
const normalise = normaliseForSignals;

/** The playbook whose signals appear in the text (a danger first, else the longest signal), or null. */
export function classify(text: string): Playbook | null {
  return playbookBySignals(text);
}

/**
 * After a move because of a problem with signals: opening that same type again needs the
 * guest's own confirmation that it is wrong in the apartment they are in now. A type without
 * signals ("other") and every other type are never refused. True: refuse.
 */
export function refusedAfterMove(movedPlaybookId: string, input: { playbookId: string; confirmedInNewApartment?: boolean }): boolean {
  return input.playbookId === movedPlaybookId && (getPlaybook(movedPlaybookId)?.signals.length ?? 0) > 0 && !input.confirmedInNewApartment;
}

/** What open_case answers when the moved case's own problem is opened without the guest's confirmation. */
export const NOT_OPENED_AFTER_MOVE =
  "No case opened: the guest was moved to the apartment they are in now because of this very problem, and its repair goes on in the old apartment without them; they need do nothing. If the guest has said it is also wrong in the apartment they are in now, call open_case again with confirmedInNewApartment: true. If that is not clear, ask them. Otherwise answer their message.";

/** What open_case answers when confirmedInNewApartment is set but the guest's latest message is only thanks. */
export const NOT_OPENED_ON_THANKS =
  "No case opened: confirmedInNewApartment needs the guest's own words that the problem is also wrong in the apartment they are in now, and their latest message only thanks you. Answer their message; if you are not sure, ask them.";

/** How the rules' question after a move starts: recognised in the history when the guest answers it. */
export const MOVED_QUESTION = "Do you mean your new apartment";


const ORDINALS: [RegExp, number][] = [
  [/\b(first|1st|the 1|number 1|option 1|erste[nrs]?)\b/i, 0],
  [/\b(second|2nd|the 2|number 2|option 2|zweite[nrs]?)\b/i, 1],
  [/\b(third|3rd|the 3|number 3|option 3|dritte[nrs]?)\b/i, 2],
];
const NONE_FITS = /\b(none of (these|them|those)|neither|no time (works|fits)|(doesn'?t|don'?t|do not|does not|won'?t) (work|suit) for me|keine?r? (davon|passt))\b/i;
const CHANGE_TIME = /\b(change|move|reschedul\w*|another|other|different|later|earlier)\b.*\b(time|visit|slot|appointment|day)\b|\b(come|be here)\s+(later|earlier|another day|tomorrow instead)\b|\bcan (he|she|they|the \w+) come (later|earlier)\b|andere[nrs]? (zeit|termin)|später/i;
/**
 * The answer about the key, only as the whole message: "yes", "ok", "use the key", "I'll be in",
 * "no", "only when I'm in". "I'm locked out, the key doesn't work" or "no hot water now either" is no
 * answer: it goes the normal way. A tap comes as its id (`metadata.reply`) and never needs these.
 */
const ENTRY_KEY = /^(yes|yeah|yep|sure|ok|okay|fine|ja|klar|yes please|yes ok|ok yes|with the key|yes with the key|use the key|yes use the key|yes (he|she|they) may come in|(he|she|they) may come in|come in|ja mit dem schlüssel|mit dem schlüssel)$/;
const ENTRY_IN = /^(i'?ll be (in|home|there)|i will be (in|home|there)|i'?m (in|home)|i am (in|home)|ich bin (da|zu hause))$/;
const ENTRY_NO = /^(no|nope|nein|no thanks|no only when i'?m (in|home|there)|only when i'?m (in|home|there)|not without me|no not without me)$/;
/** The message as an answer: lower case, no punctuation, one space. */
const answerWords = (text: string) => text.toLowerCase().replace(/(?<!\d)[.:]|[.:](?!\d)|[,!?;]+/g, " ").replace(/\s+/g, " ").trim();
const wordCount = (text: string) => answerWords(text).split(" ").filter(Boolean).length;

/** Every word a message that only answers about the visit can hold: times, days, the visit's own words, thanks. */
const VISIT_WORDS = new Set(
  (
    "the a an one ones option number first second third last 1st 2nd 3rd at on by from to until till after before around about between or " +
    "please pls thanks thank you thx ok okay sure yes yeah yep fine great perfect good best works work suits suit fits fit for me us that is would be will " +
    "i i'm im i'll ill i've am we we're we'll can could may he she they someone somebody technician person come comes coming here there home in out away " +
    "instead later earlier another other different change move reschedule rearrange time times slot slots visit appointment day days " +
    "morning afternoon evening noon today tomorrow week next none of these them those neither no not don't doesn't do does won't any am pm " +
    "monday tuesday wednesday thursday friday saturday sunday mon tue tues wed thu thur thurs fri sat sun " +
    "january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec " +
    "die der das den dem erste ersten erster erstes zweite zweiten zweiter zweites dritte dritten dritter drittes um uhr am bitte danke gerne passt passen " +
    "gut keine keiner keines davon heute morgen übermorgen andere anderen anderer anderes termin zeit später früher ja nein " +
    "montag dienstag mittwoch donnerstag freitag samstag sonntag mo di mi do fr sa so " +
    "merci gracias grazie por favor per favore s'il vous plaît plait"
  ).split(" "),
);
const TIME_TOKEN = /^(\d{1,2}([:.]\d{2})?(am|pm|h|uhr)?|\d{1,2}(st|nd|rd|th)|\d{4})$/;

/** The message holds nothing but words an answer about the visit uses (an offered time's label counts as such). */
function onlyVisitWords(text: string, offered: string[]): boolean {
  let t = text.toLowerCase();
  for (const label of offered) t = t.split(label.toLowerCase()).join(" ");
  const tokens = t.replace(/[’‘]/g, "'").split(/[^\p{L}\p{N}':.]+|(?<=\d)[–—-](?=\d)/u).map((w) => w.replace(/^[':.]+|[':.]+$/g, "")).filter(Boolean);
  return tokens.every((w) => VISIT_WORDS.has(w) || TIME_TOKEN.test(w));
}

/** Which time offered the guest's words name: a label as shown, its clock time, or first / second / third. */
export function pickedTime(text: string, offered: string[]): number | null {
  const t = text.trim().toLowerCase();
  const exact = offered.findIndex((label) => label.toLowerCase() === t);
  if (exact >= 0) return exact;
  // Only a clock time ("10:00", "10 am", "10 uhr"), never a number inside a sentence ("locked out for 10 minutes").
  const times = [...t.matchAll(/\b(\d{1,2})(?::(\d{2})\s*(am|pm)?|\s*(am|pm|uhr))\b/g)].map((m) => {
    let h = Number(m[1]);
    const ap = m[3] ?? m[4];
    if (ap === "pm" && h < 12) h += 12;
    return `${String(h).padStart(2, "0")}:${m[2] ?? "00"}`;
  });
  const byClock = offered.map((label, i) => ({ i, start: /(\d{2}:\d{2})–/.exec(label)?.[1] })).filter((x) => x.start && times.includes(x.start));
  if (byClock.length === 1) return byClock[0]!.i;
  // The same clock time on two days: the day the guest names ("today", "Monday", "the 30th").
  if (byClock.length > 1) {
    const named = byClock.filter(({ i }) => {
      const day = offered[i]!.split(",")[0]!.toLowerCase();
      const [first, date] = day.split(" ");
      return t.includes(first!.slice(0, 3)) || (!!date && new RegExp(`\\b${date}(st|nd|rd|th)?\\b`).test(t));
    });
    if (named.length === 1) return named[0]!.i;
  }
  const ord = ORDINALS.find(([re]) => re.test(t));
  return ord && ord[1] < offered.length ? ord[1] : null;
}

/** The guest's words about the visit, as an action; null when they are about something else. */
export function visitActionOf(text: string, state: VisitTalk): VisitAction | null {
  // Only a message that says nothing but the answer: anything else in it (a problem in any language,
  // a lock-out, a question about the codes) sends the whole message the normal way.
  if (ACCESS_PROBLEM.test(text) || accessAsked(text) || classify(text)) return null;
  const words = wordCount(text);
  const a = answerWords(text);
  if (state.entryAsked && words <= 6) {
    if (ENTRY_NO.test(a)) return { kind: "entry", answer: "no" };
    if (ENTRY_IN.test(a)) return { kind: "entry", answer: "in" };
    if (ENTRY_KEY.test(a)) return { kind: "entry", answer: "key" };
  }
  if (words > 12 || !onlyVisitWords(text, state.offered)) return null;
  // A time named with its day ("Mon 30 Nov at 08:00 works for me") takes a few more words.
  if (state.offered.length && words <= 8) {
    if (NONE_FITS.test(text)) return { kind: "none" };
    const i = pickedTime(text, state.offered);
    if (i !== null) return { kind: "pick", choice: i };
  }
  if ((state.booked || state.offered.length) && CHANGE_TIME.test(text)) return { kind: "none" };
  return null;
}

/** A code or Wi-Fi line that reports a problem with it, not a question for it ("I'm not sure what…" is still a question). */
const ACCESS_PROBLEM =
  /\b(doesn'?t|does not|didn'?t|did not|isn'?t|is not|won'?t|will not|can'?t|cannot|can not)\s+(work|working|open|opening|get in|accept|connect)\b|\bnot\s+(open|opening|working|work)\b|\b(not working|wrong|locked|stuck|outside|broken|failed|fails)\b/i;
/** The door's code or PIN, said as such (never a bare "code": an error code, a bike room's or a safe's are not the door's). */
const ASKS_CODE =
  /\b(door|front door|entry|entrance|building|key ?box|access|apartment|flat)\s+(code|pin)\b|\b(code|pin)\s+(for|to|of)\s+(the\s+)?(door|front door|entrance|building|key ?box|apartment|flat)\b/i;
const NOT_THE_DOOR = /\b(error|fault|status|fehler|stör)\w*\s+(code|pin)\b/i;
/** A bare code or PIN, with the word just before it (if any). */
const BARE_CODE = /(?:\b([\p{L}]+)\s+)?\b(code|pin|türcode)\b/iu;
/** Words that may stand before a bare "code" and still mean the door's. */
const DOOR_WORDS = /^(the|a|my|our|your|this|that|door|front|entry|entrance|building|access|apartment|flat|keybox|lockbox|der|die|das|den|dem|ein|einen|mein|unser|haus|tür|wohnung|le|la|el|il|what's|whats|is|for)$/iu;
const ASKS_WIFI = /\b(wi-?fi|wlan|internet)\b[^.!?]*\b(password|passcode|key|network|name)\b|\b(password|network name)\b[^.!?]*\b(wi-?fi|wlan)\b|\bwi-?fi password\b/i;
const ASKING = /\?|\b(what|which|where|tell me|send|give|can i (have|get)|could i (have|get)|need|forgot|remind me|not sure)\b/i;

/** The guest asks for the door code or the Wi-Fi password (and says nothing is wrong with it). */
export function accessAsked(text: string): "code" | "wifi" | null {
  if (!ASKING.test(text) || ACCESS_PROBLEM.test(text)) return null;
  if (ASKS_WIFI.test(text)) return "wifi";
  if (NOT_THE_DOOR.test(text)) return null;
  if (ASKS_CODE.test(text)) return "code";
  // "What's the code?", "code?", "Wie ist der Code?": a bare code is the door's, unless the word before it
  // names something else ("bike room code", "safe PIN") or the words are another playbook's.
  const bare = BARE_CODE.exec(text);
  if (bare && (!bare[1] || DOOR_WORDS.test(bare[1]))) {
    const p = classify(text);
    if (!p || p.id === "getting_in") return "code";
  }
  return null;
}
