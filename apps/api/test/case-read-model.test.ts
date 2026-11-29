/**
 * The case read model under `/cases*`. Every route's answer parses with its contract
 * (`case-view.ts`), the chat never carries a team note, and the commands under `/cases/:id/*`
 * change what they name.
 */
import { RefundsService } from "../src/domain/refunds.service.js";
import { DecidersService } from "../src/domain/deciders.js";
import type { MikroORM } from "@mikro-orm/postgresql";
import * as C from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CaseSchema } from "../src/entities/index.js";
import { CaseViewController } from "../src/http/case-view.controller.js";
import { CasesController } from "../src/http/cases.controller.js";
import { jobTeamOf } from "../src/domain/routing.js";
import { CaseViewService } from "../src/read/case-view/service.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTeam, createTestOrm, resetDb, services, settle as wait } from "./db.js";

const concierge: C.Actor = { type: "agent", agentId: "concierge" };
const lena = { type: "staff", staffId: "lena", name: "Lena Meyer" } as const;
const jonas = { type: "staff", staffId: "jonas", name: "Jonas Becker" } as const;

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
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_c", kind: "guest_communication", name: "Guest Communication", city: null, people: [{ id: "lena", name: "Lena Meyer" }, { id: "jonas", name: "Jonas Becker" }], onDutyId: "lena", leadId: "jonas" });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_m", kind: "property_management", name: "Maintenance Berlin", city: "Berlin", people: [{ id: "tom", name: "Tom Weber" }] });
  await em.flush();
});

async function boiler() {
  const s = services(orm);
  const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water in the shower.", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: true }, concierge);
  await settle();
  const refunds = new RefundsService(orm.em, s.bus, s.conversations, s.cases, s.tickets, new DecidersService(orm.em));
  const api = new CaseViewController(new CaseViewService(orm.em), orm.em, s.cases, s.workflow, s.conversations, s.relocation, s.bus, refunds, s.closing);
  const cases = new CasesController(s.cases, s.workflow, s.relocation, refunds, s.closing);
  return { s, settle, conv, c, api, cases };
}

