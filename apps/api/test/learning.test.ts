import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor, DomainEvent, PlaybookProposal } from "@stayfix/contracts";
import { codePlaybook, codePlaybooks, decide, getPlaybook, playbookFor, playbooks, resetLearnedPlaybooks, type Playbook } from "@stayfix/playbook";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CaseWorkflowService } from "../src/domain/case-workflow.service.js";
import { DOMAIN_EVENT } from "../src/domain/event-bus.js";
import { CaseSchema, ConversationSchema, EventSchema, MessageSchema, ReservationSchema, TicketSchema } from "../src/entities/index.js";
import { PlaybookProposalSchema, PlaybookRevisionSchema } from "../src/learning/entities.js";
import { PlaybookLearner } from "../src/learning/learner.js";
import { PlaybooksService } from "../src/learning/playbooks.service.js";
import { DispatcherReaction } from "../src/reactions/dispatcher.reaction.js";
import { GuestStatusReaction } from "../src/reactions/guest-status.reaction.js";
import { HandoverReaction } from "../src/reactions/handover.reaction.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { seedBase } from "../src/seed/base.js";
import { CAST } from "../src/seed/cast.js";
import { seedDemoWithCases } from "./demo-cases.js";
import { seedLearning, LEARNING_STORIES } from "../src/seed/learning.js";
import { createTestOrm, resetDb, services, legacyReservation } from "./db.js";
import { scriptedModel } from "./mock-model.js";

const lena: Actor = CAST.lena;
const concierge: Actor = { type: "agent", agentId: "concierge" };
const DAY = 86_400_000;
const F28_RULE = "The boiler shows F28. Send a technician straight away.";

let orm: MikroORM;
let svc: ReturnType<typeof services>;
let playbooksService: PlaybooksService;
let learner: PlaybookLearner;

beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  resetLearnedPlaybooks();
  await orm?.close();
});

function wire(model?: ReturnType<typeof scriptedModel>["model"]) {
  learner = new PlaybookLearner(orm.em, svc.bus, undefined, model);
  playbooksService = new PlaybooksService(orm.em, svc.bus, learner);
}

/** A past stay in u2 (Berlin) without a conversation: the learning seed writes its closed cases on such stays. */
async function pastStay(id: string, guest = { name: "Mila Jovanovic", email: "mila@example.com", language: "en" }) {
  const em = orm.em.fork();
  em.create(ReservationSchema, legacyReservation({ id, code: id.toUpperCase(), unit: "u2", guest, checkIn: new Date(Date.now() - 9 * DAY), checkOut: new Date(Date.now() - 4 * DAY), guests: 2, channel: "direct", status: "checked_out", purpose: "leisure" }));
  await em.flush();
}

beforeEach(async () => {
  resetLearnedPlaybooks();
  await resetDb(orm);
  await pastStay("r_past");
  svc = services(orm);
  wire();
  await playbooksService.reload();
});

const learnFromSeed = async () => {
  await seedLearning(orm);
  const created = await learner.learn();
  const byKind = (k: PlaybookProposal["kind"]) => created.find((p) => p.kind === k)!;
  return { created, hob: byKind("new"), f28: byKind("change") };
};

/** Closed "other" cases with these summaries, on a past stay of their own (as the rules concierge files them). */
async function closedOther(summaries: string[], staff = "Thanks, a colleague will look at it.") {
  await pastStay("r_other");
  const em = orm.em.fork();
  const t0 = Date.now() - 6 * DAY;
  for (const [i, summary] of summaries.entries()) {
    const at = (m: number) => new Date(t0 + i * 3_600_000 + m * 60_000);
    const conv = em.create(ConversationSchema, { id: `conv_x${i}`, reservation: "r_other", channel: "app_chat", mode: "agent", createdAt: at(0) });
    em.create(MessageSchema, { id: `msg_x${i}g`, conversation: conv, role: "guest", text: summary, audience: "everyone", attachments: null, author: null, createdAt: at(0) });
    em.create(MessageSchema, { id: `msg_x${i}s`, conversation: conv, role: "staff", text: staff, audience: "everyone", attachments: null, author: null, createdAt: at(5) });
    em.create(CaseSchema, { id: `case_x${i}`, key: `C-9${i}`, conversation: conv, reservation: "r_other", unit: "u2", playbookId: "other", severity: "medium", status: "resolved", summary, guestStatus: null, createdAt: at(0), updatedAt: at(10) });
  }
  await em.flush();
}

