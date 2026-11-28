import { useSyncExternalStore } from "react";

import { ME } from "./api";

/**
 * A message this screen is still sending, or could not send (`error` says why). `act`: its
 * Idempotency-Key, made when the person clicked Send and sent again only by this message's own
 * "Try again"; a refusal ends the act (the next "Try again" is a new one).
 */
export type Outgoing = {
  key: string;
  act: string;
  text: string;
  internal: boolean;
  error: string | null;
  sending: boolean;
  at: string;
  /** The text is in the guest's language: what it says in English, kept beside it for colleagues. */
  english?: { text: string; lang: string };
};

/**
 * What a person has written in a room, kept outside the components: it survives a live update,
 * switching tabs and collapsing the panel, until it is sent or cleared. Per conversation.
 * - `text` / `editing`: what is written for the guest (or, under `FIXIE_COMPOSE_KEY`, the question
 *   for Fixie), nothing else; `editing` once they took Fixie's draft into it;
 * - `note`: what is written for the team (in a room with a guest, and the only box of a room
 *   without one). Each audience keeps its own words:
 *   switching audience never moves, copies or clears either one, so a team note can never become a
 *   message to the guest;
 * - `toTeam`: the audience they picked, set with the first words typed so nobody else's action can
 *   change it under their hands (undefined: nothing typed yet, the screen's default);
 * - `draft`: Fixie's draft as first shown, so a newer one never replaces words on screen, and
 *   `draftFor`: the state of the room it was written for (its newest message): a draft for an older
 *   state is dropped, never shown again;
 * - `draftAside`: the draft is offered beside the box ("Fixie has a draft"), not in it: it came while
 *   the person was writing or had the cursor in the box;
 * - `draftDone`: the room's state whose draft the person took or cleared away: that draft is not
 *   offered again; the next state's is;
 * - `before`: what was in the box when "Use this draft" replaced it, for "Back to my text", until
 *   the person types again or sends; after "Translate to …", until they go back, clear or send,
 *   edits included;
 * - `english`: the box holds a translation of the person's words (edited or not): their words and the
 *   language, sent beside it as its English;
 * - `outgoing`: messages on their way, or failed.
 */
export type Compose = {
  text: string;
  note: string;
  editing: boolean;
  toTeam?: boolean;
  draft?: string;
  draftFor?: string;
  draftAside?: boolean;
  draftDone?: string;
  before?: string;
  english?: { text: string; lang: string };
  outgoing: Outgoing[];
};

/** Where Fixie's draft shows: ready to send in place of the empty box, or offered beside the box. */
export type DraftView = { text: string; where: "box" | "aside" } | null;

/**
 * Fixie's draft for the guest's box, and what to remember about it. What a person typed is
 * never replaced: a draft that arrives or is refreshed while the box holds their words, while they
 * are editing, or while the cursor is in the box (`writing`, also while the window is in the
 * background) is offered beside the box, and only "Use this draft" (`takeDraft`) puts it in. Only a
 * draft that finds the box empty and untouched is shown in its place, ready to send. A draft once
 * shown keeps its place until the room moves on (`draftFor`); it never moves from beside the
 * box into it by itself. A draft that was taken or cleared away is not offered again for that same
 * state of the room (`draftDone`); a new message brings a new one. The team's side has none: there
 * the draft is never looked at (`guestSide` false).
 */
export function draftView(
  c: Compose,
  draft: string | undefined,
  draftFor: string | undefined,
  writing: boolean,
  guestSide = true,
): { view: DraftView; remember?: Partial<Compose> } {
  if (!guestSide) return { view: null };
  const holding = !!c.text || c.editing || writing;
  const pinned = c.draft !== undefined && (draftFor === undefined || c.draftFor === draftFor);
  if (pinned) {
    const where = c.draftAside || holding ? "aside" : "box";
    return { view: { text: c.draft!, where }, ...(where === "aside" && !c.draftAside ? { remember: { draftAside: true } } : {}) };
  }
  // A draft that reads exactly like the box is not offered beside it (after a reload, the draft taken in is
  // in the box and its "taken" is not kept).
  if (!draft || (draftFor !== undefined && c.draftDone === draftFor) || draft.trim() === c.text.trim()) return { view: null };
  const where = holding ? "aside" : "box";
  return { view: { text: draft, where }, remember: { draft, draftFor, draftAside: where === "aside" } };
}

/**
 * "Use this draft" (or editing the draft shown in the box): the draft becomes the guest's words, is
 * not offered again for this state of the room, and what it replaced is kept for "Back to my text".
 * A translation in the box ends with it: the draft is not a translation of anything, so it
 * goes out with its own English, and "Back to my text" returns the words the translation was made from.
 */
export const takeDraft = (c: Compose, draftFor = c.draftFor): Partial<Compose> => ({
  text: c.draft ?? c.text,
  editing: true,
  draft: undefined,
  draftAside: false,
  draftDone: draftFor,
  before: c.english ? c.english.text : c.text.trim() ? c.text : undefined,
  english: undefined,
});

/** One change of the box kept neither the start nor the end of what it held (selected all and typed over, or pasted over). */
function replacedWhole(before: string, after: string): boolean {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  return start + end < Math.min(3, before.length);
}

