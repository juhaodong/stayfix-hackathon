import { LockMode } from "@mikro-orm/core";
import { EntityManager } from "@mikro-orm/postgresql";
import { randomUUID } from "node:crypto";
import { Injectable, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import type * as C from "@stayfix/contracts";
import { ConversationSchema, EventSchema, LockAccessCodeSchema, ReservationSchema, SmartLockSchema, UnitSchema, type SmartLock, type Unit } from "../entities/index.js";
import { EventBus, makeEvent } from "./event-bus.js";
import { fixieRulesOfUnit, guestUnitOf, lockIdsOf, PLACE_POPULATE, UNIT_PLACE, unitTimeZone } from "./places.js";
import { doorCodeWindowOpen, OFF_STATES } from "./stays.js";

export const LOCK_EVENT_TYPES = ["lock.unlocked", "lock.locked", "door.opened", "door.closed", "lock.code_failed", "lock.battery_low", "lock.status_changed"] as const satisfies C.DomainEventType[];

const DEVICE: C.Actor = { type: "system" };

/** Where a lock is: the apartment whose own door it is (null for a building's gate or door), and its building. */
export type LockPlace = { unitId: string | null; buildingId: string };

const ownLock = (u: Unit, lockId: string) => (u.accessInfo.checkInSteps ?? []).some((s) => s.lock.smartLockResourceId === lockId);

export async function lockPlaceOf(em: EntityManager, lockId: string): Promise<LockPlace | null> {
  const units = await em.find(UnitSchema, {}, { populate: PLACE_POPULATE });
  const own = units.find((u) => ownLock(u, lockId));
  if (own) return { unitId: own.id, buildingId: own.building.id };
  const shared = units.find((u) => lockIdsOf(u).includes(lockId));
  return shared ? { unitId: null, buildingId: shared.building.id } : null;
}

/**
 * The lock vendors' events, stored as domain events: one per vendor event id (a repeat is a
 * no-op), with the lock's state kept up to date. Decided under the lock's row lock, so the same
 * vendor event sent twice at once is stored once. Codes never pass through here: an unlock carries
 * the id of the stay's code, read only to find the stay.
 */
@Injectable()
export class DevicesService {
  constructor(
    private readonly em: EntityManager,
    private readonly bus: EventBus,
  ) {}

  async ingest(input: C.LockVendorEvent): Promise<{ stored: boolean; eventId: string | null }> {
    return this.bus.run(async ({ em, emit }) => {
      const lock = await em.findOne(SmartLockSchema, { provider: input.provider, externalId: input.deviceId }, { lockMode: LockMode.PESSIMISTIC_WRITE });
      if (!lock) throw new NotFoundException(`No lock ${input.deviceId} from ${input.provider}`);
      if ((await em.count(EventSchema, { type: { $in: [...LOCK_EVENT_TYPES] }, payload: { vendorEventId: input.id } } as never)) > 0) return { stored: false, eventId: null };
      const place = await lockPlaceOf(em, lock.id);
      if (!place) throw new NotFoundException(`Lock ${input.deviceId} is on no apartment's way in`);
      const at = { lockId: lock.id, vendorEventId: input.id, ...place };
      const now = new Date();
      lock.lastSeenAt = now;
      let e: C.DomainEvent;
      switch (input.type) {
        case "lock.unlocked": {
          const code = input.accessCodeId ? await em.findOne(LockAccessCodeSchema, { id: input.accessCodeId, lock: lock.id }, { fields: ["reservationId"] }) : null;
          lock.lockState = "unlocked";
          e = makeEvent("lock.unlocked", DEVICE, { ...at, reservationId: code?.reservationId ?? null, method: input.method });
          break;
        }
        case "lock.locked":
          lock.lockState = "locked";
          e = makeEvent("lock.locked", DEVICE, { ...at, reservationId: place.unitId ? await this.stayWithCode(em, place.unitId, now) : null });
          break;
        case "door.opened":
        case "door.closed":
          lock.doorState = input.type === "door.opened" ? "open" : "closed";
          e = makeEvent(input.type, DEVICE, { ...at, reservationId: place.unitId ? await this.stayWithCode(em, place.unitId, now) : null });
          break;
        case "lock.code_failed":
          e = makeEvent("lock.code_failed", DEVICE, { ...at, reservationId: place.unitId ? await this.stayWithCode(em, place.unitId, now) : null });
          break;
        case "lock.battery_low":
          lock.batteryLevel = input.batteryLevel ?? lock.batteryLevel ?? 0;
          e = makeEvent("lock.battery_low", DEVICE, { ...at, batteryLevel: lock.batteryLevel });
          break;
        case "lock.offline":
        case "lock.online": {
          const to = input.type === "lock.offline" ? "offline" : "online";
          if (lock.status === to) return { stored: false, eventId: null };
          lock.status = to;
          e = makeEvent("lock.status_changed", DEVICE, { ...at, to });
          break;
        }
      }
      emit(e);
      await em.flush();
      return { stored: true, eventId: e.id };
    });
  }

  /**
   * The guest app's lock (a demo deployment's stand-in for the real keypad and handle): the vendor events their
   * apartment's own lock would send, for the conversation's stay and its own code on that lock only, and only
   * while that code would work (`doorCodeWindowOpen`).
   */
  async guestDoor(conversationId: string, input: C.GuestDoorAction, now = new Date()): Promise<{ stored: boolean; lock: C.GuestLock }> {
    const { r, lock } = await this.ownLock(conversationId);
    if (!lock) throw new UnprocessableEntityException("This apartment's door has no smart lock");
    if (!doorCodeWindowOpen(r, now, unitTimeZone(r.unit))) throw new UnprocessableEntityException("The door works from here only during the stay");
    const code = await this.em.fork().findOne(LockAccessCodeSchema, { reservationId: r.id, lock: lock.id }, { fields: ["id"] });
    const unlocks = input.action === "unlock" || (input.action === "open" && lock.lockState !== "unlocked");
    if (unlocks && !code) throw new UnprocessableEntityException("This stay has no code on the apartment's door");
    const send = (type: C.LockVendorEvent["type"], extra: Partial<C.LockVendorEvent> = {}) => this.ingest({ id: `guest-${randomUUID()}`, provider: lock.provider, deviceId: lock.externalId, method: "code", type, ...extra });
    let stored = false;
    if (input.action === "wrong_code") stored = (await send("lock.code_failed")).stored;
    if (unlocks) stored = (await send("lock.unlocked", { accessCodeId: code!.id })).stored;
    if (input.action === "open") stored = (await send("door.opened")).stored;
    if (input.action === "close" || (input.action === "lock" && lock.doorState === "open")) stored = (await send("door.closed")).stored;
    if (input.action === "lock") stored = (await send("lock.locked")).stored;
    const after = await this.em.fork().findOneOrFail(SmartLockSchema, lock.id);
    return { stored, lock: guestLockOf(after) };
  }

  /**
   * The guest's Home tab: their apartment's own smart lock as last reported, only while the stay's code would work
   * (outside it the lock's state is the next or last guest's), and the apartment's devices; never a code.
   */
  async guestHome(conversationId: string, now = new Date()): Promise<C.GuestHome> {
    const { r, lock } = await this.ownLock(conversationId);
    const during = doorCodeWindowOpen(r, now, unitTimeZone(r.unit));
    const devices = fixieRulesOfUnit(r.unit).devices;
    const sets = devices.length ? await this.em.fork().find(EventSchema, { type: "device.set", payload: { unitId: r.unit.id } } as never, { orderBy: { at: "desc" }, limit: 200 }) : [];
    const stateOf = (id: string) => (sets.find((e) => (e.payload as { deviceId?: string }).deviceId === id)?.payload as { state?: string } | undefined)?.state ?? null;
    return {
      lock: lock && during ? guestLockOf(lock) : null,
      lockLater: !!lock && !during,
      devices: devices.map((d) => ({ id: d.id, kind: d.kind, name: d.name, state: stateOf(d.id) })),
      keybox: guestUnitOf(r.unit, { wifi: null, door: null }).access.door === "key_box",
    };
  }

  private async ownLock(conversationId: string) {
    const em = this.em.fork();
    const conv = await em.findOne(ConversationSchema, conversationId, { fields: ["reservation"] });
    const r = conv?.reservation ? await em.findOne(ReservationSchema, conv.reservation.id, { populate: UNIT_PLACE }) : null;
    if (!r) throw new NotFoundException("No stay found for this guest");
    const own = (r.unit.accessInfo.checkInSteps ?? []).flatMap((s) => (s.lock.smartLockResourceId ? [s.lock.smartLockResourceId] : []))[0];
    return { r, lock: own ? await em.findOne(SmartLockSchema, own) : null };
  }

  /**
   * Fixie opens the stay's own door remotely, for a guest who cannot get in: only the apartment's own
   * smart lock, only while the stay's code would work. Recorded as `lock.unlocked` by app, never with a code.
   */
  async openForStay(reservationId: string, actor: C.Actor, now = new Date()): Promise<{ opened: boolean; reason?: string }> {
    return this.bus.run(async ({ em, emit }) => {
      const r = await em.findOne(ReservationSchema, reservationId, { populate: ["unit", ...PLACE_POPULATE.map((p) => `unit.${p}` as const)] });
      if (!r) return { opened: false, reason: "No stay." };
      if (!doorCodeWindowOpen(r, now, unitTimeZone(r.unit))) return { opened: false, reason: "Only during the stay." };
      const own = (r.unit.accessInfo.checkInSteps ?? []).flatMap((s) => (s.lock.smartLockResourceId ? [s.lock.smartLockResourceId] : []))[0];
      const lock = own ? await em.findOne(SmartLockSchema, own, { lockMode: LockMode.PESSIMISTIC_WRITE }) : null;
      const place = lock ? await lockPlaceOf(em, lock.id) : null;
      if (!lock || !place) return { opened: false, reason: "This apartment's door has no smart lock." };
      lock.lockState = "unlocked";
      lock.lastSeenAt = now;
      emit(makeEvent("lock.unlocked", actor, { lockId: lock.id, vendorEventId: `fixie-${randomUUID()}`, ...place, reservationId: r.id, method: "app" }));
      return { opened: true };
    });
  }

  /** The stay whose code works on the apartment's door now (`doorCodeWindowOpen`), if any. */
  private async stayWithCode(em: EntityManager, unitId: string, now: Date): Promise<string | null> {
    const stays = await em.find(ReservationSchema, { unit: unitId, lifecycleState: { $nin: OFF_STATES }, checkOutAt: { $gt: now } }, { populate: ["unit", ...PLACE_POPULATE.map((p) => `unit.${p}` as const)], orderBy: { checkInAt: "asc" } });
    return stays.find((r) => doorCodeWindowOpen(r, now, unitTimeZone(r.unit)))?.id ?? null;
  }
}

export function guestLockOf(l: SmartLock): C.GuestLock {
  return {
    name: l.name,
    locked: l.lockState !== "unlocked",
    open: l.doorState === "open",
    batteryLevel: l.batteryLevel ?? null,
    online: l.status !== "offline",
    updatedAt: l.lastSeenAt?.toISOString() ?? null,
  };
}
