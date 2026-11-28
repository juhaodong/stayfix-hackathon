/** Pins the visit rule on starting a job: a move to in_progress refuses a job whose visit nobody was in for; an external partner neither cancels a job nor puts it back to do. */
import type { MikroORM } from "@mikro-orm/postgresql";
import { ORGANISATION_ID, type Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { OwnersService } from "../src/domain/owners.service.js";
import { VisitsService } from "../src/domain/visits/visits.service.js";
import { JobsController } from "../src/http/jobs.controller.js";
import { AccessService } from "../src/http/access.js";
import { JobViewService } from "../src/read/job-view.js";
import { createTeam, createTestOrm, resetDb, services } from "./db.js";

const tom: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };
const concierge: Actor = { type: "agent", agentId: "concierge" };
const MISSED = "Nobody was in and the guest did not allow the key: a colleague books a new time first.";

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
  await createTeam(em, { manager: ORGANISATION_ID, id: "t_m", kind: "property_management", name: "Maintenance Berlin", city: "Berlin", leadId: null, onDutyId: null, about: null, people: [{ id: "tom", name: "Tom Weber" }] });
  await em.flush();
});

/** After the guest's stay: nobody stays then, so the visit is booked with the key. */
const afterStay = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

async function world() {
  const s = services(orm);
  const visits = new VisitsService(orm.em, s.bus, s.tickets, s.workflow);
  const access = { isExternal: async (id: string) => id === "kai" } as unknown as AccessService;
  const jobs = new JobsController(s.tickets, new OwnersService(orm.em, s.bus, s.tickets), new JobViewService(orm.em, s.conversations), visits, access, null as never);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
  const fix = tickets.find((t) => t.guestFacing)!;
  await s.tickets.assign(fix.id, { assignee: "Tom Weber" }, tom);
  const move = (to: "in_progress" | "blocked" | "done" | "acknowledged" | "cancelled" | "todo", extra: object = {}, by: Actor = tom) => jobs.move(fix.key, { to, ...extra }, by);
  const status = async () => (await s.tickets.get(fix.id)).status;
  return { s, visits, fix, move, status };
}

describe("starting a job against its visit", () => {
  it("a job with no visit starts", async () => {
    const w = await world();
    await w.move("in_progress");
    expect(await w.status()).toBe("in_progress");
  });

  it("a booked visit lets the job start", async () => {
    const w = await world();
    const a = await w.visits.record(w.fix.key, { options: [{ start: afterStay(4) }], personId: "tom" }, tom);
    expect(a.status).toBe("booked");
    await w.move("in_progress");
    expect(await w.status()).toBe("in_progress");
  });

  it("nobody was in and nobody entered: the move to in_progress is refused with 422, by key and by id; nothing changes", async () => {
    const w = await world();
    await w.visits.record(w.fix.key, { options: [{ start: afterStay(4) }], personId: "tom" }, tom);
    const before = await w.status();
    const missed = await w.visits.missed(w.fix.key, { entered: false }, tom);
    expect(missed.status).toBe("missed");
    await expect(w.move("in_progress")).rejects.toMatchObject({ status: 422, message: MISSED });
    await expect(w.s.tickets.changeStatus(w.fix.id, { to: "in_progress" }, tom)).rejects.toMatchObject({ status: 422, message: MISSED });
    expect(await w.status()).toBe(before);
  });

  it("after a missed visit only the start is refused: on hold and done still move", async () => {
    const w = await world();
    await w.visits.record(w.fix.key, { options: [{ start: afterStay(4) }], personId: "tom" }, tom);
    await w.visits.missed(w.fix.key, { entered: false }, tom);
    await w.move("blocked", { reason: "Waiting for a new time", hold: { kind: "other", text: "Waiting for a new time" } });
    expect(await w.status()).toBe("blocked");
    await w.move("done");
    expect(await w.status()).toBe("done");
  });

  it("a new time booked after the missed visit lets the job start again", async () => {
    const w = await world();
    await w.visits.record(w.fix.key, { options: [{ start: afterStay(4) }], personId: "tom" }, tom);
    await w.visits.missed(w.fix.key, { entered: false }, tom);
    const again = await w.visits.record(w.fix.key, { options: [{ start: afterStay(5) }], personId: "tom" }, tom);
    expect(again.status).toBe("booked");
    await w.move("in_progress");
    expect(await w.status()).toBe("in_progress");
  });

  it("in with the key: the missed visit starts the job itself", async () => {
    const w = await world();
    await w.visits.record(w.fix.key, { options: [{ start: afterStay(4) }], personId: "tom" }, tom);
    const a = await w.visits.missed(w.fix.key, { entered: true }, tom);
    expect(a.status).toBe("booked");
    expect(await w.status()).toBe("in_progress");
  });

  it("the rule lives in TicketsService.changeStatus: any caller but the system is refused after a missed visit", async () => {
    const w = await world();
    await w.visits.record(w.fix.key, { options: [{ start: afterStay(4) }], personId: "tom" }, tom);
    await w.visits.missed(w.fix.key, { entered: false }, tom);
    await expect(w.s.tickets.changeStatus(w.fix.id, { to: "in_progress" }, concierge)).rejects.toMatchObject({ status: 422, message: MISSED });
    await w.s.tickets.changeStatus(w.fix.id, { to: "in_progress" }, { type: "system" });
    expect(await w.status()).toBe("in_progress");
  });
});

describe("an external partner's moves", () => {
  const kai: Actor = { type: "staff", staffId: "kai", name: "Kai Braun" };

  it("cannot cancel a job or put it back to do: 422, nothing changes", async () => {
    const w = await world();
    const before = await w.status();
    await expect(w.move("cancelled", {}, kai)).rejects.toMatchObject({ status: 422 });
    await expect(w.move("todo", {}, kai)).rejects.toMatchObject({ status: 422 });
    expect(await w.status()).toBe(before);
  });

  it("still moves the job through its work; a colleague of the team may cancel it", async () => {
    const w = await world();
    await w.move("in_progress", {}, kai);
    expect(await w.status()).toBe("in_progress");
    await w.move("cancelled", { reason: "Not needed" });
    expect(await w.status()).toBe("cancelled");
  });
});
