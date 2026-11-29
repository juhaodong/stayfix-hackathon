import { roomOf } from "../domain/room.js";
import { firstName } from "../domain/names.js";
import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable, Logger, NotFoundException, Optional } from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import type { DomainEvent, FixieActivity, GuestCaseView, GuestOnTheWay, GuestChip, GuestPresence, GuestSnapshot, GuestStreamEvent, GuestMessage, Message } from "@stayfix/contracts";
import { concatMap, EMPTY, filter, from, fromEvent, map, merge, mergeMap, share, type Observable } from "rxjs";
import { FIXIE_ACTIVITY } from "../assistant/fixie-activity.js";
import { CaseWorkflowService } from "../domain/case-workflow.service.js";
import { CasesService } from "../domain/cases.service.js";
import { ConversationsService } from "../domain/conversations.service.js";
import { DEMO_RESET, DOMAIN_EVENT } from "../domain/event-bus.js";
import { fillCodeSlots, hasCodeSlot, stayCodesOf } from "../domain/code-slots.js";
import { toMessageDto } from "../domain/mappers.js";
import { CaseSchema, ConversationSchema, EventSchema, MessageSchema, TicketSchema, type Conversation } from "../entities/index.js";
import { GuestDelivery } from "../translate/guest-delivery.js";
import { offeredChips } from "./guest-chips.js";
import { guestGroupOf, loadGuestGroupFacts } from "../read/guest-group.js";
import { loadOnTheWay } from "../read/on-the-way.js";
import { STAFF_POSITION, type StaffPositionSignal } from "../domain/staff-location.service.js";

/**
 * Turns the in-process event stream into what each client may see.
 * Ops gets every event; a conversation stream gets only events about that conversation,
 * and the guest audience gets a sanitized view (GuestStreamEvent).
 * Streams only send changes: clients load a snapshot when they (re)connect.
 */
@Injectable()
export class StreamService {
  private readonly log = new Logger(StreamService.name);
  /** caseId → conversationId never changes. */
  private readonly caseConversation = new Map<string, string>();

  constructor(
    private readonly emitter: EventEmitter2,
    private readonly em: EntityManager,
    private readonly workflow: CaseWorkflowService,
    private readonly cases: CasesService,
    private readonly conversations: ConversationsService,
    @Optional() private readonly delivery?: GuestDelivery,
  ) {
    // The guest's group is read once per change of its case: every domain event about a case
    // forgets that case's group, before any stream handles the event (listeners run in order).
    this.emitter.on(DOMAIN_EVENT, (e: DomainEvent) => {
      if ("caseId" in e && e.caseId) this.groups.delete(e.caseId);
      else if (e.type === "ticket.assigned" || e.type.startsWith("ticket.")) this.groups.clear();
    });
    this.emitter.on(DEMO_RESET, () => this.groups.clear());
  }
  /** caseId → its facts for the guest's group, while nothing about the case changed. */
  private readonly groups = new Map<string, Promise<Awaited<ReturnType<typeof loadGuestGroupFacts>>>>();

  events$(): Observable<DomainEvent> {
    return fromEvent(this.emitter, DOMAIN_EVENT) as Observable<DomainEvent>;
  }

  /**
   * What Fixie is doing with a team-only "@Fixie" in a room: transient, for staff only. It
   * is not a domain event, so nothing built on `events$` carries it; `guest$` is built on `events$`.
   */
  fixieActivity$(): Observable<FixieActivity> {
    return fromEvent(this.emitter, FIXIE_ACTIVITY) as Observable<FixieActivity>;
  }

  conversationEvents$(conversationId: string): Observable<DomainEvent> {
    return this.events$().pipe(
      concatMap((e) => this.safely(async () => ((await this.conversationOf(e)) === conversationId ? e : null))),
      filter((e): e is DomainEvent => e !== null),
    );
  }

