/**
 * The apartment's problem stays when its guest moves out. "Still not working, can we
 * move?" during the steps asks for the repair and a person; a move out of a case whose work never
 * opened (the guest was still trying the steps) opens that work for the old apartment first.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { scriptedTurn } from "@stayfix/agents";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { CaseSchema, TicketSchema, UnitSchema } from "../src/entities/index.js";
import { scopeUnitIds } from "../src/domain/tickets.service.js";
import { createTestOrm, resetDb, services, equipmentOf } from "./db.js";

const agent: Actor = { type: "agent", agentId: "concierge" };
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

/** No hot water at u1: the rules concierge opens the case and hands over the steps. */
async function guestTryingSteps() {
  const s = services(orm);
  const agents = new AgentsService(s.cases, s.tickets, s.workflow);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  const scope = { conversationId: conv.id, reservationId: "r1" };
  const say = async (text: string) => {
    await s.conversations.post(conv.id, { role: "guest", text, audience: "everyone" }, { type: "guest" });
    const turn = await scriptedTurn(agents.deps.concierge, scope, text, await s.conversations.messages(conv.id, { includeInternal: false }));
    await s.conversations.post(conv.id, { role: "agent", text: turn.reply, audience: "everyone" }, agent);
    return turn.reply;
  };
  await say("There's no hot water");
  const c = (await s.cases.openCaseOf(conv.id))!;
  expect(c.status).toBe("self_serve");
  return { s, conv, c, say };
}

const openJobsOf = async (caseId: string) => (await orm.em.fork().find(TicketSchema, { case: caseId, status: { $nin: ["done", "cancelled"] } })).map((t) => ({ team: t.team, template: t.playbookStep, units: scopeUnitIds(t.scope) }));

it("“Still not working, we have a baby, can we move?” asks for the repair and a person, not only the move", async () => {
  const { c, say } = await guestTryingSteps();
  const reply = await say("Still not working, we have a baby, can we move?");
  expect(reply).toMatch(/technician/i);
  expect(reply).toMatch(/decides about a move/);
  const jobs = await openJobsOf(c.id);
  expect(jobs).toEqual(expect.arrayContaining([expect.objectContaining({ team: "property_management", template: "fix_boiler" }), expect.objectContaining({ team: "guest_communication" })]));
  expect((await orm.em.fork().findOneOrFail(CaseSchema, c.id)).status).toBe("escalated");
});

it("a bare “can we move?” during the steps still only asks a person (no repair from a question)", async () => {
  const { c, say } = await guestTryingSteps();
  await say("Can we move to another apartment?");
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
