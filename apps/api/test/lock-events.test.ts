/** A lock vendor's events become domain events once each, and the reactions do what `LOCK_EVENTS` says. */
import type { MikroORM } from "@mikro-orm/postgresql";
import { Reflector } from "@nestjs/core";
import type { ExecutionContext } from "@nestjs/common";
import type { DomainEvent, LockVendorEvent } from "@stayfix/contracts";
import { LOCK_EVENTS } from "@stayfix/playbook";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { guestDoorCode } from "../src/domain/access-codes.js";
import { DevicesService } from "../src/domain/devices.service.js";
import { CaseSchema, EventSchema, MessageSchema, ReservationSchema, SmartLockSchema, TicketSchema, UnitSchema } from "../src/entities/index.js";
import { OwnerPortalService } from "../src/read/owner-portal.service.js";
import { DevicesController } from "../src/http/devices.controller.js";
import { ACCESS, AccessGuard, type AccessService } from "../src/http/access.js";
import { LockEventsReaction } from "../src/reactions/lock-events.reaction.js";
import { seedBase } from "../src/seed/base.js";
import { DEMO, seedDemo } from "../src/seed/demo.js";
import { DemoController } from "../src/seed/demo.controller.js";
import { ANNA_DOOR, lockSceneEvents } from "../src/seed/lock-scenes.js";
import { seedStory } from "../src/seed/story.js";
import { createTestOrm, services } from "./db.js";

const ANNA_LOCK = "sml-988bfcce9a22";

let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});

type World = Awaited<ReturnType<typeof world>>;
let w: World;

/** The story scene: Anna arrives at Lindenhof Loft 31 today, nothing reported yet; the lock reaction on the bus. */
async function world() {
  await seedBase(orm);
  const s = services(orm);
  await seedDemo({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle: async () => {} });
  await seedStory(orm, s.conversations);
  const devices = new DevicesService(orm.em, s.bus);
  const reaction = new LockEventsReaction(orm.em, s.bus, s.conversations, s.cases, s.tickets);
  const running: Promise<void>[] = [];
  s.emitter.on("domain", (e: DomainEvent) => void running.push(reaction.handle(e)));
  const quiet = async () => {
    for (let n = 0; n < running.length; ) {
      const batch = running.slice(n);
      n = running.length;
      await Promise.all(batch);
    }
  };
  const send = async (events: LockVendorEvent[]) => {
    const out = [];
    for (const e of events) out.push(await devices.ingest(e));
    await quiet();
    return out;
  };
  const conv = await s.conversations.findOrStart({ reservationId: DEMO.anna.reservationId, channel: "app_chat" });
  const said = async () => orm.em.fork().find(MessageSchema, { conversation: conv.id, role: "agent" }, { orderBy: { createdAt: "asc" } });
  const typed = (type: DomainEvent["type"]) => s.published.filter((e) => e.type === type);
  return { s, devices, send, conv, said, typed, quiet };
}

beforeEach(async () => {
  w = await world();
});

const vendor = (over: Partial<LockVendorEvent> & Pick<LockVendorEvent, "id" | "type">): LockVendorEvent => ({ provider: ANNA_DOOR.provider, deviceId: ANNA_DOOR.deviceId, method: "code", ...over });

