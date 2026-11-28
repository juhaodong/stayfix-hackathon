/**
 * The data pack's team notes (`operationalInfo.notes` on every layer) are the team's, as written: some
 * name codes in plain text. What the guest reads (the concierge's stay, the guest app's session) and what
 * the owner reads (the owner portal) never carries a note or a code; the conversations' history is stored
 * with its codes masked.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MessageSchema } from "../src/entities/index.js";
import { OwnerPortalService } from "../src/read/owner-portal.service.js";
import { readPack } from "../src/seed/pack.js";
import { seedBase } from "../src/seed/base.js";
import { createTestOrm, services } from "./db.js";

let orm: MikroORM;
const pack = readPack();
const notes = [...pack.units, ...pack.buildings, ...pack.properties, ...pack.cities].flatMap((l) => (l.operationalInfo?.notes ? [l.operationalInfo.notes] : []));
const noteLines = notes.flatMap((n) => n.split("\n")).filter((l) => l.length > 25);
const codes = [...new Set([...pack.locks.accessCodes.map((a) => a.code), "2580", "4471", ...Object.values(pack.overlay.unitCodes).flatMap((c) => (c.keybox ? [c.keybox] : []))])];

beforeAll(async () => {
  orm = await createTestOrm();
  await seedBase(orm);
});
afterAll(async () => {
  await orm?.close();
});

const leaks = (json: string) => [...noteLines.filter((l) => json.includes(l)), ...codes.filter((c) => new RegExp(`(^|\\D)${c}(\\D|$)`).test(json))];

describe("the pack's team notes and codes", () => {
  it("never reach what a guest reads about their stay, before check-in day", async () => {
    const s = services(orm);
    for (const reservationId of ["rsv-3eeb36b503f1", "rsv-7d4f21c4d58c", "rsv-198d6c3f0eda", "rsv-e4c67947410e"]) {
      const conv = await s.conversations.findOrStart({ reservationId, channel: "app_chat" });
      const stay = await s.workflow.guestContext({ conversationId: conv.id, reservationId }, new Date(Date.now() - 30 * 86_400_000));
      expect(leaks(JSON.stringify(stay)), reservationId).toEqual([]);
    }
  });

  it("give the guest staying now only their own door code, never a note", async () => {
    const s = services(orm);
    const conv = await s.conversations.findOrStart({ reservationId: "rsv-3eeb36b503f1", channel: "app_chat" });
    const stay = await s.workflow.guestContext({ conversationId: conv.id, reservationId: "rsv-3eeb36b503f1" });
    const own = pack.locks.accessCodes.find((a) => a.reservationResourceId === "rsv-3eeb36b503f1")!.code;
    expect(stay.unit.access.code).toBe(own);
    const json = JSON.stringify({ ...stay, unit: { ...stay.unit, access: { ...stay.unit.access, code: null } } });
    expect(leaks(json)).toEqual([]);
    expect(stay.unit.equipment?.length).toBeGreaterThan(0);
  });

  it("never reach the owner portal", async () => {
    const portal = new OwnerPortalService(orm.em);
    for (const o of pack.people.filter((p) => p.type === "Owner")) expect(leaks(JSON.stringify(await portal.overview(o._id))), o.name).toEqual([]);
  });

  it("are masked in the conversations' history", async () => {
    const texts = (await orm.em.fork().find(MessageSchema, {})).map((m) => m.text).join("\n");
    expect(codes.filter((c) => new RegExp(`(^|\\D)${c}(\\D|$)`).test(texts))).toEqual([]);
    expect(texts).toContain("••••");
  });
});