  guest$(conversationId: string): Observable<GuestStreamEvent> {
    const events = this.conversationEvents$(conversationId).pipe(
      concatMap((e) => this.safely(() => this.toGuest(e))),
      mergeMap((out) => from(out ?? [])),
    );
    // After a demo reset the open guest app must move to a new conversation.
    const reset = fromEvent(this.emitter, DEMO_RESET).pipe(map((): GuestStreamEvent => ({ type: "reset" })));
    // A status line whose translation arrived after the wait: the case view moves to it.
    const late = (this.delivery?.late$ ?? (EMPTY as Observable<string>)).pipe(
      concatMap((caseId) => this.safely(async () => ((await this.conversationOfCase(caseId)) === conversationId ? ({ type: "case", case: await this.guestCase(caseId) } as GuestStreamEvent) : null))),
      filter((e): e is GuestStreamEvent => e !== null),
    );
    const position = this.onTheWay$.pipe(
      filter((w) => w.conversationId === conversationId),
      concatMap((w) => this.safely(async () => ((await this.shownCaseOf(conversationId)) === w.caseId ? ({ type: "on_the_way", caseId: w.caseId, onTheWay: w.view } as GuestStreamEvent) : null))),
      filter((e): e is GuestStreamEvent => e !== null),
    );
    // Fixie answering a colleague's "@Fixie" in the group: the guest will read it, so sees it typing.
    const typing = this.fixieActivity$().pipe(
      filter((a) => a.conversationId === conversationId && a.audience === "group"),
      map((a): GuestStreamEvent => ({ type: "fixie_typing", typing: a.state === "thinking" })),
    );
    return merge(events, reset, late, position, typing);
  }

  /** Each position signal, read once for every guest stream: the cases whose guest waits for an accepted job of that colleague, and what that guest sees now. */
  private get onTheWay$() {
    this.positions ??= (fromEvent(this.emitter, STAFF_POSITION) as Observable<StaffPositionSignal>).pipe(
      concatMap((signal) => this.safely(() => this.onTheWayOf(signal.staffId))),
      mergeMap((found) => from(found ?? [])),
      share(),
    );
    return this.positions;
  }
  private positions?: Observable<{ caseId: string; conversationId: string; view: GuestOnTheWay | null }>;

  private async onTheWayOf(staffId: string): Promise<{ caseId: string; conversationId: string; view: GuestOnTheWay | null }[]> {
    const em = this.em.fork();
    const jobs = await em.find(TicketSchema, { assignee: staffId, status: "acknowledged", guestFacing: true, case: { $ne: null } }, { fields: ["case"] });
    const out: { caseId: string; conversationId: string; view: GuestOnTheWay | null }[] = [];
    for (const caseId of new Set(jobs.map((j) => j.case!.id))) {
      const { staffId: coming, view } = await loadOnTheWay(em, caseId);
      const conversationId = coming === staffId ? await this.conversationOfCase(caseId) : null;
      if (conversationId) out.push({ caseId, conversationId, view });
    }
    return out;
  }

  /** The case whose line the guest sees: an open danger first, else the latest problem. */
  private async shownCaseOf(conversationId: string): Promise<string | null> {
    const danger = await this.cases.openDangerOf(conversationId);
    if (danger) return danger.id;
    return (await this.cases.latestCaseOf(conversationId))?.id ?? null;
  }

  /**
   * Whether a guest may follow this conversation. A team case's conversation has no guest: its
   * lines are the team's, so the guest audience never gets it.
   */
  async servesGuest(conversationId: string): Promise<boolean> {
    const conv = await this.em.fork().findOne(ConversationSchema, conversationId);
    return !!conv?.reservation;
  }

