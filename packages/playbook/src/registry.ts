import type { StayTimeChange } from "@stayfix/contracts";
import type { Playbook, StayPlan } from "./types.js";
import { noHotWater } from "./playbooks/no-hot-water.js";
import { lockedOut } from "./playbooks/locked-out.js";
import { unitNotClean } from "./playbooks/unit-not-clean.js";
import { other } from "./playbooks/other.js";
import { wifiDown } from "./playbooks/wifi-down.js";
import { noiseAtNight } from "./playbooks/noise-at-night.js";
import { liftOutOfOrder } from "./playbooks/lift-out-of-order.js";
import { noHeating } from "./playbooks/no-heating.js";
import { waterQuality } from "./playbooks/water-quality.js";
import { lostKey } from "./playbooks/lost-key.js";
import { earlyCheckin } from "./playbooks/early-checkin.js";
import { earlyCheckout } from "./playbooks/early-checkout.js";
import { amenityRequest } from "./playbooks/amenity-request.js";
import { smokeDetector } from "./playbooks/smoke-detector.js";
import { pests } from "./playbooks/pests.js";
import { gasSmell } from "./playbooks/gas-smell.js";
import { waterLeak } from "./playbooks/water-leak.js";
import { refundRequest } from "./playbooks/refund-request.js";
import { gettingIn } from "./playbooks/getting-in.js";
import { cancelOrChangeBooking, checkinDetailsMissing, extendStay, invoiceOrProof, moveApartment, outstandingPayment, turnoverCleaning } from "./playbooks/catalogue.js";
import { PLAYBOOK_GROUPS } from "./types.js";

/** The fallback for cases no playbook covers. */
export const FALLBACK_PLAYBOOK_ID = "other";

/** The playbooks shipped with the product. Published (learned) versions sit on top of these. */
export const codePlaybooks: readonly Playbook[] = [
  // Dangers first: they win the classification over playbooks that only mention the words.
  gasSmell,
  waterLeak,
  noHotWater,
  noHeating,
  waterQuality,
  lockedOut,
  lostKey,
  unitNotClean,
  wifiDown,
  noiseAtNight,
  liftOutOfOrder,
  smokeDetector,
  pests,
  earlyCheckin,
  earlyCheckout,
  amenityRequest,
  other,
];

/**
 * Workflows in the catalogue only: the engine does not run them. They are not in `codePlaybooks`
 * or `playbooks`, so nothing classifies a case into them and `getPlaybook` never returns one.
 */
export const catalogueOnlyPlaybooks: readonly Playbook[] = [
  gettingIn,
  checkinDetailsMissing,
  refundRequest,
  outstandingPayment,
  moveApartment,
  extendStay,
  cancelOrChangeBooking,
  invoiceOrProof,
  turnoverCleaning,
];

/** The Playbooks page's list: every playbook in force and the catalogue-only ones, by group in the page's order. */
export function catalogue(): Playbook[] {
  const all = [...merged, ...catalogueOnlyPlaybooks];
  const rank = (p: Playbook) => PLAYBOOK_GROUPS.indexOf(p.group ?? "repair");
  return all.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i).map((x) => x.p);
}

/** The playbook in force that lets Fixie make this change to the stay's times alone, if any. */
export function settlingPlaybook(change: StayTimeChange): Playbook | undefined {
  return merged.find((p) => p.settle?.changes.includes(change));
}

/** The limits a change to the stay's times is checked against: the late check-out playbook's in force. */
export function stayPlan(): StayPlan {
  return settlingPlaybook("late_check_out")?.settle?.plan ?? earlyCheckin.settle!.plan!;
}

/** Marked catalogue-only, or taking the id of a catalogue-only workflow: the engine never runs it. */
export function isCatalogueOnly(p: Pick<Playbook, "id" | "catalogueOnly">): boolean {
  return !!p.catalogueOnly || catalogueOnlyPlaybooks.some((c) => c.id === p.id);
}

/** Why a playbook cannot be published into the engine, or null. */
export function catalogueOnlyProblem(p: Pick<Playbook, "id" | "catalogueOnly">): string | null {
  if (p.catalogueOnly) return "catalogueOnly: a catalogue-only workflow is shown, never run, so it cannot be published";
  if (catalogueOnlyPlaybooks.some((c) => c.id === p.id)) return `id: "${p.id}" is a catalogue-only workflow; the engine does not run it yet`;
  return null;
}

