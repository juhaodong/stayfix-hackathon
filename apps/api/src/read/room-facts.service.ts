import { roomOf } from "../domain/room.js";
import { PROBLEM_CASES } from "../domain/cases.service.js";
import { MESSAGE_ORDER } from "../domain/message-order.js";
import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable, NotFoundException } from "@nestjs/common";
import type * as C from "@stayfix/contracts";
import { OPEN_TICKET_STATUSES } from "@stayfix/contracts";
import { ConversationsService } from "../domain/conversations.service.js";
import { toMessageDto } from "../domain/mappers.js";
import { CaseSchema, ConversationSchema, EventSchema, MessageSchema, TicketSchema, type Case, type Conversation, type Message } from "../entities/index.js";
import { eventSentence, guestGroupOf, loadGuestGroupFacts } from "./guest-group.js";
import { JobViewService } from "./job-view.js";
import { notFixedMark } from "./case-view/sentences.js";
import { answersGuest, firstUnanswered } from "../domain/answers.js";
import { jobNow, type JobNow } from "../domain/job-now.js";

/** A guest left unanswered this long needs a person, whatever the AI was supposed to do. */
const UNANSWERED_MS = 3 * 60_000;

/**
 * The facts of one guest's room for the staff-side agents (the copilot's draft, Fixie's context in
 * the console): the conversation with its case, last message, who answers and whether the guest
 * waits, its messages and the case's tickets. A team case's room has none (it has no guest). Queries only.
 */
@Injectable()
export class RoomFactsService {
  constructor(
    private readonly em: EntityManager,
    private readonly conversations: ConversationsService,
    private readonly board: JobViewService,
  ) {}

  async of(conversationId: string): Promise<C.ConversationDetail> {
    const em = this.em.fork();
    const messages = await em.find(MessageSchema, { conversation: conversationId }, { orderBy: MESSAGE_ORDER });
    const [view] = await this.views(em, [conversationId], messages);
    if (!view) throw new NotFoundException(`No conversation ${conversationId}`);
    const caseId = view.case?.id;
    const ids = caseId ? (await em.find(TicketSchema, { case: caseId }, { fields: ["id"], orderBy: { createdAt: "asc" } })).map((t) => t.id) : [];
    return { view, messages: messages.map(toMessageDto), tickets: await this.board.viewsOf(ids) };
  }

  /**
   * What the guest can already see about the work of the conversation's latest case, in English:
   * their status line and the group's event lines (the job they wait for and what holds it up).
   * Guest-safe by construction: the same projection the guest app shows.
   */
  async guestFacts(conversationId: string): Promise<string[]> {
    const em = this.em.fork();
    const c = await em.findOne(CaseSchema, { conversation: conversationId, ...PROBLEM_CASES }, { orderBy: { createdAt: "desc" }, fields: ["id", "guestStatus"] });
    if (!c) return [];
    const facts = await loadGuestGroupFacts(em, c.id);
    const events = facts ? guestGroupOf(facts, []).events.map((e) => eventSentence(e, facts.timeZone)) : [];
    return [...(c.guestStatus ? [`The guest's status line: ${c.guestStatus}`] : []), ...events];
  }

  /**
   * The reason a person gave when they blocked the ticket, with who: the comment the same person left
   * in the same command (as the board's `ticketHistory` reads it). Null when the ticket is not blocked,
   * the system blocked it (waiting for the owner) or no reason was given. For the copilot as an
   * internal note, never as a fact for the guest.
   */
  /**
   * What holds now for the job the guest waits for: `jobNow`, the reading the guest's line
   * shares (events since the last reopen), and whether the person who did it was asked to look again
   * after the guest said it is not fixed (the Fix tab's "Ask Tom" team note, the same check as its "asked").
   */
  async jobHistory(ticketId: string): Promise<JobHistory> {
    const em = this.em.fork();
    const h: JobHistory = { ...jobNow(await em.find(EventSchema, { ticketId }, { orderBy: { at: "asc" } })), askedAgainAt: null };
    const t = await em.findOne(TicketSchema, ticketId, { populate: ["case"] });
    // Who has it is the ticket's own field (a job created with a person on it has no "assigned" event).
    if (t) h.assignee = t.assignee?.name ?? null;
    if (h.notFixedAt) {
      const conversation = t?.case?.conversation;
      if (t && conversation) {
        const mark = notFixedMark(t);
        const notes = await em.find(MessageSchema, { conversation, audience: "team", createdAt: { $gte: h.notFixedAt } }, { orderBy: { createdAt: "asc" }, fields: ["text", "createdAt"] });
        h.askedAgainAt = notes.find((n) => n.text.includes(mark))?.createdAt ?? null;
      }
    }
    return h;
  }

