import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor, DomainEvent } from "@stayfix/contracts";
import type { UIMessageChunk } from "ai";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { ChatService } from "../src/chat/chat.service.js";
import { CopilotService } from "../src/copilot/copilot.service.js";
import { DOMAIN_EVENT } from "../src/domain/event-bus.js";
import { MessageSchema, ReservationSchema } from "../src/entities/index.js";
import { ConversationsController } from "../src/http/conversations.controller.js";
import { DispatcherReaction } from "../src/reactions/dispatcher.reaction.js";
import { JobViewService } from "../src/read/job-view.js";
import { RoomFactsService } from "../src/read/room-facts.service.js";
import { createTestOrm, resetDb, services, settle, legacyReservation } from "./db.js";
import { scriptedModel } from "./mock-model.js";
import { codePlaybook, resetLearnedPlaybooks, setLearnedPlaybooks } from "@stayfix/playbook";

const agent: Actor = { type: "agent", agentId: "concierge" };
const tech: Actor = { type: "staff", staffId: "tom1", name: "Tom" };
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
  em.create(ReservationSchema, legacyReservation({
    id: "r_next", code: "R-NEXT", unit: "u1", guest: { name: "Next", email: "n@example.com", language: "en" },
    checkIn: new Date(Date.now() + 20 * 3_600_000), checkOut: new Date(Date.now() + 60 * 3_600_000), guests: 1, channel: "direct", status: "upcoming", purpose: "leisure",
  }));
  await em.flush();
});

async function openCase(s: ReturnType<typeof services>, playbookId: string) {
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "help", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId, summary: playbookId }, agent);
  return { conv, c };
}

describe("still not working", () => {
  it("reopens the same ticket for the same team with a fresh SLA", async () => {
    const s = services(orm);
    const { c } = await openCase(s, "no_hot_water");
    const first = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
    const fix = first.tickets[0]!;
    await s.tickets.changeStatus(fix.id, { to: "done" }, tech);
    expect((await s.workflow.guestCaseView(c.id)).stage).toBe("confirm");

    const again = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 2, guestRequestedHuman: false }, agent);
    expect(again.tickets.map((t) => [t.id, t.status])).toEqual([[fix.id, "todo"]]);
    expect(Date.parse(again.tickets[0]!.dueAt!)).toBeGreaterThan(Date.now() + 100 * 60_000);
    expect((await s.workflow.guestCaseView(c.id)).stage).toBe("visit");
    expect((await s.tickets.timeline(fix.id)).at(-1)).toMatchObject({ type: "ticket.comment", text: expect.stringMatching(/^Reopened: \w+ says it is not fixed\./) });
  });
});

describe("still not working, before the next arrival", () => {
  it("a reopened job due before the next arrival stays due before it", async () => {
    // A revision whose repair must be done 19 h before the next guest, who comes in 20 h.
    const hotWater = codePlaybook("no_hot_water")!;
    setLearnedPlaybooks([{ ...hotWater, tickets: hotWater.tickets.map((t) => (t.id === "fix_boiler" ? { ...t, dueBeforeNextArrivalMinutes: 19 * 60 } : t)) }]);
    try {
      const s = services(orm);
      const { c } = await openCase(s, "no_hot_water");
      const first = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
      const fix = first.tickets[0]!;
      await s.tickets.changeStatus(fix.id, { to: "done" }, tech);
      const again = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 2, guestRequestedHuman: false }, agent);
      const next = await orm.em.fork().findOneOrFail(ReservationSchema, "r_next");
      // Next arrival in 20 h minus 19 h = 1 h from now, earlier than the 2 h SLA.
      expect(again.tickets[0]!.id).toBe(fix.id);
      expect(Date.parse(again.tickets[0]!.dueAt!)).toBe(next.checkInAt.getTime() - 19 * 3_600_000);
    } finally {
      resetLearnedPlaybooks();
    }
  });
});