/** A playbook for the Playbooks page: one in force, or a catalogue-only one. */
export function catalogueEntry(id: string): Playbook | undefined {
  return merged.find((p) => p.id === id) ?? catalogueOnlyPlaybooks.find((p) => p.id === id);
}

const merged: Playbook[] = [...codePlaybooks];
const learnedIds = new Set<string>();

/**
 * The playbooks in force: the ones in code, with published versions in their place and new ones
 * added (before the fallback). One array, updated in place by `setLearnedPlaybooks`, so every
 * caller that imported it reads the merged set without a lookup of its own.
 */
export const playbooks: readonly Playbook[] = merged;

/**
 * Put the published playbooks on top of the ones in code. The list is the whole learned set: each
 * entry replaces the code playbook with its id, or is added. Calling it again replaces the previous
 * set, so `setLearnedPlaybooks([])` is back to the code. Synchronous on purpose: lookups run inside
 * transactions and in agent tools and must never wait. Validate with `validatePlaybook` first.
 */
export function setLearnedPlaybooks(input: readonly Playbook[], revisions: ReadonlyMap<string, number> = new Map()): void {
  revisionNumbers.clear();
  for (const [id, n] of revisions) revisionNumbers.set(id, n);
  // A catalogue-only workflow never enters the engine: not one marked so, and
  // not a revision that takes a catalogue-only id. Publishing refuses both (`catalogueOnlyProblem`).
  const list = input.filter((p) => !isCatalogueOnly(p));
  const byId = new Map(list.map((p) => [p.id, p]));
  const next = codePlaybooks.map((p) => {
    const learned = byId.get(p.id);
    return learned ? keepCodeDueTimes(learned, p) : p;
  });
  const added = list.filter((p) => !codePlaybooks.some((c) => c.id === p.id));
  // New ones go before the fallback, so "anything else" stays last.
  const fallback = next.findIndex((p) => p.id === FALLBACK_PLAYBOOK_ID);
  next.splice(fallback === -1 ? next.length : fallback, 0, ...added);
  merged.splice(0, merged.length, ...next);
  learnedIds.clear();
  for (const p of byId.keys()) learnedIds.add(p);
}

/**
 * A revision replaces the code playbook whole, and one stored before a template had
 * `dueBeforeNextArrivalMinutes` (or written without it) would drop it: the code's value stays for a
 * template of the same id that has none.
 */
function keepCodeDueTimes(learned: Playbook, code: Playbook): Playbook {
  const tickets = learned.tickets.map((t) => {
    const fromCode = code.tickets.find((x) => x.id === t.id)?.dueBeforeNextArrivalMinutes;
    return t.dueBeforeNextArrivalMinutes === undefined && fromCode !== undefined ? { ...t, dueBeforeNextArrivalMinutes: fromCode } : t;
  });
  return tickets.some((t, i) => t !== learned.tickets[i]) ? { ...learned, tickets } : learned;
}

/** The number of the published revision in force (1 = the first change published), per playbook id. */
const revisionNumbers = new Map<string, number>();

/** The revision in force for a playbook: null while it is the version in code (a case records the one it followed). */
export function revisionOf(id: string | null | undefined): number | null {
  return id && learnedIds.has(id) ? (revisionNumbers.get(id) ?? 1) : null;
}

/** Back to the playbooks in code (tests, demo reset). */
export function resetLearnedPlaybooks(): void {
  setLearnedPlaybooks([]);
}

/** True when the version in force was published from a proposal, not shipped in code. */
export function isLearned(id: string): boolean {
  return learnedIds.has(id);
}

/** The version shipped in code, if there is one. */
export function codePlaybook(id: string): Playbook | undefined {
  return codePlaybooks.find((p) => p.id === id);
}

export function getPlaybook(id: string | null | undefined): Playbook | undefined {
  return id ? merged.find((p) => p.id === id) : undefined;
}

/** A playbook for a danger to people: it wins the classification and opens beside another case. */
export function isDanger(playbookId: string | null | undefined): boolean {
  return !!getPlaybook(playbookId)?.danger;
}

