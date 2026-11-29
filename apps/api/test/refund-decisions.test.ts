import type { MikroORM } from "@mikro-orm/postgresql";
import { ORGANISATION_ID, type Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { RefundsService } from "../src/domain/refunds.service.js";
import { DecisionSchema, MessageSchema, ReservationChargeSchema, TicketSchema } from "../src/entities/index.js";
import { DecidersService } from "../src/domain/deciders.js";
import { createTeam, createTestOrm, resetDb, services } from "./db.js";

let orm: MikroORM;
const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
const jonas: Actor = { type: "staff", staffId: "jonas", name: "Jonas Becker" };
const fixie: Actor = { type: "agent", agentId: "copilot" };
const concierge: Actor = { type: "agent", agentId: "concierge" };

beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});

async function world() {
  await resetDb(orm);
  const em = orm.em.fork();
  await createTeam(em, { manager: ORGANISATION_ID, id: "t_gc", kind: "guest_communication", name: "Guest Communication", city: null, leadId: null, onDutyId: "lena", about: null, people: [{ id: "lena", name: "Lena Meyer" }] });
  await createTeam(em, { manager: ORGANISATION_ID, id: "t_gx", kind: "guest_experience", name: "Guest Experience", city: null, leadId: "jonas", onDutyId: null, about: null, people: [{ id: "jonas", name: "Jonas Becker" }] });
  await em.flush();
  const s = services(orm);
  const refunds = new RefundsService(orm.em, s.bus, s.conversations, s.cases, s.tickets, new DecidersService(orm.em));
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  return { s, refunds, conv, c };
}

