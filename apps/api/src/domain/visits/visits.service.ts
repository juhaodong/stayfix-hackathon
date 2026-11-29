import { LockMode } from "@mikro-orm/core";
import { EntityManager } from "@mikro-orm/postgresql";
import { BadRequestException, Injectable, NotFoundException, Optional, UnprocessableEntityException } from "@nestjs/common";
import * as C from "@stayfix/contracts";
import { OPEN_TICKET_STATUSES } from "@stayfix/contracts";
import { getPlaybook, type VisitSettings } from "@stayfix/playbook";
import { AppointmentSchema, CaseSchema, ConversationSchema, PersonSchema, ReservationSchema, TicketSchema, type Appointment, type Reservation, type Ticket, type Unit } from "../../entities/index.js";
import { CaseWorkflowService } from "../case-workflow.service.js";
import { EventBus, makeEvent, type Uow } from "../event-bus.js";
import { newId } from "../ids.js";
import { addressOf, fixieRulesOfStay, loadUnit, unitTimeZone } from "../places.js";
import { isOff } from "../stays.js";
import { TicketsService } from "../tickets.service.js";
import { guestIsIn, visitorName } from "./guest-visit.js";
import { ROLE, bookedSay, enteredSay, entryAskSay, handedSay, missedSay, offerSay, reminderSay, visitWhen, type Say } from "./lines.js";

export type VisitAction = { kind: "pick"; choice: number } | { kind: "entry"; answer: "in" | "key" | "no" } | { kind: "none" };
export type VisitTalk = { offered: string[]; booked: string | null; entryAsked: boolean };

const DEFAULTS = { minutes: 60, entry: "ask" as VisitSettings["entry"], remindMinutesBefore: 60, guestLines: undefined as VisitSettings["guestLines"] | undefined };
const OPEN: Appointment["status"][] = ["offered", "booked", "missed"];


const staysAt = (r: Reservation, at: Date) => !isOff(r.lifecycleState) && r.checkInAt <= at && at < r.checkOutAt;



/** An ISO time with a zone as it is; a local "YYYY-MM-DDTHH:MM" as that time in `timeZone`. */
export function instantIn(value: string, timeZone: string): Date {
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(value)) return new Date(value);
  const asUtc = new Date(`${value}Z`);
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(asUtc).map((p) => [p.type, p.value]));
  const shown = Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour!, +parts.minute!, +parts.second!);
  const at = new Date(asUtc.getTime() - (shown - asUtc.getTime()));
  const back = new Intl.DateTimeFormat("sv-SE", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at).replace(" ", "T");
  if (back !== value.slice(0, 16)) throw new BadRequestException(`${value.slice(0, 16).replace("T", " ")} does not exist in the apartment's time zone: the clocks change then.`);
  return at;
}

type Ctx = { t: Ticket; caseId: string | null; conversationId: string | null; guest: Reservation | null; unit: Unit; timeZone: string; settings: typeof DEFAULTS; role: string };

/**
 * Visits: a colleague records the time(s) the technician offered; Fixie asks a guest who stays then
 * which works and how the technician gets in, and nobody enters without them when they say no. The
 * only writer of `appointment`; booking gives the job its time (`ticket.eta_set` = the start).
 */
@Injectable()
export class VisitsService {
  constructor(
    private readonly em: EntityManager,
    private readonly bus: EventBus,
    private readonly tickets: TicketsService,
    @Optional() private readonly workflow?: CaseWorkflowService,
  ) {}