it("a Berlin apartment's job is the Berlin team's even when the manager's Vienna team comes first", () => {
  const team = (id: string, kind: string, city: string | null) => ({ id, kind, city, manager: { id: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f" } });
  // The seed's order, as the database gave it: Vienna first.
  const teams = [team("t_maint_vienna", "property_management", "Vienna"), team("t_maint_berlin", "property_management", "Berlin")];
  expect(jobTeamOf(teams, { team: "property_management", scope: { kind: "unit" } }, "Berlin", "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f")?.id).toBe("t_maint_berlin");
  expect(jobTeamOf(teams, { team: "property_management", scope: { kind: "building" }, case: { wholeBuilding: true } }, "Berlin", "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f")?.id).toBe("t_maint_berlin");
  expect(jobTeamOf(teams, { team: "property_management", scope: { kind: "unit" } }, "Vienna", "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f")?.id).toBe("t_maint_vienna");
});
it("names other work in the Apartment tab after the team routing gives it: the apartment's city, not the manager's first team of that kind", async () => {
  // Arbio also has a maintenance team in another city (the test seed's "Test cast", made first).
  const { s, c, api } = await boiler();
  await s.tickets.create({ caseId: null, title: "Dishwasher leaks", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, lena);
  const apt = C.CaseApartment.parse(await api.apartment(c.id, lena));
  expect(apt.otherWork.find((w) => w.title === "Dishwasher leaks")).toMatchObject({ team: "Maintenance Berlin" });
});

it("answers every read with its contract", async () => {
  const { c, conv, api } = await boiler();
  const list = C.CaseList.parse(await api.list({ scope: "all" }, lena));
  expect(list.items.some((x) => x.caseId === c.id)).toBe(true);
  expect(C.CaseList.parse(await api.list({ conversationId: conv.id }, lena)).items[0]?.caseId).toBe(c.id);
  const raw = await api.view(c.id, {}, lena);
  // One source each: the open decisions are `events` of kind "decision", who was asked
  // to answer is `askedToAnswer`; no second copy to drift.
  expect(raw).not.toHaveProperty("decisions");
  expect(raw.composer).not.toHaveProperty("hint");
  const view = C.CaseView.parse(raw);
  expect(view).toMatchObject({ caseId: c.id, conversationId: conv.id, origin: "guest", caseStatus: expect.any(String) });
  expect(view.name).toBe(`${view.card.place} · ${view.key}`);
  expect(view.composer.sendLabel).toMatch(/^Send to /);
  C.CaseWork.parse(await api.work(c.id, {}, lena));
  C.CaseMessage.array().parse(await api.messages(c.id, lena));
  C.CaseStay.parse(await api.stay(c.id));
  C.CaseApartment.parse(await api.apartment(c.id, lena));
});

it("never puts a team note in the chat; the Work tab has it", async () => {
  const { c, api } = await boiler();
  await api.note(c.id, { text: "Owner prefers Vaillant parts." }, jonas);
  await api.post(c.id, { text: "Hi, Lena here. A technician is on the way.", audience: "everyone" }, lena);
  const chat = await api.messages(c.id, lena);
  expect(chat.some((m) => m.text.includes("Vaillant"))).toBe(false);
  expect(chat.some((m) => m.text.includes("technician is on the way"))).toBe(true);
  const work = await api.work(c.id, {}, lena);
  expect(work.teamNotes.some((n) => n.text.includes("Vaillant") && n.author.name === "Jonas Becker")).toBe(true);
});

it("shows a private question to Fixie only to the one who asked", async () => {
  const { c, api } = await boiler();
  await api.post(c.id, { text: "Is the boiler under warranty?", audience: "private" }, lena);
  expect((await api.messages(c.id, lena)).some((m) => m.audience === "private" && m.text.includes("warranty"))).toBe(true);
  expect((await api.messages(c.id, jonas)).some((m) => m.text.includes("warranty"))).toBe(false);
});

it("runs the commands that moved under /cases/:id", async () => {
  const { s, c, api } = await boiler();
  await api.setSeverity(c.id, { to: "high" }, lena);
  expect((await s.cases.get(c.id)).severity).toBe("high");
  await api.setGuestStatus(c.id, { guestStatus: "We are on it." }, lena);
  expect((await s.cases.get(c.id)).guestStatus).toBe("We are on it.");
  await api.addMember(c.id, { staffId: "jonas" }, lena);
  expect((await api.view(c.id, {}, lena)).members.some((m) => m.id === "jonas")).toBe(true);
  await api.removeMember(c.id, "jonas", lena);
  expect((await api.view(c.id, {}, lena)).members.some((m) => m.id === "jonas")).toBe(false);
  await expect(api.addMember(c.id, { staffId: "nobody" }, lena)).rejects.toMatchObject({ status: 404 });
});

it("refuses to put the guest's answers in the hands of someone who is no colleague", async () => {
  const { s, conv } = await boiler();
  await expect(s.conversations.setMode(conv.id, { mode: "human", assigneeId: "nobody" }, { type: "system" })).rejects.toMatchObject({ status: 422 });
});

it("says what the case board says: the same rows, the same card, the same Work: everything the panel reads", async () => {
  const { c, api } = await boiler();
  const views = new CaseViewService(orm.em);
  const viewer = { staffId: "lena", name: "Lena Meyer" };
  const board = await views.board({ scope: "all" }, viewer);
  const list = await api.list({ scope: "all" }, lena);
  const old = [...board.needsYou, ...(board.waitingForOthers ?? []), ...board.onTrack, ...board.closedToday].map((x) => x.caseId);
  expect(list.items.map((x) => x.caseId)).toEqual(old);
  expect(list.chats).toEqual(board.chatting);
  const detail = await views.detail(c.id, viewer, {});
  const view = await api.view(c.id, {}, lena);
  expect(view.card).toEqual(detail.card);
  expect(view.answering).toEqual(detail.assignee);
  expect(view.members).toEqual(detail.group?.members ?? []);
  expect(view.events).toEqual(detail.group?.events ?? []);
  // Everything the console's adapter (toPanelCase) reads back into the panel's shape.
  expect(view.room).toEqual(detail.members);
  expect(view.subtitle).toBe(detail.subtitle);
  expect({ unitId: view.unitId, unitCode: view.unitCode }).toEqual({ unitId: detail.unitId, unitCode: detail.unitCode });
  expect(view.pulledIn ?? null).toEqual(detail.pulledIn ?? null);
  expect(view.askedToAnswer ?? []).toEqual(detail.askedToAnswer ?? []);
  expect(view.guestWaiting ?? false).toBe(detail.guestWaiting ?? false);
  expect(view.jobs ?? []).toEqual(detail.group?.jobs ?? []);
  expect(view.jobTitles).toEqual(detail.jobTitles ?? []);
  expect(view.status.word).toBe(detail.status);
  expect(view.closed).toBe(!!detail.closed);
  const work = await api.work(c.id, {}, lena);
  expect(work.callouts).toEqual(detail.fix.callouts);
  expect(work.steps).toEqual(detail.fix.steps);
  expect(work.next.map((n) => n.ticketId)).toEqual(detail.fix.next.map((n) => n.ticketId));
  expect(work.lead ?? null).toEqual(detail.fix.lead ?? null);
  expect(work.lines).toEqual(detail.fix.lines ?? []);
  expect(work.main ?? null).toEqual(detail.fix.main ?? null);
  expect(work.next.map(({ status: _s, ...n }) => n)).toEqual(detail.fix.next);
  expect({ inHouse: work.guestInHouse, waitsFor: work.guestWaitsFor, close: work.closeWithoutAnswer }).toEqual({ inHouse: detail.fix.guestInHouse, waitsFor: detail.fix.guestWaitsFor, close: detail.fix.closeWithoutAnswer });
});

describe("the commands that act on what was read check basedOn", () => {
  const stale = { status: 409, message: "This case changed since you read it. Read it again." };
  /** A reading, then the guest writes: the reading is stale. */
  async function staleReading() {
    const b = await boiler();
    const read = (await b.api.view(b.c.id, {}, lena)).basedOn;
    await b.s.conversations.post(b.conv.id, { role: "guest", text: "Any news?", audience: "everyone" }, { type: "guest" });
    await b.settle();
    const fresh = (await b.api.view(b.c.id, {}, lena)).basedOn;
    expect(fresh).toBeGreaterThan(read);
    return { ...b, read, fresh };
  }

  it("set-severity and set-guest-status: a stale reading is refused, nothing changes; a fresh one passes", async () => {
    const { s, c, api, read, fresh } = await staleReading();
    const before = await s.cases.get(c.id);
    await expect(api.setSeverity(c.id, { to: "high", basedOn: read }, lena)).rejects.toMatchObject(stale);
    await expect(api.setGuestStatus(c.id, { guestStatus: "Soon.", basedOn: read }, lena)).rejects.toMatchObject(stale);
    expect(await s.cases.get(c.id)).toMatchObject({ severity: before.severity, guestStatus: before.guestStatus });
    await api.setSeverity(c.id, { to: "high", basedOn: fresh }, lena);
    expect((await s.cases.get(c.id)).severity).toBe("high");
  });

  it("close: a stale reading is refused and the case stays open; a fresh one closes it", async () => {
    const { s, c, api, read } = await staleReading();
    await expect(api.close(c.id, { to: "resolved", basedOn: read }, lena)).rejects.toMatchObject(stale);
    expect((await s.cases.get(c.id)).status).not.toBe("resolved");
    const now = (await api.view(c.id, {}, lena)).basedOn;
    await api.close(c.id, { to: "resolved", basedOn: now }, lena);
    expect((await s.cases.get(c.id)).status).toBe("resolved");
  });

  it("move-guest and close-without-answer: a stale reading is refused before anything else", async () => {
    const { c, api, cases, read } = await staleReading();
    await expect(api.moveGuest(c.id, { unitId: "u2", basedOn: read }, lena)).rejects.toMatchObject(stale);
    await expect(cases.closeWithoutAnswer(c.id, { basedOn: read }, lena)).rejects.toMatchObject(stale);
    // A fresh reading gets past the check: close-without-answer then says why it cannot close yet.
    const now = (await api.view(c.id, {}, lena)).basedOn;
    await expect(cases.closeWithoutAnswer(c.id, { basedOn: now }, lena)).rejects.not.toMatchObject(stale);
  });

  it("a checked move takes the stay before the case, as a refund's send does: interleaved, no deadlock", async () => {
    const { c, api, fresh } = await staleReading();
    const stay = (await orm.em.fork().findOneOrFail(CaseSchema, c.id, { fields: ["reservation"] })).reservation!.id;
    // A refund's send: it holds the stay, then (while the move waits) takes the case.
    const sender = orm.em.fork();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const sending = sender.transactional(async (tx) => {
      const ctx = tx.getTransactionContext();
      await tx.getConnection().execute(`select id from reservation where id = ? for update`, [stay], "all", ctx);
      locked();
      await held;
      await tx.getConnection().execute(`select id from guest_case where id = ? for update`, [c.id], "all", ctx);
    });
    await isLocked;
    let moved = false;
    const moving = api.moveGuest(c.id, { unitId: "u2", basedOn: fresh }, lena).then(
      () => (moved = true),
      (e: unknown) => ((moved = true), e),
    );
    await wait(300);
    // The move waits on the stay and holds nothing yet: the case is free to take.
    expect(moved).toBe(false);
    const probe = orm.em.fork();
    await probe.transactional(async (tx) => {
      await tx.getConnection().execute(`select id from guest_case where id = ? for update nowait`, [c.id], "all", tx.getTransactionContext());
    });
    release();
    await expect(sending).resolves.toBeUndefined();
    const outcome = await moving;
    expect(String((outcome as { message?: string })?.message ?? "")).not.toMatch(/deadlock/i);
  });

  it("a command without basedOn is not checked; on the others it is only a hint", async () => {
    const { s, c, api, read } = await staleReading();
    await api.setSeverity(c.id, { to: "low" }, lena);
    expect((await s.cases.get(c.id)).severity).toBe("low");
    await api.post(c.id, { text: "Hi Anna, Lena here.", audience: "everyone", basedOn: read }, lena);
    await api.note(c.id, { text: "Hint only.", basedOn: read }, lena);
    expect((await api.messages(c.id, lena)).some((m) => m.text === "Hi Anna, Lena here.")).toBe(true);
  });
});
