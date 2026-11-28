import type { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { allSecrets } from "../src/domain/access-codes.js";
import { ApartmentFilesService } from "../src/domain/apartment-files.service.js";
import { ApartmentFileSchema, FileChunkSchema, FloorPlanSchema, UnitSchema } from "../src/entities/index.js";
import { seedBase } from "../src/seed/base.js";
import { createTestOrm, recordingBus } from "./db.js";

let orm: MikroORM;

beforeAll(async () => {
  orm = await createTestOrm();
  await seedBase(orm);
});
afterAll(async () => {
  await orm?.close();
});

describe("every apartment's files and plan", () => {
  it("has a floor plan, a check-in guide, house rules, a Wi-Fi card, the building and waste sheet and an emergency sheet", async () => {
    const em = orm.em.fork();
    const units = await em.find(UnitSchema, {});
    expect(units.length).toBeGreaterThanOrEqual(18);
    for (const u of units) {
      const files = await em.find(ApartmentFileSchema, { unit: u.id });
      expect(files.map((f) => f.kind), u.name).toEqual(expect.arrayContaining(["check_in", "house_rules"]));
      expect(files.map((f) => f.title), u.name).toEqual(expect.arrayContaining(["Wi-Fi card", "Building and waste", "Emergency sheet"]));
      expect(await em.count(FloorPlanSchema, { unit: u.id }), u.name).toBeGreaterThan(0);
      const guides = u.equipmentAndAmenities.filter((e) => e.type === "equipment" && e.instructions.length);
      if (guides.length) expect(files.some((f) => f.kind === "manual"), u.name).toBe(true);
    }
  });

  it("carry no door code, key box code or Wi-Fi password in any page", async () => {
    const em = orm.em.fork();
    const secrets = (await allSecrets(em)).filter((s) => s.length >= 4);
    const text = (await em.find(FileChunkSchema, {})).map((c) => c.text).join("\n");
    expect(secrets.length).toBeGreaterThan(10);
    expect(secrets.filter((s) => new RegExp(`(^|[^0-9A-Za-z])${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^0-9A-Za-z]|$)`).test(text))).toEqual([]);
  });

  it("reach Fixie for a guest: the Garden Flat's washing machine guide and its emergency sheet", async () => {
    const files = new ApartmentFilesService(orm.em, recordingBus(orm).bus);
    const wool = await files.search("unt-f781c5368a2e", "wool", { guestSafe: true });
    expect(wool[0]?.fileTitle).toMatch(/^Washing machine · AEG/);
    const fuse = await files.search("unt-f781c5368a2e", "fuse box", { guestSafe: true });
    expect(fuse.map((h) => h.fileTitle)).toContain("Emergency sheet");
  });
});
