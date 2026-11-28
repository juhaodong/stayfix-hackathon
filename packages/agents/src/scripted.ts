import { KIND_NOUN, kindsIn, type GuestCaseView, type GuestChip, type GuestSafeContext, type MessagePart, type WhereIsFound, type WhereIsResult, type QuickReply } from "@stayfix/contracts";
import { asksForMoney, fill, getPlaybook, moneyAskOf, normaliseForSignals, PERSON_CALL_WORDS, playbookBySignals, playbooks, selfHelpSkipped, stepsApplyBehind, type Playbook } from "@stayfix/playbook";
import type { ConciergeDeps, ConversationScope, VisitAction, VisitTalk } from "./deps.js";
import { hasPageMark, withoutPageMarks } from "./page-marks.js";
import { guestWordsForCase } from "./case-words.js";
import { nextIntakeQuestion, type Said } from "./intake.js";
import { askedLines, truthful, urgentFact } from "./truth.js";

/**
 * The concierge without a model: same tools, same guest-safe data, same playbooks — the turn is
 * decided by plain rules instead of an LLM. Used when no model is configured (and as the demo's
 * safety net), so the whole flow works offline.
 */
export interface ScriptedTurn {
  /** Activity labels to show while it "works", in order. */
  activities: string[];
  reply: string;
  /** The reply gives the guest the apartment's steps to try: the chat records it. */
  stepsHanded?: boolean;
  /** The apartment's files the reply quotes: stored with it, team only. */
  sources?: { fileId: string; page?: number }[];
  /** A plan card to send with the reply (where_is). */
  parts?: MessagePart[];
  /** Buttons under the reply: the times offered, the key's answers. */
  replies?: QuickReply[];
}

/** The guest asks where something is: "where is", "where's", "wo ist", "où est", "dónde", "dove", "dov'è", "waar is". */
const WHERE = /\bwhere(?:'s|\s+(?:is|are|can\s+i\s+find|do\s+i\s+find|would\s+i\s+find))\b|\bwo\s+(?:ist|sind|finde)\b|\bo[uù]\s+(?:est|sont|se\s+trouve)\b|\bd[oó]nde\b|\bdove\b|\bdov['’]?[eè]\b|\bwaar\s+(?:is|zijn)\b/i;
const lowerFirst = (s: string) => (s.length > 1 && s === s.toUpperCase() ? s : s.charAt(0).toLowerCase() + s.slice(1));
/** "the fuse box"; what stands in brackets on the plan ("(building)") is the team's, not said. */
const the = (name: string) => `the ${lowerFirst(name.replace(/\s*\(.*?\)/g, "").trim())}`;
const The = (name: string) => the(name).replace(/^t/, "T");
/** "is", or "are" for a plural name ("The bins are"). */
const isAre = (name: string) => (/[^s]s$/i.test(name.replace(/\s*\(.*?\)/g, "").trim()) ? "are" : "is");
/** One place in a sentence: "The fuse box is in the hallway, above the shoe cabinet." and the note. */
const saidWhere = (f: WhereIsFound) => `${The(f.name)} ${isAre(f.name)} ${f.sentence ? lowerFirst(f.sentence) : "marked on the apartment's plan."}${f.note ? ` ${f.note}` : ""}`;

/** Keys and keyboxes: neither confirmed nor denied; asked as a question about getting in. */
export const ACCESS_REPLY = "I can't help with keys from here. If you can't get in, or you are locked out, tell me what is happening and I'll get a colleague for you.";