describe("learning seed", () => {
  it("writes 15 closed cases with back-dated times", async () => {
    expect(await seedLearning(orm)).toEqual({ cases: 15 });
    const rows = await orm.em.fork().find(CaseSchema, {});
    expect(rows).toHaveLength(15);
    expect(rows.every((c) => c.status === "resolved" && c.createdAt.getTime() < Date.now() - 3 * DAY && c.updatedAt.getTime() < Date.now() - 3 * DAY)).toBe(true);
    expect(rows.filter((c) => c.playbookId === "other")).toHaveLength(9);
    const events = await orm.em.fork().find(EventSchema, { caseId: rows[0]!.id });
    expect(events.length).toBeGreaterThan(3);
    expect(events.every((e) => e.at.getTime() < Date.now() - 3 * DAY)).toBe(true);
    // Berlin's technician company from the cast (Property Management Berlin), never an invented name.
    const repairs = await orm.em.fork().find(TicketSchema, { team: "property_management" });
    expect([...new Set(repairs.map((t) => t.assignee?.name))]).toEqual([CAST.kowalczyk.name]);
    // Nothing reacted: written directly, never published.
    expect(svc.published).toEqual([]);
  });

  it("after the full demo seed, the case board shows none of them (closed a week ago, not today)", async () => {
    await seedBase(orm);
    const s = services(orm);
    await seedDemoWithCases({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle: async () => undefined });
    const learned = await orm.em.fork().find(CaseSchema, { summary: { $in: LEARNING_STORIES.map((x) => x.summary) }, updatedAt: { $lt: new Date(Date.now() - DAY) } });
    expect(learned).toHaveLength(15);
    const ids = new Set(learned.map((c) => c.id));
    const board = await new CaseViewService(orm.em, noDocuments).board({ scope: "all" }, { staffId: CAST.lena.staffId, name: CAST.lena.name });
    const shown = [...board.needsYou, ...board.onTrack, ...board.closedToday].map((c) => c.caseId);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.filter((id) => ids.has(id))).toEqual([]);
  });
});