  private async ctx(em: EntityManager, idOrKey: string, lock = false): Promise<Ctx> {
    const t = await em.findOne(TicketSchema, idOrKey.startsWith("job-") ? { id: idOrKey } : { key: idOrKey }, lock ? { lockMode: LockMode.PESSIMISTIC_WRITE } : {});
    if (!t) throw new NotFoundException(`No job ${idOrKey}`);
    const c = t.case ? await em.findOne(CaseSchema, t.case.id, { populate: ["conversation", "reservation", "reservation.unit", "unit"] }) : null;
    const unitId = t.scope.kind === "building" ? c?.unit.id : t.scope.unitId;
    const unit = unitId ? await loadUnit(em, unitId) : null;
    if (!unit) throw new NotFoundException(`No apartment for job ${t.key}`);
    const r = c?.reservation ?? null;
    const s = (t.playbookStep && getPlaybook(c?.playbookId)?.tickets.find((x) => x.id === t.playbookStep)?.visit) || null;
    return {
      t,
      caseId: c?.id ?? null,
      conversationId: c?.conversation.id ?? null,
      guest: r && guestIsIn(t, r.unit as never) ? r : null,
      unit,
      timeZone: unitTimeZone(unit),
      settings: s ? { minutes: s.minutes, entry: s.entry, remindMinutesBefore: s.remindMinutesBefore, guestLines: s.guestLines } : DEFAULTS,
      role: ROLE[t.team],
    };
  }

  private keys(x: Ctx) {
    return { ticketId: x.t.id, caseId: x.caseId };
  }

  private row(em: EntityManager, ticketId: string): Promise<Appointment | null> {
    return em.findOne(AppointmentSchema, { ticket: ticketId }, { populate: ["person"], refresh: true });
  }

  /** POST /jobs/:key/visit: the times the technician offered. A guest staying then is asked; else the first is booked with the key. */
  async record(key: string, input: C.RecordVisit, actor: C.Actor, now = new Date()): Promise<Appointment> {
    return this.bus.run(async (u) => {
      const x = await this.ctx(u.em, key, true);
      if (!OPEN_TICKET_STATUSES.includes(x.t.status) || x.t.status === "in_progress") throw new UnprocessableEntityException(`Job ${x.t.key} is ${x.t.status}: no visit to book.`);
      const personId = input.personId ?? x.t.assignee?.id ?? null;
      if (personId && !(await u.em.findOne(PersonSchema, { id: personId, type: { $in: ["Technician", "Employee"] } }))) throw new UnprocessableEntityException(`Who is ${personId}? Pick a technician or a colleague.`);
      const options = input.options
        .map((o) => {
          const start = instantIn(o.start, x.timeZone);
          return { start, end: o.end ? instantIn(o.end, x.timeZone) : new Date(start.getTime() + x.settings.minutes * 60_000) };
        })
        .sort((a, b) => a.start.getTime() - b.start.getTime());
      if (options.some((o) => o.start.getTime() < now.getTime() - 5 * 60_000 || o.end <= o.start)) throw new BadRequestException("Each time must be in the future and end after it starts.");
      const a =
        (await this.row(u.em, x.t.id)) ??
        u.em.create(AppointmentSchema, { id: newId("apt"), ticket: x.t.id, case: x.caseId, person: null, start: null, end: null, options: null, entry: null, entryAsked: false, nobodyStays: false, status: "offered", note: null, remindedAt: null });
      a.person = personId ? u.em.getReference(PersonSchema, personId) : null;
      a.note = input.note?.trim() || null;
      a.entry = null;
      a.entryAsked = false;
      if (personId && x.t.assignee?.id !== personId) await this.tickets.assign(x.t.id, { assigneeId: personId }, actor, u);
      const asked = x.guest && options.some((o) => staysAt(x.guest!, o.start));
      if (!asked) return this.book(u, x, a, options[0]!, { entry: "key", nobodyStays: true }, actor);
      a.options = options.map((o) => ({ start: o.start.toISOString(), end: o.end.toISOString() }));
      a.status = "offered";
      await u.em.flush();
      u.emit(makeEvent("appointment.offered", actor, { ...this.keys(x), options: a.options, personId }));
      return a;
    });
  }

