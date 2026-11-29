/**
 * Places. Cities, the buildings' cities and entrances, apartments' secrets encrypted in
 * access_code (never in an event, a log row or a json column), the access log, days an apartment
 * cannot be used, and the seed's sample data.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ORGANISATION_ID } from "@stayfix/contracts";
import { currentSecret, guestDoorCode, logAccess, setSecret } from "../src/domain/access-codes.js";
import { appliancesOfUnit, PLACE_POPULATE } from "../src/domain/places.js";
import { open, seal } from "../src/domain/secret-box.js";
import { AccessCodeSchema, AccessLogSchema, BuildingSchema, CitySchema, EventSchema, LockAccessCodeSchema, ManagerSchema, PersonSchema, ReservationSchema, UnitBlockSchema, UnitSchema } from "../src/entities/index.js";
import { ApartmentsService } from "../src/read/apartments.service.js";
import { JobViewService } from "../src/read/job-view.js";
import { CaseViewService } from "../src/read/case-view/service.js";
import { seedBase } from "../src/seed/base.js";
import { seedDemo } from "../src/seed/demo.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTestOrm, legacyReservation, resetDb, services, testReservation } from "./db.js";

let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});

const DAY = 86_400_000;
const LOFT_31 = "unt-a80ad179fd0b";
const GARDEN_FLAT = "unt-f781c5368a2e";
const KANALBLICK_LOFT = "unt-01c572fed84c";
const STADTBAHN = "unt-cab3955b7c25";
const ANNA = "rsv-3eeb36b503f1";
const apartments = () => new ApartmentsService(orm.em, new JobViewService(orm.em, services(orm).conversations), new CaseViewService(orm.em));
const scope = async (reservationId: string) => {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId, channel: "app_chat" });
  return { s, scope: { conversationId: conv.id, reservationId } };
};

describe("the secret box", () => {
  it("seals and opens; the sealed text holds no plaintext; another apartment's binding does not open it", () => {
    const sealed = seal("731812", "u_a:door");
    expect(sealed).not.toContain("731812");
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(open(sealed, "u_a:door")).toBe("731812");
    expect(open(sealed, "u_b:door")).toBeNull();
    expect(open(sealed, "u_a:wifi")).toBeNull();
    // The same secret sealed twice reads differently (a fresh IV each time).
    expect(seal("731812", "u_a:door")).not.toBe(sealed);
  });
});

describe("secrets of a stay", () => {
  beforeEach(async () => {
    await resetDb(orm);
    const em = orm.em.fork();
    // r_next arrives in two days; r_today arrives this evening (check-in day, not yet staying).
    const evening = new Date();
    evening.setHours(23, 50, 0, 0);
    em.create(ReservationSchema, legacyReservation({ id: "r_next", code: "R-NEXT", unit: "u2", guest: { name: "Nora Next", email: "n@example.com", language: "en" }, checkIn: new Date(Date.now() + 2 * DAY), checkOut: new Date(Date.now() + 4 * DAY), guests: 1, channel: "direct", status: "upcoming", purpose: "leisure" }));
    em.create(ReservationSchema, legacyReservation({ id: "r_old", code: "R-OLD", unit: "u2", guest: { name: "Olga Old", email: "o@example.com", language: "en" }, checkIn: new Date(Date.now() - 6 * DAY), checkOut: new Date(Date.now() - 3 * DAY), guests: 1, channel: "direct", status: "checked_out", purpose: "leisure" }));
    await em.flush();
  });

  it("no door code and no Wi-Fi password before check-in day; both while staying, logged once per stay", async () => {
    const early = await scope("r_next");
    const before = await early.s.workflow.guestContext(early.scope);
    expect(before.unit.access.code).toBeNull();
    expect(before.unit.wifi).toMatchObject({ ssid: "test", password: null });

    const now = await scope("r1");
    const stay = await now.s.workflow.guestContext(now.scope);
    expect(stay.unit.access.code).toBe("123456");
    expect(stay.unit.wifi).toMatchObject({ ssid: "test", password: "test" });
    await now.s.workflow.guestContext(now.scope);
    const rows = await orm.em.fork().find(AccessLogSchema, {}, { orderBy: { which: "asc" } });
    expect(rows.map((r) => [r.kind, r.which, r.reservationId])).toEqual([
      ["sent", "door", "r1"],
      ["sent", "wifi", "r1"],
    ]);
    expect(rows.map((r) => r.detail)).toEqual(["The door code was given to the guest's stay page and Fixie (R-1).", "The Wi-Fi password was given to the guest's stay page and Fixie (R-1)."]);
    // Nobody before check-in got anything logged.
    expect(rows.some((r) => r.reservationId === "r_next")).toBe(false);
  });

  it("after check-out: no door code and no Wi-Fi password, not even after the code changed for the next guest", async () => {
    const gone = await scope("r_old");
    const ctx = await gone.s.workflow.guestContext(gone.scope);
    expect(ctx.unit.access.code).toBeNull();
    expect(ctx.unit.wifi.password).toBeNull();
    // The code changed after they left: the old guest never gets the new one.
    const em = orm.em.fork();
    await setSecret(em, { unitId: "u2", which: "door", secret: "445566", by: "test" });
    await em.flush();
    const again = await gone.s.workflow.guestContext(gone.scope);
    expect(again.unit.access.code).toBeNull();
    expect(JSON.stringify(again)).not.toContain("445566");
    expect(await orm.em.fork().count(AccessLogSchema, { reservationId: "r_old" })).toBe(0);
  });

  it("a cancelled booking gets no code on its check-in day or during its dates", async () => {
    const em = orm.em.fork();
    em.create(ReservationSchema, legacyReservation({ id: "r_cxl", code: "R-CXL", unit: "u2", guest: { name: "Carl Cancel", email: "c@example.com", language: "en" }, checkIn: new Date(Date.now() - 3_600_000), checkOut: new Date(Date.now() + 2 * DAY), guests: 1, channel: "direct", status: "cancelled", purpose: "leisure" }));
    await em.flush();
    const cxl = await scope("r_cxl");
    const ctx = await cxl.s.workflow.guestContext(cxl.scope);
    expect(ctx.unit.access.code).toBeNull();
    expect(ctx.unit.wifi.password).toBeNull();
    expect(await orm.em.fork().count(AccessLogSchema, { reservationId: "r_cxl" })).toBe(0);
  });

  it("arriving later today: the code valid from their check-in, not the one before the turnover", async () => {
    const em = orm.em.fork();
    const checkIn = new Date(Date.now() + 60_000);
    em.create(ReservationSchema, legacyReservation({ id: "r_arr", code: "R-ARR", unit: "u2", guest: { name: "Ada Arrive", email: "a@example.com", language: "en" }, checkIn, checkOut: new Date(Date.now() + 3 * DAY), guests: 1, channel: "direct", status: "upcoming", purpose: "leisure" }));
    await setSecret(em, { unitId: "u2", which: "door", secret: "445566", by: "test", from: checkIn });
    await em.flush();
    const arr = await scope("r_arr");
    const ctx = await arr.s.workflow.guestContext(arr.scope);
    expect(ctx.unit.access.code).toBe("445566");
    // Not staying yet: no Wi-Fi password.
    expect(ctx.unit.wifi.password).toBeNull();
  });

  it("staff-side agents: the Wi-Fi password only while the guest stays, logged every time; never the door code", async () => {
    const { s } = await scope("r1");
    const staying = await s.workflow.reservationContext("r1");
    expect(staying.unit.wifiPassword).toBe("test");
    expect(JSON.stringify(staying)).not.toContain("123456");
    await s.workflow.reservationContext("r1");
    const shown = await orm.em.fork().find(AccessLogSchema, { kind: "shown" });
    expect(shown.map((r) => [r.which, r.reservationId, r.detail])).toEqual([
      ["wifi", "r1", "The Wi-Fi password was given to a staff-side assistant for R-1."],
      ["wifi", "r1", "The Wi-Fi password was given to a staff-side assistant for R-1."],
    ]);
    // Checked out, or a case without a guest: nothing.
    expect((await s.workflow.reservationContext("r_old")).unit.wifiPassword).toBeNull();
    expect((await s.workflow.unitContext("u2")).unit.wifiPassword).toBeNull();
    expect(await orm.em.fork().count(AccessLogSchema, { kind: "shown" })).toBe(2);
  });

  it("a code changed for the next turnover: the guest in house keeps theirs until then", async () => {
    const em = orm.em.fork();
    // Jonas is a `person` row of every test database (`resetDb`, the cast).
    const jonas = await em.findOneOrFail(PersonSchema, "jonas");
    expect(jonas.name).toBe("Jonas Becker");
    const at = new Date(Date.now() + DAY);
    await setSecret(em, { unitId: "u1", which: "door", secret: "998877", by: "jonas", from: at });
    logAccess(em, { unitId: "u1", which: "door", kind: "changed", staffId: "jonas", detail: "The door code changes at the next turnover." });
    await em.flush();
    const read = orm.em.fork();
    expect(await currentSecret(read, "u1", "door")).toBe("123456");
    expect(await currentSecret(read, "u1", "door", new Date(at.getTime() + 1))).toBe("998877");
    // A second change, now: the one waiting for tomorrow never starts.
    await setSecret(read, { unitId: "u1", which: "door", secret: "112233", by: "jonas" });
    await read.flush();
    const after = orm.em.fork();
    expect(await currentSecret(after, "u1", "door")).toBe("112233");
    expect(await currentSecret(after, "u1", "door", new Date(at.getTime() + 1))).toBe("112233");
    expect(await after.count(AccessCodeSchema, { unit: "u1", which: "door" })).toBe(3);
  });

  it("no code in any event, log row or json column after a stay was given its codes and the guest was moved", async () => {
    const { s, scope: sc } = await scope("r1");
    await s.workflow.guestContext(sc);
    const c = await s.cases.open({ conversationId: sc.conversationId, caseType: "no_hot_water", summary: "No hot water" }, { type: "agent", agentId: "concierge" });
    await s.relocation.relocate(c.id, { unitId: "u2" }, { type: "staff", staffId: "lena", name: "Lena Meyer" });
    const em = orm.em.fork();
    const text = [
      JSON.stringify((await em.find(EventSchema, {})).map((e) => e.payload)),
      JSON.stringify((await em.find(AccessLogSchema, {})).map((r) => r.detail)),
      JSON.stringify((await em.find(UnitSchema, {})).map((u) => [u.accessInfo, u.profile])),
      JSON.stringify((await em.find(AccessCodeSchema, {})).map((r) => r.cipher)),
    ].join("\n");
    expect(text).not.toContain("123456");
    expect(text).not.toMatch(/"(password|code|defaultCode)":"/);
    // The move's message is where the guest gets them, and the log says it was posted.
    const moved = await em.find(AccessLogSchema, { reservationId: "r1", unit: "u2" });
    expect(moved.map((r) => r.detail).sort()).toEqual(["The Wi-Fi password was posted in the guest's chat after the move (R-1).", "The door code was posted in the guest's chat after the move (R-1)."].sort());
  });
});

describe("the seed", () => {
  beforeAll(async () => {
    await seedBase(orm);
  });

  it("every city of the picker with exactly its apartments; every building in a city", async () => {
    const em = orm.em.fork();
    const cities = await apartments().cities();
    expect(cities.map((c) => [c.name, c.apartments])).toEqual([
      ["Berlin", 24],
      ["Wien", 6],
    ]);
    expect(cities.find((c) => c.name === "Berlin")!.managers).toEqual(["Arbio"]);
    const buildings = await em.find(BuildingSchema, {}, { populate: ["cityRef"] });
    for (const b of buildings) expect(b.cityRef?.name).toBe(b.city);
    expect(buildings.filter((b) => b.city === "Berlin").map((b) => b.name).sort()).toEqual(["Akazienhaus", "Arminius Quartier", "Bergmannhof", "Kanalblick", "Lindenhof, back building", "Lindenhof, front building", "Savignyhof", "Wühlischhof"]);
    expect(buildings.find((b) => b.id === "bld-650cdd7b0c00")!.entrance).toMatch(/^Through the courtyard gate next to the bakery/);
    expect(await em.count(CitySchema, {})).toBe(2);
  });

  it("partner's cities: only their own manager's apartments count", async () => {
    const em = orm.em.fork();
    em.create(ManagerSchema, { id: "m_partner", name: "Partner Homes", kind: "third_party" });
    await em.flush();
    await em.nativeUpdate(UnitSchema, { id: STADTBAHN }, { manager: "m_partner" });
    try {
      const cities = await apartments().cities({ manager: "m_partner" });
      expect(cities.map((c) => [c.name, c.apartments, c.managers])).toEqual([["Wien", 1, ["Partner Homes"]]]);
      expect((await apartments().cities()).map((c) => [c.name, c.apartments])).toEqual([
        ["Berlin", 24],
        ["Wien", 6],
      ]);
    } finally {
      await em.nativeUpdate(UnitSchema, { id: STADTBAHN }, { manager: ORGANISATION_ID });
    }
  });

  it("the codes are in access_code and lock_access_code only; every apartment has a way in and a Wi-Fi password", async () => {
    const em = orm.em.fork();
    const units = await em.find(UnitSchema, {});
    expect(units).toHaveLength(30);
    for (const u of units) {
      expect(u.profile.wifiDetails?.password ?? null).toBeNull();
      for (const step of u.accessInfo.checkInSteps) expect(step.lock.defaultCode).toBeNull();
    }
    expect(await em.count(AccessCodeSchema, { which: "wifi" })).toBe(30);
    // A keypad's code is the apartment's: Kanalblick's building door (its six apartments); every other door
    // opens with its stay's own code.
    expect(await em.count(AccessCodeSchema, { which: "door" })).toBe(6);
    expect(await currentSecret(em, KANALBLICK_LOFT, "door")).toBe("4471");
    expect(await em.count(LockAccessCodeSchema, {})).toBeGreaterThan(0);
    const anna = await em.findOneOrFail(ReservationSchema, ANNA);
    const lockCode = await guestDoorCode(em, { id: anna.id, unitId: LOFT_31 }, new Date(anna.checkInAt.getTime() + 60_000));
    expect(lockCode).toMatch(/^\d{4,8}$/);
    expect(await currentSecret(em, LOFT_31, "door")).toBeNull();
  });

  it("the pack's sample data: Loft 31's boiler, Anna's stay, Kanalblick Loft's washing machine out of order, no blocked days", async () => {
    const em = orm.em.fork();
    const loft = await em.findOneOrFail(UnitSchema, { idReference: "LST-7304" }, { populate: PLACE_POPULATE });
    expect(loft.name).toBe("Lindenhof Loft 31");
    expect(appliancesOfUnit(loft).map((a) => a.kind)).toContain("boiler");
    expect(await em.findOne(ReservationSchema, { id: ANNA }, { populate: ["unit"] })).toMatchObject({ guest: { fullName: "Anna Zielińska" }, unit: { idReference: "LST-7304" }, lifecycleState: "during_stay" });
    const kanal = await em.findOneOrFail(UnitSchema, KANALBLICK_LOFT);
    expect(kanal.equipmentAndAmenities.find((e) => e.name === "Washing machine")).toMatchObject({ status: "out_of_order" });
    expect(await em.count(UnitBlockSchema, {})).toBe(0);
  });
});

describe("blocked days and moving a guest", () => {
  it("an apartment that cannot be used during the rest of the stay is not offered", async () => {
    await seedBase(orm);
    const s = services(orm);
    const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
    await seedDemo({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle });
    const em = orm.em.fork();
    // A stay at Loft 31 a month out, when every Berlin apartment is free: Garden Flat 02 in the same building is out of use then.
    const at = new Date(Date.now() + 30 * DAY);
    em.create(ReservationSchema, testReservation({ id: "r_later", unit: LOFT_31, guest: "Lea Later", checkInAt: at, checkOutAt: new Date(at.getTime() + 3 * DAY), guests: 2 }));
    const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(d);
    em.create(UnitBlockSchema, { id: "blk_test", unit: GARDEN_FLAT, fromDay: day(at), toDay: day(new Date(at.getTime() + DAY)), reason: "Water damage: drying and painting", by: "jonas", createdAt: new Date(), removedAt: null });
    await em.flush();
    const conv = await s.conversations.findOrStart({ reservationId: "r_later", channel: "app_chat" });
    const c = await s.cases.open({ conversationId: conv.id, caseType: "no_hot_water", summary: "No hot water" }, { type: "agent", agentId: "concierge" });
    const during = new Date(at.getTime() + 3_600_000);
    const codes = (await s.relocation.options(c.id, during)).map((o) => o.code);
    expect(codes).not.toContain("LST-7303");
    expect(codes).toContain("LST-7305");
    // Removed, it is offered again.
    const block = await em.findOneOrFail(UnitBlockSchema, { unit: GARDEN_FLAT });
    block.removedAt = new Date();
    await em.flush();
    expect((await s.relocation.options(c.id, during)).map((o) => o.code)).toContain("LST-7303");
  });
});
