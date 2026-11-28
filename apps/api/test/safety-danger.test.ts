/** Pins what a concierge `open_case` on a danger playbook does today: the case, its jobs, the team notes, what the guest gets. */
import type { MikroORM } from "@mikro-orm/postgresql";
import { conversationContext } from "@stayfix/agents";
import { getPlaybook, nextMessage, safetyMessage } from "@stayfix/playbook";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { CaseSchema, MessageSchema } from "../src/entities/index.js";
import { createTestOrm, resetDb, services } from "./db.js";

const GAS_EN = getPlaybook("gas_smell")!.danger!.texts.en;
const SAFETY = safetyMessage(GAS_EN, { fire: "112", gas: null });
const NEXT = nextMessage(GAS_EN, null);
const GUEST_TEXT = "It smells of gas in the kitchen";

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

async function concierge() {
  const s = services(orm);
  const agents = new AgentsService(s.cases, s.tickets, s.workflow);
  const t = (await agents.mastra.getAgent("concierge").listTools()) as Record<string, { execute: (input: unknown, ctx?: unknown) => Promise<unknown> }>;
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: GUEST_TEXT, audience: "everyone" }, { type: "guest" });
  const ctx = { requestContext: conversationContext({ conversationId: conv.id, reservationId: "r1" }) };
  const openCase = (input: object) => t.open_case!.execute(input, ctx) as Promise<Record<string, unknown>>;
  const messages = async () =>
    (await orm.em.fork().find(MessageSchema, { conversation: conv.id }, { orderBy: { createdAt: "asc" } })).map((m) => ({ role: m.role, audience: m.audience, text: m.text }));
  return { s, conv, openCase, messages };
}

describe("open_case on a danger playbook", () => {
  it("ends escalated and critical, with the Urgent on-site job and the urgent handover job", async () => {
    const { s, conv, openCase } = await concierge();
    const view = await openCase({ playbookId: "gas_smell", summary: "Gas smell in the kitchen" });
    expect(view).toMatchObject({ playbookId: "gas_smell", status: "escalated", statusIsEscalation: true, guestStatusAsWritten: true });
    expect(JSON.stringify(view)).not.toMatch(/property_management|guest_communication|SF-\d+/);

    const cases = await s.cases.list({ conversationId: conv.id });
    expect(cases).toHaveLength(1);
    expect(cases[0]).toMatchObject({ playbookId: "gas_smell", status: "escalated", severity: "critical", summary: "Gas smell in the kitchen" });

    const jobs = await s.tickets.list({ caseId: cases[0]!.id });
    const byStep = Object.fromEntries(jobs.map((j) => [j.playbookStep, j]));
    expect(Object.keys(byStep).sort()).toEqual(["gas_check", "guest_asked_for_person"]);
    expect(byStep.gas_check).toMatchObject({ team: "property_management", priority: "p1", status: "todo", guestFacing: true, scope: { kind: "unit", unitId: "u1" } });
    expect(byStep.guest_asked_for_person).toMatchObject({ team: "guest_communication", handoverKind: "urgent", status: "todo", guestFacing: false });
    expect(byStep.guest_asked_for_person!.description).toContain(`Agent's note: Guest wrote: “${GUEST_TEXT}”`);
    expect(jobs.every((j) => j.createdBy.type === "agent" && j.createdBy.agentId === "concierge")).toBe(true);
  });

  it("posts the team notes, then the playbook's safety text and who answers, as written", async () => {
    const { s, conv, openCase, messages } = await concierge();
    await openCase({ playbookId: "gas_smell", summary: "Gas smell in the kitchen" });
    expect(await messages()).toEqual([
      { role: "guest", audience: "everyone", text: GUEST_TEXT },
      { role: "agent", audience: "team", text: `Guest wrote: “${GUEST_TEXT}”` },
      { role: "agent", audience: "team", text: "Anna reports a smell of gas or a gas or CO alarm." },
      { role: "agent", audience: "everyone", text: SAFETY },
      { role: "agent", audience: "everyone", text: NEXT },
    ]);
    const asWritten = await orm.em.fork().find(MessageSchema, { conversation: conv.id, audience: "everyone", role: "agent" });
    expect(asWritten.every((m) => m.asWritten)).toBe(true);
    // The turn's reply is the rule's messages, taken once.
    expect(s.workflow.takeRaised(conv.id)?.messages.map((m) => m.text)).toEqual([SAFETY, NEXT]);
    expect(s.workflow.takeRaised(conv.id)).toBeUndefined();
  });

  it("records every write under the concierge, the status moves triage → escalated once", async () => {
    const { s, openCase } = await concierge();
    await openCase({ playbookId: "gas_smell", summary: "Gas smell in the kitchen" });
    const caseEvents = s.published.filter((e) => e.type.startsWith("case.") || e.type.startsWith("ticket."));
    expect(caseEvents.every((e) => e.actor.type === "agent" && e.actor.agentId === "concierge")).toBe(true);
    const moves = s.published.flatMap((e) => (e.type === "case.status_changed" ? [`${e.from}→${e.to}`] : []));
    expect(moves).toEqual(["triage→escalated"]);
    expect(s.published.filter((e) => e.type === "case.escalated")).toHaveLength(1);
  });

  it("a second open_case for the same danger opens no second case and posts no second safety text", async () => {
    const { s, conv, openCase, messages } = await concierge();
    const first = await openCase({ playbookId: "gas_smell", summary: "Gas smell in the kitchen" });
    s.workflow.takeRaised(conv.id);
    const again = await openCase({ playbookId: "gas_smell", summary: "Gas smell in the kitchen" });
    expect(again.caseId).toBe(first.caseId);
    expect(await s.cases.list({ conversationId: conv.id })).toHaveLength(1);
    expect((await messages()).filter((m) => m.text === SAFETY)).toHaveLength(1);
    expect(s.published.filter((e) => e.type === "case.escalated")).toHaveLength(1);
    expect(s.workflow.takeRaised(conv.id)).toBeUndefined();
  });

  it("when raising fails the guest still gets the safety text; the case is left in triage and is escalated on the guest's next message", async () => {
    const { s, conv, openCase, messages } = await concierge();
    vi.spyOn(s.workflow, "escalate").mockRejectedValueOnce(new Error("database went away"));
    const view = await openCase({ playbookId: "gas_smell", summary: "Gas smell in the kitchen" });
    expect(view.status).toBe("triage");
    const stuck = await orm.em.fork().findOneOrFail(CaseSchema, { conversation: conv.id });
    expect(stuck.status).toBe("triage");
    expect(await s.tickets.list({ caseId: stuck.id })).toHaveLength(0);
    expect((await messages()).filter((m) => m.audience === "everyone" && m.role === "agent").map((m) => m.text)).toEqual([SAFETY, GAS_EN.unreachable]);
    expect(s.workflow.takeRaised(conv.id)).toMatchObject({ caseId: null, messages: [{ text: SAFETY }, { text: GAS_EN.unreachable }] });

    await s.conversations.post(conv.id, { role: "guest", text: "ok I am outside", audience: "everyone" }, { type: "guest" });
    const reply = await s.workflow.dangerTurn(conv.id, "ok I am outside", { type: "agent", agentId: "concierge" });
    expect(reply?.caseId).toBe(stuck.id);
    expect((await s.cases.get(stuck.id)).status).toBe("escalated");
    expect((await s.tickets.list({ caseId: stuck.id })).map((j) => j.playbookStep).sort()).toEqual(["gas_check", "guest_asked_for_person"]);
  });

  it.todo("open_case on a danger opens, notes and escalates in one unit of work: when raising fails, no case is left in triage");
});