/**
 * Contractions written out, so "isn't clean" finds the signal "not clean"; accents dropped ("todavía");
 * whole words only.
 */
export const normaliseForSignals = (text: string) =>
  ` ${text
    .toLowerCase()
    .replace(/n['’]t\b/g, " not")
    .replace(/[áàâã]/g, "a")
    .replace(/[éèêë]/g, "e")
    .replace(/[íìîï]/g, "i")
    .replace(/[óòôõ]/g, "o")
    .replace(/[úùû]/g, "u")
    .replace(/ñ/g, "n")
    .replace(/ç/g, "c")
    .replace(/[^a-z0-9äöüß]+/g, " ")
    .trim()} `;

/** Each signal as the text is normalised, worked out once (learned playbooks add signals, so by the string). */
const NORMALISED_SIGNALS = new Map<string, string>();
const normalisedSignal = (signal: string) => {
  let n = NORMALISED_SIGNALS.get(signal);
  if (n === undefined) NORMALISED_SIGNALS.set(signal, (n = normaliseForSignals(signal)));
  return n;
};

/** Whether the normalised text holds the signal as whole words. */
export function hasSignal(normalised: string, signal: string): boolean {
  return normalised.includes(normalisedSignal(signal));
}

/** How specific a signal is, to pick the longest. It only decides between playbooks when a message matches more than one. */
const signalWeight = (signal: string) => signal.length;

// ---------------------------------------------------------------------------------------------
// Dangers to people: a rule per danger, over the whole message, English and German. The
// policy: a false alarm costs a phone call, a miss can cost a life. When unsure, it is a danger.

const tokensOf = (normalised: string) => normalised.trim().split(" ").filter(Boolean);

/** Words that begin with "gas" and are not gas: Gast (but Gastherme is), Gasse, gasp, gasket, Vegas. */
const NOT_GAS = /^(gast|gaste|gasten|gastes|gasts|gastgeb\w*|gasthaus\w*|gasthof\w*|gasthäus\w*|gastro\w*|gastfreund\w*|gastzimmer\w*|gastronom\w*|gastric\w*|gasse|gassen|gasp\w*|gasket\w*)$/;
/**
 * The gas word: everything beginning with "gas" (Gastherme, Gasschlauch, Gaskocher, Gaskartusche,
 * gassy) but the short list above, one doubled or dropped letter forgiven ("gaas", "gass"); and gas
 * as the end of a compound (Erdgas, Flüssiggas).
 */