  async guestSnapshot(conversationId: string): Promise<GuestSnapshot> {
    const conv = await this.em.fork().findOne(ConversationSchema, conversationId);
    if (!conv?.reservation) throw new NotFoundException(`No guest conversation ${conversationId}`);
    const latest = await this.cases.latestCaseOf(conversationId);
    // What the guest was shown, as it was stored when it was said: no model here.
    const lang = await this.conversations.languageOf(conversationId);
    const messages = await this.conversations.messages(conversationId, { includeInternal: false });
    const presence = await this.presenceOf(conv);
    return {
      conversationId,
      messages: await this.withCodes(conversationId, messages.map((m) => this.out().message(forGuest(m)))),
      case: latest ? await this.guestCase(latest.id, lang, presence, messages) : null,
      presence,
      language: lang,
    };
  }

  async conversationOf(e: DomainEvent): Promise<string | null> {
    if ("conversationId" in e) return e.conversationId;
    return "caseId" in e && e.caseId ? this.conversationOfCase(e.caseId) : null;
  }

  private async withCodes(conversationId: string, messages: GuestMessage[]): Promise<GuestMessage[]> {
    if (!messages.some((m) => hasCodeSlot(m.text))) return messages;
    const codes = await stayCodesOf(this.em.fork(), conversationId);
    return messages.map((m) => (hasCodeSlot(m.text) ? { ...m, text: fillCodeSlots(m.text, codes) } : m));
  }

  private out(): GuestDelivery {
    return this.delivery ?? GuestDelivery.none(this.em, this.conversations);
  }

  /**
   * The case as the guest sees it now: the status line in their language when it was
   * translated, and the quick replies the api offers (by id).
   */
  private async guestCase(caseId: string, lang?: string, presence?: GuestPresence, messages?: Message[]): Promise<GuestCaseView> {
    const c = await this.em.fork().findOneOrFail(CaseSchema, caseId, { fields: ["conversation"] });
    const conversationId = c.conversation.id;
    // An open danger is the line the guest sees, before any other case.
    const shown = (await this.cases.openDangerOf(conversationId))?.id ?? caseId;
    const view = await this.out().caseView(await this.workflow.guestCaseView(shown), lang ?? (await this.conversations.languageOf(conversationId)));
    const conv = presence ? null : await this.em.fork().findOneOrFail(ConversationSchema, conversationId);
    const said = messages ?? (await this.conversations.messages(conversationId, { includeInternal: false }));
    const present = presence ?? (await this.presenceOf(conv!));
    // The case as one group, as the guest sees it: members by first name and role, the work's events.
    let read = this.groups.get(caseId);
    if (!read) {
      read = loadGuestGroupFacts(this.em.fork(), caseId);
      this.groups.set(caseId, read);
      read.catch(() => this.groups.delete(caseId));
    }
    const facts = await read;
    const { view: onTheWay } = await loadOnTheWay(this.em.fork(), shown);
    return { ...view, chips: offeredChips({ view, presence: present, said }), ...(facts ? { group: guestGroupOf(facts, present.people) } : {}), onTheWay };
  }

  /** The quick replies the api offers in this conversation now: the chat endpoint trusts a tapped id only if it is one of them. */
  async chipsOffered(conversationId: string): Promise<GuestChip[]> {
    const latest = await this.cases.latestCaseOf(conversationId);
    const said = await this.conversations.messages(conversationId, { includeInternal: false });
    if (!latest) return offeredChips({ view: null, presence: { mode: "agent", staffName: null, people: [], asked: [] }, said });
    return (await this.guestCase(latest.id, undefined, undefined, said)).chips ?? [];
  }

