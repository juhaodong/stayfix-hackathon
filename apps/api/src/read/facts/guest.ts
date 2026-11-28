/** The guest's words and waits: the quote, the report, unanswered since, asked at. Pure functions of the facts. */
import { firstUnanswered } from "../../domain/answers.js";
import type * as C from "@stayfix/contracts";
import { FIXIE_MEMBER } from "@stayfix/contracts";
import { HANDOVER_STEP } from "../../domain/case-workflow.service.js";
import { guestStaysNow } from "../../domain/stays.js";
import {
type DomainEventRow,
type Message
} from "../../entities/index.js";
import { firstName } from "../../domain/names.js";
import { noteSentence, quote } from "../../domain/text.js";

/**
 * The console's read models: the board of cases and
 * one case's panel. Queries only. Everything derived (stage, why a case needs the viewer, every
 * sentence) is computed here from facts, by the pure functions below and `case-view/sentences.ts`.
 */

import type { CaseFacts } from "./types.js";
import { CLOSED, OPEN, UNANSWERED_MS, openWorkOf } from "./work.js";
import { problemOfApartment } from "./moves.js";
import type { NeedsYou } from "../case-view/needs.js";

/**
 * The guest wrote and nobody has answered: since when, or null. While the AI answers a room it gets a
 * few minutes; when it has stepped back (a colleague is in the room) the guest waits from the moment
 * they write. On a closed case only what the guest wrote after it was closed counts (the person who
 * closed it read the rest). Only the conversation's latest case hears it.
 */
export function guestWaitingSince(f: CaseFacts, now: Date): Date | null {
  if (!f.guest || f.latestInConversation === false || !f.unansweredSince) return null;
  // A question asked before the guest was moved waits at once: the room went back to the AI with the
  // move, but nothing asks the AI to answer it.
  const askedBeforeMove = !!f.movedTo && f.unansweredSince <= f.movedTo.at;
  const grace = f.conversation.mode === "agent" && !askedBeforeMove ? UNANSWERED_MS : 0;
  let since: Date | null = f.unansweredSince;
  // Closed by moving the guest: the move's message answered nobody when the guest had asked
  // more than yes or no (it is an update), so their question still waits.
  if (CLOSED.includes(f.status) && !f.movedTo) {
    const closedAt = f.closedAt ?? f.updatedAt;
    since = since >= closedAt ? since : ((f.guestMessageTimes ?? []).find((t) => t >= closedAt && t >= f.unansweredSince!) ?? null);
  }
  return since && now.getTime() - since.getTime() >= grace ? since : null;
}

/**
 * A guest is waiting or affected now: they wait for an answer, or they are in the apartment while
 * its problem is open. Such a case goes before the others that need the viewer.
 */
export function guestAffected(f: CaseFacts, need: NeedsYou | null, now: Date): boolean {
  if (need?.reason === "guest_waiting") return true;
  if (f.origin !== "guest" || !f.guest || f.closedAt || f.guestNowIn) return false;
  return guestStaysNow(f.guest, now) && openWorkOf(f).length > 0;
}

/**
 * Somebody lives with the problem now: the case's guest in the apartment, or other guests
 * staying at the place (the next ones, once they have checked in after a move).
 */
export function someoneLivesWithIt(f: CaseFacts, now: Date): boolean {
  return guestInHouse(f, now) || (!!f.placeGuest && problemOfApartment(f));
}

/** The guest is staying in the apartment now (arrived, not left, not moved out). */
export function guestInHouse(f: CaseFacts, now: Date): boolean {
  if (f.origin !== "guest" || !f.guest || f.guestNowIn || f.movedTo) return false;
  return guestStaysNow(f.guest, now);
}

/**
 * The guest waits for a person: they asked for one and nobody took the chat, or they wrote and
 * nobody has answered. A fact of the case, whatever else it needs (the banner, the Teams page
 * and a team's board ask this, never "which reason ranks first").
 */
export function guestIsWaiting(f: CaseFacts, now: Date): boolean {
  if (f.guest && !CLOSED.includes(f.status) && f.tickets.some((t) => OPEN(t) && t.playbookStep === HANDOVER_STEP)) return true;
  return !!guestWaitingSince(f, now);
}

/** The guest's last message at or before this moment (the ask), else the moment itself. */
export function askedAt(f: Pick<CaseFacts, "guestMessageTimes">, opened: Date): Date {
  return (f.guestMessageTimes ?? []).filter((t) => t.getTime() <= opened.getTime() + 1_000).at(-1) ?? opened;
}

