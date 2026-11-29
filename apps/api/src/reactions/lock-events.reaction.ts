import { LockMode } from "@mikro-orm/core";
import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable, Logger } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import { FIXIE_MEMBER, OPEN_TICKET_STATUSES, type Actor, type DomainEvent, type TicketScope } from "@stayfix/contracts";
import { LOCK_EVENTS, type LockJob } from "@stayfix/playbook";
import { CasesService } from "../domain/cases.service.js";
import { ConversationsService } from "../domain/conversations.service.js";
import { DOMAIN_EVENT, EventBus, makeEvent } from "../domain/event-bus.js";
import { fixieRulesOfStay, fixieRulesOfUnit, guestUnitOf, UNIT_PLACE, unitTimeZone } from "../domain/places.js";
import { doorCodeWindowOpen, OFF_STATES } from "../domain/stays.js";
import { clockTime } from "../domain/time.js";
import { TicketsService } from "../domain/tickets.service.js";
import { CaseSchema, ConversationSchema, EventSchema, ReservationSchema, SmartLockSchema, TicketSchema, UnitSchema } from "../entities/index.js";
import { DISPATCHER } from "./dispatcher.reaction.js";

const concierge: Actor = { type: "agent", agentId: "concierge" };
const CLOSED = ["resolved", "closed"] as const;

type LockEvent = Extract<DomainEvent, { type: "lock.unlocked" | "lock.code_failed" | "lock.battery_low" | "lock.status_changed" }>;

/**
 * What the platform does when a lock reports something, as `LOCK_EVENTS` in the playbook says:
 * - a stay's code opens a door for the first time: the stay is checked in, its open locked-out case is
 *   resolved, the guest reads StayFix's check-in notice, then Fixie welcomes them, once;
 * - codes fail `failedCodes.count` times within its window on an apartment's door: Fixie asks the
 *   guest if they need help, on the locked-out playbook's case (a colleague answering gets a team note instead);
 * - a battery at or below `batteryLowAt`, or a lock going offline: a job for the apartment's team, one open
 *   at a time per lock, due before the next arrival; offline also warns the team in the room of the stay that needs that lock.
 * Each decision is re-read under a row lock. Writes no lock event, so it cannot trigger itself.
 */
@Injectable()
export class LockEventsReaction {
  private readonly log = new Logger(LockEventsReaction.name);

  constructor(
    private readonly em: EntityManager,
    private readonly bus: EventBus,
    private readonly conversations: ConversationsService,
    private readonly cases: CasesService,
    private readonly tickets: TicketsService,
  ) {}

  @OnEvent(DOMAIN_EVENT, { async: true, promisify: true })
  async handle(e: DomainEvent): Promise<void> {
    try {
      if (e.type === "lock.unlocked" && e.reservationId && e.method === "code") await this.checkIn(e.reservationId, e.lockId);
      else if (e.type === "reservation.checked_in") {
        await this.settleAccessCases(e.reservationId);
        await this.welcome(e.reservationId);
      }
      else if (e.type === "lock.code_failed" && e.reservationId && e.unitId) await this.failedCodes(e, e.reservationId);
      else if (e.type === "lock.battery_low" && e.batteryLevel <= LOCK_EVENTS.batteryLowAt) await this.openJob(e, LOCK_EVENTS.batteryJob);
      else if (e.type === "lock.status_changed" && e.to === "offline") {
        await this.openJob(e, LOCK_EVENTS.offlineJob);
        await this.warnOffline(e);
      }
    } catch (err) {
      this.log.warn(`lock event ${e.type} not handled: ${(err as Error).message}`);
    }
  }

  /** The stay's first unlock with its own code: checked in, once. */
  private async checkIn(reservationId: string, lockId: string): Promise<void> {
    await this.bus.run(async ({ em, emit }) => {
      const r = await em.findOne(ReservationSchema, reservationId, { lockMode: LockMode.PESSIMISTIC_WRITE, fields: ["id", "unit"] });
      if (!r || (await em.count(EventSchema, { type: "reservation.checked_in", payload: { reservationId } } as never)) > 0) return;
      emit(makeEvent("reservation.checked_in", { type: "system" }, { reservationId, unitId: r.unit.id, lockId }));
    });
  }

  /** The guest got in: their open locked-out case is over. */
  private async settleAccessCases(reservationId: string): Promise<void> {
    const em = this.em.fork();
    const conv = await em.findOne(ConversationSchema, { reservation: reservationId }, { orderBy: { createdAt: "desc" } });
    if (!conv) return;
    const open = await em.find(CaseSchema, { conversation: conv.id, playbookId: { $in: [...LOCK_EVENTS.resolvedByCheckIn] }, status: { $nin: [...CLOSED] } }, { fields: ["id"] });
    for (const c of open) await this.cases.setStatus(c.id, "resolved", concierge);
  }