  private async book(u: Uow, x: Ctx, a: Appointment, o: { start: Date; end: Date }, b: { entry: "guest_in" | "key" | null; nobodyStays: boolean }, actor: C.Actor): Promise<Appointment> {
    a.start = o.start;
    a.end = o.end;
    a.options = null;
    a.status = "booked";
    a.remindedAt = null;
    a.nobodyStays = b.nobodyStays;
    if (b.entry) a.entry = b.entry;
    await u.em.flush();
    u.emit(makeEvent("appointment.booked", actor, { ...this.keys(x), start: o.start.toISOString(), end: o.end.toISOString(), personId: a.person?.id ?? null }));
    if (b.entry) u.emit(makeEvent("appointment.entry_set", actor, { ...this.keys(x), entry: b.entry }));
    const t = await u.em.findOneOrFail(TicketSchema, x.t.id);
    if (t.status === "todo" && t.assignee) await this.tickets.changeStatus(t.id, { to: "acknowledged" }, actor, u);
    await this.tickets.setEta(t.id, { eta: o.start.toISOString() }, actor, u);
    if (!t.dueAt || t.dueAt < o.end) await this.tickets.setDue(t.id, { dueAt: o.end, reason: `the visit is booked for ${visitWhen(o.start, o.end, x.timeZone)}` }, actor, u);
    return a;
  }

  /** The visit Fixie talks about with this guest: the newest open one of the case's jobs in the apartment they stay in. */
  async ofConversation(conversationId: string, em: EntityManager = this.em.fork()): Promise<Appointment | null> {
    const rows = await em.find(
      AppointmentSchema,
      { case: { conversation: conversationId, status: { $nin: ["resolved", "closed"] } }, status: { $in: OPEN } },
      { populate: ["person", "ticket", "case.reservation.unit"], orderBy: { updatedAt: "desc" } },
    );
    return rows.find((a) => guestIsIn(a.ticket as unknown as Ticket, a.case?.reservation?.unit as never)) ?? null;
  }

  async talkState(conversationId: string): Promise<VisitTalk | null> {
    const em = this.em.fork();
    const a = await this.ofConversation(conversationId, em);
    if (!a) return null;
    const x = await this.ctx(em, a.ticket.id);
    return {
      offered: (a.options ?? []).map((o) => visitWhen(new Date(o.start), new Date(o.end), x.timeZone)),
      booked: a.status === "booked" && a.start && a.end ? visitWhen(a.start, a.end, x.timeZone) : null,
      entryAsked: a.entryAsked,
    };
  }

  /** The guest's answer (a tap, or their words read by the concierge): what Fixie says next, or null when it answers nothing open. */
  async act(conversationId: string, action: VisitAction, actor: C.Actor): Promise<Say | null> {
    const state = await this.talkState(conversationId);
    if (!state) return null;
    if (action.kind === "pick") return state.offered[action.choice] !== undefined ? this.pick(conversationId, action.choice, actor) : null;
    if (action.kind === "entry") return state.entryAsked ? this.setEntry(conversationId, action.answer, actor) : null;
    return state.offered.length || state.booked ? this.noTimeFits(conversationId, actor) : null;
  }

  /** A quick reply's id as the action it is ("slot:1", "entry:key", "none"), or null. */
  static actionOf(replyId: string): VisitAction | null {
    const slot = /^slot:(\d)$/.exec(replyId);
    if (slot) return { kind: "pick", choice: Number(slot[1]) };
    if (replyId === "none" || replyId === "change") return { kind: "none" };
    const entry = /^entry:(in|key|no)$/.exec(replyId);
    return entry ? { kind: "entry", answer: entry[1] as "in" | "key" | "no" } : null;
  }

