import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { DispatcherAgentService } from "../src/dispatcher/dispatcher-agent.service.js";
import { SuggestionsService } from "../src/domain/suggestions.service.js";
import { ApartmentsService } from "../src/read/apartments.service.js";
import { JobViewService } from "../src/read/job-view.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { createTestOrm, resetDb, services } from "./db.js";
import { scriptedModel } from "./mock-model.js";

const agent: Actor = { type: "agent", agentId: "concierge" };
const dispatcher: Actor = { type: "agent", agentId: "dispatcher" };
const lena: Actor = { type: "staff", staffId: "lena", name: "Lena" };
const tech: Actor = { type: "staff", staffId: "tom1", name: "Tom" };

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

async function escalated(model?: ReturnType<typeof scriptedModel>["model"]) {
  const s = services(orm);
  const suggestions = new SuggestionsService(orm.em, s.bus, s.tickets, s.relocation);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water!", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
  const fix = tickets.find((t) => t.guestFacing)!;
  const agents = new AgentsService(s.cases, s.tickets, s.workflow, model);
  const runner = new DispatcherAgentService(orm.em, agents, s.cases, s.conversations, s.tickets, s.workflow, suggestions, s.relocation, new ApartmentsService(orm.em, new JobViewService(orm.em, s.conversations), new CaseViewService(orm.em, noDocuments)));
  return { s, suggestions, runner, c, conv, fix };
}

it("stores a proposal once, and a person accepts it as themselves", async () => {
  const { s, suggestions, c, fix } = await escalated();
  const wider = { kind: "widen", ticketKey: fix.key, to: "unit" } as const;
  const first = await suggestions.propose(c.id, wider, "Part arrives after the next check-in", dispatcher);
  expect(first).toMatchObject({ status: "pending", ticketId: fix.id });
  expect(await suggestions.propose(c.id, wider, "same again", dispatcher)).toBeNull(); // already pending
  expect(await suggestions.propose(c.id, { kind: "status", ticketKey: fix.key, to: "todo" }, "already todo", dispatcher)).toBeNull();
  expect(await suggestions.propose(c.id, { kind: "widen", ticketKey: "SF-999", to: "unit" }, "unknown", dispatcher)).toBeNull();
  // No priority suggestions any more.
  expect(await suggestions.propose(c.id, { kind: "priority", ticketKey: fix.key, to: "p1" }, "raise it", dispatcher)).toBeNull();

  const accepted = await suggestions.resolve(first!.id, { decision: "accept" }, lena);
  expect(accepted).toMatchObject({ status: "accepted", resolvedBy: lena, resultTicketId: fix.id });
  const after = await s.tickets.get(fix.id);
  expect(after.scope.kind).toBe("unit");
  const timeline = await s.tickets.timeline(fix.id);
  const widened = timeline.find((e) => e.type === "ticket.scope_changed");
  expect(widened?.actor).toEqual(lena); // the person who accepted, not the agent
  expect(widened?.type === "ticket.scope_changed" && widened.reason?.includes("Part arrives after the next check-in")).toBe(true);
  await expect(suggestions.resolve(first!.id, { decision: "dismiss" }, lena)).rejects.toThrow(/already accepted/);

  // A person said no: the same change isn't proposed again.
  const scope = { kind: "widen", ticketKey: fix.key, to: "building" } as const;
  const widen = await suggestions.propose(c.id, scope, "Neighbours too?", dispatcher);
  await suggestions.resolve(widen!.id, { decision: "dismiss" }, lena);
  expect(await suggestions.propose(c.id, scope, "Neighbours too?", dispatcher)).toBeNull();
});

it("creates a new ticket on the case, refuses changes that no longer apply, and expires with the case", async () => {
  const { s, suggestions, c, fix } = await escalated();
  const hotel = await suggestions.propose(
    c.id,
    { kind: "create", title: "Offer a hotel shower", description: "Book the gym next door", team: "guest_communication", priority: "p2", scope: "reservation" },
    "Fix only tomorrow afternoon",
    dispatcher,
  );
  const done = await suggestions.propose(c.id, { kind: "status", ticketKey: fix.key, to: "cancelled" }, "Duplicate", dispatcher);
  const widen = await suggestions.propose(c.id, { kind: "widen", ticketKey: fix.key, to: "building" }, "Whole building has no hot water", dispatcher);

  const created = await suggestions.resolve(hotel!.id, { decision: "accept" }, lena);
  const ticket = await s.tickets.get(created.resultTicketId!);
  expect(ticket).toMatchObject({ caseId: c.id, team: "guest_communication", title: "Offer a hotel shower", scope: { kind: "reservation", reservationId: "r1" }, createdBy: lena });

  // The technician finished in the meantime: cancelling no longer applies.
  await s.tickets.changeStatus(fix.id, { to: "done" }, tech);
  await expect(suggestions.resolve(done!.id, { decision: "accept" }, lena)).rejects.toThrow(/no longer applies/);

  await s.cases.setStatus(c.id, "resolved", lena);
  expect(await suggestions.expireForCase(c.id, dispatcher)).toBe(2);
  const all = await suggestions.list({ caseId: c.id });
  expect(all.find((x) => x.id === widen!.id)?.status).toBe("stale");
  expect(await suggestions.propose(c.id, { kind: "priority", ticketKey: ticket.key, to: "p1" }, "too late", dispatcher)).toBeNull();
});

it("runs the dispatcher agent on a brief of the case and keeps only valid proposals", async () => {
  const proposals = (fixKey: string) => ({
    suggestions: [
      { kind: "status", ticketKey: fixKey, priority: null, status: "blocked", widenTo: null, title: null, description: null, team: null, scope: null, unitCode: null, reason: `${fixKey} waits for a part until tomorrow 14:00, next guest at 15:00` },
      { kind: "create", ticketKey: null, priority: "p2", status: null, widenTo: null, title: "Hotel shower for tonight", description: "Offer the gym day pass", team: "guest_communication", scope: "reservation", unitCode: null, reason: "Guest without hot water overnight" },
      { kind: "widen", ticketKey: fixKey, priority: null, status: null, widenTo: null, title: null, description: null, team: null, scope: null, unitCode: null, reason: "incomplete" },
    ],
  });
  // The fix ticket's key is only known after escalation, so build the model lazily.
  const box: { key?: string } = {};
  const lazy = scriptedModel([{ text: () => JSON.stringify(proposals(box.key!)) }]);
  const { s, runner, c, fix } = await escalated(lazy.model);
  box.key = fix.key;
  await s.tickets.comment(fix.id, { text: "Heat exchanger broken, part arrives tomorrow 14:00", internal: true }, tech);

  const brief = await runner.brief(c.id, "Tom commented on the ticket");
  expect(brief).toContain(fix.key);
  expect(brief).toContain("Heat exchanger broken");
  expect(brief).toContain("Latest: Tom commented on the ticket");

  expect(await runner.run(c.id)).toBe(2); // the incomplete widen is dropped
  expect(await runner.run(c.id)).toBe(0); // same proposals again: nothing new
  // Stored for a colleague: the job by its title, not its key.
  const stored = await runner["suggestions"].list({ caseId: c.id });
  expect(stored.find((x) => x.change.kind === "status")?.reason).toBe(`“${fix.title}” waits for a part until tomorrow 14:00, next guest at 15:00`);
});