  /** The guest's view of an event: nothing when the guest shouldn't hear about it. */
  async toGuest(e: DomainEvent): Promise<GuestStreamEvent[]> {
    const one = async () => this.toGuestOne(e);
    if (e.type === "message.received" && (e.role === "staff" || e.role === "agent") && !e.internal) {
      // A colleague's first words to the guest are when they join, for the guest: the
      // message, then who is here now. What was said can also hand the guest steps to try: the
      // case view follows (its `tryingSteps`).
      const message = await one();
      const out: GuestStreamEvent[] = message ? [message] : [];
      if (e.role === "staff") {
        const conv = await this.em.fork().findOneOrFail(ConversationSchema, e.conversationId);
        out.push({ type: "presence", presence: await this.presenceOf(conv) });
      }
      // The case follows: steps handed (`tryingSteps`) and which quick replies answer this message.
      const latest = await this.cases.latestCaseOf(e.conversationId);
      if (latest) out.push({ type: "case", case: await this.guestCase(latest.id) });
      return out;
    }
    const out = await one();
    if ((e.type === "conversation.members_changed" || e.type === "conversation.mode_changed") && out) {
      // Who is in the room changes which quick replies fit ("a person" once one is asked or here):
      // the case view follows in the same batch.
      const latest = await this.cases.latestCaseOf(e.conversationId);
      return latest && out.type === "presence"
        ? [out, { type: "case", case: await this.guestCase(latest.id, undefined, out.presence) }]
        : [out];
    }
    if (e.type === "case.status_changed" && (e.to === "resolved" || e.to === "closed") && out) {
      // Who was asked belongs to the open case: when it ends, so does the ask.
      const conversationId = await this.conversationOfCase(e.caseId);
      const conv = conversationId ? await this.em.fork().findOne(ConversationSchema, conversationId) : null;
      return conv ? [out, { type: "presence", presence: await this.presenceOf(conv) }] : [out];
    }
    return out ? [out] : [];
  }

  private async toGuestOne(e: DomainEvent): Promise<GuestStreamEvent | null> {
    switch (e.type) {
      case "reservation.relocated":
      case "reservation.times_changed":
        return { type: "stay" };
      case "conversation.language_changed":
        return { type: "language", language: e.language };
      case "message.received": {
        if (e.internal) return null;
        // A rule line goes out in the guest's language, fixed now (≤ 3 s, then English).
        // Any author: a move by a colleague and a building notice are rule lines too.
        if (e.role !== "guest") await this.delivery?.deliverMessage(e.messageId);
        const m = await this.em.fork().findOne(MessageSchema, e.messageId);
        // The row decides too, not only the event: only a message to everyone ever reaches the guest.
        if (!m || m.audience !== "everyone") return null;
        const [message] = await this.withCodes(e.conversationId, [this.out().message(forGuest(toMessageDto(m)))]);
        return { type: "message", message: message! };
      }
      case "conversation.members_changed":
      case "conversation.mode_changed": {
        const conv = await this.em.fork().findOneOrFail(ConversationSchema, e.conversationId);
        return { type: "presence", presence: await this.presenceOf(conv) };
      }
      case "case.opened":
      case "case.status_changed":
      // Raised to critical (or lowered): "Call us" follows.
      case "case.severity_changed":
      // Steps handed: "That worked / Still not working" follow.
      case "case.steps_handed":
      case "case.guest_status_set": {
        // A document request is not the guest's problem: no "We're on it" / "Fixed" card for it.
        const c = await this.em.fork().findOne(CaseSchema, e.caseId, { fields: ["kind"] });
        if (!c) return null;
        // A new status line: translated now, once (≤ 3 s, then English).
        if (e.type === "case.guest_status_set" && !e.asWritten) await this.delivery?.deliverStatus(e.caseId);
        return { type: "case", case: await this.guestCase(e.caseId) };
      }
      // Who has the job is a member of the guest's group once they accepted it.
      case "ticket.assigned":
      case "ticket.eta_set":
      // A passed time: the case view drops it; the line comes with case.guest_status_set.
      case "ticket.eta_missed":
      case "ticket.guest_facing_changed":
      case "ticket.status_changed":
      case "ticket.visit_ended":
      // The owner's decision clears the ETA.
      case "decision.decided":
      // The pinned visit follows.
      case "appointment.booked":
      case "appointment.entry_set":
      case "appointment.missed":
      case "appointment.cancelled":
        return e.caseId ? { type: "case", case: await this.guestCase(e.caseId) } : null;
      default:
        return null;
    }
  }