  async pick(conversationId: string, index: number, actor: C.Actor): Promise<Say | null> {
    // An apartment that does not let Fixie book a visit: the time the guest picked goes to a colleague.
    const asked = await this.ofConversation(conversationId);
    const stay = asked ? (await this.em.fork().findOne(ConversationSchema, conversationId))?.reservation?.id : undefined;
    if (asked && stay && !(await fixieRulesOfStay(this.em.fork(), stay)).permissions.book_technician.on) {
      const x = await this.ctx(this.em.fork(), asked.ticket.id);
      const choice = asked.options?.[index];
      const when = choice ? visitWhen(new Date(choice.start), new Date(choice.end), x.timeZone) : null;
      const reason = `The guest picked a time for “${x.t.title}”${when ? ` (${when})` : ""}; Fixie may not book a visit in this apartment: book it with the technician.`;
      const said = this.workflow ? (await this.workflow.callPerson({ conversationId, reservationId: stay }, { kind: "needs_answer", reason }, actor)).guestMessage : null;
      return handedSay(said ?? null, null);
    }
    return this.bus.run(async (u) => {
      const open = await this.ofConversation(conversationId, u.em);
      if (!open) return null;
      const x = await this.ctx(u.em, open.ticket.id, true);
      const a = await this.row(u.em, x.t.id);
      const o = a?.options?.[index];
      if (!a || !o) return null;
      const entry = x.settings.entry === "key" ? "key" : x.settings.entry === "never" ? "guest_in" : (a.entry ?? null);
      await this.book(u, x, a, { start: new Date(o.start), end: new Date(o.end) }, { entry, nobodyStays: false }, actor);
      if (!a.entry) {
        a.entryAsked = true;
        await u.em.flush();
        return entryAskSay(x.role);
      }
      return bookedSay({ lines: x.settings.guestLines, when: visitWhen(a.start!, a.end!, x.timeZone), who: a.person ? visitorName(a.person) : null, role: x.role, entry: a.entry });
    });
  }

  /** The guest's answer about the key. "No" means nobody comes in without them. */
  async setEntry(conversationId: string, answer: "in" | "key" | "no", actor: C.Actor): Promise<Say | null> {
    return this.bus.run(async (u) => {
      const open = await this.ofConversation(conversationId, u.em);
      if (!open || open.status !== "booked" || !open.start || !open.end) return null;
      const x = await this.ctx(u.em, open.ticket.id, true);
      const a = await this.row(u.em, x.t.id);
      if (!a || a.status !== "booked" || !a.start || !a.end || x.settings.entry !== "ask" || a.nobodyStays || !a.entryAsked) return null;
      const entry = answer === "key" ? "key" : "guest_in";
      a.entry = entry;
      a.entryAsked = false;
      await u.em.flush();
      u.emit(makeEvent("appointment.entry_set", actor, { ...this.keys(x), entry }));
      return bookedSay({ lines: x.settings.guestLines, when: visitWhen(a.start, a.end, x.timeZone), who: a.person ? visitorName(a.person) : null, role: x.role, entry });
    });
  }

  /** None of the times works: a colleague finds another with the technician and the guest. */
  async noTimeFits(conversationId: string, actor: C.Actor): Promise<Say | null> {
    const open = await this.ofConversation(conversationId);
    if (!open) return null;
    const x = await this.ctx(this.em.fork(), open.ticket.id);
    await this.bus.run(async (u) => {
      const a = await u.em.findOneOrFail(AppointmentSchema, open.id, { lockMode: LockMode.PESSIMISTIC_WRITE });
      a.options = null;
      await u.em.flush();
      u.emit(makeEvent("appointment.no_time_fits", actor, this.keys(x)));
    });
    const keeps = open.status === "booked" && open.start && open.end ? visitWhen(open.start, open.end, x.timeZone) : null;
    return handedSay(await this.pullColleague(x, conversationId, `None of the times offered for “${x.t.title}” works for the guest: find another with the technician.`, actor), keeps);
  }

  private async pullColleague(x: Ctx, conversationId: string, reason: string, actor: C.Actor): Promise<string | null> {
    if (!x.guest || !this.workflow) return null;
    return (await this.workflow.callPerson({ conversationId, reservationId: x.guest.id }, { kind: "needs_answer", reason }, actor)).guestMessage ?? null;
  }

