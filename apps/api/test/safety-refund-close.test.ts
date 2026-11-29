/** Pins which close paths refuse while the guest's refund is undecided, and which do not (yet). */
import type { MikroORM } from "@mikro-orm/postgresql";
import { ORGANISATION_ID, type Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { RefundsService } from "../src/domain/refunds.service.js";
import { StayTimesService } from "../src/domain/stay-times.service.js";
import { ReservationSchema } from "../src/entities/index.js";
import { CaseViewController } from "../src/http/case-view.controller.js";
import { CasesController } from "../src/http/cases.controller.js";
import { DecidersService } from "../src/domain/deciders.js";
import { CaseViewService } from "../src/read/case-view/service.js";
import { createTeam, createTestOrm, resetDb, services, tomorrowAt } from "./db.js";

const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
const tom: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };
const concierge: Actor = { type: "agent", agentId: "concierge" };
const UNDECIDED = "Anna's refund is not decided yet.";

let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});
beforeEach(async () => {
  await resetDb(orm);
  const em = orm.em.fork();
  await createTeam(em, { manager: ORGANISATION_ID, id: "t_gc", kind: "guest_communication", name: "Guest Communication", city: null, leadId: null, onDutyId: "lena", about: null, people: [{ id: "lena", name: "Lena Meyer" }] });
  await createTeam(em, { manager: ORGANISATION_ID, id: "t_m", kind: "property_management", name: "Maintenance Berlin", city: "Berlin", leadId: null, onDutyId: null, about: null, people: [{ id: "tom", name: "Tom Weber" }] });
  await em.flush();
});

async function world(playbookId = "no_hot_water", escalate = true) {
  const s = services(orm);
  const refunds = new RefundsService(orm.em, s.bus, s.conversations, s.cases, s.tickets, new DecidersService(orm.em));
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water in the shower.", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId, summary: "No hot water" }, concierge);
  if (escalate) await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
  await refunds.propose(c.id, { amountCents: 3000, reason: "Cold shower" }, lena);
  const api = new CaseViewController(new CaseViewService(orm.em), orm.em, s.cases, s.workflow, s.conversations, s.relocation, s.bus, refunds, s.closing);
  const cases = new CasesController(s.cases, s.workflow, s.relocation, refunds, s.closing);
  const status = async () => (await s.cases.get(c.id)).status;
  return { s, refunds, conv, c, api, cases, status };
}

/** The case's repair marked done: the guest is asked whether it is fixed. */
async function repairDone(w: Awaited<ReturnType<typeof world>>) {
  const fix = (await w.s.tickets.list({ caseId: w.c.id })).find((t) => t.guestFacing)!;
  await w.s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  await w.s.tickets.changeStatus(fix.id, { to: "done" }, tom);
}

describe("closing while the guest's refund is undecided", () => {
  it("the case is undecided after a refund is proposed", async () => {
    const w = await world();
    expect(await w.refunds.refundUndecided(w.c.id)).toBe(UNDECIDED);
  });

  it.each(["resolved", "closed"] as const)("POST /cases/:id/close to %s is refused with 409 and the case stays open", async (to) => {
    const w = await world();
    const before = await w.status();
    await expect(w.api.close(w.c.id, { to }, lena)).rejects.toMatchObject({ status: 409, message: UNDECIDED });
    expect(await w.status()).toBe(before);
  });

  it("POST /cases/:id/close-without-answer is refused with 409 before anything else", async () => {
    const w = await world();
    await repairDone(w);
    const before = await w.status();
    await expect(w.cases.closeWithoutAnswer(w.c.id, {}, lena)).rejects.toMatchObject({ status: 409, message: UNDECIDED });
    expect(await w.status()).toBe(before);
  });

  it("once decided, POST /cases/:id/close resolves", async () => {
    const w = await world();
    const [d] = await w.refunds.ofCase(w.c.id);
    await w.refunds.decide(d!.id, { outcome: "approve" }, lena);
    await w.api.close(w.c.id, { to: "resolved" }, lena);
    expect(await w.status()).toBe("resolved");
  });

  // Today's behaviour of the paths that do not check: each one closes the case with the refund open.
  it("workflow.resolve resolves it today", async () => {
    const w = await world();
    await w.s.workflow.resolve({ caseId: w.c.id, guestConfirmed: false }, lena);
    expect(await w.status()).toBe("resolved");
    expect(await w.refunds.refundUndecided(w.c.id)).toBe(UNDECIDED);
  });

  it("cases.setStatus to closed closes it today", async () => {
    const w = await world();
    await w.s.cases.setStatus(w.c.id, "closed", lena);
    expect(await w.status()).toBe("closed");
  });

  it("the guest's yes to “is it fixed?” (answerConfirm) resolves it today", async () => {
    const w = await world();
    await repairDone(w);
    expect(await w.s.workflow.answerConfirm(w.c.id, "yes")).toBe("confirmed");
    expect(await w.status()).toBe("resolved");
    expect(await w.refunds.refundUndecided(w.c.id)).toBe(UNDECIDED);
  });

  it("moving the guest (relocation) resolves it today", async () => {
    const w = await world();
    await w.s.relocation.relocate(w.c.id, { unitId: "u2" }, lena);
    expect(await w.status()).toBe("resolved");
    expect(await w.refunds.refundUndecided(w.c.id)).toBe(UNDECIDED);
  });

  it("a later check-out settled by Fixie (stay-times) resolves its own case today", async () => {
    const em = orm.em.fork();
    const r = await em.findOneOrFail(ReservationSchema, "r1");
    const out = new Date(tomorrowAt(10).getTime() + 86_400_000);
    r.checkOutAt = out;
    r.departureDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(out);
    r.checkOutTime = "10:00";
    await em.flush();
    const w = await world("early_checkin", false);
    const stayTimes = new StayTimesService(orm.em, w.s.bus, w.s.cases, w.s.tickets, w.s.conversations);
    const res = await stayTimes.change(w.conv.id, { change: "late_check_out", time: "11:00" }, concierge);
    expect(res).toMatchObject({ changed: true, caseId: w.c.id });
    expect(await w.status()).toBe("resolved");
    expect(await w.refunds.refundUndecided(w.c.id)).toBe(UNDECIDED);
  });

  it.todo("workflow.resolve refuses while the guest's refund is undecided (the guard inside the close, in its transaction)");
  it.todo("cases.setStatus to resolved or closed refuses while the guest's refund is undecided");
  it.todo("the guest's yes to “is it fixed?” (answerConfirm) leaves the case open while the guest's refund is undecided");
  it.todo("moving the guest (relocation) does not resolve the case while the guest's refund is undecided");
  it.todo("a check-in or check-out settled by Fixie (stay-times) does not resolve its case while the guest's refund is undecided");
});
