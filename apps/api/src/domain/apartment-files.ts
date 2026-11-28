import { withoutPageMarks as withoutPageMarksOf } from "@stayfix/agents";
import type * as C from "@stayfix/contracts";
import { alphanumericOnly } from "@stayfix/contracts";

/**
 * The pure parts of an apartment's files as Fixie's knowledge: reading a file's pages, taking
 * door codes out of them, and turning a question into a search. No database here.
 */

/** A file's text, page by page (1-based). A PDF through unpdf; plain text as one page; images have none. */
export async function pagesOf(data: Buffer, mediaType: string): Promise<{ page: number | null; text: string }[]> {
  if (mediaType === "application/pdf") {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(data));
    const { text } = await extractText(pdf, { mergePages: false });
    const lined = (text as string[]).map((t) => t.split(/\n+/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean));
    // A PDF whose pages come without line breaks (one run of text each): the running parts are the start and end every page shares.
    const pages = lined.length > 1 && lined.every((l) => l.length <= 1) ? withoutSharedEdges(lined.map((l) => l[0] ?? "")).map((t) => [t]) : withoutRunningLines(lined);
    return pages.map((lines, i) => ({ page: i + 1, text: withoutPageMarksOf(lines.join(" ")) })).filter((p) => p.text);
  }
  if (mediaType.startsWith("text/")) {
    const text = data.toString("utf8").replace(/\s+/g, " ").trim();
    return text ? [{ page: null, text }] : [];
  }
  return [];
}

/** A lone page number on a line of its own: "12", "- 12 -", "— 12 —", "[12]", "12/48", "12 / 48". */
const LONE_NUMBER = /^[-–—\[\(\s]*\d{1,4}(?:\s*\/\s*\d{1,4})?[-–—\]\)\s]*$/;
const masked = (line: string) => line.toLowerCase().replace(/\d+/g, "#").trim();

/**
 * A PDF's running headers and footers off every page: a first or last line that
 * stands first or last (digits masked) on at least half of the pages, or of the left or the right pages,
 * and at least two, is the
 * document's, not the page's ("ecoTEC plus VC 206/5-5 Betriebsanleitung", "Bosch Serie 6 – page 12",
 * "… ecoTEC plus 12"); a cover without one keeps its own lines. A lone page number at either end goes
 * too. Up to two lines at each end. They name the file and the page, which must never reach a guest's
 * text, and they say nothing about the question.
 */
export function withoutRunningLines(pages: string[][]): string[][] {
  // On half the pages, or on half the pages of one side (left and right pages often have their own).
  const sides = [0, 1].map((side) => pages.filter((_, i) => i % 2 === side).length);
  let out = pages.map((lines) => [...lines]);
  // Counted on the pages as they are after the round before: a header the generator wrote below the body (above the footer) is last once the footer went.
  const counts = (pick: (lines: string[]) => string | undefined) => {
    const n = new Map<string, number[]>();
    out.forEach((lines, i) => {
      const l = pick(lines);
      if (!l) return;
      const c = n.get(masked(l)) ?? [0, 0];
      c[i % 2]!++;
      n.set(masked(l), c);
    });
    return n;
  };
  const running = (c: number[] | undefined) =>
    !!c && (c[0]! + c[1]! >= Math.max(2, Math.ceil(pages.length / 2)) || [0, 1].some((side) => c[side]! >= 2 && c[side]! >= Math.ceil(sides[side]! / 2)));
  for (let round = 0; round < 2; round++) {
    const heads = counts((l) => l[0]);
    const feet = counts((l) => l.at(-1));
    out = out.map((lines) => {
      let x = [...lines];
      if (x.length > 1 && (LONE_NUMBER.test(x[0]!) || running(heads.get(masked(x[0]!))))) x = x.slice(1);
      if (x.length > 1 && (LONE_NUMBER.test(x.at(-1)!) || running(feet.get(masked(x.at(-1)!))))) x = x.slice(0, -1);
      return x;
    });
  }
  return out;
}

/**
 * The fallback for pages without line breaks: the words every page starts and ends with alike
 * (digits masked, whole words only, at least 6 characters), and a lone page number at either end.
 */