  /** POST /jobs/:key/visit-missed: nobody opened. In with the key the guest allowed; otherwise a colleague finds a new time. */
  async missed(key: string, input: C.VisitMissed, actor: C.Actor): Promise<Appointment> {
    return this.bus.run(async (u) => {
      const x = await this.ctx(u.em, key, true);
      const a = await this.row(u.em, x.t.id);
      if (!a || a.status !== "booked") throw new UnprocessableEntityException(`Job ${x.t.key} has no visit booked.`);
      const mayEnter = a.entry === "key" || a.nobodyStays || !x.guest;
      const entered = input.entered ?? mayEnter;
      if (entered && !mayEnter) throw new UnprocessableEntityException("The guest did not allow the key: nobody goes in without them.");
      if (!entered) a.status = "missed";
      await u.em.flush();
      u.emit(makeEvent("appointment.missed", actor, { ...this.keys(x), entered }));
      if (entered && x.t.status !== "in_progress") await this.tickets.changeStatus(x.t.id, { to: "in_progress" }, actor, u);
      return a;
    });
  }

  /** After nobody was in: the guest is told and a colleague pulled in to find a new time (the reaction). */
  async afterMissed(ticketId: string, actor: C.Actor): Promise<Say | null> {
    const x = await this.ctx(this.em.fork(), ticketId);
    const a = await this.row(this.em.fork(), ticketId);
    if (!x.guest || !x.conversationId || !a) return null;
    const line = await this.pullColleague(x, x.conversationId, `Nobody was in for “${x.t.title}”: find a new time with the technician and the guest.`, actor);
    return missedSay(a.person ? visitorName(a.person) : null, line);
  }

  async remindersDue(now = new Date()): Promise<string[]> {
    const rows = await this.em.fork().find(AppointmentSchema, { status: "booked", remindedAt: null, start: { $gt: now } }, { populate: ["ticket", "case"] });
    return rows
      .filter((a) => {
        const t = a.ticket as unknown as Ticket;
        const lead = (getPlaybook(a.case?.playbookId)?.tickets.find((x) => x.id === t.playbookStep)?.visit ?? DEFAULTS).remindMinutesBefore;
        return a.start!.getTime() - lead * 60_000 <= now.getTime();
      })
      .map((a) => a.id);
  }

  async remind(id: string, actor: C.Actor, now = new Date()): Promise<boolean> {
    return this.bus.run(async ({ em, emit }) => {
      const a = await em.findOne(AppointmentSchema, id, { lockMode: LockMode.PESSIMISTIC_WRITE });
      if (!a || a.status !== "booked" || a.remindedAt || !a.start || a.start <= now) return false;
      a.remindedAt = now;
      await em.flush();
      emit(makeEvent("appointment.reminded", actor, { ticketId: a.ticket.id, caseId: a.case?.id ?? null }));
      return true;
    });
  }

  /** The job is done or cancelled: its visit ends with it. */
  async settle(ticketId: string, to: C.TicketStatus, actor: C.Actor): Promise<void> {
    if (to !== "done" && to !== "cancelled") return;
    await this.bus.run(async ({ em, emit }) => {
      const a = await em.findOne(AppointmentSchema, { ticket: ticketId }, { lockMode: LockMode.PESSIMISTIC_WRITE });
      if (!a || !OPEN.includes(a.status)) return;
      a.status = to;
      a.options = null;
      await em.flush();
      if (to === "cancelled") emit(makeEvent("appointment.cancelled", actor, { ticketId, caseId: a.case?.id ?? null, reason: "the job was cancelled" }));
    });
  }

