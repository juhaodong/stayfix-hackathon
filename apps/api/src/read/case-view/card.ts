/** A case's row in the list and the rows of guests who only chat. Pure functions of the facts. */
import type * as C from "@stayfix/contracts";
import {
type Message,

type Team
} from "../../entities/index.js";
import { teamFor } from "../../domain/routing.js";
import * as S from "./sentences.js";
import { phaseOf } from "./group.js";
import { HANDOVER_STEP } from "../../domain/case-workflow.service.js";

/**
 * The console's read models: the board of cases and
 * one case's panel. Queries only. Everything derived (stage, why a case needs the viewer, every
 * sentence) is computed here from facts, by the pure functions below and `case-view/sentences.ts`.
 */

import type { TicketFacts, CaseFacts, Viewer } from "../facts/types.js";
import { CLOSED, OPEN, UNANSWERED_MS, followedTicket, stageOf, isMine } from "../facts/work.js";
import { guestIsWaiting, GuestQuote } from "../facts/guest.js";
import { NeedsYou, NextMove, decidesForGuest, needFor, nextMoveOf } from "./needs.js";
export * from "../facts/types.js";
export * from "../facts/work.js";
export * from "../facts/guest.js";
export * from "../facts/moves.js";
export * from "../facts/load.js";

/**
 * Who handles the case's chat: the colleague answering the guest, else the one who has the case's
 * hand-over; nobody while a person is asked to answer (the room is out of Fixie's hands, or the
 * hand-over waits); else Fixie. With the most pressing open job that someone has, by its phase, or the
 * first one nobody has taken.
 */
export function handlerOf(f: CaseFacts, now: Date): NonNullable<C.CaseCard["handler"]> {
  const open = f.tickets.filter((t) => t.status !== "done" && t.status !== "cancelled");
  const handover = open.find((t): t is TicketFacts & { assignee: string } => t.playbookStep === HANDOVER_STEP && !!t.assignee);
  const answering = f.conversation.mode !== "agent" && f.conversation.assigneeName ? { id: f.conversation.assigneeId, name: f.conversation.assigneeName } : null;
  const person = answering ?? (handover ? { id: handover.assigneeId ?? null, name: handover.assignee } : null);
  const work = open.filter((t) => t.playbookStep !== HANDOVER_STEP && t.team !== "guest_communication");
  const taken = work.find((t) => t.assignee && t.status !== "todo") ?? work.find((t) => t.assignee);
  const untaken = work.find((t) => !t.assignee);
  const job = taken ? `${taken.assignee} · ${phaseOf(taken, f.timeZone, now).label}` : untaken ? `${untaken.key} · nobody yet` : null;
  if (CLOSED.includes(f.status)) return { state: person ? "person" : "fixie", person, job: null };
  if (person) return { state: "person", person, job };
  // Who answers the guest decides it: out of Fixie's hands, or the guest's hand-over (or answering) waits for a person.
  // A job nobody has taken yet does not take the chat from Fixie: it is on the Board and in `job`.
  const needed = f.conversation.mode !== "agent" || open.some((t) => !t.assignee && (t.playbookStep === HANDOVER_STEP || t.team === "guest_communication"));
  return { state: needed ? "needs_someone" : "fixie", person: null, job };
}