  /**
   * The room as the guest sees it.
   * - Here (`people`): a colleague who, since they last came in, has written to the guest or
   *   answered the guest (took over).
   * - Asked (`asked`): a colleague pulled in for the guest (by the concierge when the guest asked
   *   for a person, or by another colleague), while the case open when they were pulled in is
   *   still open, until they write to the guest or leave. Joining by oneself, writing only team
   *   notes, or taking a job is neither: the guest does not hear of it.
   * Fixie is never shown. First names only.
   */
  async presenceOf(c: Conversation): Promise<GuestPresence> {
    const conv = { id: c.id, mode: c.mode, ...roomOf(c) };
    const colleagues = conv.members.filter((m) => m.id !== "fixie");
    const base = { mode: conv.mode, staffName: !conv.assigneeName ? null : firstName(conv.assigneeName) };
    if (!colleagues.length) return { ...base, people: [], asked: [] };
    const em = this.em.fork();
    const events = await em.find(EventSchema, { type: { $in: ["conversation.members_changed", "conversation.mode_changed"] }, payload: { conversationId: conv.id } }, { orderBy: { at: "asc" } });
    const cameIn = new Map<string, { at: number; pulledIn: boolean }>();
    const answered: { id: string; at: number }[] = [];
    for (const e of events) {
      const p = e.payload;
      if (p.type === "conversation.members_changed" && p.joined) {
        // Pulled in for the guest: by the concierge, or by a colleague other than the one joining.
        const pulledIn = p.actor.type === "agent" || (p.actor.type === "staff" && p.actor.staffId !== p.memberId);
        cameIn.set(p.memberId, { at: e.at.getTime(), pulledIn });
      }
      if (p.type === "conversation.mode_changed" && p.to !== "agent" && p.assigneeId) answered.push({ id: p.assigneeId, at: e.at.getTime() });
    }
    const wrote = await em.find(MessageSchema, { conversation: conv.id, role: "staff", audience: "everyone" }, { fields: ["author", "createdAt"] });
    // Joining is written in the same unit of work as a first message or a takeover: a second either side is the same moment.
    const since = (id: string) => (cameIn.get(id)?.at ?? 0) - 1000;
    const here = (id: string) =>
      (conv.mode !== "agent" && conv.assigneeId === id) ||
      answered.some((a) => a.id === id && a.at >= since(id)) ||
      wrote.some((w) => w.author?.id === id && w.createdAt.getTime() >= since(id));
    // Asked for the case that is open now: pulled in after it opened (a closed case's ask is over).
    const open = await this.cases.openCaseOf(conv.id);
    const openedAt = open ? Date.parse(open.createdAt) : null;
    const asked = (id: string) => {
      const j = cameIn.get(id);
      return !!j && j.pulledIn && openedAt !== null && j.at >= openedAt && !here(id);
    };
    return {
      ...base,
      people: colleagues.filter((m) => here(m.id)).map((m) => firstName(m.name)),
      asked: colleagues.filter((m) => asked(m.id)).map((m) => firstName(m.name)),
    };
  }

  /** One bad lookup (e.g. data reseeded mid-demo) must not end the stream. */
  private async safely<T>(work: () => Promise<T | null>): Promise<T | null> {
    try {
      return await work();
    } catch (err) {
      this.log.warn(`stream skipped an event: ${(err as Error).message}`);
      return null;
    }
  }

  private async conversationOfCase(caseId: string): Promise<string | null> {
    const hit = this.caseConversation.get(caseId);
    if (hit) return hit;
    const c = await this.em.fork().findOne(CaseSchema, caseId);
    if (!c) return null;
    this.caseConversation.set(caseId, c.conversation.id);
    return c.conversation.id;
  }
}

/** A message as the guest may see it: the author by first name (GuestDelivery leaves out the colleagues' English). */
function forGuest(m: Message): Message {
  return m.author ? { ...m, author: { id: m.author.id, name: firstName(m.author.name) } } : m;
}
