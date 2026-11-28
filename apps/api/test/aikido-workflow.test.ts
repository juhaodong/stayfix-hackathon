/**
 * Job commands refuse what their checks are for, whichever way they come: a missed visit does not
 * start, a cancelled refund payment does not come back, a scope names its own places, and an owner's
 * answer on an old price does not decide the new one.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DecisionsService } from "../src/decisions/decisions.service.js";
import { RefundsService } from "../src/domain/refunds.service.js";
import { AppointmentSchema, DecisionSchema, TicketSchema } from "../src/entities/index.js";
import { AccessService } from "../src/http/access.js";
import { DecidersService } from "../src/domain/deciders.js";
import { OwnerPortalService } from "../src/read/owner-portal.service.js";
import { createTestOrm, resetDb, services } from "./db.js";

const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
const helga: Actor = { type: "owner", ownerId: "o1", name: "Helga Test" };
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

const job = (s: ReturnType<typeof services>, extra: Partial<Parameters<ReturnType<typeof services>["tickets"]["create"]>[0]> = {}) =>
  s.tickets.create({ caseId: null, title: "Fix the boiler", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false, ...extra }, lena);

describe("a missed visit", () => {
  it("does not start on any colleague's move, an accepted suggestion's included; the system may", async () => {
    const s = services(orm);
    const t = await job(s);
    const em = orm.em.fork();
    em.create(AppointmentSchema, { id: "apt-000000000001", ticket: t.id, status: "missed", entryAsked: false, nobodyStays: false });
    await em.flush();
    await expect(s.tickets.changeStatus(t.id, { to: "in_progress" }, lena)).rejects.toMatchObject({ status: 422 });
    expect((await orm.em.fork().findOneOrFail(TicketSchema, t.id)).status).toBe("todo");
    expect((await s.tickets.changeStatus(t.id, { to: "in_progress" }, system)).status).toBe("in_progress");
  });
});

describe("a cancelled refund payment", () => {
  it("does not come back, by reopen or by a move", async () => {
    const s = services(orm);
    const t = await job(s, { team: "guest_communication", playbookStep: "pay_refund:dec-000000000001" });
    await s.tickets.changeStatus(t.id, { to: "cancelled" }, system);
    await expect(s.tickets.reopen(t.id, { reason: "again", slaMinutes: 60 }, lena)).rejects.toMatchObject({ status: 422 });
    await expect(s.tickets.changeStatus(t.id, { to: "todo" }, lena)).rejects.toMatchObject({ status: 422 });
    expect((await orm.em.fork().findOneOrFail(TicketSchema, t.id)).status).toBe("cancelled");
  });
});

describe("a job's scope", () => {
  it("a building's names apartments of that building, a stay's the stay's apartment", async () => {
    const s = services(orm);
    for (const scope of [
      { kind: "building" as const, buildingId: "b1", unitIds: [] },
      { kind: "building" as const, buildingId: "b_other", unitIds: ["u1"] },
      { kind: "building" as const, buildingId: "b1", unitIds: ["u1", "u_nowhere"] },
      { kind: "reservation" as const, reservationId: "r1", unitId: "u2" },
    ]) {
      await expect(job(s, { scope })).rejects.toMatchObject({ status: 400 });
    }
    const t = await job(s, { scope: { kind: "reservation", reservationId: "r1", unitId: "u1" } });
    await expect(s.tickets.changeScope(t.id, { scope: { kind: "building", buildingId: "b_other", unitIds: ["u1", "u2"] }, reason: "x" }, lena)).rejects.toMatchObject({ status: 400 });
    expect((await s.tickets.changeScope(t.id, { scope: { kind: "building", buildingId: "b1", unitIds: ["u1", "u2"] }, reason: "x" }, lena)).scope).toMatchObject({ kind: "building" });
  });
});

describe("an owner's answer", () => {
  it("on an old price is refused; the old ask is withdrawn when a new one replaces it", async () => {
    const s = services(orm);
    const t = await job(s);
    await s.owners.estimate(t.id, { amountEur: 400 }, lena);
    const first = await orm.em.fork().findOneOrFail(DecisionSchema, { ticketId: t.id, status: "open" });
    await s.owners.estimate(t.id, { amountEur: 2000 }, lena);
    expect((await orm.em.fork().findOneOrFail(DecisionSchema, first.id)).status).toBe("withdrawn");
    const portal = new OwnerPortalService(orm.em);
    const decisions = new DecisionsService(orm.em, s.owners, new RefundsService(orm.em, s.bus, s.conversations, s.cases, s.tickets, new DecidersService(orm.em)), portal, new AccessService(orm.em), new DecidersService(orm.em));
    await expect(decisions.decide(first.id, { outcome: "approve" }, helga, null)).rejects.toMatchObject({ status: 409 });
    await expect(s.owners.decide(t.id, "o1", { approved: true }, helga, first.id)).rejects.toMatchObject({ status: 409 });
    expect((await orm.em.fork().findOneOrFail(DecisionSchema, { ticketId: t.id, status: "open" })).amountCents).toBe(200_000);
  });
});
