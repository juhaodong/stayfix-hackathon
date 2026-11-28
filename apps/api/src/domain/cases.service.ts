import { joinRoom, roomOf } from "./room.js";
import { LockMode } from "@mikro-orm/core";
import { EntityManager } from "@mikro-orm/postgresql";
import { BadRequestException, ConflictException, ForbiddenException, Injectable } from "@nestjs/common";
import type * as C from "@stayfix/contracts";
import { FALLBACK_PLAYBOOK_ID, getPlaybook, isDanger, revisionOf } from "@stayfix/playbook";
import { CaseSchema, ConversationSchema, EventSchema, MessageSchema, TeamSchema, TicketSchema, UnitSchema, type Case } from "../entities/index.js";
import { OPEN_TICKET_STATUSES } from "@stayfix/contracts";
import { teamFor } from "./routing.js";
import { endedByMove } from "./moves.js";
import { guestDeciderOf, mayDecideForGuest } from "./guest-decider.js";
import { staysNow } from "./stays.js";
import { EventBus, makeEvent, type Uow } from "./event-bus.js";
import { newId } from "./ids.js";
import { toCaseDto } from "./mappers.js";
import { loadTeams } from "./people.js";

const CLOSED: C.CaseStatus[] = ["resolved", "closed"];

/** A request about the stay (a later check-out, a paper), not a fault: a fault said beside it is its own case. */
const isStayRequest = (playbookId: string | null | undefined) => {
  const p = playbookId ? getPlaybook(playbookId) : undefined;
  return !!p && (p.group === "stay" || p.group === "money" || p.group === "info");
};

/**
 * A guest asked for a paper (a stay confirmation) without having a problem: the case the paper
 * hangs on. It is not the guest's problem: it is never the conversation's open case (a real
 * problem opens its own case beside it), the concierge never works it, the guest never sees it,
 * and it closes by itself once no paper of it waits any more.
 */
export const DOCUMENT_REQUEST = "document_request";
/** The guest's problems: every case but a document request. Spread into any query for "the conversation's case". */
export const PROBLEM_CASES = { kind: "problem" } as const;
const PROBLEM = PROBLEM_CASES;

@Injectable()
export class CasesService {
  constructor(
    private readonly em: EntityManager,
    private readonly bus: EventBus,
  ) {}

  /** Opens a case, or returns the conversation's case that is still open. A document request is opened only by openDocumentRequest. */
  async open(input: C.OpenCase, actor: C.Actor, uow?: Uow): Promise<C.Case> {
    if (input.playbookId === DOCUMENT_REQUEST) throw new BadRequestException(`"${DOCUMENT_REQUEST}" is not a problem: documents open their own case`);
    return this.openAny({ ...input, kind: "problem" as const }, actor, uow);
  }

  /** The case a paper the guest asked for hangs on, when the guest has no open problem (DocumentsService). */
  async openDocumentRequest(conversationId: string, summary: string, actor: C.Actor, uow?: Uow): Promise<C.Case> {
    return this.openAny({ conversationId, playbookId: null, kind: "document_request", summary }, actor, uow);
  }

  private async openAny(input: Omit<C.OpenCase, "playbookId"> & { playbookId: string | null; kind: C.CaseKind }, actor: C.Actor, uow?: Uow): Promise<C.Case> {
    const request = input.kind === "document_request";
    return this.bus.within(uow, async ({ em, emit }) => {
      const conv = await em.findOneOrFail(ConversationSchema, input.conversationId, {
        populate: ["reservation"],
        lockMode: LockMode.PESSIMISTIC_WRITE,
      });
      // A team case's conversation has no guest; its case is opened with it (openTeam).
      if (!conv.reservation) throw new BadRequestException(`Conversation ${conv.id} has no guest: open a team case with POST /cases and origin: "team"`);
      // A document request is never "the open case": a problem opens beside it, and a second request
      // joins the first.
      const all = await em.find(
        CaseSchema,
        { conversation: conv.id, status: { $nin: CLOSED }, ...(request ? { kind: "document_request" as const } : PROBLEM) },
        { orderBy: { createdAt: "desc" } },
      );
      // A danger to people (a smell of gas during a hot-water case, or during a water leak) is its
      // own case, opened beside an open one of another kind, which keeps its work. Another problem while
      // a danger is open is never the danger: it joins the open case that is not a danger, or opens beside.
      // Another problem opens beside the open one, which keeps its own work: the same playbook joins its case,
      // and "anything else" joins the open case unless that is only a request about the stay.
      const open = isDanger(input.playbookId)
        ? all.find((c) => c.playbookId === input.playbookId)
        : request
          ? all[0]
          : input.playbookId === FALLBACK_PLAYBOOK_ID
            ? all.find((c) => !isDanger(c.playbookId) && !isStayRequest(c.playbookId))
            : all.find((c) => c.playbookId === input.playbookId);
      if (open) return toCaseDto(open);
      const severity = input.severity ?? getPlaybook(input.playbookId)?.defaultSeverity ?? (request ? "low" : "medium");
      const c = em.create(CaseSchema, {
        id: newId("cas"),
        key: await nextCaseKey(em),
        conversation: conv,
        reservation: conv.reservation,
        unit: conv.reservation.unit,
        kind: input.kind,
        playbookId: input.playbookId,
        playbookRevision: input.playbookId ? revisionOf(input.playbookId) : null,
        severity,
        status: "triage",
        summary: input.summary,
        guestStatus: null,
      });
      await em.flush();
      emit(makeEvent("case.opened", actor, { caseId: c.id, conversationId: conv.id, kind: c.kind, playbookId: c.playbookId ?? null }));
      return toCaseDto(c);
    });
  }