describe("ingest", () => {
  it("stores one domain event per vendor event id: the same id again changes nothing", async () => {
    const e = vendor({ id: "v-1", type: "lock.battery_low", batteryLevel: 30 });
    expect((await w.send([e]))[0]).toMatchObject({ stored: true });
    expect((await w.send([e]))[0]).toEqual({ stored: false, eventId: null });
    expect(w.typed("lock.battery_low")).toHaveLength(1);
    expect(await orm.em.fork().count(EventSchema, { type: "lock.battery_low" })).toBe(1);
  });

  it("the same vendor event sent twice at once is stored once", async () => {
    const e = vendor({ id: "v-burst", type: "lock.code_failed" });
    const both = await Promise.all([w.devices.ingest(e), w.devices.ingest(e)]);
    expect(both.filter((x) => x.stored)).toHaveLength(1);
  });

  it("an unlock names the stay whose code opened it and the apartment, never the code; the lock's state follows", async () => {
    const [r] = await w.send([vendor({ id: "v-2", type: "lock.unlocked", accessCodeId: ANNA_DOOR.accessCodeId, ...({ code: "948688" } as object) })]);
    expect(r).toMatchObject({ stored: true });
    const [e] = w.typed("lock.unlocked");
    expect(e).toMatchObject({ lockId: ANNA_LOCK, unitId: DEMO.anna.unitId, reservationId: DEMO.anna.reservationId, method: "code", vendorEventId: "v-2" });
    expect(JSON.stringify(await orm.em.fork().find(EventSchema, { type: "lock.unlocked" }))).not.toContain("948688");
    expect((await orm.em.fork().findOneOrFail(SmartLockSchema, ANNA_LOCK)).lockState).toBe("unlocked");
  });

  it("a building's gate names no apartment", async () => {
    await w.send([{ id: "v-gate", provider: "vendor_a", deviceId: "va-lin-gate", type: "lock.code_failed", method: "code" }]);
    expect(w.typed("lock.code_failed")[0]).toMatchObject({ unitId: null, reservationId: null });
  });

  it("an unknown lock is a 404 and stores nothing", async () => {
    await expect(w.devices.ingest(vendor({ id: "v-x", type: "lock.offline", deviceId: "nope" }))).rejects.toMatchObject({ status: 404 });
    expect(await orm.em.fork().count(EventSchema, { type: { $like: "lock.%" } })).toBe(0);
  });

  it("offline then offline again is one change; online after it is another", async () => {
    await w.send([vendor({ id: "v-o1", type: "lock.offline" }), vendor({ id: "v-o2", type: "lock.offline" }), vendor({ id: "v-o3", type: "lock.online" })]);
    expect(w.typed("lock.status_changed").map((e) => (e as Extract<DomainEvent, { type: "lock.status_changed" }>).to)).toEqual(["offline", "online"]);
  });
});

describe("check-in", () => {
  it("Anna's first unlock checks her in once, and Fixie welcomes her once with the Wi-Fi's name, never its password", async () => {
    await w.send(lockSceneEvents("anna_opens_door", 1));
    await w.send(lockSceneEvents("anna_opens_door", 2));
    expect(w.typed("reservation.checked_in")).toMatchObject([{ reservationId: DEMO.anna.reservationId, unitId: DEMO.anna.unitId, lockId: ANNA_LOCK }]);
    const welcome = (await w.said()).filter((m) => m.text.startsWith("Welcome in, Anna"));
    expect(welcome).toHaveLength(1);
    expect(welcome[0]).toMatchObject({ audience: "everyone", ruleLine: true });
    expect(welcome[0]!.text).toContain("See how to get in");
    const r = await orm.em.fork().findOneOrFail(ReservationSchema, DEMO.anna.reservationId, { populate: ["unit"] });
    const ssid = (r.unit.profile as { wifiDetails?: { ssid?: string } }).wifiDetails?.ssid;
    if (ssid) expect(welcome[0]!.text).toContain(ssid);
  });

  it("the guest reads StayFix's check-in notice, then Fixie's welcome, once per stay", async () => {
    await w.send(lockSceneEvents("anna_opens_door", 1));
    await w.devices.guestDoor(w.conv.id, { action: "close" });
    await w.devices.guestDoor(w.conv.id, { action: "lock" });
    await w.devices.guestDoor(w.conv.id, { action: "open" });
    await w.quiet();
    const guest = await orm.em.fork().find(MessageSchema, { conversation: w.conv.id, audience: "everyone" }, { orderBy: { createdAt: "asc", id: "asc" } });
    const lines = guest.filter((m) => m.text === LOCK_EVENTS.checkedInLine || m.text.startsWith("Welcome in, Anna"));
    expect(lines.map((m) => [m.role, m.text.slice(0, 15)])).toEqual([
      ["system", LOCK_EVENTS.checkedInLine.slice(0, 15)],
      ["agent", "Welcome in, Ann"],
    ]);
    expect(lines[0]).toMatchObject({ ruleLine: true });
  });

  it("the team reads the check-in in Anna's room; her owner's apartment says when guests checked in, never who", async () => {
    await w.send(lockSceneEvents("anna_opens_door", 1));
    expect((await w.said()).filter((m) => m.audience === "team" && m.text.startsWith("Anna checked in at "))).toHaveLength(1);
    const unit = await orm.em.fork().findOneOrFail(UnitSchema, DEMO.anna.unitId, { populate: ["owner"] });
    const overview = await new OwnerPortalService(orm.em).overview(unit.owner!.id);
    const row = overview.units.find((u) => u.id === DEMO.anna.unitId)!;
    expect(row.checkedInAt).toBe(w.typed("reservation.checked_in")[0]!.at);
    expect(JSON.stringify(row)).not.toContain("Anna");
  });

  it("an unlock without a stay's code (the vendor's app, a key) checks nobody in", async () => {
    await w.send([vendor({ id: "v-app", type: "lock.unlocked", method: "app" })]);
    expect(w.typed("reservation.checked_in")).toHaveLength(0);
  });
});