/** Who answers the guest when a person does: the conversation's assignee, as a room member. */
export function answererOf(f: Pick<CaseFacts, "guest" | "conversation">): C.RoomMember | null {
  const cv = f.conversation;
  if (!f.guest || cv.mode === "agent" || !cv.assigneeId) return null;
  return cv.members.find((m) => m.id === cv.assigneeId) ?? { id: cv.assigneeId, name: cv.assigneeName ?? cv.assigneeId };
}

/** A guest's message as colleagues read it: its English when it was written in another language. */
export const first = (m: Message | undefined) => (m ? { text: m.textEn ?? m.text, at: m.createdAt } : null);

/** A guest's words quoted for colleagues: in English, marked as a translation with the original kept. */
export interface GuestQuote {
  text: string;
  at: Date;
  /** The quote is a translation from this language; `original` is what the guest wrote. */
  from?: string;
  original?: string;
  /** Two messages joined (a short answer with what it answers): quoted up to 120 characters, one up to 90. */
  joined?: boolean;
}

/** A bare yes or no ("ok", "nein", "non"): it answers the message before it. */
export const BARE = new Set("ok okay k yes yeah yep no nope ja nein oui non si sí vale 👍".split(" "));

/** Under three words (a message in a script without spaces: under four characters), or a bare yes or no. */
export function isShortAnswer(text: string): boolean {
  const t = text.toLowerCase().replace(/[^\p{L}\p{N}\p{Extended_Pictographic}\s]/gu, " ").replace(/\s+/g, " ").trim();
  if (!t || BARE.has(t)) return true;
  const cjk = t.match(/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}\p{Script=Hangul}]/gu)?.length ?? 0;
  if (cjk) return cjk < 4 && t.replace(/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}\p{Script=Hangul}\s]/gu, "").length === 0;
  return t.split(" ").length < 3;
}