/** The rules' answer to a where_is result, or null when it found nothing to say about (no kind asked). */
export function whereReply(r: WhereIsResult, asked: string): { reply: string; parts?: MessagePart[] } | null {
  switch (r.status) {
    case "found":
      return { reply: saidWhere(r), parts: [r.card] };
    case "several":
      return { reply: r.markers.map(saidWhere).join(" "), parts: r.markers[0] ? [r.markers[0].card] : undefined };
    case "team_only": {
      // Its kind only, never the team's own name for it.
      const noun = KIND_NOUN[r.kind];
      return r.alternative
        ? { reply: `${The(noun)} ${isAre(noun)} somewhere only our team can open. ${saidWhere(r.alternative)}`, parts: [r.alternative.card] }
        : { reply: `${The(noun)} ${isAre(noun)} somewhere only our team can open. If something is wrong, tell me what is happening.` };
    }
    case "access":
      return { reply: ACCESS_REPLY };
    case "not_marked": {
      if (!r.kind) return null;
      const noun = KIND_NOUN[r.kind] ?? asked;
      return { reply: `${The(noun)} ${isAre(noun) === "are" ? "aren't" : "isn't"} on this apartment's plan, so I can't tell you where ${isAre(noun) === "are" ? "they are" : "it is"}.` };
    }
    case "no_plan":
      return { reply: "I don't have a plan of this apartment, so I can't tell you where that is." };
    case "not_now":
      return { reply: `I can show you where things are in the apartment from ${r.fromLocal}.` };
  }
}

const NEGATIVE = /\b(still|not|no|nope|didn'?t|doesn'?t|isn'?t|won'?t|cold|same|broken|nothing)\b/i;
const POSITIVE = /\b(works?|working|worked|fixed|yes|yeah|great|thanks|thank you|hot|warm|better|sorted|perfect)\b/i;
/**
 * The guest asks for a person: "a person", "a human", "call me", "a colleague". "Someone" counts only
 * outside a question about when someone comes ("When does someone come?" asks for an answer).
 */
const HUMAN_WORDS = PERSON_CALL_WORDS.person;
const HUMAN_LOOSE = /\b(someone|somebody|real)\b/i;
const HUMAN = { test: (text: string) => HUMAN_WORDS.test(text) || (HUMAN_LOOSE.test(text) && !WHEN.test(text)) };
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

/** How the rules' answer to a no begins. */
const NOTHING_TO_DO = "Alright";

/** How the opening reply with the steps ends: a bare yes right after it is not "it works". */
const TRY_AND_TELL = "Tell me how it goes.";
const BARE_YES = /^\W*(yes|yeah|yep|yup|ja|ok|okay|sure)\W*$/i;
/**
 * The guest asks when: "when?", "how long?", "will someone come today?". Not "the third time it fails"
 * or "the water won't come out hot".
 */
const WHEN =
  /\b(how long|when|eta|what time|by what time|arriv\w*|coming)\b|\b(will|does|is|can|could)\s+(someone|somebody|anyone|anybody|the\s+\w+|he|she|they)\s+(come|coming|arrive|be here)\b|\bcome\s+(today|tonight|tomorrow|this\s+(morning|afternoon|evening))\b|\b(today|tonight|tomorrow)\s*\?|wann|wie lange/i;
/** The guest asks to move to another apartment: a decision for a person. */
const MOVE = PERSON_CALL_WORDS.move;
/** "Anything else I can try?": the steps are done; say so instead of the same line again. */
const MORE_TO_TRY = /\b(anything else|something else|what else|what can i (do|try)|can i try)\b/i;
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
const CHECK = "Just to check, so I do the right thing: is it working now?";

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

/** The rules' question when the guest names the moved case's problem after the move. */
function movedQuestion(stay: GuestSafeContext, p: Playbook, first: string | undefined): string {
  const from = stay.movedFrom?.apartment ?? "your previous apartment";
  return `${MOVED_QUESTION}, ${first}? If you have the same problem there (${p.title.toLowerCase()}), say yes and I'll take care of it. The repair in ${from} goes on without you.`;
}

/**
 * The self-help steps to offer: the apartment's own, else the playbook's; none when a published change
 * skips them for what the guest said ("No reset for F28").
 */
function steps(p: Playbook, stay: GuestSafeContext, said: string): string[] {
  if (!stepsApplyBehind(p, stay.unit.access.door)) return [];
  const appliance = p.selfServe?.appliance ? stay.unit.appliances.find((a) => a.kind === p.selfServe?.appliance) : undefined;
  const list = appliance?.selfHelpSteps.length ? appliance.selfHelpSteps : (p.selfServe?.fallbackSteps ?? []);
  return selfHelpSkipped(p, said, list) ? [] : list;
}

