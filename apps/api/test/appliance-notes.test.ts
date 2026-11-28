import type { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { UnitSchema } from "../src/entities/index.js";
import { seedBase } from "../src/seed/base.js";
import { createTestOrm, services } from "./db.js";

let orm: MikroORM;
const GARDEN_FLAT = { reservationId: "rsv-02979f46a940", unitId: "unt-f781c5368a2e" };
const KANALBLICK_LOFT = "unt-01c572fed84c";

beforeAll(async () => {
  orm = await createTestOrm();
  await seedBase(orm);
});
afterAll(async () => {
  await orm?.close();
});

describe("the pack's appliances with a model and how to use them", () => {
  it("reach the concierge's stay: Garden Flat 02's washing machine says its wool programme", async () => {
    const s = services(orm);
    const conv = await s.conversations.findOrStart({ reservationId: GARDEN_FLAT.reservationId, channel: "app_chat" });
    const stay = await s.workflow.guestContext({ conversationId: conv.id, reservationId: GARDEN_FLAT.reservationId });
    const washer = stay.unit.equipment?.find((e) => e.name === "Washing machine");
    expect(washer?.instructions.join(" ")).toMatch(/^Cotton: .*Wool \/ Silk: Wool and silk at 30 °C/);
    expect(stay.unit.equipment?.map((e) => e.name)).toEqual(expect.arrayContaining(["Induction hob", "Oven", "Smart TV", "Filter coffee machine"]));
  });

  it("keep what the pack says about them: a model it names stays, a machine out of order stays out of order", async () => {
    const em = orm.em.fork();
    const loft = await em.findOneOrFail(UnitSchema, KANALBLICK_LOFT);
    expect(loft.equipmentAndAmenities.find((e) => e.name === "Washing machine")).toMatchObject({ brand: "Miele", model: "WCA 030", status: "out_of_order" });
    expect(loft.equipmentAndAmenities.find((e) => e.name === "Dryer")!.instructions.map((i) => i.name)).toContain("Lint filter");
  });
});
