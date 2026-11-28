/**
 * Places. Cities, the buildings' cities and entrances, apartments' secrets encrypted in
 * access_code (never in an event, a log row or a json column), the access log, days an apartment
 * cannot be used, and the seed's design data.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { currentSecret, logAccess, setSecret } from "../src/domain/access-codes.js";
import { open, seal } from "../src/domain/secret-box.js";
import { AccessCodeSchema, AccessLogSchema, BuildingSchema, CitySchema, EventSchema, ReservationSchema, StaffSchema, UnitBlockSchema, UnitSchema } from "../src/entities/index.js";
import { ApartmentsService } from "../src/read/apartments.service.js";
import { JobViewService } from "../src/read/job-view.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { seedBase } from "../src/seed/base.js";
import { seedDemo } from "../src/seed/demo.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTestOrm, resetDb, services } from "./db.js";

let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});

const DAY = 86_400_000;
const apartments = () => new ApartmentsService(orm.em, new JobViewService(orm.em, services(orm).conversations), new CaseViewService(orm.em, noDocuments));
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
    em.create(ReservationSchema, { id: "r_next", code: "R-NEXT", unit: "u2", guest: { name: "Nora Next", email: "n@example.com", language: "en" }, checkIn: new Date(Date.now() + 2 * DAY), checkOut: new Date(Date.now() + 4 * DAY), guests: 1, channel: "direct", status: "upcoming", purpose: "leisure" });
    em.create(ReservationSchema, { id: "r_old", code: "R-OLD", unit: "u2", guest: { name: "Olga Old", email: "o@example.com", language: "en" }, checkIn: new Date(Date.now() - 6 * DAY), checkOut: new Date(Date.now() - 3 * DAY), guests: 1, channel: "direct", status: "checked_out", purpose: "leisure" });
    await em.flush();
  });

  it("no door code and no Wi-Fi password before check-in day; both while staying, logged once per stay", async () => {
    const early = await scope("r_next");
    const before = await early.s.workflow.guestContext(early.scope);
    expect(before.unit.access.code).toBeNull();
    expect(before.unit.wifi).toEqual({ ssid: "test", password: null });

    const now = await scope("r1");
    const stay = await now.s.workflow.guestContext(now.scope);
    expect(stay.unit.access.code).toBe("123456");
    expect(stay.unit.wifi).toEqual({ ssid: "test", password: "test" });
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
    em.create(ReservationSchema, { id: "r_cxl", code: "R-CXL", unit: "u2", guest: { name: "Carl Cancel", email: "c@example.com", language: "en" }, checkIn: new Date(Date.now() - 3_600_000), checkOut: new Date(Date.now() + 2 * DAY), guests: 1, channel: "direct", status: "cancelled", purpose: "leisure" });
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
    em.create(ReservationSchema, { id: "r_arr", code: "R-ARR", unit: "u2", guest: { name: "Ada Arrive", email: "a@example.com", language: "en" }, checkIn, checkOut: new Date(Date.now() + 3 * DAY), guests: 1, channel: "direct", status: "upcoming", purpose: "leisure" });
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
    expect(staying.unit.wifi.password).toBe("test");
    expect(staying.unit.access).not.toHaveProperty("code");
    await s.workflow.reservationContext("r1");
    const shown = await orm.em.fork().find(AccessLogSchema, { kind: "shown" });
    expect(shown.map((r) => [r.which, r.reservationId, r.detail])).toEqual([
      ["wifi", "r1", "The Wi-Fi password was given to a staff-side assistant for R-1."],
      ["wifi", "r1", "The Wi-Fi password was given to a staff-side assistant for R-1."],
    ]);
    // Checked out, or a case without a guest: nothing.
    expect((await s.workflow.reservationContext("r_old")).unit.wifi.password).toBe("");
    expect((await s.workflow.unitContext("u2")).unit.wifi.password).toBe("");
    expect(await orm.em.fork().count(AccessLogSchema, { kind: "shown" })).toBe(2);
  });

  it("a code changed for the next turnover: the guest in house keeps theirs until then", async () => {
    const em = orm.em.fork();
    // Jonas is a `staff` row of every test database (`resetDb`, the cast).
    const jonas = await em.findOneOrFail(StaffSchema, "jonas");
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
      JSON.stringify((await em.find(UnitSchema, {})).map((u) => [u.access, u.wifi])),
      JSON.stringify((await em.find(AccessCodeSchema, {})).map((r) => r.cipher)),
    ].join("\n");
    expect(text).not.toContain("123456");
    expect(text).not.toMatch(/"password"|"code"/);
    // The move's message is where the guest gets them, and the log says it was posted.
    const moved = await em.find(AccessLogSchema, { reservationId: "r1", unit: "u2" });
    expect(moved.map((r) => r.detail).sort()).toEqual(["The Wi-Fi password was posted in the guest's chat after the move (R-1).", "The door code was posted in the guest's chat after the move (R-1)."].sort());
  });
});

describe("the seed", () => {
  beforeAll(async () => {
    await seedBase(orm);
  });

  it("every city of the design's picker with exactly its apartments; every building in a city", async () => {
    const em = orm.em.fork();
    const cities = await apartments().cities();
    expect(cities.map((c) => [c.name, c.apartments])).toEqual([
      ["Berlin", 15],
      ["Cologne", 8],
      ["Frankfurt", 6],
      ["Hamburg", 12],
      ["Leipzig", 5],
      ["Munich", 4],
      ["Salzburg", 4],
      ["Vienna", 3],
    ]);
    expect(cities.find((c) => c.name === "Munich")!.managers).toEqual(["Isar Homes GmbH"]);
    const buildings = await em.find(BuildingSchema, {}, { populate: ["cityRef"] });
    for (const b of buildings) expect(b.cityRef?.name).toBe(b.city);
    expect(buildings.filter((b) => b.city === "Berlin").map((b) => b.name).sort()).toEqual(["Bergmannstraße 5", "Kastanienallee 12", "Linienstraße 112", "Oranienstraße 31"]);
    expect(buildings.find((b) => b.id === "b_ber_kreuz")!.entrance).toMatch(/^Street door between the bakery and the bike shop/);
    expect(await em.count(CitySchema, {})).toBe(8);
  });

  it("partner's cities: only their own manager's apartments count", async () => {
    const cities = await apartments().cities({ manager: "m_isar" });
    expect(cities.map((c) => [c.name, c.apartments])).toEqual([["Munich", 4]]);
  });

  it("the codes are in access_code only, and every apartment has a door code and a Wi-Fi password", async () => {
    const em = orm.em.fork();
    const units = await em.find(UnitSchema, {});
    expect(units).toHaveLength(57);
    for (const u of units) {
      expect(u.access).not.toHaveProperty("code");
      expect(u.wifi).not.toHaveProperty("password");
    }
    expect(await em.count(AccessCodeSchema, { which: "door" })).toBe(57);
    expect(await em.count(AccessCodeSchema, { which: "wifi" })).toBe(57);
    expect(await currentSecret(em, "u_ber_krz_101", "door")).toBe("731812");
  });

  it("the design's sample data: the boiler's service, Sofia's stay, Local team Berlin, the blocked days", async () => {
    const em = orm.em.fork();
    const krz = await em.findOneOrFail(UnitSchema, { code: "BER-KRZ-101" });
    const boiler = krz.appliances.find((a) => a.kind === "boiler")!;
    expect(boiler).toMatchObject({ model: "Vaillant ecoTEC plus", serviceEveryMonths: 12, servicedBy: "Heizungsservice Krüger" });
    // Serviced 353 days before the anchor day: the next service is 12 days after it (9 Dec in the design).
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    expect(Date.parse(boiler.lastServicedAt!)).toBe(today.getTime() - 353 * DAY + 10 * 3_600_000);
    expect(await em.findOne(ReservationSchema, { code: "R-240188" }, { populate: ["unit"] })).toMatchObject({ guest: { name: "Sofia Rossi" }, unit: { code: "BER-KRZ-101" } });
    const blocks = await em.find(UnitBlockSchema, {}, { populate: ["unit"], orderBy: { fromDay: "asc" } });
    expect(blocks.map((b) => [b.unit.code, b.reason])).toEqual([
      ["BER-PBG-101", "Water damage: drying and painting"],
      ["BER-KRZ-101", "New kitchen worktop"],
    ]);
    const day = (offset: number) => new Date(today.getTime() + offset * DAY).toISOString().slice(0, 10);
    expect(blocks[1]).toMatchObject({ fromDay: day(10), toDay: day(11) });
  });
});

describe("blocked days and moving a guest", () => {
  it("an apartment that cannot be used during the rest of the stay is not offered", async () => {
    await seedBase(orm);
    const s = services(orm);
    const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
    await seedDemo({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle });
    const em = orm.em.fork();
    // Lea at BER-PBG-102 (two guests): BER-PBG-101 next door is out of use until the 4th, so it is not free.
    const r = await em.findOneOrFail(ReservationSchema, { code: "R-240190" });
    const conv = await s.conversations.findOrStart({ reservationId: r.id, channel: "app_chat" });
    const c = await s.cases.open({ conversationId: conv.id, caseType: "no_hot_water", summary: "No hot water" }, { type: "agent", agentId: "concierge" });
    const codes = (await s.relocation.options(c.id)).map((o) => o.code);
    expect(codes).not.toContain("BER-PBG-101");
    expect(codes).toContain("BER-BGM-201");
    // Removed, it is offered again.
    const block = await em.findOneOrFail(UnitBlockSchema, { unit: "u_ber_pbg_101" });
    block.removedAt = new Date();
    await em.flush();
    expect((await s.relocation.options(c.id)).map((o) => o.code)).toContain("BER-PBG-101");
  });
});
