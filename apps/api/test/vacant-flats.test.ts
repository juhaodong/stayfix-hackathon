import type { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { guestDoorCode } from "../src/domain/access-codes.js";
import { DevicesService } from "../src/domain/devices.service.js";
import { NewStayService } from "../src/domain/new-stay.js";
import { ConversationSchema, FloorPlanSchema, PlanMarkerSchema, ReservationSchema, UnitSchema } from "../src/entities/index.js";
import { seedBase } from "../src/seed/base.js";
import { VACANT_DEMO_UNIT_IDS } from "../src/seed/pack.js";
import { createTestOrm, services } from "./db.js";

const STORY_UNIT = "unt-a80ad179fd0b";

let orm: MikroORM;

beforeAll(async () => {
  orm = await createTestOrm();
  await seedBase(orm);
});
afterAll(async () => {
  await orm?.close();
});

describe("the demo apartments kept free for new guests", () => {
  it("are seeded like the pack's: an owner, equipment, a floor plan with markers, and no stay", async () => {
    expect(VACANT_DEMO_UNIT_IDS).toHaveLength(20);
    const em = orm.em.fork();
    const units = await em.find(UnitSchema, { id: { $in: [...VACANT_DEMO_UNIT_IDS] } }, { populate: ["owner", "building"] });
    expect(units).toHaveLength(20);
    expect(new Set(units.map((u) => u.name)).size).toBe(20);
    for (const u of units) {
      expect(u.owner, u.name).toBeTruthy();
      expect(u.equipmentAndAmenities.length, u.name).toBeGreaterThan(3);
      expect(await em.count(ReservationSchema, { unit: u.id }), u.name).toBe(0);
      const floor = await em.findOneOrFail(FloorPlanSchema, { unit: u.id });
      expect(await em.count(PlanMarkerSchema, { floor: floor.id }), u.name).toBeGreaterThan(3);
    }
    const buildings = new Map(units.map((u) => [u.building.id, u.building]));
    expect(buildings.size).toBeGreaterThanOrEqual(10);
    expect(new Set(units.map((u) => u.city))).toEqual(new Set(["Berlin", "Wien"]));
    for (const b of buildings.values()) expect([b.name, b.lat, b.lng, b.district]).toEqual([b.name, expect.any(Number), expect.any(Number), expect.any(String)]);
    expect(new Set([...buildings.values()].map((b) => `${b.lat},${b.lng}`)).size).toBeGreaterThanOrEqual(9);
    const washer = units.flatMap((u) => u.equipmentAndAmenities).find((e) => e.name === "Washing machine" && e.brand === "Bosch")!;
    expect(washer.instructions.map((i) => i.name)).toContain("Wool / hand wash");
  });

  it("each new guest gets the next free one, with a door code that works, before any shared apartment", async () => {
    const s = services(orm);
    const stays = new NewStayService(orm.em, s.conversations);
    const got: string[] = [];
    for (const name of ["Ada One", "Ben Two", "Cleo Three", "Dan Four", "Eve Five"]) {
      const made = await stays.create({ name, channel: "direct" });
      if (!("reservationId" in made)) throw new Error("full");
      const { reservationId } = made;
      const r = await orm.em.fork().findOneOrFail(ReservationSchema, reservationId);
      got.push(r.unit.id);
      expect(await guestDoorCode(orm.em.fork(), { id: r.id, unitId: r.unit.id }, new Date(r.checkInAt.getTime() + 60_000)), r.unit.id).toMatch(/^\d{4,8}$/);
    }
    expect(got).toEqual(VACANT_DEMO_UNIT_IDS.slice(0, 5));
  });

  it("every one with a smart lock on its door gets a code the demo door opens; a key-box flat has no door to open", async () => {
    const s = services(orm);
    const stays = new NewStayService(orm.em, s.conversations);
    const devices = new DevicesService(orm.em, s.bus);
    const free = async () => {
      let n = 0;
      for (const unit of VACANT_DEMO_UNIT_IDS) if (!(await orm.em.fork().count(ReservationSchema, { unit }))) n++;
      return n;
    };
    for (let n = await free(); n > 0; n--) await stays.create({ name: `Guest ${n}`, channel: "direct" });
    expect(await free()).toBe(0);
    const doors: string[] = [];
    for (const unitId of VACANT_DEMO_UNIT_IDS) {
      const r = await orm.em.fork().findOneOrFail(ReservationSchema, { unit: unitId });
      const conv = await orm.em.fork().findOneOrFail(ConversationSchema, { reservation: r.id });
      const { unit } = await s.workflow.guestContext({ conversationId: conv.id, reservationId: r.id }, new Date(r.checkInAt.getTime() + 60_000));
      if (unit.access.door !== "smart_lock") {
        expect(unit.access.keyboxCode, unit.name).toMatch(/^\d+$/);
        await expect(devices.guestDoor(conv.id, { action: "open" }), unit.name).rejects.toMatchObject({ status: 422 });
        continue;
      }
      doors.push(unit.name);
      expect(unit.access.code, unit.name).toMatch(/^\d{6}$/);
      expect(await devices.guestDoor(conv.id, { action: "open" }), unit.name).toMatchObject({ stored: true, lock: { open: true } });
      expect(await devices.guestDoor(conv.id, { action: "wrong_code" }), unit.name).toMatchObject({ stored: true });
    }
    expect(doors).toHaveLength(16);
    expect(doors).toEqual(expect.arrayContaining(["Lindenhof Attic 41", "Lindenhof Courtyard 12", "Lindenhof Garden Flat 03", "Lindenhof Studio 13", "Lindenhof Studio 22", "Wühlischhof Studio 12", "Rochushof Courtyard Top 4"]));
  });

  it("once all are taken, a new guest is told it is full: no pack apartment, nothing shared, never Loft 31", async () => {
    const s = services(orm);
    const stays = new NewStayService(orm.em, s.conversations);
    const before = await orm.em.fork().count(ReservationSchema, {});
    expect(await stays.create({ name: "Late Guest", channel: "direct" })).toEqual({ full: true });
    expect(await orm.em.fork().count(ReservationSchema, {})).toBe(before);
    const demo = await orm.em.fork().find(ReservationSchema, { sourcePms: "stayfix-demo" }, { fields: ["unit"] });
    const units = demo.map((r) => r.unit.id);
    expect(units.every((u) => VACANT_DEMO_UNIT_IDS.includes(u))).toBe(true);
    expect(new Set(units).size).toBe(units.length);
    expect(units).not.toContain(STORY_UNIT);
  });
});

describe("new guests at the same moment", () => {
  it("never get the same apartment: twenty flats for twenty, the rest are told it is full", async () => {
    await seedBase(orm);
    const s = services(orm);
    const stays = new NewStayService(orm.em, s.conversations);
    const made = await Promise.all(Array.from({ length: 22 }, (_, i) => stays.create({ name: `Rush ${i}`, channel: "direct" })));
    const ids = made.flatMap((m) => ("reservationId" in m ? [m.reservationId] : []));
    expect(ids).toHaveLength(20);
    expect(made.filter((m) => "full" in m)).toHaveLength(2);
    const units = (await orm.em.fork().find(ReservationSchema, { id: { $in: ids } }, { fields: ["unit"] })).map((r) => r.unit.id);
    expect(new Set(units)).toEqual(new Set(VACANT_DEMO_UNIT_IDS));
  });
});