export function withoutSharedEdges(pages: string[]): string[] {
  const m = pages.map((p) => p.replace(/\d/g, "#"));
  let a = 0;
  while (a < m[0]!.length && m.every((x) => x[a] === m[0]![a])) a++;
  let z = 0;
  while (z < m[0]!.length - a && m.every((x) => x.length - z - 1 >= a && x[x.length - 1 - z] === m[0]![m[0]!.length - 1 - z])) z++;
  // Whole words only; a number at the header's end belongs to it only after a page word ("page 3"), else it is the page's own ("1 Safety").
  let head = m[0]!.slice(0, a).replace(/\S*$/, "");
  if (!/(?:page|seite|p\.|s\.)\s*#+\s*$/i.test(head)) head = head.replace(/(?:#+\s*)+$/, "");
  const tail = m[0]!.slice(m[0]!.length - z).replace(/^\S*/, "");
  return pages.map((p) => {
    let t = p.slice(head.trim().length >= 6 ? head.length : 0, tail.trim().length >= 6 ? p.length - tail.length : p.length);
    // A dashed page number at either end ("- 12 -", "— 12 —").
    t = t.replace(/^\s*[-–—]\s*\d{1,4}\s*[-–—]\s+/, "").replace(/\s+[-–—]\s*\d{1,4}\s*[-–—]\s*$/, "");
    return t.trim();
  });
}

/** Page marks in every language the manuals here use (`@stayfix/agents`, the same list the rules concierge reads). */
export { withoutPageMarks } from "@stayfix/agents";

/**
 * A file's own title out of a passage: the whole title as written (its words in order), never a pair of
 * its words ("washing machine", "hot water" are the manual's own subject). A running header that
 * names the file another way is a line of its own and goes when the page is read (`withoutRunningLines`).
 */
export function withoutTitle(text: string, title: string): string {
  const words = title.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);
  if (words.length < 2) return text;
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[^\\p{L}\\p{N}]+")}(?![\\p{L}\\p{N}])`, "giu");
  return text.replace(re, " ").replace(/\s+/g, " ").trim();
}

/** What a guest-facing passage may say: the page's words, never the file's title or a page mark. */
export const passageForGuest = (text: string, title: string) => withoutPageMarksOf(withoutTitle(text, title));

/**
 * Which of an apartment's files may answer a question in a case: a file must be about the
 * case's subject. Null: none at all (getting in, a danger: no manual is ever the answer). Otherwise the
 * appliances whose manuals fit (the case's own, the heating's boiler), and whether files about no
 * appliance (house rules, check-in, a floor plan) fit; an appliance the question names fits too.
 */
export function filesFor(playbook: { id: string; danger?: unknown; selfServe?: { appliance?: C.ApplianceKind } } | undefined, question: string): FilesFor | null {
  const appliance = playbook?.selfServe?.appliance;
  if (playbook?.danger || playbook?.id === "locked_out" || appliance === "smart_lock") return null;
  if (appliance) return { appliances: SAME_APPLIANCE[appliance] ?? [appliance], kinds: [] };
  // No case yet (the model looks up before open_case): getting in reads nothing; otherwise the
  // house's general files only (never a check-in sheet), and a manual only when the question names its appliance.
  if (!playbook) return GETTING_IN.test(question) ? null : { appliances: appliancesNamedIn(question), kinds: ["house_rules", "floor_plan"] };
  return { appliances: appliancesNamedIn(question), kinds: ["house_rules", "floor_plan", "check_in"] };
}

/** Which files fit: manuals of these appliances, and files about no appliance of these kinds. */
export type FilesFor = { appliances: C.ApplianceKind[]; kinds: C.ApartmentFileKind[] };

/** A guest who cannot get in (no case yet): no file is the answer. */
const GETTING_IN = /\b(locked out|lock(ed)? myself out|can'?t get in|cannot get in|can'?t open the door|door code|keypad|key ?box|keys?|ausgesperrt|schl[üu]ssel|komme nicht rein|t[üu]r geht nicht auf)\b/i;

/** A heating case is about the boiler too: in our apartments the boiler heats the radiators and the water. */
export const SAME_APPLIANCE: Partial<Record<C.ApplianceKind, C.ApplianceKind[]>> = { heating: ["heating", "boiler"], boiler: ["boiler", "heating"] };

const APPLIANCE_WORDS: [C.ApplianceKind, RegExp][] = [
  ["boiler", /\b(boiler|therme|heizkessel|hot water|warm ?wasser)\b/i],
  ["heating", /\b(heating|heizung|radiator|heizk[öo]rper)\b/i],
  ["washing_machine", /\b(washing machine|washer|waschmaschine|laundry)\b/i],
  ["dishwasher", /\b(dishwasher|sp[üu]lmaschine|geschirrsp[üu]ler)\b/i],
  ["oven", /\b(oven|stove|hob|backofen|herd)\b/i],
  ["ac", /\b(air ?con\w*|a\/c|klimaanlage)\b/i],
  ["router", /\b(router|wi-?fi|wlan|internet|fritz)\b/i],
  ["tv", /\b(tv|television|fernseher)\b/i],
];
/** The appliances a question names ("how does the washing machine work?"). */
export const appliancesNamedIn = (question: string): C.ApplianceKind[] => APPLIANCE_WORDS.filter(([, re]) => re.test(question)).map(([k]) => k);

/** How many pages a file has (a PDF's), else null. */
export async function pageCountOf(data: Buffer, mediaType: string): Promise<number | null> {
  if (mediaType !== "application/pdf") return null;
  const { getDocumentProxy } = await import("unpdf");
  return (await getDocumentProxy(new Uint8Array(data))).numPages;
}

/** A number written with a unit or as a year is no code: "1.5 bar", "230 V", "2025", "1600 rpm". */
const NOT_A_CODE_AFTER = /^\s?(?:bar|v|w|kw|kg|mm|cm|m|l|°c|°|rpm|hz|min|h|%|x|€|eur|years?)\b/i;