describe("failed codes", () => {
  it("two failures do nothing; the third within five minutes opens the locked-out case and Fixie asks once", async () => {
    const [a, b, c] = lockSceneEvents("wrong_code_x3", 1);
    await w.send([a!, b!]);
    expect(await orm.em.fork().count(CaseSchema, { conversation: w.conv.id, playbookId: LOCK_EVENTS.failedCodes.playbookId })).toBe(0);
    await w.send([c!]);
    await w.send(lockSceneEvents("wrong_code_x3", 2));
    expect(await orm.em.fork().count(CaseSchema, { conversation: w.conv.id, playbookId: LOCK_EVENTS.failedCodes.playbookId })).toBe(1);
    const asks = (await w.said()).filter((m) => m.text === LOCK_EVENTS.failedCodes.ask("Anna"));
    expect(asks).toHaveLength(1);
    expect(asks[0]).toMatchObject({ audience: "everyone", ruleLine: true });
  });

  it("Anna gets in after the ask: her locked-out case is resolved and she is welcomed", async () => {
    await w.send(lockSceneEvents("wrong_code_x3", 1));
    await w.send(lockSceneEvents("anna_opens_door", 1));
    const c = await orm.em.fork().findOneOrFail(CaseSchema, { conversation: w.conv.id, playbookId: LOCK_EVENTS.failedCodes.playbookId });
    expect(c.status).toBe("resolved");
    expect((await w.said()).map((m) => m.text.slice(0, 20))).toEqual(expect.arrayContaining([LOCK_EVENTS.failedCodes.ask("Anna").slice(0, 20), "Welcome in, Anna! Wi"]));
  });

  it("failures older than the window do not count", async () => {
    const [a, b, c] = lockSceneEvents("wrong_code_x3", 1);
    await w.send([a!, b!]);
    await orm.em.fork().nativeUpdate(EventSchema, { type: "lock.code_failed" }, { at: new Date(Date.now() - (LOCK_EVENTS.failedCodes.withinMinutes + 1) * 60_000) });
    await w.send([c!]);
    expect(await orm.em.fork().count(CaseSchema, { conversation: w.conv.id, playbookId: LOCK_EVENTS.failedCodes.playbookId })).toBe(0);
  });
});