const isGasWord = (w: string) => ((/^g?ga+s/.test(w) && !NOT_GAS.test(w)) || w === "gaz" || /(erd|ab|stadt|flüssig|fluessig|propan|butan|heiz|koch)gas/.test(w)) && !/^(vegas|pegas)/.test(w);
/** A smell or a leak, in any form, "smell" with one letter doubled or dropped (smel, smelll, smll). */
const SMELL_EN = /^(sm+e+l+|sml+|smelt|stink|stank|stunk|reek|odou?r|leak|hiss|fume|whiff|sniff|odeur|olor|huele|odore|puzz|fuite|fuga)/;
const SMELL_DE = /(riech|roch|gerochen|geruch|stink|stank|gestank|ström|zisch|undicht|austritt|austreten|ausgetreten|^leck(?!er)|gasleck|leckt$|leckage)/;
const isSmell = (w: string) => SMELL_EN.test(w) || SMELL_DE.test(w);
/** Doubt about it being gas, in the four words before the gas word: "maybe gas", "I think it's gas", "vielleicht Gas". */
const DOUBT = new Set(["maybe", "perhaps", "probably", "possibly", "think", "thought", "guess", "suspect", "could", "might", "vielleicht", "wahrscheinlich", "glaube", "denke", "vermute", "könnte", "möglicherweise", "eventuell", "evtl"]);
/** Right before the gas word: "like gas", "wie Gas", "nach Gas". */
const LIKE = new Set(["like", "wie", "nach"]);
/** Words that may stand beside the gas word in a message that is only that: "Gas!!!", "Help, gas!". */
const ONLY_GAS = new Set(["help", "hilfe", "please", "bitte", "oh", "omg", "god", "gott", "urgent", "dringend", "here", "hier", "the", "a", "der", "das", "es", "it", "is", "ist", "s"]);
/** A gas or carbon monoxide alarm, detector or Melder. */
const ALARM = /^(alarm\w*|detector\w*|melder\w*|warner\w*|warnmelder\w*|sensor\w*|warnger\w*)$/;
/** It sounds. */
const SOUNDS = / (beep\w*|go(es|ing)? off|went off|sound(s|ing|ed)?|ring(s|ing)?|shriek\w*|screech\w*|alarm(s|ing)?|flash\w*|piep\w*|schlägt an|schlaegt an|geht los|ging los|heult|klingelt|alarmiert|blinkt|losgegangen|angeschlagen) /;
/** Carbon monoxide, said whole. */
const CARBON_MONOXIDE = / (carbon monoxide|kohlenmonoxid\w*|co (alarm|melder|warner|detector|sensor)\w*|co2? warnmelder) /;
/** The odorant as people describe it. */
const ODORANT = / (rotten eggs?|faule\w* eier\w*|schwefel\w*|sulphur\w*|sulfur\w*) /;
/** A stove, hob, oven, boiler or Therme. */
const APPLIANCE = /^(stove|stoves|hob|hobs|oven|ovens|cooker|cookers|boiler|boilers|heater|heaters|therme|herd|herde|kochfeld|ofen|backofen|kocher|heizkessel|kessel|durchlauferhitzer)$/;
/** What explains a smell from an appliance other than gas. */
const OTHER_SMELL = / (burnt|burned|burning food|food|pizza|cooking|toast|angebrannt\w*|essen|mould|mold|schimmel\w*|paint|farbe|cleaning|putzmittel|dust|staub|new|neu) /;
const WATER_WORD = / (water|wasser) /;
/**
 * A plain denial, the only way a message about gas is not a danger, and only when the whole message
 * is that denial: "I don't / can't / didn't smell (any) gas", "it doesn't smell of gas", "no smell of
 * gas", "no gas smell", "kein Gasgeruch", "es riecht nicht nach Gas", "ich rieche kein Gas" (with a
 * yes / no / ok before it). Never with still / again, never a question. "I didn't smell gas at first,
 * but now it's strong" is not one.
 */
const GAS_DENIALS = [
  /^ (i|we) (do not|did not|ca not|can not|cannot|could not) smell (any )?gas $/,
  /^ it (does not|did not) smell (of|like) gas $/,
  /^ (there is )?no (smell|odou?r) of gas $/,
  /^ (there is )?no gas (smell|odou?r) $/,
  /^ (kein|keinen) gasgeruch $/,
  /^ es riecht nicht nach gas $/,
  /^ ich rieche kein gas $/,
];
/** Said gone ("I don't smell gas anymore", "Ich rieche kein Gas mehr", "the gas smell is gone"): no report, in an open case the answer. */
const GONE = / (gone|weg|stopped|aufgehört|aufgehoert|vorbei|verschwunden|anymore|any more|no longer|nicht mehr|kein\w* \S+ mehr|kein\w* mehr|disparu|desaparecido|sparito|parado|smesso) /;
/** A smell word that is only a smell (not "leak" itself), and a leak word: "it smells like something is leaking", "es riecht, irgendwas ist undicht". */
const SMELL_ONLY = /^(sm+e+l+|sml+|smelt|stink|stank|stunk|reek|odou?r|whiff|riech|roch|gerochen|geruch|gestank)/;
const LEAK_WORD = /^(leak|leck(?!er)|undicht|austritt|austreten|ausgetreten)/;
/** A drain, the sewage or a toilet explains the smell: not gas (only for the two leak-and-smell rules; the gas word still is). */
const DRAIN = / (drains?|sewage|sewers?|toilets?|loos?|abfluss\w*|abfl\w*|kanal\w*|klos?|toilette\w*) /;
const AIR_THING = / (air ?beds?|airbeds?|air mattress\w*|mattress\w*|tyres?|tires?|luftmatratze\w*|reifen|fenster|windows?) /;
const BACK = / (but|aber|now|jetzt|again|wieder|back|zurück|still|immer noch|stronger|stärker) /;
const STILL = / (still|again|immer noch|noch immer|wieder|weiterhin) /;
const OPENERS = /^ (yes|ja|no|nein|ok|okay|so|also) /;
const CLOSERS = / (thanks|thank you|danke|now|jetzt|everywhere|überall|here|hier) $/;