  /**
   * A problem no guest reported (a broken lift, a leak found at cleaning): the case and its
   * conversation in one unit of work. The conversation has no guest in it, only the team (whoever
   * opened it is in the room), whoever works on its tickets and Fixie.
   */
  async openTeam(input: C.OpenTeamCase, actor: C.Actor, uow?: Uow): Promise<C.Case> {
    return this.bus.within(uow, async ({ em, emit }) => {
      const unit = await em.findOne(UnitSchema, input.unitId);
      if (!unit) throw new BadRequestException(`No unit ${input.unitId}`);
      const opener = memberOf(actor);
      const conv = em.create(ConversationSchema, {
        id: newId("cnv"),
        reservation: null,
        // Nobody outside the team writes here; the channel only matters for guest conversations.
        channel: "app_chat",
        mode: "agent",
      });
      if (opener) await joinRoom(em, conv, opener);
      const severity = getPlaybook(input.playbookId)?.defaultSeverity ?? "medium";
      const c = em.create(CaseSchema, {
        id: newId("cas"),
        key: await nextCaseKey(em),
        conversation: conv,
        reservation: null,
        unit,
        origin: "team",
        wholeBuilding: input.wholeBuilding,
        kind: "problem",
        playbookId: input.playbookId,
        playbookRevision: revisionOf(input.playbookId),
        severity,
        // A team found it, so a team has to act: there is no triage with a guest.
        status: "escalated",
        summary: input.summary,
        guestStatus: null,
      });
      await em.flush();
      emit(makeEvent("case.opened", actor, { caseId: c.id, conversationId: conv.id, kind: "problem", playbookId: c.playbookId ?? null }));
      if (opener) emit(makeEvent("conversation.members_changed", actor, { conversationId: conv.id, memberId: opener.id, memberName: opener.name, joined: true }));
      return toCaseDto(c);
    });
  }

  async get(id: string, uow?: Uow): Promise<C.Case> {
    return toCaseDto(await (uow?.em ?? this.em.fork()).findOneOrFail(CaseSchema, id));
  }

  /** The conversation's open case (the guest's problem; never a document request), if any. */
  async openCaseOf(conversationId: string): Promise<C.Case | null> {
    const c = await this.em.fork().findOne(CaseSchema, { conversation: conversationId, status: { $nin: CLOSED }, ...PROBLEM }, { orderBy: { createdAt: "desc" } });
    return c ? toCaseDto(c) : null;
  }

  /** An open danger case of the conversation: the guest app shows it before any other. */
  async openDangerOf(conversationId: string): Promise<C.Case | null> {
    const open = await this.em.fork().find(CaseSchema, { conversation: conversationId, status: { $nin: CLOSED }, ...PROBLEM }, { orderBy: { createdAt: "desc" } });
    const d = open.find((c) => isDanger(c.playbookId));
    return d ? toCaseDto(d) : null;
  }

  /** The conversation's most recent problem, open or not (the guest still sees "fixed"). Never a document request. */
  async latestCaseOf(conversationId: string): Promise<C.Case | null> {
    const c = await this.em.fork().findOne(CaseSchema, { conversation: conversationId, ...PROBLEM }, { orderBy: { createdAt: "desc" } });
    return c ? toCaseDto(c) : null;
  }