describe("lock jobs", () => {
  const jobs = (step: string) => orm.em.fork().find(TicketSchema, { playbookStep: step });

  it("a low battery opens one job for the apartment's team, due before the next arrival; a second report opens none", async () => {
    await w.send(lockSceneEvents("battery_low", 1));
    await w.send(lockSceneEvents("battery_low", 2));
    const open = await jobs(LOCK_EVENTS.batteryJob.step);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ team: "property_management", priority: "p2", scope: { kind: "unit", unitId: DEMO.anna.unitId } });
    expect(open[0]!.title).toBe(`${LOCK_EVENTS.batteryJob.title}: Lindenhof 31`);
    const next = await orm.em.fork().findOne(ReservationSchema, { unit: DEMO.anna.unitId, checkInAt: { $gt: new Date() }, lifecycleState: { $nin: ["cancelled", "expired", "no_show", "post_checkout", "completed"] } }, { orderBy: { checkInAt: "asc" } });
    if (next) expect(open[0]!.dueAt!.getTime()).toBeLessThanOrEqual(next.checkInAt.getTime() - LOCK_EVENTS.batteryJob.dueBeforeNextArrivalMinutes * 60_000);
  });

  it("a battery above the threshold opens nothing", async () => {
    await w.send([vendor({ id: "v-b", type: "lock.battery_low", batteryLevel: LOCK_EVENTS.batteryLowAt + 1 })]);
    expect(await jobs(LOCK_EVENTS.batteryJob.step)).toHaveLength(0);
  });

  it("offline opens one urgent check job and warns the team in Anna's room, never the guest", async () => {
    await w.send(lockSceneEvents("lock_offline", 1));
    expect(await jobs(LOCK_EVENTS.offlineJob.step)).toMatchObject([{ priority: "p1" }]);
    const notes = (await w.said()).filter((m) => m.text === LOCK_EVENTS.offlineNote("Lindenhof 31"));
    expect(notes).toMatchObject([{ audience: "team" }]);
  });
});

describe("the guest app's door", () => {
  it("opens with the conversation's own stay's code on its apartment's door: Anna is checked in and welcomed", async () => {
    expect(await w.devices.guestDoor(w.conv.id, { action: "open" })).toMatchObject({ stored: true, lock: { locked: false, open: true } });
    await w.quiet();
    expect(w.typed("lock.unlocked")).toMatchObject([{ lockId: ANNA_LOCK, reservationId: DEMO.anna.reservationId, method: "code" }]);
    expect(w.typed("door.opened")).toMatchObject([{ lockId: ANNA_LOCK, reservationId: DEMO.anna.reservationId }]);
    expect(w.typed("reservation.checked_in")).toHaveLength(1);
  });

  it("unlock, open, close and lock: each a lock event, the lock's state follows, the first unlock checks Anna in once", async () => {
    expect((await w.devices.guestDoor(w.conv.id, { action: "unlock" })).lock).toMatchObject({ locked: false, open: false });
    expect((await w.devices.guestDoor(w.conv.id, { action: "open" })).lock).toMatchObject({ locked: false, open: true });
    expect((await w.devices.guestDoor(w.conv.id, { action: "close" })).lock).toMatchObject({ locked: false, open: false });
    expect((await w.devices.guestDoor(w.conv.id, { action: "lock" })).lock).toMatchObject({ locked: true, open: false });
    await w.quiet();
    expect(w.s.published.filter((e) => ["lock.unlocked", "door.opened", "door.closed", "lock.locked"].includes(e.type)).map((e) => e.type)).toEqual(["lock.unlocked", "door.opened", "door.closed", "lock.locked"]);
    expect(w.typed("reservation.checked_in")).toHaveLength(1);
    expect(await orm.em.fork().findOneOrFail(SmartLockSchema, ANNA_LOCK)).toMatchObject({ lockState: "locked", doorState: "closed" });
  });

  it("locking an open door closes it first", async () => {
    await w.devices.guestDoor(w.conv.id, { action: "open" });
    expect((await w.devices.guestDoor(w.conv.id, { action: "lock" })).lock).toMatchObject({ locked: true, open: false });
    expect(w.typed("door.closed")).toHaveLength(1);
  });

  it("outside the stay's code window Home shows no lock and the door answers 422, whatever the action", async () => {
    const r = await orm.em.fork().findOneOrFail(ReservationSchema, DEMO.anna.reservationId);
    const over = new Date(r.checkOutAt.getTime() + 2 * 24 * 3_600_000);
    expect(await w.devices.guestHome(w.conv.id, over)).toMatchObject({ lock: null, lockLater: true });
    for (const action of ["unlock", "open", "close", "lock", "wrong_code"] as const) {
      await expect(w.devices.guestDoor(w.conv.id, { action }, over), action).rejects.toMatchObject({ status: 422 });
    }
    expect(w.s.published.filter((e) => e.type.startsWith("lock.") || e.type.startsWith("door."))).toHaveLength(0);
    expect(await w.devices.guestHome(w.conv.id)).toMatchObject({ lockLater: false, lock: { locked: true } });
  });

  it("no lock or door event carries the stay's code", async () => {
    for (const action of ["unlock", "open", "close", "lock", "wrong_code"] as const) await w.devices.guestDoor(w.conv.id, { action });
    await w.quiet();
    const code = await guestDoorCode(orm.em.fork(), { id: DEMO.anna.reservationId, unitId: (await orm.em.fork().findOneOrFail(ReservationSchema, DEMO.anna.reservationId)).unit.id });
    expect(code).toMatch(/^\d+$/);
    const stored = await orm.em.fork().find(EventSchema, { type: { $in: ["lock.unlocked", "lock.locked", "door.opened", "door.closed", "lock.code_failed"] } } as never);
    expect(stored.length).toBeGreaterThanOrEqual(5);
    expect(JSON.stringify(stored.map((e) => e.payload))).not.toContain(code!);
  });

  it("Home shows Anna's lock as it last reported and her apartment's devices, never a code", async () => {
    const before = await w.devices.guestHome(w.conv.id);
    expect(before.lock).toMatchObject({ locked: true, open: false, online: true });
    expect(before.devices.map((d) => d.kind).sort()).toEqual(["blinds", "heating"]);
    expect(before.devices.every((d) => d.state === null)).toBe(true);
    await w.send([vendor({ id: "v-door-1", type: "door.opened" })]);
    expect((await w.devices.guestHome(w.conv.id)).lock).toMatchObject({ open: true });
    expect(JSON.stringify(before)).not.toMatch(/\b\d{6}\b/);
  });

  it("three wrong codes from the app get Fixie's ask", async () => {
    for (let i = 0; i < 3; i++) await w.devices.guestDoor(w.conv.id, { action: "wrong_code" });
    await w.quiet();
    expect((await w.said()).filter((m) => m.text === LOCK_EVENTS.failedCodes.ask("Anna"))).toHaveLength(1);
  });

  it("a conversation without a stay has no door", async () => {
    await expect(w.devices.guestDoor("cnv-000000000000", { action: "open" })).rejects.toMatchObject({ status: 404 });
  });

  it("the routes answer only the guest session of that conversation (or a colleague)", () => {
    expect(Reflect.getMetadata(ACCESS, DevicesController.prototype.door)).toEqual([expect.objectContaining({ how: "guest", conversation: expect.any(Function) })]);
    expect(Reflect.getMetadata(ACCESS, DevicesController.prototype.home)).toEqual([expect.objectContaining({ how: "guest", conversation: expect.any(Function) })]);
  });
});