export const clip = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).replace(/\s+\S*$/, "")}…`);

/**
 * The guest's last message as colleagues read it: in English, its time; when it is a bare
 * yes or no or under three words ("ja", "Leck", "112") and nothing was said to the guest since the
 * guest's message before it, that one comes first, so the quote says what was answered. `msgs`: the
 * conversation's messages in order (internal ones are skipped).
 */
export function guestQuote(msgs: (Pick<Message, "text" | "textEn" | "lang" | "createdAt"> & { role?: Message["role"]; audience?: string })[]): GuestQuote | null {
  const visible = msgs.filter((m) => (m.audience ?? "everyone") === "everyone" && m.role !== "system");
  const i = visible.findLastIndex((m) => (m.role ?? "guest") === "guest");
  const last = visible[i];
  if (!last) return null;
  const before = visible[i - 1];
  const prev = isShortAnswer(last.text) && before && (before.role ?? "guest") === "guest" ? before : undefined;
  const en = (m: typeof last) => (m.textEn ?? m.text).trim();
  const text = prev ? `${clip(en(prev), 70)} — ${en(last)}` : en(last);
  const translated = !!(last.textEn || prev?.textEn);
  const original = prev ? `${prev.text.trim()} — ${last.text.trim()}` : last.text.trim();
  const from = last.lang ?? prev?.lang ?? undefined;
  return { text, at: last.createdAt, ...(prev ? { joined: true } : {}), ...(translated ? { original, ...(from ? { from } : {}) } : {}) };
}

/**
 * What the guest wrote after Fixie's "is it fixed?": the question is the rule line that is the
 * case's status line now; the guest's words after it (a tapped answer is applied at once, so these are
 * typed words). Null when the guest wrote nothing since.
 */
export function afterQuestion(
  msgs: (Pick<Message, "role" | "text" | "textEn" | "lang" | "createdAt"> & { audience?: string; ruleLine?: boolean; kind?: string | null })[],
  status: string | null,
): { question: string; at: Date; words: GuestQuote } | null {
  if (!status) return null;
  const i = msgs.findLastIndex((m) => m.role === "agent" && (m.audience ?? "everyone") === "everyone" && m.ruleLine && m.kind !== "update" && m.text === status);
  if (i < 0) return null;
  const last = msgs.slice(i + 1).filter((m) => m.role === "guest" && (m.audience ?? "everyone") === "everyone").at(-1);
  if (!last) return null;
  // The latest message after the question, in English (marked when translated).
  const w = guestWords(last);
  return { question: status, at: msgs[i]!.createdAt, words: { text: w.text, at: last.createdAt, ...(w.original ? { original: w.original, ...(w.from ? { from: w.from } : {}) } : {}) } };
}

/** A guest's words as colleagues read them, marked when translated: an answer, a line in a chat. */
export function guestWords(m: Pick<Message, "text" | "textEn" | "lang">): { text: string; original?: string; from?: string } {
  return m.textEn ? { text: m.textEn, original: m.text, ...(m.lang ? { from: m.lang } : {}) } : { text: m.text };
}

/**
 * The message that reported the problem: the guest's last one at or before the case was opened
 * (the chat stores it, then the concierge opens the case); the first one after only if there is none.
 */
export function reportOf<T extends Pick<Message, "createdAt">>(guestMessages: T[], openedAt: Date): T | undefined {
  return guestMessages.filter((m) => m.createdAt <= openedAt).at(-1) ?? guestMessages.find((m) => m.createdAt > openedAt);
}

/** The first guest message after the last answer, if the guest has the last word. */
export function unansweredSince(visible: (Pick<Message, "role" | "createdAt"> & { id?: string; kind?: string | null; ruleLine?: boolean | null; audience?: string | null; answersMessageId?: string | null })[]): Date | null {
  // Only an answer ends the wait (answersGuest): not a notice, not Fixie's update about the
  // work, not a rule's question ("Are you inside now?"); Fixie's reply to a tapped answer
  // ends it for that message only.
  return firstUnanswered(visible)?.createdAt ?? null;
}

/**
 * Colleagues pulled into the room by someone else (Fixie, a colleague), still in it, oldest first.
 * Joining by oneself is not being asked.
 */
export function pulledInOf(events: Pick<DomainEventRow, "at" | "actor" | "payload">[], members: C.RoomMember[]): { id: string; name: string; at: Date }[] {
  const out = new Map<string, { id: string; name: string; at: Date }>();
  for (const e of [...events].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const p = e.payload;
    if (p.type !== "conversation.members_changed") continue;
    if (!p.joined) {
      out.delete(p.memberId);
      continue;
    }
    const self = e.actor.type === "staff" && e.actor.staffId === p.memberId;
    if (self) out.delete(p.memberId);
    else out.set(p.memberId, { id: p.memberId, name: p.memberName, at: e.at });
  }
  const inRoom = new Map(members.map((m) => [m.id, m]));
  return [...out.values()].filter((m) => inRoom.has(m.id) && m.id !== FIXIE_MEMBER.id);
}

/** What makes a wait worse: a phone or battery running out, children or a baby, cold, rain, illness, a disability. */
export const URGENT_CUE = /\b\d{1,2}\s?%|\bbatter(y|ies)\b|\bakku\b|\bphone\b.*\b(dying|dead|almost|low)\b|\bkids?\b|\bchild(ren)?\b|\bbaby\b|\bkinder\b|\bfreezing\b|\bcold\b|\braining\b|\brain\b|\bsick\b|\bill\b|\bmedic|\bpregnan|\bwheelchair\b|\belderly\b/i;

/**
 * The guest's urgent detail for the row of urgent work nobody has taken: the newest sentence
 * of Fixie's team notes that says one ("Phone is at 8%."), else the guest's newest message that does,
 * in their words ("James wrote: “My phone is at 8%, please hurry”"). Null when none says one.
 */
export function urgentDetailOf(fixieNotes: string[], guestMessages: string[], guestName: string | null): string | null {
  for (const note of [...fixieNotes].reverse()) {
    if (/^Fixie added /.test(note)) continue;
    const hit = note
      .split(/(?<=[.!?])\s+/)
      .map((x) => x.trim())
      .reverse()
      .find((x) => URGENT_CUE.test(x));
    if (hit) return noteSentence(hit);
  }
  const said = [...guestMessages].reverse().find((t) => URGENT_CUE.test(t));
  if (!said) return null;
  return `${guestName ? firstName(guestName) : "The guest"} wrote: ${quote(said)}`;
}

/** The guest's words say they no longer need anything ("nvm, I don't need it", "alles gut, danke"). */
const NO_LONGER_NEEDED = /\b(nvm|never ?mind|no longer need|(do ?n[o']?t|no) need (it|this|that|anything|help)|not needed anymore|all good|i'?m good|i am good|forget it|brauche? (es |das )?nicht( mehr)?|hat sich erledigt|alles gut|schon gut|non serve( più)?|tutto a posto)\b/i;
export const noLongerNeeded = (text: string) => NO_LONGER_NEEDED.test(text);