  async list(filter: { status?: C.CaseStatus; conversationId?: string } = {}): Promise<C.Case[]> {
    const rows = await this.em.fork().find(
      CaseSchema,
      {
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.conversationId ? { conversation: filter.conversationId } : {}),
      },
      { orderBy: { createdAt: "desc" } },
    );
    // The guest's problems first (newest first); a document request only after them.
    const req = (c: Case) => (c.kind === "document_request" ? 1 : 0);
    return rows.sort((a, b) => req(a) - req(b)).map(toCaseDto);
  }

  async setStatus(id: string, to: C.CaseStatus, actor: C.Actor, uow?: Uow, opts: { unconfirmed?: boolean } = {}): Promise<C.Case> {
    return this.mutate(id, uow, (c, emit) => {
      if (c.status === to) return;
      const from = c.status;
      c.status = to;
      emit(makeEvent("case.status_changed", actor, { caseId: id, from, to, ...(opts.unconfirmed ? { unconfirmed: true } : {}) }));
    });
  }

  async setSeverity(id: string, to: C.Severity, actor: C.Actor, uow?: Uow): Promise<C.Case> {
    return this.mutate(id, uow, (c, emit) => {
      if (c.severity === to) return;
      const from = c.severity;
      c.severity = to;
      emit(makeEvent("case.severity_changed", actor, { caseId: id, from, to }));
    });
  }

  /** The guest asked for money while a colleague answers them: recorded on the case, until decided. */
  async recordRefundRequest(id: string, actor: C.Actor, uow?: Uow): Promise<C.Case> {
    return this.mutate(id, uow, (_c, emit) => {
      emit(makeEvent("case.refund_requested", actor, { caseId: id }));
    });
  }

  /** A colleague decided the guest's money request without a refund: "No refund" (they send their sentence themselves) or "Not a refund request". */
  async settleRefundRequest(id: string, outcome: "no_refund" | "not_a_request", text: string, actor: C.Actor, uow?: Uow): Promise<C.Case> {
    return this.mutate(id, uow, (_c, emit) => {
      emit(makeEvent("case.refund_settled", actor, { caseId: id, outcome, text }));
    });
  }

  /**
   * The concierge gave the guest the apartment's steps to try: a fact recorded when it
   * happens; the guest's "That worked / Still not working" answer it until they answer, the case
   * leaves self-help or a colleague writes (`tryingSteps`). Only while the case is in self-help.
   */
  async markStepsHanded(id: string, actor: C.Actor, uow?: Uow): Promise<C.Case> {
    return this.bus.within(uow, async ({ em, emit }) => {
      const c = await em.findOneOrFail(CaseSchema, id, { lockMode: LockMode.PESSIMISTIC_WRITE });
      if (c.status === "triage" || c.status === "self_serve") {
        // After every guest or colleague message already said (`tryingSteps` reads "since" strictly):
        // the guest's message this turn answers never shares the mark's millisecond.
        const latest = await em.findOne(MessageSchema, { conversation: c.conversation.id, role: { $in: ["guest", "staff"] }, audience: "everyone" }, { orderBy: { createdAt: "desc" }, fields: ["createdAt"] });
        c.stepsHandedAt = new Date(Math.max(Date.now(), (latest?.createdAt.getTime() ?? 0) + 1));
        emit(makeEvent("case.steps_handed", actor, { caseId: id }));
      }
      await em.flush();
      return toCaseDto(c);
    });
  }

  /** The one line the guest sees. Keep it short and free of internal detail. */
  /** `opts.asWritten`: the line is to be read as written (safety instructions), never translated. */
  async setGuestStatus(id: string, guestStatus: string, actor: C.Actor, uow?: Uow, opts: { asWritten?: boolean; values?: string[] } = {}): Promise<C.Case> {
    return this.mutate(id, uow, (c, emit) => {
      const asWritten = !!opts.asWritten;
      if (c.guestStatus === guestStatus && !!c.guestStatusAsWritten === asWritten) return;
      c.guestStatus = guestStatus;
      c.guestStatusAsWritten = asWritten;
      // The values filled into the line, masked when it is translated.
      c.guestStatusValues = opts.values?.length ? opts.values : null;
      emit(makeEvent("case.guest_status_set", actor, { caseId: id, guestStatus, ...(asWritten ? { asWritten } : {}) }));
    });
  }

  /**
   * A colleague leaves a timed hold as it is while the guest lives with it: recorded with the
   * job's stated time, so a new time asks again. Only guest communication for the case's manager
   * decides it (the one with the job must not make the need go away); only for a job of this case on
   * hold with a time given during the hold; not for a case that is closed (unless it was closed by
   * moving the guest and the apartment's work is open). Asked twice for the same time: nothing new.
   */
  async acceptHold(id: string, input: C.AcceptHold, actor: C.Actor, uow?: Uow): Promise<C.Case> {
    return this.bus.within(uow, async ({ em, emit }) => {
      const c = await em.findOneOrFail(CaseSchema, id, { populate: ["unit", "unit.manager", "reservation", "conversation"], lockMode: LockMode.PESSIMISTIC_WRITE });
      if (actor.type !== "staff") throw new ForbiddenException("Only guest communication decides this");
      const t = await em.findOne(TicketSchema, { id: input.ticketId, case: id });
      if (!t) throw new ConflictException("That job is not part of this case");
      const caseEvents = (await em.find(EventSchema, { caseId: id }, { orderBy: { at: "asc" } })).map((e) => e.payload);
      if (c.status === "resolved" || c.status === "closed") {
        // Only a case closed by moving the guest, with the apartment's work open, still decides (the next guests).
        const open = (await em.count(TicketSchema, { case: id, status: { $in: [...OPEN_TICKET_STATUSES] } })) > 0;
        if (!endedByMove(caseEvents) || !open) throw new ConflictException("This case is closed");
      }
      // Exactly the person the board names (guestDeciderOf): guest communication for this
      // apartment's manager, the room's assignee for the room's own guest, else the colleague on duty.
      const teams = await loadTeams(em);
      const gc = teamFor(teams, "guest_communication", c.unit.city, c.unit.manager.id);
      const r = c.reservation;
      const cv = c.conversation;
      const now = new Date();
      const decider = {
        assignee: ((a) => (a.assigneeId ? { id: a.assigneeId, name: a.assigneeName ?? a.assigneeId } : null))(cv ? roomOf(cv) : { assigneeId: null, assigneeName: null }),
        roomGuest: (c.origin ?? "guest") === "guest" && !!r && r.unit.id === c.unit.id && !endedByMove(caseEvents) && staysNow(r, now),
        team: gc ? { people: (gc.people ?? []).map((p) => ({ id: p.id, name: p.name })), onDutyId: gc.onDutyId ?? null } : null,
      };
      if (!mayDecideForGuest(decider, actor.staffId)) {
        const d = guestDeciderOf(decider);
        throw new ForbiddenException(d.kind === "person" ? `Only ${d.name} decides what happens with the guest now (guest communication for this apartment)` : "Only guest communication for this apartment decides what happens with the guest");
      }
      // On hold with a time given at or after the hold began (as the board's timedHold reads it).
      const [block] = await em.find(EventSchema, { ticketId: t.id, type: "ticket.status_changed" }, { orderBy: { at: "desc" }, limit: 1 });
      const [time] = await em.find(EventSchema, { ticketId: t.id, type: "ticket.eta_set" }, { orderBy: { at: "desc" }, limit: 1 });
      const blockedAt = block?.payload.type === "ticket.status_changed" && block.payload.to === "blocked" ? block.at : null;
      if (t.status !== "blocked" || !t.eta || !blockedAt || !time || time.at.getTime() < blockedAt.getTime()) throw new ConflictException("That job is not on hold with a time");
      const eta = t.eta.toISOString();
      const done = await em.find(EventSchema, { caseId: id, type: "case.hold_accepted" }, { fields: ["payload"] });
      if (!done.some((e) => e.payload.type === "case.hold_accepted" && e.payload.ticketId === t.id && e.payload.eta === eta)) {
        emit(makeEvent("case.hold_accepted", actor, { caseId: id, ticketId: t.id, eta }));
      }
      return toCaseDto(c);
    });
  }

  private async mutate(
    id: string,
    uow: Uow | undefined,
    apply: (c: Case, emit: Uow["emit"]) => void,
  ): Promise<C.Case> {
    return this.bus.within(uow, async ({ em, emit }) => {
      const c = await em.findOneOrFail(CaseSchema, id, { lockMode: LockMode.PESSIMISTIC_WRITE });
      apply(c, emit);
      await em.flush();
      return toCaseDto(c);
    });
  }
}

/** The person behind an actor, as a room member. */
function memberOf(a: C.Actor): C.RoomMember | null {
  if (a.type === "staff") return { id: a.staffId, name: a.name };
  return null;
}

/** The next case number: "C-100", "C-101", … from its own sequence, in the caller's transaction. */
export async function nextCaseKey(em: EntityManager): Promise<string> {
  const [{ n }] = await em.getConnection().execute<{ n: string }[]>("select nextval('case_key_seq') as n", [], "all", em.getTransactionContext());
  return `C-${n}`;
}
