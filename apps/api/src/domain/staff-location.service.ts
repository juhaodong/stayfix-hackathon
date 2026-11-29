import { EntityManager } from "@mikro-orm/postgresql";
import { BadRequestException, Injectable, NotFoundException, Optional, UnprocessableEntityException } from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import type * as C from "@stayfix/contracts";
import { ON_THE_WAY_AFTER_MS, ON_THE_WAY_MAX_MS, type DomainEvent } from "@stayfix/contracts";
import { CaseSchema, StaffLocationSchema, PersonSchema, TicketSchema, type Person, type Team, type Ticket } from "../entities/index.js";
import { loadTeams, staffName, withinHours } from "./people.js";
import { doneInChat } from "./routing.js";
import { DOMAIN_EVENT } from "./event-bus.js";
import { byIdOrKey, waitedFor } from "./tickets.service.js";

export { staffName } from "./people.js";

/**
 * In-process signal, never a domain event and never stored: a colleague's position was kept or dropped,
 * or their sharing changed. Guest streams read again who is on the way to them.
 */
export const STAFF_POSITION = "staff.position";
export type StaffPositionSignal = { staffId: string };

type OnTheWayMark = { onTheWayTo?: string | null; onTheWayUntil?: Date | null };

const afterEta = (eta: Date | null | undefined) => (eta ? eta.getTime() + ON_THE_WAY_AFTER_MS : Infinity);

/** When an "On my way" tapped at `at` runs out: an hour after the time they gave then, three hours after the tap at most. */
export const onTheWayDeadline = (at: Date, eta: Date | null | undefined) => new Date(Math.min(at.getTime() + ON_THE_WAY_MAX_MS, afterEta(eta)));

/** The deadline fixed at the tap, brought forward when the time on the job is moved earlier; a later time never extends it. */
export const onTheWayEnds = (mark: OnTheWayMark & { onTheWayUntil: Date }, job: Pick<Ticket, "eta">) => new Date(Math.min(mark.onTheWayUntil.getTime(), afterEta(job.eta)));

/**
 * Their "On my way" still holds for this job: it is the job they tapped it for, still theirs, accepted and
 * not started, a guest waits for it (turning that off ends it for good), someone comes to the apartment
 * (not work done in the chat), and the time has not run out.
 */
export function stillOnTheWay(job: Pick<Ticket, "id" | "status" | "eta" | "team" | "assignee" | "guestFacing">, staffId: string, mark: OnTheWayMark | null, now: Date): boolean {
  if (!mark?.onTheWayTo || !mark.onTheWayUntil || mark.onTheWayTo !== job.id) return false;
  if (job.assignee?.id !== staffId || job.status !== "acknowledged" || !job.guestFacing || doneInChat(job)) return false;
  return now.getTime() <= onTheWayEnds({ ...mark, onTheWayUntil: mark.onTheWayUntil }, job).getTime();
}

/** The job and case this person is on the way to, when it is the job that case's guest waits for; null otherwise. */
export async function onTheWayOf(em: EntityManager, staffId: string, now = new Date()): Promise<{ ticketId: string; caseId: string } | null> {
  const mark = await em.findOne(StaffLocationSchema, { person: staffId });
  if (!mark?.onTheWayTo) return null;
  const job = await em.findOne(TicketSchema, mark.onTheWayTo);
  if (!job?.case || !job.guestFacing || !stillOnTheWay(job, staffId, mark, now)) return null;
  return (await waitedFor(em, job.case.id))?.id === job.id ? { ticketId: job.id, caseId: job.case.id } : null;
}

/**
 * Ends the mark as it was read, and only that one: a tap for another job written since then stays.
 * Returns whether it ended.
 */
async function clearMark(em: EntityManager, mark: { person: { id: string }; onTheWayTo?: string | null; onTheWayUntil?: Date | null }): Promise<boolean> {
  const n = await em.nativeUpdate(StaffLocationSchema, { person: mark.person.id, onTheWayTo: mark.onTheWayTo ?? null, onTheWayUntil: mark.onTheWayUntil ?? null }, { onTheWayTo: null, onTheWayUntil: null });
  return n > 0;
}

/** Jobs a technician is on or heading to. */
export const WORKING: C.TicketStatus[] = ["acknowledged", "in_progress"];

/** The ticket is this colleague's (by id, never by name). */
export const assignedTo = (t: Pick<Ticket, "assignee">, staffId: string | null) => !!staffId && t.assignee?.id === staffId;

/**
 * On duty, the one rule: inside one of their shifts (`person.shifts`), the person on duty of one
 * of their teams, or a job accepted or in progress. A position is kept and shown only then.
 */