describe("the learner, without a model", () => {
  it("proposes the design's two proposals from the seed", async () => {
    const { created, hob, f28 } = await learnFromSeed();
    expect(created).toHaveLength(2);

    expect(hob).toMatchObject({
      kind: "new",
      playbookId: "hob_wont_turn_on",
      playbookTitle: "Hob will not turn on",
      headline: "9 guests had the same problem this month",
      finding: "In 7 of 9 cases the child lock was on.",
      summary: "The guest fixed it in a minute once someone told them how. The other 2 cases needed an electrician. Publish it and Fixie handles the next one alone.",
      status: "pending",
    });
    expect(hob.caseIds).toHaveLength(9);
    // A new playbook: every line is new, chapter by chapter.
    expect(hob.changes.map((c) => c.chapter)).toEqual(["Fixie asks first", "The guest tries", "People take over when", "Work that opens", "Documents Fixie writes", "Do not miss"]);
    expect(hob.changes[0]!.added).toEqual(["Does the display show a key symbol or the letter L?", "Do other things in the kitchen have power?"]);

    expect(f28).toMatchObject({
      kind: "change",
      playbookId: "no_hot_water",
      playbookTitle: "No hot water",
      headline: "6 guests said the boiler showed F28 and the reset did not help",
      summary: "Skip the reset when the boiler shows F28",
      finding: "In all 6 cases where the guest said the boiler shows F28, the reset did nothing, and the guest waited 12 minutes longer for a technician.",
    });
    expect(f28.caseIds).toHaveLength(6);
    // The intake already asks for a code; the rule goes where people take over.
    expect(f28.changes).toEqual([{ chapter: "People take over when", added: [F28_RULE], removed: [] }]);

    expect(svc.published.map((e) => e.type)).toEqual(["playbook.proposal_changed", "playbook.proposal_changed"]);
    expect(getPlaybook("hob_wont_turn_on")).toBeUndefined();
    expect(await playbooksService.proposals({ status: "pending" })).toHaveLength(2);
  });

  it("after both are published, the next run finds nothing new", async () => {
    const { hob, f28 } = await learnFromSeed();
    await playbooksService.decide(hob.id, { decision: "publish" }, lena);
    await playbooksService.decide(f28.id, { decision: "publish" }, lena);
    expect(await learner.learn()).toEqual([]);
  });

  it("does not propose the same thing twice, and ignores cases older than 30 days", async () => {
    await learnFromSeed();
    expect(await learner.learn()).toEqual([]);
    expect(await learner.learn(new Date(Date.now() + 40 * DAY))).toEqual([]);
  });

  it("a dismissed pattern stays dismissed until its cases have doubled", async () => {
    const { hob } = await learnFromSeed();
    await playbooksService.decide(hob.id, { decision: "dismiss" }, lena);
    expect(await learner.learn()).toEqual([]);
    await pastStay("r_past_2", { name: "Jonah Weiss", email: "jonah@example.com", language: "en" });
    await seedLearning(orm); // nine more hob cases (and six more F28 ones, still pending), on the new stay
    const again = await learner.learn();
    expect(again.map((p) => [p.kind, p.caseIds.length])).toEqual([["new", 18]]);
  });

  it("never copies a guest's sentence: a name or a phone number keeps the proposal out", async () => {
    await closedOther(Array(4).fill("Hi, this is Mila Jovanovic, phone 0151 2345678. The bathroom light is broken"));
    expect(await learner.learn()).toEqual([]);
    expect(await orm.em.fork().count(PlaybookProposalSchema, {})).toBe(0);
  });

  it("one draft that can't be stored doesn't stop the run", async () => {
    const long = "x".repeat(70);
    await closedOther(Array(4).fill(`${long}a ${long}b broken`));
    const { created } = await learnFromSeed();
    expect(created.map((p) => p.playbookId).sort()).toEqual(["hob_wont_turn_on", "no_hot_water"]);
  });

  it("a guest who asked for a person is not a failed self-serve step", async () => {
    const conv = await svc.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await svc.conversations.post(conv.id, { role: "guest", text: "No hot water", audience: "everyone" }, { type: "guest" });
    const c = await svc.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
    await svc.workflow.escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false }, concierge);
    await svc.conversations.post(conv.id, { role: "guest", text: "Please get me a person", audience: "everyone" }, { type: "guest" });
    await svc.workflow.escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: true }, concierge);
    await svc.workflow.resolve({ caseId: c.id, guestConfirmed: true }, concierge);
    const [read] = await learner.closedCases();
    expect(read).toMatchObject({ id: c.id, selfServeFailed: false });
    expect(read!.escalatedAt).not.toBeNull();
  });
});

describe("the learner, with a model", () => {
  const body = (b: object) => scriptedModel([{ text: JSON.stringify({ intakeQuestions: null, steps: null, staffTips: null, ...b }) }]).model;

  it("uses the model's wording for a new playbook's body; counts and the change stay the rules'", async () => {
    wire(body({ intakeQuestions: ["Is there a key or an L on the display?", "Does the kitchen light work?"], staffTips: ["Ask about the lock first."] }));
    const { hob, f28 } = await learnFromSeed();
    const draft = hob.draft as Playbook;
    expect(draft.intake.map((q) => q.question)).toEqual(["Is there a key or an L on the display?", "Does the kitchen light work?"]);
    expect(draft.staffTips).toEqual(["Ask about the lock first."]);
    expect(draft.tickets.map((t) => t.id)).toEqual(["fix_hob"]);
    expect(hob.finding).toBe("In 7 of 9 cases the child lock was on.");
    expect(f28.changes).toEqual([{ chapter: "People take over when", added: [F28_RULE], removed: [] }]);
  });

  it("falls back to the template when the answer is invalid", async () => {
    wire(body({ staffTips: ["x".repeat(400)] }));
    const { hob } = await learnFromSeed();
    expect((hob.draft as Playbook).staffTips[0]).toBe("In 7 of 9 cases the child lock was on: ask about the key symbol first.");
  });

  it("stores nothing when the answer names a guest", async () => {
    wire(body({ staffTips: ["Mila had the same problem."] }));
    const { created } = await learnFromSeed();
    expect(created.map((p) => p.kind)).toEqual(["change"]);
  });
});