describe("a refund is a decision on the stay", () => {
  let w: Awaited<ReturnType<typeof world>>;
  beforeEach(async () => {
    w = await world();
  });

  it("within the manager's limit the team decides: approved, the guest is told, the stay is charged, a job pays it", async () => {
    const d = await w.refunds.propose(w.c.id, { amountCents: 4500, reason: "A night without hot water" }, fixie);
    expect(d).toMatchObject({ kind: "refund", decider: "team", status: "open", amountCents: 4500, currency: "EUR", alreadyCents: 0, title: "Refund €45 for Anna", reservationId: "r1" });
    const decided = await w.refunds.decide(d.id, { outcome: "approve" }, lena);
    expect(decided).toMatchObject({ status: "decided", outcome: "approved", decidedBy: lena });
    const em = orm.em.fork();
    expect(await em.findOne(ReservationChargeSchema, { decisionId: d.id })).toMatchObject({ kind: "refund", amountCents: 4500, status: "pending" });
    const pay = await em.findOneOrFail(TicketSchema, { playbookStep: `pay_refund:${d.id}` });
    expect(pay).toMatchObject({ team: "guest_communication", title: "Pay refund €45 to Anna (Unit u1)" });
    // A system line, never Fixie (a colleague may be answering), translated like any rule line.
    expect(await em.find(MessageSchema, { conversation: w.conv.id, audience: "everyone", role: "agent" })).toEqual([]);
    const said = await em.find(MessageSchema, { conversation: w.conv.id, audience: "everyone", role: "system" });
    expect(said.map((m) => [m.text, m.ruleLine])).toContainEqual(["We are refunding €45 to the card you booked with. It reaches you within 5 working days.", true]);
    // Paying it marks the charge paid.
    await w.s.tickets.changeStatus(pay.id, { to: "done" }, lena);
    expect((await orm.em.fork().findOneOrFail(ReservationChargeSchema, { decisionId: d.id })).status).toBe("paid");
  });

  it("above the limit for the stay only a lead of Guest Experience or FinOps approves", async () => {
    const first = await w.refunds.propose(w.c.id, { amountCents: 6000, reason: "No hot water" }, lena);
    await w.refunds.decide(first.id, { outcome: "approve" }, lena);
    const more = await w.refunds.propose(w.c.id, { amountCents: 6000, reason: "Still no hot water" }, lena);
    expect(more).toMatchObject({ decider: "lead", alreadyCents: 6000, waitingFor: [{ id: "jonas", name: "Jonas Becker" }] });
    await expect(w.refunds.decide(more.id, { outcome: "approve" }, lena)).rejects.toThrow(/only a lead/);
    expect(await w.refunds.mayDecide(await orm.em.fork().findOneOrFail(DecisionSchema, more.id), lena)).toBe(false);
    await expect(w.refunds.decide(more.id, { outcome: "approve" }, jonas)).resolves.toMatchObject({ outcome: "approved" });
  });

  it("one open refund per case; declining says why, in a team note", async () => {
    const d = await w.refunds.propose(w.c.id, { amountCents: 3000, reason: "Cold shower" }, lena);
    await expect(w.refunds.propose(w.c.id, { amountCents: 2000, reason: "Again" }, lena)).rejects.toThrow(/already waits/);
    await expect(w.refunds.decide(d.id, { outcome: "decline" }, jonas)).rejects.toThrow(/why/);
    await w.refunds.decide(d.id, { outcome: "decline", note: "The boiler was fixed within the hour" }, jonas);
    const notes = await orm.em.fork().find(MessageSchema, { conversation: w.conv.id, audience: "team" });
    expect(notes.map((m) => m.text)).toContain("Jonas declined the refund of €30 for Anna: “The boiler was fixed within the hour”");
    expect(await orm.em.fork().count(ReservationChargeSchema, { kind: "refund" })).toBe(0);
  });

  it("“No refund” takes an open refund back and settles the guest's request", async () => {
    const d = await w.refunds.propose(w.c.id, { amountCents: 3000, reason: "Cold shower" }, fixie);
    await w.refunds.settleRefundRequest(w.c.id, { decision: "no_refund", text: "The water was back within the hour." }, lena);
    expect((await orm.em.fork().findOneOrFail(DecisionSchema, d.id)).status).toBe("withdrawn");
    expect(await w.refunds.refundUndecided(w.c.id)).toBeNull();
    expect(w.s.published.some((e) => e.type === "decision.withdrawn" && e.decisionId === d.id)).toBe(true);
  });

  it("while a refund is open the case is not closed", async () => {
    await w.refunds.propose(w.c.id, { amountCents: 3000, reason: "Cold shower" }, lena);
    expect(await w.refunds.refundUndecided(w.c.id)).toBe("Anna's refund is not decided yet.");
  });

  it("approves another amount within the limit; reads what the viewer may do; a stay that changed is read again", async () => {
    const d = await w.refunds.propose(w.c.id, { amountCents: 4500, reason: "No hot water" }, fixie);
    const [asLena] = await w.refunds.forViewer([d], lena);
    expect(asLena!.decide).toEqual({ you: true, lead: false, limitCents: 10000, alreadyCents: 0 });
    await expect(w.refunds.decide(d.id, { outcome: "approve", amountCents: 6000 }, lena)).resolves.toMatchObject({ amountCents: 6000, title: "Refund €60 for Anna" });
    // Asked while €60 was given: €30 more is fine; meanwhile someone else's refund changed the stay.
    const conv2 = await w.s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const more = await w.refunds.propose(w.c.id, { amountCents: 3000, reason: "Still cold" }, lena);
    expect(more.alreadyCents).toBe(6000);
    await orm.em.fork().nativeUpdate(DecisionSchema, { id: more.id }, { alreadyCents: 0 });
    await expect(w.refunds.decide(more.id, { outcome: "approve" }, lena)).rejects.toMatchObject({ status: 409 });
    expect((await orm.em.fork().findOneOrFail(DecisionSchema, more.id)).alreadyCents).toBe(6000);
    await expect(w.refunds.decide(more.id, { outcome: "approve" }, lena)).resolves.toMatchObject({ outcome: "approved" });
    expect(conv2.id).toBe(w.conv.id);
  });

  it("Fixie proposes a quarter of one night when asked in the room, kept within the asker's limit; the asker approves it", async () => {
    const room = { channel: "room" as const, staffId: "lena", name: "Lena Meyer", conversationId: w.conv.id };
    const p = await w.refunds.proposeForAsker({ reason: "Anna had no hot water for a night" }, room);
    expect(p).toMatchObject({ ok: true, amountEur: 30, waitsFor: "anyone in the team", yours: true, title: "Refund €30 for Anna" });
    const open = await orm.em.fork().findOneOrFail(DecisionSchema, { kind: "refund", status: "open" });
    expect(open.askedBy).toEqual({ type: "agent", agentId: "fixie" });
    await w.refunds.decide(open.id, { outcome: "approve" }, lena);
    // With €85 of the stay's €100 already given, Fixie's €30 would be the lead's: it keeps its suggestion within Lena's €15 left.
    await orm.em.fork().nativeUpdate(DecisionSchema, { id: open.id }, { amountCents: 8500 });
    expect(await w.refunds.proposeForAsker({ reason: "Still no hot water" }, room)).toMatchObject({ ok: true, amountEur: 15, yours: true });
    expect(await w.refunds.proposeForAsker({ reason: "x" }, { channel: "console", staffId: "lena" })).toMatchObject({ ok: false });
  });
});