describe("who may send lock events", () => {
  const routes = [
    ["DevicesController.ingest", DevicesController.prototype.ingest],
    ["DemoController.lockEvents", DemoController.prototype.lockEvents],
  ] as const;

  it.each(routes)("%s is the platform's: a partner manager's person gets 404, nobody signed in 401", async (_name, handler) => {
    expect(Reflect.getMetadata(ACCESS, handler)).toEqual([expect.objectContaining({ how: "platform" })]);
    const run = (headers: Record<string, string>, partner: string | null) => {
      const req = { method: "POST", path: "/x", params: {}, query: {}, body: {}, header: (h: string) => headers[h.toLowerCase()] };
      const ctx = { getType: () => "http", getHandler: () => handler, getClass: () => Object, switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
      const access = { partnerOf: async () => (partner ? [partner] : null), isColleague: async () => true, isExternal: async () => false } as unknown as AccessService;
      return new AccessGuard(new Reflector(), access).canActivate(ctx);
    };
    await expect(run({}, null)).rejects.toMatchObject({ status: 401 });
    await expect(run({ "x-staff-id": "p1" }, "mgr-partner")).rejects.toMatchObject({ status: 404 });
    await expect(run({ "x-staff-id": "lena" }, null)).resolves.toBe(true);
  });
});