describe("publishing", () => {
  it("puts the new version in the registry; everything reads it", async () => {
    const { hob, f28 } = await learnFromSeed();
    svc.published.length = 0;

    const done = await playbooksService.decide(f28.id, { decision: "publish" }, lena);
    expect(done).toMatchObject({ status: "published", decidedBy: lena });
    const hotWater = getPlaybook("no_hot_water")!;
    expect(hotWater).not.toBe(codePlaybook("no_hot_water"));
    expect(playbookFor("no_hot_water").escalateWhen).toContainEqual({ kind: "guest_says", anyOf: ["F28"], line: F28_RULE, skipsSelfHelp: true });
    // The engine now skips the reset when the guest says F28.
    const facts = { now: new Date(), timeZone: "Europe/Berlin", severity: "high" as const, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false, guestText: "no hot water, the boiler shows F28", nextCheckIn: null, previousSameTypeCases: [] };
    expect(decide(hotWater, facts).escalate).toBe(true);
    expect(decide(codePlaybook("no_hot_water")!, facts).escalate).toBe(false);

    await playbooksService.decide(hob.id, { decision: "publish" }, lena);
    expect(getPlaybook("hob_wont_turn_on")!.title).toBe("Hob will not turn on");
    expect(playbooks.at(-1)!.id).toBe("other");

    expect(svc.published.map((e) => e.type)).toEqual(["playbook.published", "playbook.proposal_changed", "playbook.published", "playbook.proposal_changed"]);
    expect(await orm.em.fork().count(PlaybookRevisionSchema, {})).toBe(2);

    // The domain writes with the new version: a hot-water case escalates on F28 straight away.
    const conv = await svc.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await svc.conversations.post(conv.id, { role: "guest", text: "No hot water, boiler shows F28", audience: "everyone" }, { type: "guest" });
    const c = await svc.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
    const r = await svc.workflow.escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false }, concierge);
    expect(r.escalated).toBe(true);
    expect(r.reasons).toEqual(["guest mentioned: F28"]);

    // The reference pages read the merged set.
    const detail = await playbooksService.detail("no_hot_water");
    expect(detail.revision).toMatchObject({ publishedBy: lena, proposalId: f28.id });
    expect(detail.chapters.find((ch) => ch.chapter === "People take over when")!.lines).toContain(F28_RULE);
    const list = await playbooksService.summaries();
    // The ones in code and the published one.
    expect(list).toHaveLength(codePlaybooks.length + 1);
    expect(list.find((s) => s.id === "hob_wont_turn_on")).toMatchObject({ source: "learned", cases: 9, pendingProposals: 0 });
    expect(list.find((s) => s.id === "no_hot_water")).toMatchObject({ source: "code", line: "Property Management. Property Management follows up when next guest arrives within 48h." });
    expect(list.find((s) => s.id === "no_hot_water")!.changedAt).not.toBeNull();

    // A restart loads the published versions again.
    resetLearnedPlaybooks();
    await playbooksService.reload();
    expect(getPlaybook("hob_wont_turn_on")).toBeDefined();
  });

  it("only a person publishes", async () => {
    const { f28 } = await learnFromSeed();
    await expect(playbooksService.decide(f28.id, { decision: "publish" }, { type: "system" })).rejects.toMatchObject({ status: 403 });
    await expect(playbooksService.decide(f28.id, { decision: "publish" }, concierge)).rejects.toMatchObject({ status: 403 });
  });

  it("a demo reset empties both tables, puts the code back and looks again", async () => {
    const { f28, hob } = await learnFromSeed();
    await playbooksService.decide(f28.id, { decision: "publish" }, lena);
    await playbooksService.decide(hob.id, { decision: "publish" }, lena);
    await orm.schema.clear({ truncate: true }); // what POST /demo/reset does first
    expect(await orm.em.fork().count(PlaybookRevisionSchema, {})).toBe(0);
    await playbooksService.onReset(); // DEMO_RESET, nothing seeded
    expect(getPlaybook("no_hot_water")).toBe(codePlaybook("no_hot_water"));
    expect(getPlaybook("hob_wont_turn_on")).toBeUndefined();
    expect(playbooks).toHaveLength(codePlaybooks.length);
    expect(await playbooksService.proposals()).toEqual([]);
  });

  it("refuses a change that drops or renames a ticket template id", async () => {
    const { f28 } = await learnFromSeed();
    const draft = f28.draft as Playbook;
    const renamed = { ...draft, tickets: draft.tickets.map((t) => (t.id === "fix_boiler" ? { ...t, id: "repair_boiler" } : t)) };
    await expect(playbooksService.decide(f28.id, { decision: "publish", draft: renamed }, lena)).rejects.toMatchObject({
      status: 422,
      response: { problems: ['tickets: "fix_boiler" is gone; old cases have tickets with this step, keep its id'] },
    });
    expect(getPlaybook("no_hot_water")).toBe(codePlaybook("no_hot_water"));
    expect((await playbooksService.proposal(f28.id)).status).toBe("pending");
    expect(await orm.em.fork().count(PlaybookRevisionSchema, {})).toBe(0);
  });

  it("stores the parsed draft: unknown keys, over-long texts and guests' names are refused", async () => {
    const { f28 } = await learnFromSeed();
    const draft = f28.draft as Playbook;
    const refused = async (d: unknown) => playbooksService.decide(f28.id, { decision: "publish", draft: d }, lena).then(() => null, (e: { status: number }) => e.status);
    expect(await refused({ ...draft, guestComms: { ...draft.guestComms, note: "Maintenance is on it." } })).toBe(422);
    expect(await refused({ ...draft, title: "x".repeat(300) })).toBe(422);
    expect(await refused({ ...draft, staffTips: [...draft.staffTips, "Mila Jovanovic called twice."] })).toBe(422);
    expect(await refused({ ...draft, staffTips: [...draft.staffTips, "Call back on +49 151 2345678."] })).toBe(422);
    const done = await playbooksService.decide(f28.id, { decision: "publish", draft: { ...draft, title: "  No hot water  " } }, lena);
    expect((done.draft as Playbook).title).toBe("No hot water");
    expect(getPlaybook("no_hot_water")!.title).toBe("No hot water");
  });

  it("publishes an edited draft and marks its lines", async () => {
    const { f28 } = await learnFromSeed();
    const draft = f28.draft as Playbook;
    const edited = { ...draft, staffTips: [...draft.staffTips, "F28: send a technician, don't ask for a reset."] };
    const done = await playbooksService.decide(f28.id, { decision: "publish", draft: edited }, lena);
    expect(done.changes.find((c) => c.chapter === "Do not miss")!.added).toEqual(["F28: send a technician, don't ask for a reset."]);
    expect(getPlaybook("no_hot_water")!.staffTips.at(-1)).toBe("F28: send a technician, don't ask for a reset.");
  });

  /** A second change to the hot-water playbook, written on the same version as the F28 one. */
  async function secondChange(f28: PlaybookProposal) {
    const em = orm.em.fork();
    const row = await em.findOneOrFail(PlaybookProposalSchema, f28.id);
    if (row.basis.kind !== "change") throw new Error("expected a change");
    const basis = { kind: "change" as const, pattern: { ...row.basis.pattern, fact: "E9" } };
    const draft = { ...row.draft, escalateWhen: [...codePlaybook("no_hot_water")!.escalateWhen, { kind: "guest_says" as const, anyOf: ["E9"], line: "The boiler shows E9. Send a technician straight away." }] };
    em.create(PlaybookProposalSchema, { ...row, id: "prop_e9", key: "change:no_hot_water:e9", basis, draft, status: "pending", decidedBy: null, decidedAt: null });
    await em.flush();
    return "prop_e9";
  }

  it("a proposal written on an older version is written again on the current one (409 with it)", async () => {
    const { f28 } = await learnFromSeed();
    const e9 = await secondChange(f28);
    await playbooksService.decide(f28.id, { decision: "publish" }, lena);
    const err = await playbooksService.decide(e9, { decision: "publish" }, lena).catch((e: { status: number; response: { proposal: PlaybookProposal } }) => e);
    expect(err).toMatchObject({ status: 409, response: { proposal: { id: e9, status: "pending" } } });
    const rewritten = await playbooksService.proposal(e9);
    const rules = (rewritten.draft as Playbook).escalateWhen.flatMap((c) => (c.kind === "guest_says" ? c.anyOf : []));
    expect(rules).toEqual(expect.arrayContaining(["F28", "E9"]));
    expect(rewritten.changes).toEqual([{ chapter: "People take over when", added: ["The boiler shows E9. Send a technician straight away."], removed: [] }]);
    // Now it publishes on top of the F28 change.
    await playbooksService.decide(e9, { decision: "publish" }, lena);
    expect(getPlaybook("no_hot_water")!.escalateWhen).toHaveLength(5);
  });

  it("two publishes on one playbook at once: one wins, the other is written again", async () => {
    const { f28 } = await learnFromSeed();
    const e9 = await secondChange(f28);
    const results = await Promise.allSettled([playbooksService.decide(f28.id, { decision: "publish" }, lena), playbooksService.decide(e9, { decision: "publish" }, lena)]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({ status: 409 });
    expect(await orm.em.fork().count(PlaybookRevisionSchema, {})).toBe(1);
    const pending = await playbooksService.proposals({ status: "pending" });
    expect(pending.filter((p) => p.playbookId === "no_hot_water")).toHaveLength(1);
  });

  it("the registry follows even when publishing the events fails", async () => {
    const { f28 } = await learnFromSeed();
    svc.emitter.on(DOMAIN_EVENT, (e: DomainEvent) => {
      if (e.type === "playbook.published") throw new Error("listener broke");
    });
    await expect(playbooksService.decide(f28.id, { decision: "publish" }, lena)).rejects.toThrow("listener broke");
    expect(getPlaybook("no_hot_water")!.escalateWhen).toHaveLength(4);
  });

  it("an invalid newest revision falls back to the one before, not to the code", async () => {
    const { f28 } = await learnFromSeed();
    await playbooksService.decide(f28.id, { decision: "publish" }, lena);
    const em = orm.em.fork();
    em.create(PlaybookRevisionSchema, { id: "pbr_bad", playbookId: "no_hot_water", playbook: { id: "no_hot_water", title: "broken" } as Playbook, publishedAt: new Date(Date.now() + 1000), publishedBy: lena, proposalId: null });
    await em.flush();
    resetLearnedPlaybooks();
    await playbooksService.reload();
    expect(getPlaybook("no_hot_water")!.escalateWhen).toHaveLength(4);
  });

  it("dismissing changes nothing", async () => {
    const { hob } = await learnFromSeed();
    svc.published.length = 0;
    expect(await playbooksService.decide(hob.id, { decision: "dismiss" }, lena)).toMatchObject({ status: "dismissed", decidedBy: lena });
    expect(getPlaybook("hob_wont_turn_on")).toBeUndefined();
    expect(svc.published.map((e) => [e.type, "status" in e ? e.status : null])).toEqual([["playbook.proposal_changed", "dismissed"]]);
  });

  it("the existing reactions ignore the two new event types", async () => {
    const untouchable = new Proxy({} as CaseWorkflowService, {
      get: (_, key) => () => {
        throw new Error(`workflow.${String(key)} called`);
      },
    });
    const events: DomainEvent[] = [
      { id: "ev1", at: new Date().toISOString(), actor: lena, type: "playbook.published", playbookId: "no_hot_water", proposalId: "prop_1" },
      { id: "ev2", at: new Date().toISOString(), actor: lena, type: "playbook.proposal_changed", proposalId: "prop_1", status: "published" },
    ];
    const reactions = [new GuestStatusReaction(untouchable), new DispatcherReaction(untouchable), new HandoverReaction(untouchable)];
    for (const e of events) for (const r of reactions) await expect(r.handle(e)).resolves.toBeUndefined();
  });
});