/** The board's card for one case. */
export function cardOf(
  f: CaseFacts,
  viewer: Viewer,
  now: Date,
): { card: C.CaseCard; need: NeedsYou | null; next: NextMove | null; stage: C.CaseStage; main: TicketFacts | undefined } {
  const main = followedTicket(f);
  // A document request has no work: Fixie wrote the paper, it waits for an OK, then it is closed.
  const stage: C.CaseStage = stageOf(f.status, main);
  // The need this viewer sees the case by, and whose move it is.
  const picked = needFor(f, viewer, now);
  const need = picked?.need ?? null;
  const next = picked?.next ?? null;
  // It reached the viewer because someone has not answered for too long: the row says so.
  const unanswered = next?.line ?? null;
  // A guest's decision is the decider's alone: a lead chasing it reads who decides.
  const yours = next?.group === "you" && (!need?.guestDecision || decidesForGuest(f, viewer, now));
  const text = need ? S.needsYouText(f, need, now, { yours }) : null;
  const card: C.CaseCard = {
    caseId: f.id,
    caseKey: f.key,
    origin: f.origin,
    title: f.title,
    place: f.place,
    guestName: f.guest?.name ?? null,
    managerId: f.managerId,
    stage,
    line: unanswered ?? (!need && !f.closedAt && main && OPEN(main) && main.status !== "done" && isMine(main, viewer) ? S.yoursLine(f, main, now) : S.caseLine(f, stage, need, main, now, { yours })),
    // Set when the next move is the viewer's or a named other person's; not for what waits for nobody
    // the viewer can stand in for (another team's untaken work, a decision that is not theirs).
    needsYou:
      need && text && next?.group !== "none"
        ? {
            reason: need.reason,
            since: need.since.toISOString(),
            headline: text.headline,
            body: unanswered ? `${unanswered} ${text.body}` : text.body,
            ...(need.handoverKind ? { handoverKind: need.handoverKind } : {}),
            // The quote is a translation: the guest's own words on hover.
            ...(need.reason === "guest_waiting" && f.lastGuestMessage?.original ? { quote: { original: f.lastGuestMessage.original, ...(f.lastGuestMessage.from ? { lang: f.lastGuestMessage.from } : {}) } } : {}),
          }
        : null,
    answering: f.origin === "team" || !f.guest ? "none" : f.conversation.mode === "agent" ? "ai" : "person",
    handler: handlerOf(f, now),
    closedAt: f.closedAt?.toISOString() ?? null,
    solvedByFixie: f.solvedByFixie,
    updatedAt: new Date(Math.max(f.updatedAt.getTime(), ...f.tickets.map((t) => t.phaseLog?.at(-1)?.at.getTime() ?? 0))).toISOString(),
    // The panel's header says the same word (statusOf): one function for both.
    word: S.statusOf(f, stage, need, next).status,
    ...(next ? { next: next.group } : {}),
    // The words on the row's right, written here in the apartment's time: "waiting 5 h",
    // "Lena, since 09:10", "Local team Berlin, nobody yet".
    ...(need && next?.group !== "none" ? { sinceWord: S.sinceWord(need.reason, need.since, now, f.timeZone) } : {}),
    ...(next?.group === "other" && next.name && need ? { waitingFor: waitingForOf(next, need, now, f.timeZone) } : {}),
  };
  return { card, need, next, stage, main };
}

/** Who a case waits for, with the row's words. */
export function waitingForOf(next: NextMove, need: NeedsYou, now: Date, tz: string): NonNullable<C.CaseCard["waitingFor"]> {
  const nobody = next.waits.kind === "team";
  return { name: next.name!, since: need.since.toISOString(), ...(nobody ? { nobody: true } : {}), text: S.waitingForText(next.name!, nobody, need.since, now, tz) };
}

/** A stay that ended this many days ago still hears its guest. */
export const STAY_ENDED_DAYS = 3;

/** A guest who waits for an answer (CaseViewService.waitingGuests). */
export interface WaitingGuest {
  conversationId: string;
  mode: C.ConversationMode;
  guestName: string;
  place: string;
  city: string;
  managerId: string;
  timeZone: string;
  /** Their first message after the last answer. */
  since: Date;
  lastGuest: GuestQuote;
  /** The conversation's latest case, which hears it; null: a card of its own. */
  latestCaseId: string | null;
  /** Who answers the guest when a person does, and who is in the room (whose move it is). */
  assigneeId?: string | null;
  assigneeName?: string | null;
  members?: C.RoomMember[];
  pulledIn?: { id: string; name: string; at: Date }[];
  /** The partner manager's name, when it is not the platform's own apartment. */
  partnerName?: string | null;
}

/** One guest conversation with messages today (CaseViewService.recentChats). */
export interface RecentChat {
  conversationId: string;
  mode: C.ConversationMode;
  guestName: string;
  place: string;
  managerId: string;
  timeZone: string;
  messages: { role: Message["role"]; text: string; original?: string; from?: string; at: Date; author: string | null }[];
  anyOpenCase: boolean;
  /** When its cases last changed (what the guest wrote after that is new). */
  casesDoneAt: number;
}

/** A waiting guest without a case is this team's: the apartment's guest communication team (as isTeamCase). */
export function chatIsTeams(c: Pick<WaitingGuest, "city" | "managerId">, team: Pick<Team, "id">, teams: Team[]): boolean {
  return teamFor(teams, "guest_communication", c.city, c.managerId)?.id === team.id;
}

/**
 * Guests talking to Fixie with no problem open: their latest messages came after any case closed.
 * Only guests Fixie is answering: a guest who waits is a card that needs you, a room a
 * colleague answers is theirs, and nobody is listed as "Nobody has answered".
 */