/** The message says it is gone (and not that it came back): an answer, never a new report. */
export function saysGone(text: string): boolean {
  const t = normaliseForSignals(text);
  return GONE.test(t) && !BACK.test(t) && !/\?\s*$/.test(text);
}

/** The whole message is one plain denial of gas. */
function plainGasDenial(text: string, t: string): boolean {
  if (text.includes("?") || STILL.test(t)) return false;
  let closed = t;
  for (let i = 0; i < 2; i++) closed = closed.replace(CLOSERS, " ");
  let core = closed;
  for (let i = 0; i < 2; i++) core = core.replace(OPENERS, " ");
  return GAS_DENIALS.some((d) => d.test(core) || d.test(closed));
}

/**
 * The guest reports gas, or may: the gas word alone; with a smell or leak word, or with
 * doubt; a gas or carbon monoxide alarm that sounds; carbon monoxide at all; rotten eggs or Schwefel
 * with a smell; a stove, hob, oven, boiler or Therme that hisses, leaks (not water) or smells with no
 * other explanation. Anywhere in the message. Not when the whole message is a plain denial, or says
 * it is gone.
 */
export function gasSaid(text: string): boolean {
  const t = normaliseForSignals(text);
  if (plainGasDenial(text, t) || saysGone(text)) return false;
  // Something leaks and it smells, with no gas word: gas until shown otherwise (a miss can cost a life).
  const w = tokensOf(t);
  if (w.some((x) => SMELL_ONLY.test(x)) && w.some((x) => LEAK_WORD.test(x)) && !WATER_WORD.test(t) && !AIR_THING.test(t) && !DRAIN.test(t)) return true;
  if (CARBON_MONOXIDE.test(t)) return true;
  const smells = w.some(isSmell) || / tritt (\S+ ){0,3}aus | sent (le |la |du )?gaz /.test(t);
  if (ODORANT.test(t) && smells) return true;
  const gasAt = w.flatMap((x, i) => (isGasWord(x) ? [i] : []));
  const appliance = w.some((x) => APPLIANCE.test(x));
  if (appliance && (/ (hiss\w*|zisch\w*) /.test(t) || (/ leak\w* /.test(t) && !WATER_WORD.test(t)) || (smells && !OTHER_SMELL.test(t)))) return true;
  if (!gasAt.length) return false;
  if (w.every((x) => isGasWord(x) || ONLY_GAS.has(x))) return true;
  if (SOUNDS.test(t) && (w.some((x) => ALARM.test(x)) || gasAt.some((i) => /(alarm|melder|warner|detector|sensor)/.test(w[i]!)))) return true;
  if (smells) return true;
  return gasAt.some((i) => w.slice(Math.max(0, i - 4), i).some((x) => DOUBT.has(x)) || LIKE.has(w[i - 1] ?? "") || (LIKE.has(w[i - 2] ?? "") && /^(a|an)$/.test(w[i - 1] ?? "")));
}