export function onDutyOf(teams: Pick<Team, "onDutyId" | "people">[], working: Pick<Ticket, "assignee">[], staffId: string, staff?: Pick<Person, "shifts"> | null, now = new Date()): boolean {
  if (withinHours(staff?.shifts, now)) return true;
  if (teams.some((t) => t.onDutyId === staffId)) return true;
  return working.some((t) => assignedTo(t, staffId));
}

/**
 * A technician's location for the Board's map. Sharing is their own choice
 * (`person.share_location`, off until they turn it on); a position is kept only while they share and
 * are on duty, only the latest one. Off duty or not sharing, it is dropped: on the next report, and by
 * the sweeper about once a minute. The console reports only while it says sharing and on duty. No
 * domain event: the event log is kept forever.
 */
@Injectable()
export class StaffLocationService {
  constructor(
    private readonly em: EntityManager,
    @Optional() private readonly emitter?: EventEmitter2,
  ) {
    this.emitter?.on(DOMAIN_EVENT, (e: DomainEvent) => {
      if ("ticketId" in e && e.ticketId) void this.endOnTheWayUnlessHeld(e.ticketId, new Date(), e.type === "ticket.visit_ended").catch(() => undefined);
      if (e.type === "case.status_changed" && (e.to === "resolved" || e.to === "closed")) void this.endOnTheWayForCase(e.caseId).catch(() => undefined);
    });
  }

  private moved(staffId: string) {
    this.emitter?.emit(STAFF_POSITION, { staffId } satisfies StaffPositionSignal);
  }

  async mine(staffId: string, now = new Date()): Promise<C.MyLocation> {
    const em = this.em.fork();
    const staff = await em.findOne(PersonSchema, { id: staffId });
    if (!staff) return { sharing: false, onDuty: false, at: null };
    const onDuty = await this.onDuty(em, staff, now);
    const row = await em.findOne(StaffLocationSchema, { person: staffId });
    if (row && (!staff.shareLocation || !onDuty)) {
      // Only the row as it was read: a position or a tap written since then stays.
      const n = await em.nativeDelete(StaffLocationSchema, { person: staffId, at: row.at ?? null, onTheWayTo: row.onTheWayTo ?? null, onTheWayUntil: row.onTheWayUntil ?? null });
      if (n > 0) this.moved(staffId);
      return { sharing: staff.shareLocation, onDuty, at: null, onTheWay: false, onTheWayTo: null };
    }
    const to = staff.shareLocation && onDuty ? ((await onTheWayOf(em, staffId, now))?.ticketId ?? null) : null;
    return { sharing: staff.shareLocation, onDuty, at: row?.at ? row.at.toISOString() : null, onTheWay: !!to, onTheWayTo: to };
  }

  async setSharing(staffId: string, body: C.SetLocationSharing): Promise<C.MyLocation> {
    const em = this.em.fork();
    const staff = await em.findOne(PersonSchema, { id: staffId });
    if (!staff) throw new NotFoundException(`No colleague ${staffId}`);
    staff.shareLocation = body.on;
    if (!body.on) await em.nativeDelete(StaffLocationSchema, { person: staffId });
    await em.flush();
    this.moved(staffId);
    return this.mine(staffId);
  }

  /** The phone says where it is. Refused while sharing is off; off duty it is not kept (and the answer says so). */
  async report(staffId: string, body: C.ReportLocation, now = new Date()): Promise<C.MyLocation> {
    const em = this.em.fork();
    const staff = await em.findOne(PersonSchema, { id: staffId });
    if (!staff?.shareLocation) throw new BadRequestException("Location sharing is off. Turn it on first.");
    if (await this.onDuty(em, staff, now)) await em.upsert(StaffLocationSchema, { person: staffId, lat: body.lat, lng: body.lng, accuracy: body.accuracy ?? null, at: now });
    else await em.nativeDelete(StaffLocationSchema, { person: staffId });
    this.moved(staffId);
    return this.mine(staffId, now);
  }

  /**
   * A demo trip's next position, in one statement: written only while the row is still on the way to
   * `jobId` at `from`, the trip's last position. False when the person reported or tapped since (they took over).
   */
  async moveOnTrip(staffId: string, jobId: string, from: { lat: number; lng: number }, to: { lat: number; lng: number }, now = new Date()): Promise<boolean> {
    const n = await this.em.fork().nativeUpdate(StaffLocationSchema, { person: staffId, onTheWayTo: jobId, lat: from.lat, lng: from.lng }, { lat: to.lat, lng: to.lng, at: now });
    if (n > 0) this.moved(staffId);
    return n > 0;
  }