/** Everything the guest wrote, this message included (the rules a published change adds read it). */
/** What the guest said about this problem, this round's words included (not earlier in the stay). */
const guestSaidIn = (stay: GuestSafeContext, history: Said[], text: string) => guestWordsForCase(stay, [...history, { role: "guest", text }]);

const numbered = (xs: string[]) => xs.map((s, i) => `${i + 1}. ${s}`).join("\n");

export async function scriptedTurn(deps: ConciergeDeps, scope: ConversationScope, text: string, history: Said[] = []): Promise<ScriptedTurn> {
  const turn = await rulesTurn(deps, scope, text, history);
  // Nothing is "coming" before someone accepted: the rules' lines, checked against the case as it is now.
  const now = (await deps.stayContext(scope)).activeCase;
  return { ...turn, reply: truthful(turn.reply, now).text };
}

async function rulesTurn(deps: ConciergeDeps, scope: ConversationScope, text: string, history: Said[]): Promise<ScriptedTurn> {
  const stay = await deps.stayContext(scope);
  // An answer to "is it working now?" is never a request for a paper.
  const paper = paperRequested(text, stay.activeCase?.stage);
  const first = stay.reservation.guestName.split(" ")[0];
  // A problem in the same message comes first; the paper is asked for after it.
  const problem = paper && !stay.activeCase ? classify(text) : null;
  if (paper && !problem) {
    const r = await deps.requestDocument(scope, { kind: paper });
    return { activities: ["Checking your apartment…", "Preparing your document…"], reply: r.status === "waiting" ? `Of course, ${first}. ${r.guestMessage}` : r.guestMessage };
  }
  // Money is a person's decision, at once, and comes first: a past problem named with it
  // ("compensation for yesterday's hot water") is no new case. Colleagues read "refund"; the guest
  // hears their own word once.
  if (asksForMoney(text)) {
    const r = await deps.callPerson(scope, { kind: "money", reason: `${first} asks for a refund.` });
    const ask = moneyAskOf(text);
    const about = ask === "compensation" ? "compensation" : ask === "a discount" ? "a discount" : "a refund";
    const line = r.alreadyAsked
      ? "A colleague from our team already has your question and will answer you here. I can't promise anything myself."
      : `A colleague from our team decides about ${about}, so I can't promise anything myself. ${r.guestMessage ?? "They will answer you here."}`;
    return { activities: ["Checking your apartment…", "Asking a colleague…"], reply: line };
  }
  // The guest answers about their visit: a time offered, the key, none of them.
  const visit = paper ? null : await visitTurn(deps, scope, text);
  if (visit) return visit;
  // "What is the door code?" / "the Wi-Fi password?" is a question, not a problem: answered from
  // the stay, by its rule, and no case opens. "The code doesn't work" is still the locked-out problem.
  const asked = accessAsked(text);
  if (asked) return { activities: ["Checking your apartment…"], reply: accessAnswer(asked, stay, first) };
  // Where something is: from the plan the team keeps, never a guess. A problem in the same
  // message ("the lights went out, where is the fuse box?") is answered after it, as usual.
  if (WHERE.test(text)) {
    const kinds = kindsIn(text);
    const r = await deps.whereIs(scope, { ...(kinds[0] ? { kind: kinds[0] } : {}), words: text });
    const asked = r.status === "not_marked" && r.kind ? r.kind.replace(/_/g, " ") : "it";
    // A key: a question about getting in. A lock-out the guest describes goes its playbook's way.
    if (r.status === "access" && classify(text)) return problemTurn(deps, scope, text, history);
    const where = whereReply(r, asked);
    if (where) {
      const activities = ["Checking your apartment…", "Looking at the plan…"];
      if (!classify(text) || stay.activeCase) return { activities, reply: where.reply, parts: where.parts };
      const then = await problemTurn(deps, scope, text, history);
      return { ...then, activities: [...activities, ...then.activities], reply: `${where.reply}\n\n${then.reply}`, parts: where.parts };
    }
  }
  const turn = await problemTurn(deps, scope, text, history);
  if (!paper) return turn;
  const r = await deps.requestDocument(scope, { kind: paper });
  return { activities: [...turn.activities, "Preparing your document…"], reply: `${turn.reply}\n\n${r.status === "waiting" ? `About the paper: ${D_lower(r.guestMessage)}` : r.guestMessage}` };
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

/** The answer by the stay's rule: the door code from check-in day, the Wi-Fi password while staying. */
export function accessAnswer(what: "code" | "wifi", stay: GuestSafeContext, first: string | undefined, now = new Date()): string {
  // Days in the apartment's zone (the api gives it; older servers: Berlin, where every apartment was).
  const day = (iso: string) => new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: stay.unit.timeZone ?? "Europe/Berlin" }).format(new Date(iso));
  const ended = now >= new Date(stay.reservation.checkOut);
  if (ended) return `Your stay ended on ${day(stay.reservation.checkOut)}, ${first}, so I can't give you the ${what === "code" ? "door code" : "Wi-Fi password"} any more. If you left something behind, tell me here and a colleague will help.`;
  if (what === "code") {
    const code = stay.unit.access.code;
    return code ? `The door code is ${code}. ${stay.unit.access.instructions}`.trim() : `You'll get the door code here on your arrival day, ${day(stay.reservation.checkIn)}, ${first}.`;
  }
  const pw = stay.unit.wifi.password;
  return pw ? `The network is “${stay.unit.wifi.ssid}” and the password is ${pw}.` : `You'll get the Wi-Fi password when your stay starts on ${day(stay.reservation.checkIn)}, ${first}.`;
}

