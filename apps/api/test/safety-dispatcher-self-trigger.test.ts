/** Pins when the dispatcher agent schedules another run of itself: a person's news does, its own events and runs do not, except when they withdraw suggestions. */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor, DomainEvent } from "@stayfix/contracts";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { DispatcherAgentService } from "../src/dispatcher/dispatcher-agent.service.js";
import { SuggestionsService } from "../src/domain/suggestions.service.js";
import { EventSchema } from "../src/entities/index.js";
import { ApartmentsService } from "../src/read/apartments.service.js";
import { CaseViewService } from "../src/read/case-view/service.js";
import { JobViewService } from "../src/read/job-view.js";
import { createTestOrm, resetDb, services } from "./db.js";
import { scriptedModel } from "./mock-model.js";

const concierge: Actor = { type: "agent", agentId: "concierge" };
const dispatcher: Actor = { type: "agent", agentId: "dispatcher" };
const DEBOUNCE_PASSED_MS = 5_000;
const tom: Actor = { type: "staff", staffId: "tom1", name: "Tom" };

const proposal = (title: string) =>
  JSON.stringify({
    suggestions: [{ kind: "create", ticketKey: null, priority: "p2", status: null, widenTo: null, title, description: "Offer the gym day pass", team: "guest_communication", scope: "reservation", unitCode: null, reason: "Guest without hot water overnight" }],
  });

let orm: MikroORM;
let runners: DispatcherAgentService[] = [];
beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});
beforeEach(async () => {
  await resetDb(orm);
});
afterEach(() => {
  for (const r of runners) r.onModuleDestroy();
  runners = [];
});

async function world() {
  const { model, prompts } = scriptedModel([{ text: proposal("Hotel shower for tonight") }, { text: proposal("Hotel shower again") }, { text: JSON.stringify({ suggestions: [] }) }]);
  const s = services(orm);
  const suggestions = new SuggestionsService(orm.em, s.bus, s.tickets, s.relocation);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water!", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
  const fix = tickets.find((t) => t.guestFacing)!;
  const runner = new DispatcherAgentService(orm.em, new AgentsService(s.cases, s.tickets, s.workflow, model), s.cases, s.conversations, s.tickets, s.workflow, suggestions, s.relocation, new ApartmentsService(orm.em, new JobViewService(orm.em, s.conversations), new CaseViewService(orm.em)));
  runner.autoRun = true;
  runners.push(runner);
  const since = () => {
    const mark = s.published.length;
    return () => s.published.slice(mark);
  };
  const feed = async (events: DomainEvent[]) => {
    for (const e of events) await runner.handle(e);
  };
  const pending = async () => (await suggestions.list({ caseId: c.id })).filter((x) => x.status === "pending");
  return { s, suggestions, runner, c, fix, prompts, since, feed, pending };
}

describe("dispatcher agent self-trigger", () => {
  it("a person's news about the case schedules a look (the control)", async () => {
    const w = await world();
    const news = w.since();
    await w.s.tickets.comment(w.fix.id, { text: "Part arrives tomorrow 14:00", internal: true }, tom);
    await w.feed(news());
    expect(w.runner.scheduled).toEqual([w.c.id]);
    expect(w.prompts).toHaveLength(0);
  });

  it("its own run's events schedule no further run: one model call", async () => {
    const w = await world();
    const run = w.since();
    expect(await w.runner.run(w.c.id)).toBe(1);
    expect(w.prompts).toHaveLength(1);
    const own = run();
    expect(own.map((e) => e.type)).toEqual(["suggestion.proposed"]);
    await w.feed(own);
    expect(w.runner.scheduled).toEqual([]);
    expect(w.prompts).toHaveLength(1);
  });

  it("its own job change that withdraws nothing schedules nothing", async () => {
    const w = await world();
    const own = w.since();
    await w.s.tickets.changeStatus(w.fix.id, { to: "blocked", hold: { kind: "other", text: "Waiting for the part" } }, dispatcher);
    await w.feed(own());
    expect(w.runner.scheduled).toEqual([]);
  });

  it("its own job change that withdraws a pending suggestion schedules a look today; that look ends there", async () => {
    const w = await world();
    await w.runner.run(w.c.id);
    expect(await w.pending()).toHaveLength(1);
    const own = w.since();
    await w.s.tickets.changeStatus(w.fix.id, { to: "blocked", hold: { kind: "other", text: "Waiting for the part" } }, dispatcher);
    await w.feed(own());
    expect(await w.pending()).toHaveLength(0);
    expect(w.runner.scheduled).toEqual([w.c.id]);

    // What the timer does once the debounce has passed: one more run, whose own events schedule nothing.
    w.runner.onReset();
    await orm.em.fork().nativeUpdate(EventSchema, { caseId: w.c.id }, { at: new Date(Date.now() - DEBOUNCE_PASSED_MS) });
    const again = w.since();
    await w.runner.run(w.c.id);
    expect(w.prompts).toHaveLength(2);
    const second = again();
    expect(second.map((e) => e.type)).toEqual(["suggestion.proposed"]);
    await w.feed(second);
    expect(w.runner.scheduled).toEqual([]);
    expect(w.prompts).toHaveLength(2);
  });

  it("a run that reads the case within the commit margin of a withdrawing event stores nothing and schedules one more look", async () => {
    const w = await world();
    await w.s.tickets.changeStatus(w.fix.id, { to: "blocked", hold: { kind: "other", text: "Waiting for the part" } }, tom);
    const run = w.since();
    expect(await w.runner.run(w.c.id)).toBe(0);
    expect(w.prompts).toHaveLength(1);
    expect(run()).toEqual([]);
    expect(w.runner.scheduled).toEqual([w.c.id]);
  });

  it.todo("a dispatcher's own event never schedules another dispatcher run, even when it withdraws suggestions (isDispatcher checked before the reschedule)");
});