  /**
   * "On my way" for one of their own accepted jobs: from now its guest sees where they are, until they start
   * the work, the job leaves them or is cancelled, or the time runs out. Only while they share their location.
   */
  async startOnTheWay(staffId: string, idOrKey: string, now = new Date()): Promise<C.MyLocation> {
    const em = this.em.fork();
    const staff = await em.findOne(PersonSchema, { id: staffId });
    if (!staff?.shareLocation) throw new UnprocessableEntityException("Location sharing is off. Turn it on first.");
    const job = await em.findOne(TicketSchema, byIdOrKey(idOrKey));
    if (!job) throw new NotFoundException(`No job ${idOrKey}`);
    if (job.assignee?.id !== staffId) throw new UnprocessableEntityException(`${job.key} is not yours.`);
    if (job.status !== "acknowledged") throw new UnprocessableEntityException(`Accept ${job.key} first.`);
    if (doneInChat(job)) throw new UnprocessableEntityException(`${job.key} is done in the chat: nobody goes there.`);
    await em.upsert(StaffLocationSchema, { person: staffId, onTheWayTo: job.id, onTheWayUntil: onTheWayDeadline(now, job.eta) });
    this.moved(staffId);
    return this.mine(staffId, now);
  }

  /**
   * A job changed: anyone on the way to it whose "On my way" no longer holds stops being shown to its guest.
   * A visit that ended ends it too: coming back needs a new tap.
   */
  async endOnTheWayUnlessHeld(ticketId: string, now = new Date(), visitEnded = false): Promise<void> {
    const em = this.em.fork();
    const marks = await em.find(StaffLocationSchema, { onTheWayTo: ticketId });
    if (!marks.length) return;
    const job = await em.findOne(TicketSchema, ticketId);
    for (const m of marks) if ((visitEnded || !(job && stillOnTheWay(job, m.person.id, m, now))) && (await clearMark(em, m))) this.moved(m.person.id);
  }

  /** A case that is resolved or closed ends every "On my way" to its jobs: reopening it needs a new tap. */
  async endOnTheWayForCase(caseId: string): Promise<void> {
    const em = this.em.fork();
    const kase = await em.findOne(CaseSchema, caseId, { fields: ["status"] });
    if (kase?.status !== "resolved" && kase?.status !== "closed") return;
    const jobs = await em.find(TicketSchema, { case: caseId }, { fields: ["id"] });
    if (!jobs.length) return;
    const marks = await em.find(StaffLocationSchema, { onTheWayTo: { $in: jobs.map((j) => j.id) } });
    for (const m of marks) if (await clearMark(em, m)) this.moved(m.person.id);
  }

  /** About once a minute: the positions of people no longer sharing or no longer on duty are dropped (returns how many), and an "On my way" whose time ran out ends, so a later time on the job never starts it again. */
  async dropOffDuty(now = new Date()): Promise<number> {
    const em = this.em.fork();
    const rows = await em.find(StaffLocationSchema, {}, { populate: ["person"] });
    if (!rows.length) return 0;
    const [teams, working] = await Promise.all([loadTeams(em), em.find(TicketSchema, { status: { $in: WORKING } }, { fields: ["assignee"] })]);
    const gone = rows.filter((r) => !r.person.shareLocation || !onDutyOf(teams, working, r.person.id, r.person, now));
    const marked = rows.filter((r) => !gone.includes(r) && r.onTheWayTo);
    const jobs = marked.length ? await em.find(TicketSchema, { id: { $in: marked.map((r) => r.onTheWayTo!) } }) : [];
    const ended = marked.filter((r) => {
      const job = jobs.find((j) => j.id === r.onTheWayTo);
      return !job || !stillOnTheWay(job, r.person.id, r, now);
    });
    for (const r of gone) {
      // Only the row as it was read: a tap or a position written since then stays.
      const n = await em.nativeDelete(StaffLocationSchema, { person: r.person.id, at: r.at ?? null, onTheWayTo: r.onTheWayTo ?? null, onTheWayUntil: r.onTheWayUntil ?? null });
      if (n > 0) this.moved(r.person.id);
    }
    for (const r of ended) if (await clearMark(em, r)) this.moved(r.person.id);
    return gone.length;
  }

  private async onDuty(em: EntityManager, staff: Person, now = new Date()): Promise<boolean> {
    const [teams, working] = await Promise.all([loadTeams(em), em.find(TicketSchema, { status: { $in: WORKING } }, { fields: ["assignee"] })]);
    return onDutyOf(teams, working, staff.id, staff, now);
  }
}