/**
 * What follows a code word ("door code", "PIN", "password", "keybox", "key safe", "Schlüssel", "Schlüsselsafe", "Tresor"; never a bare
 * "safe", which manuals use for facts: "a safe distance of 30 cm") up to the
 * end of its clause: any word with a digit in it is a code, whatever its length or whether it looks like a
 * year ("code was 1987", "keybox A12B", "PIN 482"). Not an error or status code ("error code F.22").
 */
const AFTER_CODE_WORD =
  /((?<!(?:error|status|fault|fehler)[\s-]?)(?<![\p{L}])(?:codes?|pin|passcode|password|passwort|kennwort|zahlencode|türcode|keybox|key box|lockbox|key safe|schlüssel\p{L}*|tresor)(?![\p{L}]))([^.;\n]{0,40})/giu;

/**
 * One page's text as Fixie may keep it: never a door code. A page that contains one of the
 * apartment's secrets, current or past (door, keybox, Wi-Fi password) is dropped whole: null. A word with
 * a digit after a code word is taken out, whatever it looks like; any other run of 4 to 8 digits that is
 * not a year or a measurement too ("[number removed]"), so an old code written into a check-in sheet
 * can't reach a guest through Fixie.
 */
export function scrubCodes(text: string, secrets: readonly string[]): string | null {
  const lower = text.toLowerCase();
  const flat = alphanumericOnly(text);
  const carries = (s: string) => (s.trim().length >= 3 && lower.includes(s.trim().toLowerCase())) || (alphanumericOnly(s).length >= 4 && flat.includes(alphanumericOnly(s)));
  if (secrets.some(carries)) return null;
  return text.replace(AFTER_CODE_WORD, (all, lead: string, rest: string) => lead + rest.replace(/[\p{L}\p{N}#*-]*\p{N}[\p{L}\p{N}#*-]*/gu, "[number removed]")).replace(/(?<![\d.,])\d{4,8}(?![\d.,]\d)/g, (n, at: number) => {
    const year = n.length === 4 && /^(19|20)\d\d$/.test(n);
    return year || NOT_A_CODE_AFTER.test(text.slice(at + n.length)) ? n : "[number removed]";
  });
}

/** Words that carry nothing in a question ("how do I check the …"). */
const STOP = new Set(
  "the a an and or but of to in on at for with from by is are was be it this that what how why when where who which do does did can could should would will my our your his her their i we you me us please there here about into out up down not no yes still just also than then so if any some all have has had get got make need want tell show look find use using wie was wo der die das und oder ist mit von zu den dem ein eine nicht ich wir".split(" "),
);

/**
 * A question as a full-text query: its words, any of them (`|`), each a prefix (`:*`) so "pressure"
 * finds "pressures" and German compounds start right. Null when nothing is left to look for.
 */
export function searchQueryOf(question: string): string | null {
  const words = [...new Set(question.toLowerCase().normalize("NFKC").match(/[\p{L}\p{N}]{3,}/gu) ?? [])].filter((w) => !STOP.has(w)).slice(0, 12);
  return words.length ? words.map((w) => `${w}:*`).join(" | ") : null;
}

/** The file's little badge in the Files tab. */
export function badgeOf(mediaType: string): string {
  if (mediaType === "application/pdf") return "PDF";
  if (mediaType === "image/png") return "PNG";
  if (mediaType === "image/jpeg") return "JPG";
  if (mediaType.startsWith("text/")) return "TXT";
  return (mediaType.split("/")[1] ?? "FILE").slice(0, 4).toUpperCase();
}

/** The second line under a file's title: "48 pages · boiler", "6 pages", "Photo". */
export function subtitleOf(f: { pages: number | null; applianceKind: C.ApplianceKind | null; mediaType: string }): string {
  const what = f.applianceKind ? f.applianceKind.replace(/_/g, " ") : null;
  const size = f.pages ? `${f.pages} ${f.pages === 1 ? "page" : "pages"}` : f.mediaType.startsWith("image/") ? "Image" : null;
  return [size, what].filter(Boolean).join(" · ");
}

/** What a new file is when nobody said: guessed from its name, a person can change it. */
export function kindFromName(name: string): C.ApartmentFileKind {
  const n = name.toLowerCase();
  if (/contract|vertrag/.test(n)) return "contract";
  if (/house.?rules|hausordnung/.test(n)) return "house_rules";
  if (/check.?in|arrival|anreise/.test(n)) return "check_in";
  if (/floor.?plan|grundriss/.test(n)) return "floor_plan";
  if (/\.(jpe?g|png|heic)$/.test(n)) return "photos";
  if (/manual|guide|anleitung|handbuch|bedienung/.test(n)) return "manual";
  return "other";
}

/**
 * Whether Fixie may use a new file of this kind by default (a person switches it). A contract never. Off
 * for what is likely to hold codes (check-in instructions, anything else unsorted): the team turns it on
 * after reading it.
 */
export const fixieMayUseByDefault = (kind: C.ApartmentFileKind) => kind === "manual" || kind === "house_rules" || kind === "floor_plan";
