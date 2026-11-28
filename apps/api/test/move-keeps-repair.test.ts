/**
 * The apartment's problem stays when its guest moves out. The steps failing and a move asked for
 * open the repair and a person's job; asking for a move alone opens no repair; a move out of a case
 * whose work never opened (the guest was still trying the steps) opens that work for the old apartment first.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { conversationContext } from "@stayfix/agents";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { CaseSchema, TicketSchema, UnitSchema } from "../src/entities/index.js";
import { scopeUnitIds } from "../src/domain/tickets.service.js";
import { createTestOrm, resetDb, services, equipmentOf } from "./db.js";

const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };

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
  (await em.findOneOrFail(UnitSchema, "u1")).equipmentAndAmenities = equipmentOf([{ kind: "boiler", model: "Junkers Cerapur", selfHelpSteps: ["Press reset once."] }]);
  await em.flush();
});

type Tool = { execute: (input: unknown, ctx?: unknown) => Promise<unknown> };

/** No hot water at u1: the concierge opens the case and the guest is trying the steps. */
async function guestTryingSteps() {
  const s = services(orm);
  const agents = new AgentsService(s.cases, s.tickets, s.workflow);
  const tools = (await agents.mastra.getAgent("concierge").listTools()) as Record<string, Tool>;
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const scope = { conversationId: conv.id, reservationId: "r1" };
  const ctx = { requestContext: conversationContext(scope) };
  const call = (name: string, input: object = {}) => tools[name]!.execute(input, ctx);
  await s.conversations.post(conv.id, { role: "guest", text: "There's no hot water", audience: "everyone" }, { type: "guest" });
  await call("open_case", { playbookId: "no_hot_water", summary: "No hot water" });
  await call("report_progress", { selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false });
  await agents.deps.concierge.markStepsHanded?.(scope);
  const c = (await s.cases.openCaseOf(conv.id))!;
  expect(c.status).toBe("self_serve");
  return { s, conv, c, call };
}

const openJobsOf = async (caseId: string) => (await orm.em.fork().find(TicketSchema, { case: caseId, status: { $nin: ["done", "cancelled"] } })).map((t) => ({ team: t.team, template: t.playbookStep, units: scopeUnitIds(t.scope) }));

it("“Still not working, we have a baby, can we move?” asks for the repair and a person, not only the move", async () => {
  const { c, call } = await guestTryingSteps();
  const progress = (await call("report_progress", { selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false, note: "Still no hot water; a baby; asks to move" })) as Record<string, any>;
  expect(progress.escalated).toBe(true);
  expect(progress.guestMessage).toMatch(/technician/i);
  await call("call_colleague", { kind: "needs_answer", reason: "Guest r1 asks to move to another apartment; they have a baby." });
  const jobs = await openJobsOf(c.id);
  expect(jobs).toEqual(expect.arrayContaining([expect.objectContaining({ team: "property_management", template: "fix_boiler" }), expect.objectContaining({ team: "guest_communication" })]));
  expect((await orm.em.fork().findOneOrFail(CaseSchema, c.id)).status).toBe("escalated");
});

it("a bare “can we move?” during the steps still only asks a person (no repair from a question)", async () => {
  const { c, call } = await guestTryingSteps();
  await call("call_colleague", { kind: "needs_answer", reason: "Guest r1 asks to move to another apartment." });
  expect((await openJobsOf(c.id)).map((j) => j.team)).toEqual(["guest_communication"]);
});

it("moving the guest out of a case still in self-help opens the apartment's repair first, for the old apartment, and it stays after the move", async () => {
  const { s, c } = await guestTryingSteps();
  await s.relocation.relocate(c.id, { unitId: "u2" }, lena);
  const after = await orm.em.fork().findOneOrFail(CaseSchema, c.id);
  expect(after.status).toBe("resolved");
  const repair = (await openJobsOf(c.id)).find((j) => j.template === "fix_boiler");
  expect(repair).toMatchObject({ team: "property_management" });
  expect(repair!.units).toContain("u1");
  // The team reads why the work opened.
  const notes = await s.conversations.messages(c.conversationId, { includeInternal: true });
  expect(notes.some((m) => m.internal && /moving out before the repair was asked for/.test(m.text))).toBe(true);
});