/** Water flowing: leak, drip, pour, flood, overflow, rising; tropft, fließt, leckt, steigt. */
const FLOW = /^(leak|leck|drip|pour|flood|gush|seep|spurt|overflow|rising|rises|risen|tropf|fließ|fliess|sicker|steigt|gestiegen|überschwemm|ueberschwemm|überl[aä]uf|ueberl[aä]uf|übergelaufen)/;
/** Words that flow only with water said in the message: run, läuft, come through / from / out of, kommt durch ("the noise comes from the ceiling" is no leak). */
const RUN = /^(run|runs|running|ran|spray|läuft|laeuft|laufen|spritz)/;
const FLOW_PHRASE = / (com(e|es|ing)|came) (in )?(through|from|out of|down) | (kommt|kommen|kam) (durch|aus|von|herein|rein|runter) /;
/** It cannot be stopped, water everywhere, under water, overflowing, rising: a leak, wherever it is. */
const STRONG = / (can not|ca not|cannot|could not|will not|wo not|does not|is not) stop | not stopping | no stopping | (under|underwater) water | underwater | (water|wasser|wet|nass) (\S+ ){0,2}(everywhere|überall|ueberall) | (everywhere|überall|ueberall) (\S+ ){0,2}(water|wasser|wet|nass) | flood(ing|ed|s)? | unter wasser | hört nicht auf | hoert nicht auf | (lässt|laesst) sich nicht (stoppen|abstellen) | überschwemm\S* | (water|wasser) (is |ist )?(rising|steigt|gestiegen) | rising water /;
/** Running over: "the toilet is overflowing", "Die Badewanne läuft über". */
const OVERFLOW = / overflow\w* | (läuft|laeuft|lief|laufen) (\S+ ){0,2}über | über(ge)?l[aä]uf\w* | ueber(ge)?lauf\w* /;
const WATER = / (water|wet|wasser|nass|flood\S*|überschwemm\S*) /;
/** Where water must not come from. */
const PLACE_EN = /^(ceilings?|walls?|floors?|lamps?|lights?|sockets?|outlets?|switch(es)?|upstairs)$/;
const PLACE_DE = /(decke|wand|wände|boden|lampe|leuchte|steckdose|schalter)$/;
const NOT_PLACE_DE = /^(bettdecke|tagesdecke|leinwand|wolldecke)$/;
const PLACE_PHRASE = / (flat|apartment|unit|neighbou?rs?) (above|upstairs) | from above | von oben | (wohnung|nachbarn?) (über|oben) /;
/** A wet ceiling or wall. */
const WET_STRUCTURE = / (ceiling|wall|decke|wand|zimmerdecke|badezimmerdecke) (is |ist )?(\S+ )?(wet|soaked|soaking|nass|durchnässt|durchnaesst|klatschnass) | (wet|soaked|nasse\w*) (ceiling|wall|decke|wand) /;
/** A tap, a shower, a boiler, a heater, a drain or a toilet as the source is not a leak by itself; "wall tap" is a tap. */
const OUTLET = /^(taps?|faucets?|showers?|boilers?|heaters?|drains?|toilets?|sinks?|basins?|hahn|wasserhahn|dusche|therme|boiler|abfluss|toilette|klo|waschbecken|spüle|heizung)$/;
/** A pipe burst, said whole. */
const BURST = / (burst|bursted|broken|cracked) pipe | pipe (has |is )?(burst|broke|cracked|split) | rohr (ist )?geplatzt | \S*rohrbruch | geplatzte\S* rohr /;

/** Water where it should not be: flowing with a place it must not come from, flooding, running over, a wet ceiling or wall, or a burst pipe. Not when it says it is gone. */
export function waterLeakSaid(text: string): boolean {
  const t = normaliseForSignals(text);
  if (saysGone(text)) return false;
  if (BURST.test(t) || OVERFLOW.test(t) || WET_STRUCTURE.test(t)) return true;
  const w = tokensOf(t);
  const water = WATER.test(t);
  const flows = w.some((x) => FLOW.test(x)) || (water && (w.some((x) => RUN.test(x)) || FLOW_PHRASE.test(t)));
  const place = PLACE_PHRASE.test(t) || w.some((x, i) => (PLACE_EN.test(x) || (PLACE_DE.test(x) && !NOT_PLACE_DE.test(x))) && !OUTLET.test(w[i + 1] ?? ""));
  if (flows && place) return true;
  return STRONG.test(t) && water;
}

/** Still / again / noch. */
const STILL_ABOUT = / (still|again|noch|immer noch|noch immer|wieder|weiterhin|toujours|encore|todavia|sigue|ancora) /;

/**
 * Inside an open danger case: the guest says it is still there or there again, in the danger's own
 * words ("I still smell it", "Es tropft noch", "The water is still coming"), not as a question and
 * not "Still waiting". English and German, and the playbooks' own answers in the other languages.
 */
