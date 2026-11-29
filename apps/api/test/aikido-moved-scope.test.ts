/**
 * A stay's job names the stay's apartment, or one the guest was moved out of: the moved guest's
 * case keeps the apartment it is about, and its hand-overs are scoped there.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { makeEvent } from "../src/domain/event-bus.js";
import { ReservationSchema, UnitSchema } from "../src/entities/index.js";
import { createTestOrm, resetDb, services } from "./db.js";

const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
const system: Actor = { type: "system" };

let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});
beforeEach(async () => {
  await resetDb(orm);
});

const stayJob = (s: ReturnType<typeof services>, unitId: string) =>
  s.tickets.create({ caseId: null, title: "Call the guest", description: "", team: "guest_communication", scope: { kind: "reservation", reservationId: "r1", unitId }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, lena);

describe("a moved stay's job", () => {
  it("may name the apartment the guest was moved out of, never another one", async () => {
    const s = services(orm);
    await expect(stayJob(s, "u2")).rejects.toMatchObject({ status: 400 });
    const em = orm.em.fork();
    const r = await em.findOneOrFail(ReservationSchema, "r1");
    r.unit = em.getReference(UnitSchema, "u2");
    await em.flush();
    await s.bus.run(async ({ emit }) => emit(makeEvent("reservation.relocated", system, { reservationId: "r1", caseId: "cas-000000000001", conversationId: "cnv-000000000001", fromUnitId: "u1", toUnitId: "u2" })));
    expect((await stayJob(s, "u1")).scope).toMatchObject({ kind: "reservation", unitId: "u1" });
    expect((await stayJob(s, "u2")).scope).toMatchObject({ kind: "reservation", unitId: "u2" });
    await expect(stayJob(s, "u_nowhere")).rejects.toMatchObject({ status: 400 });
  });
});