/**
 * The guest's box was typed in: its words are `text`. Emptying it, or writing over all of it at
 * once, forgets the translation and the words to go back to (what is written next is new, never the
 * English of the old words); typing after a draft was taken in ends "Back to my text"; after a
 * translation both stay through edits.
 */
export const typedWords = (c: Compose, text: string): Partial<Compose> =>
  !text || (c.english && replacedWhole(c.text, text)) ? { text, before: undefined, english: undefined } : { text, ...(c.before !== undefined && !c.english ? { before: undefined } : {}) };

/** Clear (the guest's box): empty, and the draft of this state of the room stays away. */
export const clearDraft = (c: Compose, draftFor = c.draftFor): Partial<Compose> => ({ text: "", editing: true, draft: undefined, draftAside: false, draftDone: draftFor, before: undefined, english: undefined });

/**
 * "Translate to German": the translation of the person's words takes the box, and their words
 * are kept for "Back to my text", exactly as "Use this draft" does.
 */
export const translateBox = (c: Compose, translated: { text: string; lang: string }): Partial<Compose> => ({
  text: translated.text,
  editing: true,
  before: c.text,
  english: { text: c.text, lang: translated.lang },
});

/** "Back to my text": exactly what was in the box before "Use this draft" or "Translate to …". */
export const backToMyText = (c: Compose): Partial<Compose> => (c.before === undefined ? {} : { text: c.before, before: undefined, english: undefined });

/** The private chat with Fixie: one box, the question in `text`. */
export const FIXIE_COMPOSE_KEY = "fixie";

const EMPTY: Compose = { text: "", note: "", editing: false, outgoing: [] };
const store = new Map<string, Compose>();
const listeners = new Set<() => void>();

/**
 * What a person typed also survives a reload of the tab: both boxes' words and the audience they chose, in
 * sessionStorage by person and conversation (switching persona is a reload in the same tab, and one
 * person's half-written reply must never land in another's box). Fixie's suggested draft is not
 * kept: after a reload the fresh one shows. A translation in the box keeps its state with the text
 * (its English and the words to go back to).
 */
const saveKey = (key: string) => `stayfix-ops-compose:${ME.id}:${key}`;
function saved(key: string): Compose | undefined {
  try {
    const raw = sessionStorage.getItem(saveKey(key));
    if (!raw) return undefined;
    const s = JSON.parse(raw) as { text?: unknown; note?: unknown; toTeam?: unknown; before?: unknown; english?: { text?: unknown; lang?: unknown } };
    let text = typeof s.text === "string" ? s.text : "";
    let note = typeof s.note === "string" ? s.note : "";
    const toTeam = typeof s.toTeam === "boolean" ? s.toTeam : undefined;
    // Saved before the boxes were split (one `text`, no `note`): when in doubt the words are a note;
    // only words saved on "To <guest>" were for the guest. The chat with Fixie has no note.
    if (typeof s.note !== "string" && toTeam !== false && key !== FIXIE_COMPOSE_KEY) [note, text] = [text, ""];
    // A translation in the box keeps its state across a reload: its English, and the words to go back to.
    const english = text && typeof s.english?.text === "string" && typeof s.english.lang === "string" ? { text: s.english.text, lang: s.english.lang } : undefined;
    const before = text && typeof s.before === "string" ? s.before : undefined;
    return text || note ? { ...EMPTY, text, note, editing: !!text, toTeam, ...(english ? { english } : {}), ...(before !== undefined ? { before } : {}) } : undefined;
  } catch {
    return undefined;
  }
}
function save(key: string, c: Compose) {
  try {
    if (!c.text && !c.note) sessionStorage.removeItem(saveKey(key));
    else sessionStorage.setItem(saveKey(key), JSON.stringify({ text: c.text, note: c.note, toTeam: c.toTeam, ...(c.text ? { before: c.before, english: c.english } : {}) }));
  } catch {
    // Storage full or blocked: the box still works for this page.
  }
}
function current(key: string): Compose {
  let c = store.get(key);
  if (!c) {
    c = saved(key) ?? EMPTY;
    store.set(key, c);
  }
  return c;
}

export function updateCompose(key: string, patch: Partial<Compose> | ((c: Compose) => Partial<Compose>)) {
  const now = current(key);
  const next = { ...now, ...(typeof patch === "function" ? patch(now) : patch) };
  store.set(key, next);
  save(key, next);
  listeners.forEach((l) => l());
}

/** The box as it is now, outside React (for a cleanup). */
export const readCompose = (key: string): Compose => current(key);

/**
 * Messages this page knows are its own, per conversation: sent and answered, or recognised by
 * a read-back. A read-back never takes one of these for another message.
 */
const confirmedIds = new Map<string, Set<string>>();
export const confirmMessage = (conversationId: string, id: string) => {
  const set = confirmedIds.get(conversationId) ?? new Set<string>();
  set.add(id);
  confirmedIds.set(conversationId, set);
};
export const isConfirmed = (conversationId: string, id: string) => !!confirmedIds.get(conversationId)?.has(id);

export function useCompose(key: string): Compose {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => current(key),
  );
}