export function saysStillThere(text: string, rule: "gas" | "water" = "gas"): boolean {
  const t = normaliseForSignals(text);
  if (!STILL_ABOUT.test(t) || text.trim().endsWith("?")) return false;
  const w = tokensOf(t);
  if (rule === "gas") return w.some((x) => isSmell(x) || isGasWord(x)) || CARBON_MONOXIDE.test(t) || (SOUNDS.test(t) && w.some((x) => ALARM.test(x)));
  return WATER.test(t) || w.some((x) => FLOW.test(x) || RUN.test(x)) || FLOW_PHRASE.test(t) || OVERFLOW.test(t);
}

const DANGER_RULES: Record<NonNullable<Playbook["danger"]>["rule"], (text: string) => boolean> = { gas: gasSaid, water: waterLeakSaid };

/**
 * The playbook whose signals appear in the text, or null (the rules concierge's classification, and
 * the api's danger check on every guest message). A danger wins over a playbook that only mentions
 * the words ("no hot water, and it smells of gas" is the gas), by its rule over the whole
 * message (`gasSaid`, `waterLeakSaid`). Otherwise the longest signal wins (whole words: "cloud" is
 * not "loud"), except that a repair (a playbook with a maintenance job) beats a cleaning complaint said
 * beside it, and dirty or brown water is never the cleaning playbook.
 */
export function playbookBySignals(text: string): Playbook | null {
  const danger = dangerBySignals(text);
  if (danger) return danger;
  const t = normaliseForSignals(text);
  // Each playbook's longest signal found in the message.
  const found: { p: Playbook; len: number }[] = [];
  for (const p of merged) {
    if (p.danger) continue;
    const len = Math.max(0, ...p.signals.filter((s) => hasSignal(t, s)).map(signalWeight));
    // Dirty or brown water is a water problem, never a cleaning complaint ("the tap water is brown").
    if (len && !(p.category === "cleanliness" && DIRTY_WATER.test(t))) found.push({ p, len });
  }
  // A repair beside a cleaning complaint ("no hot water and the flat has not been cleaned"): the repair is
  // the case, so the technician is not lost behind the cleaner. One case per problem; the guest's words
  // about the cleaning stay in the case for the colleague.
  const repairs = found.filter((f) => f.p.category !== "cleanliness" && f.p.tickets.some((x) => x.team === "property_management"));
  const pool = repairs.length && found.some((f) => f.p.category === "cleanliness") ? repairs : found;
  return pool.reduce<{ p: Playbook; len: number } | null>((best, f) => (!best || f.len > best.len ? f : best), null)?.p ?? null;
}

/**
 * Water said dirty, brown, rusty or murky (any guest language we read): never the cleaning playbook. Not
 * when "water" only names a thing to clean ("the water glasses are dirty", "water stains", "the water
 * bottle"): that stays a cleaning complaint.
 */
const WATER_THING = "(?!(glass|glasses|bottle|bottles|jug|jugs|kettle|kettles|stain|stains|filter|filters|carafe|carafes|glas|gläser|glaeser|flasche|flaschen|krug|kocher|fleck|flecken|filter|karaffe|verre|verres|bouteille|bouteilles|carafe|tache|taches|vaso|vasos|botella|botellas|jarra|manchas|bicchiere|bicchieri|bottiglia|bottiglie|caraffa|macchie|glazen|fles|vlekken) )";
const DIRTY_WATER = new RegExp(
  ` (water|wasser|leitungswasser|eau|agua|acqua) ${WATER_THING}(\\S+ ){0,3}(dirty|brown|rusty|murky|cloudy|yellow|braun|schmutzig|trüb|trueb|rostig|sale|sucia|sporca|marron|marrone) ` +
    `| (dirty|brown|rusty|murky|cloudy|yellow|braunes|schmutziges|trübes|truebes|rostiges) (tap )?(water|wasser|leitungswasser) ${WATER_THING}`,
);

/** The danger the text reports, by its playbook's rule, or null. A smell of gas comes first (the playbooks' order). */
export function dangerBySignals(text: string): Playbook | null {
  for (const p of merged) if (p.danger && DANGER_RULES[p.danger.rule]?.(text)) return p;
  return null;
}

/** The playbook for a case type, or the fallback. */
export function playbookFor(playbookId: string | null | undefined): Playbook {
  return getPlaybook(playbookId) ?? getPlaybook(FALLBACK_PLAYBOOK_ID)!;
}
