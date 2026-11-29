import type { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { guestDoorCode } from "../src/domain/access-codes.js";
import { DevicesService } from "../src/domain/devices.service.js";
import { NewStayService } from "../src/domain/new-stay.js";
import { ConversationSchema, FloorPlanSchema, PlanMarkerSchema, ReservationSchema, UnitSchema } from "../src/entities/index.js";
import { seedBase } from "../src/seed/base.js";
import { VACANT_DEMO_UNIT_IDS } from "../src/seed/pack.js";
import { createTestOrm, services } from "./db.js";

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
    expect(VACANT_DEMO_UNIT_IDS).toHaveLength(8);
    const em = orm.em.fork();
    const units = await em.find(UnitSchema, { id: { $in: [...VACANT_DEMO_UNIT_IDS] } }, { populate: ["owner", "building"] });
    expect(units).toHaveLength(8);
    for (const u of units) {
      expect(u.owner, u.name).toBeTruthy();
      expect(u.equipmentAndAmenities.length, u.name).toBeGreaterThan(3);
      expect(await em.count(ReservationSchema, { unit: u.id }), u.name).toBe(0);
      const floor = await em.findOneOrFail(FloorPlanSchema, { unit: u.id });
      expect(await em.count(PlanMarkerSchema, { floor: floor.id }), u.name).toBeGreaterThan(3);
    }
    expect(new Set(units.map((u) => u.building.id)).size).toBeGreaterThan(1);
    const washer = units.flatMap((u) => u.equipmentAndAmenities).find((e) => e.name === "Washing machine" && e.brand === "Bosch")!;
    expect(washer.instructions.map((i) => i.name)).toContain("Wool / hand wash");
  });

  it("each new guest gets the next free one, with a door code that works, before any shared apartment", async () => {
    const s = services(orm);
    const stays = new NewStayService(orm.em, s.conversations);
    const got: string[] = [];
    for (const name of ["Ada One", "Ben Two", "Cleo Three", "Dan Four", "Eve Five"]) {
      const { reservationId } = (await stays.create({ name, channel: "direct" }))!;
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
    expect(doors.sort()).toEqual(["Lindenhof Attic 41", "Lindenhof Courtyard 12", "Lindenhof Garden Flat 03", "Lindenhof Studio 13"]);
  });
});