describe("takeover", () => {
  it("stops the concierge mid-turn and doesn't store its reply", async () => {
    const s = services(orm);
    const { model } = scriptedModel([{ text: "Let me think about this very carefully for you now", delayMs: 40 }]);
    const chat = new ChatService(new AgentsService(s.cases, s.tickets, s.workflow, model), s.conversations);
    s.emitter.on(DOMAIN_EVENT, (e: DomainEvent) => chat.onTakeover(e));
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });

    const stream = chat.turn(conv.id, "hello?");
    const chunks: UIMessageChunk[] = [];
    const reading = (async () => {
      for await (const c of stream as unknown as AsyncIterable<UIMessageChunk>) chunks.push(c);
    })();
    await settle(120);
    await s.conversations.setMode(conv.id, { mode: "assisted", assigneeId: "lena" }, lena);
    await reading;

    expect(chunks.some((c) => c.type === "data-handoff")).toBe(true);
    const stored = await s.conversations.messages(conv.id, { includeInternal: true });
    expect(stored.map((m) => m.role)).toEqual(["guest"]);
  });

  it("a colleague who writes to the guest steps in for the AI; leaving the room hands back", async () => {
    const s = services(orm);
    const ctrl = new ConversationsController(s.conversations, s.workflow);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    // Team-only talk leaves the AI answering.
    await expect(ctrl.post(conv.id, { text: "note", audience: "team" }, lena)).resolves.toMatchObject({ audience: "team" });
    expect((await s.conversations.get(conv.id)).mode).toBe("agent");
    await expect(ctrl.post(conv.id, { text: "hi", audience: "everyone" }, lena)).resolves.toMatchObject({ audience: "everyone", author: { id: "lena" } });
    expect(await s.conversations.get(conv.id)).toMatchObject({ mode: "assisted", assigneeId: "lena", members: [{ id: "lena" }] });
    await ctrl.leave(conv.id, "lena", lena);
    expect(await s.conversations.get(conv.id)).toMatchObject({ mode: "agent", assigneeId: null, members: [] });
  });

  // The question is asked in the chat in both modes, so the
  // guest's chip answer can count while a colleague answers.
  it("after a takeover the 'is it fixed?' question is still asked in the chat", async () => {
    const s = services(orm);
    const { conv, c } = await openCase(s, "no_hot_water");
    const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
    await s.conversations.setMode(conv.id, { mode: "assisted", assigneeId: "lena" }, lena);
    await s.tickets.changeStatus(tickets[0]!.id, { to: "done" }, tech);
    await s.workflow.syncGuestStatus(c.id, { type: "system" });
    expect((await s.cases.get(c.id)).guestStatus).toContain("Is the water hot now?");
    expect((await s.conversations.messages(conv.id, { includeInternal: false })).filter((m) => m.role === "agent").at(-1)?.text).toContain("Is the water hot now?");
  });
});

describe("dispatcher and copilot", () => {
  it("never widens a ticket about this stay (letting the guest in)", async () => {
    const s = services(orm);
    const { c } = await openCase(s, "locked_out");
    await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 2, guestRequestedHuman: false }, agent);
    await new DispatcherReaction(s.workflow).handle({ type: "case.status_changed", caseId: c.id, from: "triage", to: "escalated", id: "x", at: new Date().toISOString(), actor: agent });
    const letIn = (await s.tickets.list({ caseId: c.id })).find((t) => t.playbookStep === "let_guest_in")!;
    expect(letIn.scope.kind).toBe("reservation");
  });

  it("doesn't mistake a question in the status line for 'please confirm'", async () => {
    const s = services(orm);
    const inbox = new RoomFactsService(orm.em, s.conversations, new JobViewService(orm.em, s.conversations));
    const copilot = new CopilotService(inbox, s.workflow, new AgentsService(s.cases, s.tickets, s.workflow), s.relocation);
    const { conv, c } = await openCase(s, "unit_not_clean");
    await s.workflow.escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false }, agent);
    expect((await s.cases.get(c.id)).guestStatus).toMatch(/\?$/);
    const sug = await copilot.suggest(conv.id);
    expect(sug.actions.map((a) => a.kind)).not.toContain("resolve");
    expect(sug.nextStep.label).toMatch(/^Chase /);
  });
});

it("a guest left unanswered for minutes lands in 'needs a person'", async () => {
  const s = services(orm);
  const inbox = new RoomFactsService(orm.em, s.conversations, new JobViewService(orm.em, s.conversations));
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "anyone?", audience: "everyone" }, { type: "guest" });
  expect((await inbox.of(conv.id)).view.lane).toBe("ai_handling");
  const em = orm.em.fork();
  const m = await em.findOneOrFail(MessageSchema, { conversation: conv.id });
  m.createdAt = new Date(Date.now() - 5 * 60_000);
  await em.flush();
  expect((await inbox.of(conv.id)).view.lane).toBe("needs_person");
  await expect(inbox.of("conv_missing")).rejects.toThrow(/No conversation/);
});
