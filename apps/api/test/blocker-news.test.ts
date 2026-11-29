/**
 * A job that holds up the one the guest waits for: its news reaches the guest's group and Fixie.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { AssistantService } from "../src/assistant/assistant.service.js";
import { clockTime } from "../src/domain/time.js";
import { ConversationsController } from "../src/http/conversations.controller.js";
import { ApartmentsService } from "../src/read/apartments.service.js";
import { CaseViewService } from "../src/read/case-view/service.js";
import { guestGroupOf, loadGuestGroupFacts } from "../src/read/guest-group.js";
import { JobViewService } from "../src/read/job-view.js";
import { RoomFactsService } from "../src/read/room-facts.service.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTeam, createTestOrm, resetDb, services } from "./db.js";
import { scriptedModel } from "./mock-model.js";

const concierge: Actor = { type: "agent", agentId: "concierge" };
const lena = { type: "staff", staffId: "lena", name: "Lena Meyer" } as const;
const tom: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };
const MIN = 60_000;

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
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_c", kind: "guest_communication", name: "Guest Communication", city: null, people: [{ id: "lena", name: "Lena Meyer" }], onDutyId: "lena" });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_m", kind: "property_management", name: "Maintenance Berlin", city: "Berlin", people: [{ id: "tom", name: "Tom Weber" }] });
  await em.flush();
});

/** The guest waits for a repair; a colleague adds the job that holds it up and books it. */
async function heldUp() {
  const s = services(orm);
  const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water at all", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
  const fix = tickets.find((t) => t.guestFacing)!;
  await s.tickets.take(fix.id, { assignee: "Tom Weber" }, tom);
  const sub = await s.tickets.create(
    { caseId: c.id, title: "Replace the boiler's pump", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p2", slaMinutes: null, playbookStep: null, guestFacing: false, parentId: fix.id, blocksParent: true },
    lena,
  );
  await s.tickets.changeStatus(fix.id, { to: "blocked", hold: { kind: "job", ticketKey: sub.key } }, lena);
  const eta = new Date(Date.now() + 120 * MIN);
  await s.tickets.take(sub.id, { assignee: "Tom Weber", eta: eta.toISOString() }, tom);
  await settle();
  const group = async () => guestGroupOf((await loadGuestGroupFacts(orm.em.fork(), c.id))!, []);
  return { s, settle, conv, c, fix, sub, eta, group };
}

it("the job that holds up the guest's: its taken and its time are the guest's event lines, and what the guest's app shows reaches Fixie", async () => {
  const { s, conv, eta, group } = await heldUp();
  const at = clockTime(eta, "Europe/Berlin");
  const events = (await group()).events;
  expect(events.map((e) => [e.kind, e.time ?? null])).toEqual(expect.arrayContaining([["on_hold", null], ["arrives", at]]));
  expect(events.filter((e) => e.kind === "accepted")).toHaveLength(2);
  const facts = await new RoomFactsService(orm.em, s.conversations, new JobViewService(orm.em, s.conversations)).guestFacts(conv.id);
  expect(facts.join("\n")).toContain(`arrives around ${at}`);
  expect(facts.join("\n")).not.toContain("pump");
});

it("Fixie's answer to '@Fixie share the update' in the group is asked with the booked time", async () => {
  const { s, conv, eta } = await heldUp();
  const { model, prompts } = scriptedModel([{ text: "The technician is booked for later today." }]);
  const board = new JobViewService(orm.em, s.conversations);
  const apartments = new ApartmentsService(orm.em, board, new CaseViewService(orm.em));
  const assistant = new AssistantService(new AgentsService(s.cases, s.tickets, s.workflow, model, board, apartments), board, new RoomFactsService(orm.em, s.conversations, board), apartments, s.conversations);
  await new ConversationsController(s.conversations, s.workflow).post(conv.id, { text: "@Fixie share the update", audience: "everyone" }, lena);
  await assistant.onMessage(s.published.findLast((e) => e.type === "message.received" && e.role === "staff")!);
  expect(JSON.stringify(prompts.at(-1))).toContain(`arrives around ${clockTime(eta, "Europe/Berlin")}`);
  expect((await s.conversations.messages(conv.id, { includeInternal: false })).at(-1)).toMatchObject({ role: "agent", audience: "everyone", text: "The technician is booked for later today." });
});

it("the job that holds up the guest's is done: no 'done' for the guest while their own job is still open", async () => {
  const { s, conv, sub, group } = await heldUp();
  await s.tickets.changeStatus(sub.id, { to: "done" }, tom);
  expect((await group()).events.map((e) => e.kind)).not.toContain("done");
  const facts = await new RoomFactsService(orm.em, s.conversations, new JobViewService(orm.em, s.conversations)).guestFacts(conv.id);
  expect(facts.join("\n")).not.toContain("marked it fixed");
});