export function chattingOf(chats: RecentChat[], waiting: Set<string>, query: Pick<C.BoardQuery, "manager">, now: Date): C.BoardView["chatting"] {
  const out: C.BoardView["chatting"] = [];
  for (const c of chats) {
    if (query.manager && c.managerId !== query.manager) continue;
    if (c.anyOpenCase || c.mode !== "agent" || waiting.has(c.conversationId)) continue;
    const msgs = c.messages.filter((m) => m.at.getTime() > c.casesDoneAt);
    const asked = msgs.find((m) => m.role === "guest");
    if (!asked) continue;
    const answer = msgs.find((m) => m.role !== "guest" && m.at >= asked.at);
    // Unanswered past Fixie's few minutes is not "chatting" (a stay outside waitingGuests' days).
    if (!answer && now.getTime() - asked.at.getTime() > UNANSWERED_MS) continue;
    const answeredBy = answer ? (answer.role === "agent" ? "Fixie" : S.firstName(answer.author ?? "A colleague")) : null;
    out.push({
      conversationId: c.conversationId,
      guestName: c.guestName,
      place: c.place,
      topic: S.topicOf(asked.text),
      line: S.chattingLine(c.guestName, asked.at, answeredBy, !answer, now, c.timeZone, asked),
      // Asked in another language: the topic is the English; the original for a hover.
      ...(asked.original ? { quote: { original: asked.original, ...(asked.from ? { lang: asked.from } : {}) } } : {}),
    });
  }
  return out;
}

/** The card for a guest who waits in a conversation without a case: it opens the chat. */
export function chatCard(c: WaitingGuest, need: NeedsYou, now: Date, next?: NextMove): C.CaseCard {
  const text = S.chatWaitingText(c.guestName, c.place, c.lastGuest, need.since, now, c.timeZone);
  // A lead or the team sees it because the colleague has not answered: said as on a case.
  const unanswered = next?.line ?? null;
  return {
    caseId: c.conversationId,
    conversationId: c.conversationId,
    origin: "guest",
    title: S.topicOf(c.lastGuest.text),
    place: c.place,
    guestName: c.guestName,
    managerId: c.managerId,
    stage: "reported",
    line: unanswered ?? text.line,
    needsYou: {
      reason: need.reason,
      since: need.since.toISOString(),
      headline: text.headline,
      body: unanswered ? `${unanswered} ${text.body}` : text.body,
      ...(c.lastGuest.original ? { quote: { original: c.lastGuest.original, ...(c.lastGuest.from ? { lang: c.lastGuest.from } : {}) } } : {}),
    },
    answering: c.mode === "agent" ? "ai" : "person",
    closedAt: null,
    solvedByFixie: false,
    updatedAt: c.lastGuest.at.toISOString(),
    word: !next || next.group === "you" ? "Waiting for you" : next.name ? `Waiting for ${next.name}` : "Nobody has answered",
    ...(next ? { next: next.group } : {}),
    sinceWord: S.sinceWord(need.reason, need.since, now, c.timeZone),
    ...(next?.group === "other" && next.name ? { waitingFor: waitingForOf(next, need, now, c.timeZone) } : {}),
  };
}

/**
 * The colleagues asked to answer a guest who waits, while nobody has written to them yet:
 * everyone pulled in, as long as the guest waits and the AI still answers the room. From the facts,
 * whatever reason the case is shown by. `pulledIn` is the last one (older clients).
 */
export function askedOf(f: CaseFacts, now: Date): Pick<C.PanelCase, "pulledIn" | "askedToAnswer"> {
  if (!f.guest || f.conversation.mode !== "agent" || !guestIsWaiting(f, now) || !f.pulledIn?.length) return { pulledIn: null, askedToAnswer: [] };
  const all = f.pulledIn.map((p) => ({ id: p.id, name: p.name, at: p.at.toISOString() }));
  return { pulledIn: all.at(-1)!, askedToAnswer: all };
}

/** Whose move it is for a guest who waits in a conversation without a case: as nextMoveOf. */
export function chatNextMove(c: WaitingGuest, need: NeedsYou, viewer: Viewer, now: Date, guestCommsTeamId: string | null = null): NextMove {
  const f = {
    origin: "guest",
    managerId: c.managerId,
    partnerName: c.partnerName ?? null,
    guestCommsTeamId,
    guest: { name: c.guestName },
    conversation: { id: c.conversationId, mode: c.mode, assigneeId: c.assigneeId ?? null, assigneeName: c.assigneeName ?? null, members: c.members ?? [] },
    tickets: [],
    pulledIn: c.pulledIn ?? [],
  } as unknown as CaseFacts;
  return nextMoveOf(f, need, viewer, now);
}