  private async welcome(reservationId: string): Promise<void> {
    const em = this.em.fork();
    const r = await em.findOne(ReservationSchema, reservationId, { populate: UNIT_PLACE });
    const conv = r ? await em.findOne(ConversationSchema, { reservation: r.id }, { orderBy: { createdAt: "desc" } }) : null;
    if (!r || !conv) return;
    const unit = guestUnitOf(r.unit, { wifi: null, door: null });
    const text = LOCK_EVENTS.welcome({ firstName: r.guest.firstName, wifiName: unit.wifi.ssid || null, checkOutTime: r.checkOutTime || (unit.checkOutTime ?? null) });
    const at = clockTime(new Date(), unitTimeZone(r.unit));
    await this.conversations.post(conv.id, { role: "system", text: LOCK_EVENTS.checkedInLine, audience: "everyone", ruleLine: true }, concierge);
    await this.conversations.post(conv.id, { role: "agent", text: LOCK_EVENTS.checkedInNote(r.guest.firstName, at), audience: "team", author: FIXIE_MEMBER }, concierge);
    if (conv.mode !== "agent" || !fixieRulesOfUnit(r.unit).permissions.message_first.on) return;
    await this.conversations.post(conv.id, { role: "agent", text, audience: "everyone", ruleLine: true, filledValues: [r.guest.firstName, ...(unit.wifi.ssid ? [unit.wifi.ssid] : [])] }, concierge);
  }

  /** Enough failed codes in the window on the apartment's door: one ask, on the locked-out playbook's case. */
  private async failedCodes(e: Extract<LockEvent, { type: "lock.code_failed" }>, reservationId: string): Promise<void> {
    const rule = LOCK_EVENTS.failedCodes;
    const since = new Date(new Date(e.at).getTime() - rule.withinMinutes * 60_000);
    await this.bus.run(async (uow) => {
      const { em } = uow;
      const conv = await em.findOne(ConversationSchema, { reservation: reservationId }, { orderBy: { createdAt: "desc" }, lockMode: LockMode.PESSIMISTIC_WRITE });
      if (!conv) return;
      if ((await em.count(EventSchema, { type: "lock.code_failed", at: { $gte: since }, payload: { lockId: e.lockId, reservationId } } as never)) < rule.count) return;
      if ((await em.count(CaseSchema, { conversation: conv.id, playbookId: rule.playbookId, status: { $nin: [...CLOSED] } })) > 0) return;
      const r = await em.findOneOrFail(ReservationSchema, reservationId, { fields: ["guest"] });
      const first = r.guest.firstName;
      await this.cases.open({ conversationId: conv.id, playbookId: rule.playbookId, summary: rule.summary }, concierge, uow);
      // Fixie writes first only where the apartment lets it; else the team reads it, as when a colleague answers.
      const writesFirst = (await fixieRulesOfStay(em, reservationId)).permissions.message_first.on;
      if (conv.mode !== "agent" || !writesFirst) {
        await this.conversations.post(conv.id, { role: "agent", text: `${first}'s code failed ${rule.count} times in ${rule.withinMinutes} minutes at the door.`, audience: "team", author: FIXIE_MEMBER }, concierge, uow);
        return;
      }
      await this.conversations.post(conv.id, { role: "agent", text: rule.ask(first), audience: "everyone", ruleLine: true, filledValues: [first] }, concierge, uow);
    });
  }

  /** One open job per lock and kind, for the apartment (or the building's apartments), due before the next arrival. */
  private async openJob(e: LockEvent, job: LockJob): Promise<void> {
    await this.bus.run(async (uow) => {
      const { em } = uow;
      const lock = await em.findOne(SmartLockSchema, e.lockId, { lockMode: LockMode.PESSIMISTIC_WRITE });
      if (!lock) return;
      const title = `${job.title}: ${lock.name}`;
      if ((await em.count(TicketSchema, { playbookStep: job.step, title, status: { $in: [...OPEN_TICKET_STATUSES] } })) > 0) return;
      const unitIds = e.unitId ? [e.unitId] : (await em.find(UnitSchema, { building: e.buildingId }, { fields: ["id"] })).map((u) => u.id);
      const scope: TicketScope = e.unitId ? { kind: "unit", unitId: e.unitId } : { kind: "building", buildingId: e.buildingId, unitIds };
      const now = new Date();
      const next = await em.findOne(ReservationSchema, { unit: { $in: unitIds }, lifecycleState: { $nin: OFF_STATES }, checkInAt: { $gt: now } }, { orderBy: { checkInAt: "asc" }, fields: ["checkInAt"] });
      const bySla = now.getTime() + job.slaMinutes * 60_000;
      const beforeArrival = next ? next.checkInAt.getTime() - job.dueBeforeNextArrivalMinutes * 60_000 : Infinity;
      const dueAt = new Date(Math.max(now.getTime(), Math.min(bySla, beforeArrival)));
      await this.tickets.create({ caseId: null, title, description: job.description, team: job.team, scope, priority: job.priority, slaMinutes: job.slaMinutes, playbookStep: job.step, guestFacing: false }, DISPATCHER, uow, { dueAt });
    });
  }

  /** The rooms of the stays whose code needs the offline lock now: the team reads a warning there. */
  private async warnOffline(e: Extract<LockEvent, { type: "lock.status_changed" }>): Promise<void> {
    const em = this.em.fork();
    const lock = await em.findOne(SmartLockSchema, e.lockId, { fields: ["name"] });
    const where = e.unitId ? { unit: e.unitId } : { unit: { building: e.buildingId } };
    const now = new Date();
    const stays = await em.find(ReservationSchema, { ...where, lifecycleState: { $nin: OFF_STATES }, checkOutAt: { $gt: now } }, { populate: UNIT_PLACE });
    for (const r of stays.filter((x) => doorCodeWindowOpen(x, now, unitTimeZone(x.unit)))) {
      const conv = await em.findOne(ConversationSchema, { reservation: r.id }, { orderBy: { createdAt: "desc" } });
      if (conv) await this.conversations.post(conv.id, { role: "agent", text: LOCK_EVENTS.offlineNote(lock?.name ?? "The lock"), audience: "team", author: FIXIE_MEMBER }, concierge);
    }
  }
}