const FAULT_WORDS = /\b(not working|doesn'?t work|does not work|won'?t (?:work|turn on)|broken|missing|can'?t find|cannot find|kaputt|funktioniert nicht|geht nicht|fehlt)\b/i;

/** What the listing says about the thing asked for: where it is, not there, or failing (a fault). */
function amenityAsked(rule: NonNullable<Playbook["answerOnly"]>, stay: GuestSafeContext, text: string): { kind: "listed"; reply: string } | { kind: "unlisted" } | { kind: "fault" } {
  const said = ` ${norm(text)} `;
  const group = rule.items.find((g) => g.some((w) => said.includes(` ${norm(w)} `)));
  const things = [
    ...(stay.unit.equipment ?? []).map((e) => ({ name: e.name, words: `${e.name} ${e.type}`, where: e.location, works: e.status === "operational" })),
    ...stay.unit.appliances.map((a) => ({ name: a.model ?? a.kind, words: `${a.model ?? ""} ${a.kind}`, where: a.location ?? null, works: !a.status || a.status === "operational" })),
  ];
  const listed = group ? things.find((t) => group.some((w) => ` ${norm(t.words)} `.includes(` ${norm(w)} `) || norm(t.words).replace(/ /g, "").includes(norm(w).replace(/ /g, "")))) : undefined;
  if (!listed) return FAULT_WORDS.test(text) ? { kind: "fault" } : { kind: "unlisted" };
  if (!listed.works || FAULT_WORDS.test(text)) return { kind: "fault" };
  return { kind: "listed", reply: `Yes, the apartment has that: ${listed.name}${listed.where ? ` (${listed.where})` : ""}.` };
}

const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** A duration the guest already gave ("for an hour now", "since 10 pm"). */
const DURATION = /\b(for|since)\s+(an?|one|two|three|half|\d+|about|over|almost)\b|\b\d+\s*(min|minutes?|hours?|h)\b|\b(an?|one)\s+hour\b|seit\s|stunde/i;

/** The next intake question, skipping "how long" when the guest already said how long. */
function unansweredQuestion(p: Playbook, history: Said[], since: string | undefined): string | null {
  const guestSaid = history.filter((m) => m.role === "guest" && (!since || !m.createdAt || m.createdAt >= since)).map((m) => m.text).join(" ");
  const asked: Said[] = [...history];
  for (let i = 0; i < p.intake.length; i++) {
    const q = nextIntakeQuestion(p, asked, since);
    if (!q) return null;
    if (!(/^how long/i.test(q) && DURATION.test(guestSaid))) return q;
    // Treat it as asked and answered, and look at the next one.
    asked.push({ role: "agent", text: q, createdAt: since ?? undefined }, { role: "guest", text: "(said already)", createdAt: since ?? undefined });
  }
  return null;
}

/** The guest asks to move: a person decides, now. */
async function moveTurn(deps: ConciergeDeps, scope: ConversationScope, first: string | undefined, activities: string[]): Promise<ScriptedTurn> {
  activities.push("Asking a colleague…");
  const r = await deps.callPerson(scope, { kind: "needs_answer", reason: `${first} asks to move to another apartment.` });
  return {
    activities,
    reply: r.alreadyAsked
      ? "A colleague from our team already has your question about moving and will answer you here."
      : `A colleague from our team decides about a move. ${r.guestMessage ?? "They will answer you here."}`,
  };
}

const D_lower = (s: string) => (s ? s[0]!.toLowerCase() + s.slice(1) : s);

async function problemTurn(deps: ConciergeDeps, scope: ConversationScope, text: string, history: Said[]): Promise<ScriptedTurn> {
  const activities = ["Checking your apartment…"];
  const stay = await deps.stayContext(scope);
  const first = stay.reservation.guestName.split(" ")[0];
  const active: GuestCaseView | null = stay.activeCase;

  // A new problem.
  if (!active || active.stage === "fixed" || active.stage === "moved") {
    let p = classify(text);
    let confirmedInNewApartment = false;
    // The guest was moved because of a problem and no case is open since: that same problem
    // is opened again for the new apartment only when the guest says yes to our question.
    const moved = !active && stay.lastCase?.outcome === "moved" ? getPlaybook(stay.lastCase.playbookId) : undefined;
    if (moved && moved.signals.length) {
      const from = stay.movedFrom?.apartment ?? "your previous apartment";
      if (HUMAN.test(text)) {
        // A person, whatever else the message mentions: as on main, but never as the moved problem for
        // the new apartment (that is the old apartment's repair): it goes to a colleague as "other".
        if (p?.id === moved.id) p = null;
      } else {
        const ours = history.filter((m) => m.role !== "guest" && !m.internal).at(-1);
        const sinceMove = !!ours && (!ours.createdAt || !stay.movedFrom || ours.createdAt > stay.movedFrom.at);
        const asked = sinceMove && ours!.text.startsWith(MOVED_QUESTION);
        // After our "nothing you need to do", saying again that the old apartment is meant is still that no.
        const toldNoNeed = sinceMove && ours!.text.startsWith(NOTHING_TO_DO) && ours!.text.includes("there's nothing you need to do.");
        // Only a yes or a no answers our question; anything else (another problem, a question) is a
        // message like any other. A problem of another kind always goes its own way.
        const read = (asked || toldNoNeed) && (!p || p.id === moved.id) ? answerToMovedQuestion(text) : null;
        const answer = toldNoNeed && read === "yes" ? null : read;
        if (answer === "yes") {
          p = moved;
          confirmedInNewApartment = true;
        } else if (answer === "no") {
          return { activities: [], reply: `${NOTHING_TO_DO}, ${first}: there's nothing you need to do. The repair in ${from} goes on without you.` };
        } else if (p?.id === moved.id) {
          // The moved problem again (also "will the boiler be fixed?", before any thank-you in it):
          // our question, which says the repair goes on without them.
          return { activities, reply: movedQuestion(stay, moved, first) };
        }
      }
    }
    // A request is answered from the listing; a listed thing that fails, or a request for a person, is a case.
    if (p?.answerOnly) {
      const asked = HUMAN.test(text) ? null : amenityAsked(p.answerOnly, stay, text);
      if (asked?.kind === "listed") return { activities: [], reply: asked.reply };
      if (asked?.kind === "unlisted") return { activities: [], reply: p.answerOnly.rulesReply };
      p = null;
    }
    if (!p) {
      if (POSITIVE.test(text) && !NEGATIVE.test(text)) return { activities: [], reply: `You're welcome, ${first}! Anything else, just write here.` };
      activities.push("Making a note…");
      // The api keeps a short title and puts the rest into the team note.
      await deps.openCase(scope, { playbookId: "other", summary: text.slice(0, 600) });
      activities.push("Checking what happens next…");
      const r = await deps.reportProgress(scope, { selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false });
      return { activities, reply: r.guestMessage ?? "I've passed this to a colleague from our team, who will answer you here." };
    }
    activities.push("Looking up what to do…", "Making a note…");
    await deps.openCase(scope, { playbookId: p.id, summary: text.slice(0, 120), ...(confirmedInNewApartment ? { confirmedInNewApartment } : {}) });
    // The rules read no times: a colleague settles what the model would settle alone.
    if (p.settle) {
      activities.push("Checking what happens next…");
      const r = await deps.callPerson(scope, { kind: "needs_answer", reason: `${first} asks: ${p.title.toLowerCase()} ("${text.slice(0, 80)}").` });
      return { activities, reply: r.guestMessage ?? "I've passed this to a colleague from our team, who will answer you here." };
    }
    const todo = steps(p, stay, guestSaidIn(stay, history, text));
    // What the apartment's own manual says about it, also while a person is on the way.
    const tip = await manualTip(deps, scope, text);
    const withTip = (reply: string) => (tip ? `${reply}\n\n${tip.text}` : reply);
    const cited = tip ? { sources: [tip.source] } : {};
    if (todo.length === 0 || HUMAN.test(text)) {
      activities.push("Checking what happens next…");
      const r = await deps.reportProgress(scope, { selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: HUMAN.test(text) });
      const vars = { unit: { code: stay.unit.code, name: stay.unit.name } };
      return { activities, reply: withTip([fill(p.guestComms.acknowledge, vars), r.guestMessage ?? nextIntakeQuestion(p, [])].filter(Boolean).join(" ")), ...cited };
    }
    activities.push("Checking what happens next…");
    const r = await deps.reportProgress(scope, { selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false });
    if (r.escalated) return { activities, reply: withTip(`${p.guestComms.acknowledge} ${r.guestMessage ?? ""}`.trim()), ...cited };
    return {
      activities,
      reply: `${p.guestComms.acknowledge}\n\n${p.guestComms.selfServeIntro ?? "Let's try this first:"}\n${numbered(todo)}${tip ? `\n\n${tip.text}` : ""}\n\n${TRY_AND_TELL}`,
      stepsHanded: true,
      ...cited,
    };
  }

  const p = getPlaybook(active.playbookId) ?? getPlaybook("other")!;

  // Waiting for the guest to confirm the fix.
  if (active.stage === "confirm") {
    const answer = answerOf(text);
    if (answer === "mixed" || (answer === "none" && !HUMAN.test(text))) return { activities, reply: CHECK };
    if (answer === "yes") {
      activities.push("Wrapping up…");
      const done = await deps.confirmFixed(scope);
      if (done.refused) return { activities, reply: done.refused };
      return { activities, reply: `Great, glad it's sorted, ${first}! Enjoy the rest of your stay.` };
    }
    activities.push("Checking what happens next…");
    const r = await deps.reportProgress(scope, { selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: HUMAN.test(text), note: "Guest says it's still not working after the fix" });
    return { activities, reply: `I'm sorry it's still not right. ${r.guestMessage ?? "I've told the team."}` };
  }

  // Someone is coming / a colleague is on it.
  if (active.stage === "visit" || active.status === "escalated" || active.status === "in_progress") {
    if (HUMAN.test(text)) {
      const r = await deps.reportProgress(scope, { selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: true, note: "Guest asked for a person" });
      // Who was pulled into the room, when someone was: never deny a colleague who just joined.
      return { activities, reply: r.guestMessage ? `Of course. ${r.guestMessage}` : "Of course. A colleague from our team will answer you here." };
    }
    // A time is set (never while blocked): the playbook's own line for it, with the time as the api
    // says it (the apartment's zone), whether someone comes or the work is done in the chat. Not
    // the status line, which may not carry the time yet.
    if (WHEN.test(text) && active.etaLocal) {
      const line = fill(p.guestComms.etaSet, { eta: active.etaLocal, unit: { code: stay.unit.code, name: stay.unit.name } });
      return { activities, reply: `${line} I'll tell you if anything changes.` };
    }
    // Someone accepted, no time yet: say that, nobody needs to be asked.
    if (WHEN.test(text) && active.progress === "coming" && !active.etaLocal) {
      const line = fill(p.guestComms.ticketAcknowledged, { unit: { code: stay.unit.code, name: stay.unit.name } });
      return { activities, reply: `${line} There is no time yet. I'll tell you here as soon as I have one.` };
    }
    // When, and nobody has taken it: an answer Fixie cannot give, so a person is asked, for that reason.
    // (A delay has its own line, which says a new time is being arranged.)
    if (WHEN.test(text) && (active.progress === "waiting" || active.progress === undefined)) {
      activities.push("Asking a colleague…");
      const what = /\b(hear back|reply|answer|respond)\b/i.test(text) ? "when they will hear back" : "when someone comes";
      const r = await deps.callPerson(scope, { kind: "needs_answer", reason: `${first} asks ${what}; there is no time yet.` });
      return { activities, reply: `There is no time yet, ${first}. ${r.alreadyAsked ? "A colleague from our team already has your question and will answer you here." : (r.guestMessage ?? "A colleague from our team will answer you here.")}` };
    }
    if (MOVE.test(text)) return moveTurn(deps, scope, first, activities);
    // Urgent while nobody has accepted: a person now, with what is new ("phone at 8%").
    if (PERSON_CALL_WORDS.urgent.test(text) && (active.progress === "waiting" || active.progress === undefined)) {
      activities.push("Asking a colleague…");
      const fact = urgentFact(text);
      const r = await deps.callPerson(scope, { kind: "urgent", reason: `${first} says it is urgent${fact ? ` (${fact})` : ""}; nobody has accepted the job yet.` });
      const keyed = active.playbookId === "locked_out" || active.playbookId === "lost_key";
      return { activities, reply: `I've told the team it is urgent. ${r.guestMessage ?? ""} ${askedLines("en", "coming", keyed)[1] ?? ""}`.replace(/\s+/g, " ").trim() };
    }
    // No retelling: the same line twice in a row says nothing new.
    const status = active.guestStatus ?? "We're on it. I'll update you here as soon as I hear more.";
    // The chat posts each change of the status line: never answer with a line the last assistant message already says.
    const lastOurs = history.filter((m) => m.role !== "guest" && !m.internal).at(-1)?.text;
    if ((lastOurs && norm(lastOurs).includes(norm(status))) || (lastOurs && MORE_TO_TRY.test(text))) {
      const reply = MORE_TO_TRY.test(text)
        ? "There is nothing more to try yourself right now. The team has it, and I'll tell you here as soon as there is news."
        : WHEN.test(text)
          ? "There is no new time yet. I'll tell you here as soon as there is news."
          : "Thanks, the team has it. I'll tell you here as soon as there is news.";
      return { activities, reply };
    }
    return { activities, reply: status };
  }

  // Self-serve in progress. Right after a case was opened by a yes to our question after a move, a
  // bare "yes" repeats that yes; it is not "it works". Everywhere else as before.
  const ourLast = history.filter((m) => m.role !== "guest" && !m.internal).slice(-2);
  if (BARE_YES.test(text) && ourLast.length === 2 && ourLast[0]!.text.startsWith(MOVED_QUESTION) && ourLast[1]!.text.endsWith(TRY_AND_TELL)) {
    return { activities, reply: `Please try the steps above first, ${first}, and tell me whether it worked.`, stepsHanded: true };
  }
  const answer = answerOf(text);
  if (MOVE.test(text)) {
    // "Still not working, can we move?": the steps failed, so the repair is asked for first;
    // the move is a person's decision on top of it, never instead of it.
    if (answer === "no") {
      const r = await deps.reportProgress(scope, { selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false, note: `Guest said: "${text.slice(0, 160)}"` });
      const move = await moveTurn(deps, scope, first, activities);
      return r.escalated && r.guestMessage ? { ...move, reply: `${r.guestMessage} ${move.reply}` } : move;
    }
    return moveTurn(deps, scope, first, activities);
  }
  if (answer === "mixed" && !HUMAN.test(text)) return { activities, reply: CHECK };
  if (answer === "yes") {
    activities.push("Wrapping up…");
    const done = await deps.confirmFixed(scope);
    if (done.refused) return { activities, reply: done.refused };
    return { activities, reply: `Great, glad that worked, ${first}! Anything else, just write here.` };
  }
  if (HUMAN.test(text) || answer === "no") {
    activities.push("Checking what happens next…");
    const r = await deps.reportProgress(scope, {
      selfServeFailed: answer === "no",
      selfServeRounds: 1,
      guestRequestedHuman: HUMAN.test(text),
      note: `Guest said: "${text.slice(0, 160)}"`,
    });
    if (r.escalated) return { activities, reply: r.guestMessage ?? "I've passed this to the team." };
  }
  const todo = steps(p, stay, guestSaidIn(stay, history, text));
  if (todo.length) return { activities, reply: `Could you try these steps and tell me what happens?\n${numbered(todo)}`, stepsHanded: true };
  // Never ask an intake question of this case a second time.
  const next = unansweredQuestion(p, history, active.openedAt);
  if (next) return { activities, reply: next };
  // Nothing left to ask: say once that the team has it and what happens next; after that, where it stands.
  // Nobody was asked yet (the playbook did not escalate): ask a person now, so the sentence is true.
  if (!active.guestStatus) {
    activities.push("Asking a colleague…");
    const r = await deps.callPerson(scope, { kind: "needs_answer", reason: `${first} still has the problem (${p.title.toLowerCase()}) and nothing is left to try.` });
    return { activities, reply: `Thank you, that's everything we need. ${r.guestMessage ?? "A colleague from our team will answer you here."}` };
  }
  const what = active.guestStatus ?? "A colleague from our team will answer you here.";
  const enough = `Thank you, that's everything we need. ${what}`;
  const said = history.some((m) => m.role !== "guest" && !m.internal && (!active.openedAt || !m.createdAt || m.createdAt >= active.openedAt) && m.text.startsWith("Thank you, that's everything we need."));
  return { activities, reply: said ? what : enough };
}

/**
 * What the apartment's own manual says about the guest's words, for the rules concierge: the
 * best page's sentences that hold the guest's words (at most two), said as the manual's. Null when the
 * files say nothing about it (or the apartment has none).
 */
export async function manualTip(deps: ConciergeDeps, scope: ConversationScope, text: string): Promise<{ text: string; source: { fileId: string; page?: number } } | null> {
  const hits = (await deps.lookUpApartmentFile?.(scope, { question: text })) ?? [];
  const hit = hits[0];
  if (!hit) return null;
  const words = (text.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter((w) => !/^(what|when|where|which|there|this|that|with|have|does|should|would|could|still|apartment)$/.test(w));
  // The page's sentences that hold most of the guest's words (a page's running header holds few), in the page's order.
  const stems = [...new Set(words.map((w) => w.slice(0, Math.max(4, w.length - 2))))];
  // Marks off the whole page before it is cut into sentences: "p. 12" would be split at its full stop.
  const scored = withoutPageMarks(hit.text)
    .split(/(?<=[.!?])\s+/)
    .map((x, i) => ({ x: x.trim(), i, n: stems.filter((w) => x.toLowerCase().includes(w)).length }))
    // Never a page mark or a file's title in a guest's text: the api strips them; a sentence that still has one is left out.
    .filter((s) => s.n > 0 && !/\[number removed\]/.test(s.x) && !hasPageMark(s.x) && !s.x.toLowerCase().includes(hit.fileTitle.toLowerCase()));
  const best = scored.sort((a, b) => b.n - a.n || a.i - b.i).slice(0, 2).sort((a, b) => a.i - b.i);
  if (!best.length || best[0]!.n < 2) return null;
  return { text: `The apartment's manual says: ${best.map((s) => s.x).join(" ")}`, source: { fileId: hit.fileId, ...(hit.page !== null ? { page: hit.page } : {}) } };
}

// Visits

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

async function visitTurn(deps: ConciergeDeps, scope: ConversationScope, text: string): Promise<ScriptedTurn | null> {
  if (!deps.visit || !deps.visitAction) return null;
  const state = await deps.visit(scope);
  if (!state) return null;
  const action = visitActionOf(text, state);
  if (!action) return null;
  const r = await deps.visitAction(scope, action);
  if (!r) return null;
  return { activities: ["Checking the times…"], reply: r.guestMessage, ...(r.replies?.length ? { replies: r.replies } : {}) };
}