  /**
   * The guest moved out of the job's apartment: the visit stays with the apartment and nobody is asked.
   * A booked time before the next arrival keeps, with the key; otherwise it is cancelled for a colleague
   * to book again. Answers what the moved guest had been told (null: nothing, so nothing now).
   */
  async guestMoved(ticketId: string, actor: C.Actor, now = new Date()): Promise<{ address: string; when: string | null } | null> {
    return this.bus.run(async (u) => {
      const x = await this.ctx(u.em, ticketId, true);
      const a = await this.row(u.em, ticketId);
      if (!a || !OPEN.includes(a.status) || a.nobodyStays) return null;
      const told = { address: addressOf(x.unit), when: a.status === "booked" && a.start && a.end ? visitWhen(a.start, a.end, x.timeZone) : null };
      const next = await u.em.findOne(ReservationSchema, { unit: x.unit.id, checkInAt: { $gte: now }, lifecycleState: { $nin: ["cancelled", "expired", "no_show"] } }, { orderBy: { checkInAt: "asc" } });
      if (a.status === "booked" && a.end && (!next || a.end <= next.checkInAt)) {
        a.entry = "key";
        a.nobodyStays = true;
        a.entryAsked = false;
        await u.em.flush();
        u.emit(makeEvent("appointment.entry_set", actor, { ...this.keys(x), entry: "key" }));
        return told;
      }
      a.status = "cancelled";
      a.options = null;
      await u.em.flush();
      u.emit(makeEvent("appointment.cancelled", actor, { ...this.keys(x), reason: "the guest moved; book it again before the next arrival" }));
      return told;
    });
  }

  /** The guest's line for an event someone other than the concierge caused, from the record as it is now. */
  async sayFor(e: C.DomainEvent): Promise<Say | null> {
    if (!("ticketId" in e) || !e.ticketId) return null;
    const em = this.em.fork();
    const a = await this.row(em, e.ticketId);
    if (!a) return null;
    const x = await this.ctx(em, e.ticketId);
    if (!x.guest || a.nobodyStays) return null;
    const who = a.person ? visitorName(a.person) : null;
    switch (e.type) {
      case "appointment.offered":
        return a.options?.length ? offerSay({ lines: x.settings.guestLines, role: x.role, who, options: a.options.map((o) => visitWhen(new Date(o.start), new Date(o.end), x.timeZone)) }) : null;
      case "appointment.booked":
        if (x.settings.entry === "ask" && !a.entry) return entryAskSay(x.role);
        return a.start && a.end ? bookedSay({ lines: x.settings.guestLines, when: visitWhen(a.start, a.end, x.timeZone), who, role: x.role, entry: a.entry ?? null }) : null;
      case "appointment.reminded": {
        const hm = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: x.timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
        return a.start && a.end ? reminderSay({ lines: x.settings.guestLines, who, role: x.role, from: hm(a.start), to: hm(a.end) }) : null;
      }
      case "appointment.missed":
        return e.entered ? enteredSay(who) : null;
      default:
        return null;
    }
  }

  /** The case's guest conversation, while the guest stays in the job's apartment. */
  async conversationOf(ticketId: string): Promise<string | null> {
    const t = await this.em.fork().findOne(TicketSchema, ticketId, { populate: ["case.conversation", "case.reservation.unit"] });
    return t?.case?.reservation && guestIsIn(t, t.case.reservation.unit as never) ? t.case.conversation.id : null;
  }

  /** The visits of these jobs for the group's job cards: when, how they get in, the colleague's note. */
  async jobVisits(ticketIds: string[], em: EntityManager = this.em.fork()): Promise<Map<string, C.JobVisit>> {
    const out = new Map<string, C.JobVisit>();
    const rows = ticketIds.length ? await em.find(AppointmentSchema, { ticket: { $in: ticketIds }, status: { $in: ["booked", "missed"] }, start: { $ne: null } }) : [];
    for (const a of rows) {
      const x = await this.ctx(em, a.ticket.id);
      const guest = x.guest && !a.nobodyStays ? x.guest.guest.fullName.split(" ")[0]! : null;
      out.set(x.t.id, {
        start: a.start!.toISOString(),
        end: a.end!.toISOString(),
        when: visitWhen(a.start!, a.end!, x.timeZone),
        entry: !guest ? "Nobody is in · use the key" : a.entry === "key" ? `${guest} lets you in · key allowed if out` : a.entry === "guest_in" ? `${guest} lets you in · not without them` : `${guest} lets you in · asked about the key`,
        key: a.entry === "key" || !guest ? `From the key box at ${addressOf(x.unit)}` : null,
        status: a.status === "missed" ? "missed" : "booked",
        note: a.note,
      });
    }
    return out;
  }
}
