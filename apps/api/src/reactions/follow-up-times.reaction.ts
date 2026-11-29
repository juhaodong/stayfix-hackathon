import { OFF_STATES } from "../domain/stays.js";
import { EntityManager, LockMode } from "@mikro-orm/postgresql";
import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { OPEN_TICKET_STATUSES, type DomainEvent } from "@stayfix/contracts";
import { dueBeforeArrival, getPlaybook } from "@stayfix/playbook";
import { DOMAIN_EVENT, EventBus, type Uow } from "../domain/event-bus.js";
import { clockTime, timeZoneOf } from "../domain/time.js";
import { TicketsService, waitedForOf } from "../domain/tickets.service.js";
import { CaseSchema, EventSchema, ReservationSchema, TicketSchema } from "../entities/index.js";
import { DISPATCHER } from "./dispatcher.reaction.js";

/** A check after the repair is due no sooner than this after the repair's time. */
const AFTER_REPAIR_MS = 30 * 60_000;

/** The events after which a check's due time may have to follow the repair. */
const TRIGGERS = new Set<DomainEvent["type"]>(["ticket.created", "ticket.eta_set", "ticket.assigned", "decision.decided", "ticket.status_changed"]);

/**
 * When the check before the next arrival is due, given the repair's time, pure:
 * - `ruleDue`: what the playbook's rule alone gives (its buffer before the arrival, or its SLA);
 * - without a repair time, that;
 * - with one, the check moves only when that would be earlier than the repair's time plus half an
 *   hour: to that time, but never past the arrival minus the buffer;
 * - a time a person set (`personDue`) is never moved later, unless it falls before the repair.
 * `repairEta` is the repair's time: the time it is expected while open, the time it was finished once
 * done (a finished repair keeps its floor: the check is never due before it ended plus the half hour).
 */
export function checkDue(input: { ruleDue: Date | null; repairEta: Date | null; arrival: Date; bufferMinutes: number; personDue?: Date | null }): Date | null {
  const { ruleDue, repairEta, arrival, bufferMinutes, personDue } = input;
  const base = personDue ?? ruleDue;
  if (!repairEta || !base) return base;
  const afterRepair = repairEta.getTime() + AFTER_REPAIR_MS;
  if (base.getTime() >= afterRepair) return base;
  const latest = arrival.getTime() - bufferMinutes * 60_000;
  return new Date(Math.max(base.getTime(), Math.min(afterRepair, latest)));
}

/**
 * The dispatcher's rule for follow-up checks: the playbook's check before the next arrival
 * (a template with `dueBeforeNextArrivalMinutes`) follows the time of the job the guest waits or
 * waited for (`waitedForOf`; after a move the playbook's guest-facing job): when that job gets,
 * changes or loses its time, and when the check is created after the job already has one. Through
 * TicketsService.setDue as the dispatcher, so the board, the apartment page, the SLA sweep and
 * the papers read one time, in one transaction under the case's lock. No other job's due time is
 * touched. Writes only `ticket.due_set`, which is no trigger: it cannot loop.
 */
@Injectable()
export class FollowUpTimesReaction {
  private readonly log = new Logger(FollowUpTimesReaction.name);

  constructor(
    private readonly bus: EventBus,
    private readonly tickets: TicketsService,
  ) {}

  @OnEvent(DOMAIN_EVENT, { async: true, promisify: true })
  async handle(e: DomainEvent): Promise<void> {
    if (!TRIGGERS.has(e.type) || !("caseId" in e) || !e.caseId) return;
    try {
      await this.retime(e.caseId);
    } catch (err) {
      this.log.warn(`follow-up times for case ${e.caseId}: ${(err as Error).message}`);
    }
  }

  retime(caseId: string, now = new Date()): Promise<number> {
    return this.bus.run((uow) => this.retimeIn(uow, caseId, now));
  }