  async blockedWords(ticketId: string): Promise<{ text: string; by: string } | null> {
    const em = this.em.fork();
    const moved = await em.findOne(EventSchema, { ticketId, type: "ticket.status_changed" }, { orderBy: { at: "desc" } });
    if (moved?.payload.type !== "ticket.status_changed" || moved.payload.to !== "blocked") return null;
    const actor = moved.payload.actor;
    const by = actor.type === "staff" ? actor.name : null;
    if (!by) return null;
    const near = await em.find(EventSchema, { ticketId, type: "ticket.comment", at: { $gte: new Date(moved.at.getTime() - 2_000), $lte: new Date(moved.at.getTime() + 2_000) } }, { orderBy: { at: "asc" } });
    const reason = near.map((e) => e.payload).find((p) => p.type === "ticket.comment" && (p.actor.type === "staff") && p.actor.name === by);
    return reason?.type === "ticket.comment" ? { text: reason.text, by } : null;
  }

  private async views(em: EntityManager, convIds: string[], messages: Message[]): Promise<C.ConversationView[]> {
    const [convs, cases] = await Promise.all([
      em.find(ConversationSchema, { id: { $in: convIds } }, { populate: ["reservation", "reservation.unit"] }),
      em.find(CaseSchema, { conversation: { $in: convIds }, ...PROBLEM_CASES }, { orderBy: { createdAt: "desc" } }),
    ]);
    const tickets = await em.find(TicketSchema, { case: { $in: cases.map((c) => c.id) }, status: { $in: [...OPEN_TICKET_STATUSES] } });
    // Cases closed by moving the guest: their guest's open question still waits.
    const movedCases = new Map((await em.find(EventSchema, { caseId: { $in: cases.map((c) => c.id) }, type: "reservation.relocated" }, { fields: ["caseId", "at"] })).map((e) => [e.caseId!, e.at]));
    const latestCase = new Map<string, Case>();
    for (const c of cases) if (!latestCase.has(c.conversation.id)) latestCase.set(c.conversation.id, c);

    // Only guest conversations: a team case's conversation has no guest to answer.
    return convs.flatMap((conv) => {
      const r = conv.reservation;
      if (!r) return [];
      // Only the guest's messages and answers to them (answersGuest): no rule line, no notice.
      const visible = messages.filter((m) => m.conversation.id === conv.id && m.audience === "everyone" && m.role !== "system");
      const own = visible.filter((m) => m.role === "guest" || answersGuest(m));
      const last = own.at(-1) ?? null;
      // The guest's first message nobody answered since (a reply to a tapped answer answers only that one).
      const waiting = firstUnanswered(visible);
      const c = latestCase.get(conv.id) ?? null;
      const open = c ? tickets.filter((t) => t.case?.id === c.id) : [];
      // A guest left waiting — unless the case is closed (a "thank you" afterwards needs no answer). A
      // case closed by moving the guest still hears their question (the move's message is an
      // update and answers nobody).
      const closed = (c?.status === "resolved" || c?.status === "closed") && !movedCases.has(c!.id);
      // The board's rule (guestWaitingSince): a question asked before the move waits at once.
      const movedAt = c ? movedCases.get(c.id) : undefined;
      const grace = movedAt && waiting && waiting.createdAt <= movedAt ? 0 : UNANSWERED_MS;
      const unanswered = !closed && !!waiting && Date.now() - waiting.createdAt.getTime() > grace;
      const lane = laneOf(conv, c, open.some((t) => t.team === "guest_communication") || unanswered);
      return [{
        conversationId: conv.id,
        mode: conv.mode,
        ...roomOf(conv),
        lane,
        // The language the guest writes, else their profile's.
        guest: { name: r.guest.fullName, language: conv.language ?? r.guest.preferredLanguage, reservationCode: r.externalId, reservationId: r.id },
        unit: { id: r.unit.id, code: r.unit.idReference, city: r.unit.city, managerId: r.unit.manager.id },
        case: c ? { id: c.id, playbookId: c.playbookId ?? null, summary: c.summary, severity: c.severity, status: c.status, guestStatus: c.guestStatus ?? null } : null,
        lastMessage: last ? toMessageDto(last) : null,
        waitingSince: waiting && lane !== "resolved" ? (visible.findLast((m) => m.role === "guest") ?? waiting).createdAt.toISOString() : null,
        openTickets: open.length,
      }];
    });
  }
}

/** Needs a person: someone took over, guest comms is asked to step in, or the guest is left waiting. */
export function laneOf(conv: Conversation, c: Case | null, needsAPerson: boolean): C.InboxLane {
  if (c && (c.status === "resolved" || c.status === "closed") && conv.mode === "agent" && !needsAPerson) return "resolved";
  if (conv.mode !== "agent" || needsAPerson) return "needs_person";
  if (c && (c.status === "escalated" || c.status === "in_progress")) return "waiting_on_teams";
  return "ai_handling";
}

/** The job the guest waits for, as its log tells it: the copilot's facts read this. */
export interface JobHistory extends JobNow {
  /** Someone asked the person who did it to look again ("Ask Tom", the Fix tab's team note) after the guest said it is not fixed. */
  askedAgainAt: Date | null;
}