  private async retimeIn(uow: Uow, caseId: string, now: Date): Promise<number> {
    const { em } = uow;
    const c = await em.findOne(CaseSchema, caseId, { populate: ["unit"], lockMode: LockMode.PESSIMISTIC_WRITE });
    const playbook = c ? getPlaybook(c.playbookId) : undefined;
    if (!c || !playbook) return 0;
    const own = await em.find(TicketSchema, { case: caseId }, { orderBy: { createdAt: "asc" } });
    const templateOf = (t: { playbookStep?: string | null }) => playbook.tickets.find((x) => x.id === t.playbookStep);
    // The job the guest waits or waited for (after a move it is released: the playbook's guest-facing job).
    const repair = waitedForOf(own) ?? own.find((t) => t.status !== "cancelled" && templateOf(t)?.guestFacing) ?? null;
    const checks = own.filter((t) => t !== repair && OPEN_TICKET_STATUSES.includes(t.status) && templateOf(t)?.dueBeforeNextArrivalMinutes !== undefined);
    if (!repair || !checks.length) return 0;
    const arrival = await em.findOne(
      ReservationSchema,
      { unit: c.unit.id, lifecycleState: { $nin: OFF_STATES }, checkInAt: { $gt: now }, ...(c.reservation ? { id: { $ne: c.reservation.id } } : {}) },
      { orderBy: { checkInAt: "asc" } },
    );
    if (!arrival) return 0;
    // The repair's time: expected while open; once done, when it was finished (it keeps its floor).
    const doneAt = repair.status === "done" ? await this.doneAt(em, repair.id, repair.updatedAt) : null;
    const eta = OPEN_TICKET_STATUSES.includes(repair.status) ? (repair.eta ?? null) : doneAt;
    const tz = timeZoneOf(c.unit.city);
    let moved = 0;
    for (const t of checks) {
      const tpl = templateOf(t)!;
      // A time a person set on the check is never moved later: the last event that set its due time
      // was a person's (raised to Urgent, reopened, or a due time given). Lowering a priority sets none.
      const byPerson = await this.personSetDue(em, t.id);
      const dueAt = checkDue({
        ruleDue: dueBeforeArrival(tpl, t.createdAt, arrival.checkInAt) ?? t.dueAt ?? null,
        repairEta: eta,
        arrival: arrival.checkInAt,
        bufferMinutes: tpl.dueBeforeNextArrivalMinutes!,
        personDue: byPerson ? (t.dueAt ?? null) : null,
      });
      if (!dueAt || (t.dueAt && Math.abs(t.dueAt.getTime() - dueAt.getTime()) < 60_000)) continue;
      // Said as it is: a due time that could not follow the repair (capped before the arrival) never
      // says "after" it.
      const follows = !!eta && dueAt.getTime() >= eta.getTime() + AFTER_REPAIR_MS;
      const reason = !eta
        ? `“${repair.title}” has no time now: due as before the next guests arrive.`
        : follows
          ? `After “${repair.title}” (${doneAt ? "done" : "expected"} ${clockTime(eta, tz)}), before the next guests arrive.`
          : `Before the next guests arrive (${clockTime(arrival.checkInAt, tz)}). “${repair.title}” is ${doneAt ? "done" : "expected"} at ${clockTime(eta, tz)}, after this check.`;
      await this.tickets.setDue(t.id, { dueAt, reason }, DISPATCHER, uow);
      moved++;
    }
    return moved;
  }

  /** When the job was last marked done (its last status change to done). */
  private async doneAt(em: EntityManager, ticketId: string, fallback: Date): Promise<Date> {
    const changes = await em.find(EventSchema, { ticketId, type: "ticket.status_changed" }, { orderBy: { at: "desc" } });
    return changes.find((x) => x.payload.type === "ticket.status_changed" && x.payload.to === "done")?.at ?? fallback;
  }

  /** The last event that set the job's due time was a person's. */
  private async personSetDue(em: EntityManager, ticketId: string): Promise<boolean> {
    const events = await em.find(EventSchema, { ticketId, type: { $in: ["ticket.priority_changed", "ticket.due_set", "ticket.status_changed"] } }, { orderBy: { at: "desc" } });
    const setter = events.find((e) => {
      const p = e.payload;
      if (p.type === "ticket.due_set") return true;
      if (p.type === "ticket.priority_changed") return p.to === "p1";
      return p.type === "ticket.status_changed" && (p.from === "done" || p.from === "cancelled") && p.to === "todo";
    });
    return !!setter && (setter.actor.type === "staff");
  }
}
