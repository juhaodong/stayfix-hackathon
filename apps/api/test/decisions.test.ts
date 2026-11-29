/**
 * Decisions over http, on the demo seed: one decision table for the owner's OK on a cost and a lead's OK
 * on a refund; an approved refund is a charge of the stay, paid with its job; the playbook trace
 * (`case.escalated`, `guest_case.playbook_trace` as `PlaybookProgress`); a case's kind and its playbook
 * are two fields; a refund's ask waits for the stay's lock.
 */
import { MikroOrmModule } from "@mikro-orm/nestjs";
import type { MikroORM } from "@mikro-orm/postgresql";
import { Module, type INestApplication } from "@nestjs/common";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import type { DomainEvent, PlaybookProgress } from "@stayfix/contracts";
import { getPlaybook, resetLearnedPlaybooks, setLearnedPlaybooks, type Playbook } from "@stayfix/playbook";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DecisionsModule } from "../src/decisions/decisions.module.js";
import { CaseWorkflowService } from "../src/domain/case-workflow.service.js";
import { CasesService } from "../src/domain/cases.service.js";
import { ConversationsService } from "../src/domain/conversations.service.js";
import { DomainModule } from "../src/domain/domain.module.js";
import { OwnersService } from "../src/domain/owners.service.js";
import { TicketsService } from "../src/domain/tickets.service.js";
import { tracer } from "../src/domain/trace.js";
import { askDecision, answerDecision } from "../src/domain/decisions.js";
import { CaseSchema, DecisionSchema, EventSchema, ReservationChargeSchema, ReservationSchema, UnitSchema } from "../src/entities/index.js";
import { AccessModule } from "../src/http/access.js";
import { HTTP_GLOBALS } from "../src/app.module.js";
import { CasesController } from "../src/http/cases.controller.js";
import { CaseViewController } from "../src/http/case-view.controller.js";
import { ConversationsController } from "../src/http/conversations.controller.js";
import { JobsController } from "../src/http/jobs.controller.js";
import config from "../src/mikro-orm.config.js";
import { ReadModule } from "../src/read/read.module.js";
import { seedBase } from "../src/seed/base.js";
import { seedDemo } from "../src/seed/demo.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTestOrm, services, settle, testReservation } from "./db.js";

const LENA_ID = "80204b2637f39f058f9823c3";
const LENA = { "x-staff-id": LENA_ID, "x-staff-name": "Lena Hartmann" };
/** Leads Guest Experience: decides money above the limit. */
const PRIYA = { "x-staff-id": "326e4d325e96b1ed479694dd", "x-staff-name": "Priya Menon" };
const MONEY_LEADS = [
  { id: "b70a98b6b1274b9dba32e5ec", name: "Nadia Rossi" },
  { id: "326e4d325e96b1ed479694dd", name: "Priya Menon" },
];
const SOPHIE = { type: "staff", staffId: "ee1603d1d91df0af67ac0065", name: "Sophie Wendt" } as const;
const UNIT = { loft31: "LST-7304", studio11: "LST-7301", balcony21: "LST-7302", kanalblick: "LST-7305", hofgarten3: "LST-7307", stadtbahn: "LST-7310" } as const;
const concierge = { type: "agent", agentId: "concierge" } as const;

let orm: MikroORM;
let app: INestApplication;
let base: string;
type Case = { id: string; conversationId: string; reservationId: string; first: string; unit: string };

const call = async (method: string, path: string, who: Record<string, string>, body?: unknown) => {
  const r = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json", ...who }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: r.status, body: json as Record<string, any> };
};
const get = (path: string, who: Record<string, string>) => call("GET", path, who);

const propose = async (c: Case, cents: number, reason: string, who = LENA) => call("POST", `/cases/${c.id}/refunds`, who, { amountCents: cents, reason });
const decide = (id: string, who: Record<string, string>, body: { outcome: "approve" | "decline"; note?: string }) => call("POST", `/decisions/${id}/decide`, who, body);
const decisionsOf = (caseId: string) => orm.em.fork().find(DecisionSchema, { case: caseId, kind: "refund" }, { orderBy: { askedAt: "asc" } });
const traceOf = async (caseId: string) => (await orm.em.fork().findOneOrFail(CaseSchema, caseId)).playbookTrace as PlaybookProgress | null;
const eventsOf = async (caseId: string) => (await orm.em.fork().find(EventSchema, { caseId }, { orderBy: { at: "asc" } })).map((e) => e.payload as DomainEvent);

let stays = 0;
/** A stay of its own in house at `unitCode` (no test shares a booking with another), and a case on it. */
async function freshCase(unitCode: string, said = "No hot water this morning."): Promise<Case> {
  const em = orm.em.fork();
  const unit = await em.findOneOrFail(UnitSchema, { idReference: unitCode });
  const id = `rsv-dec${String(++stays).padStart(9, "0")}`;
  em.create(ReservationSchema, testReservation({ id, unit: unit.id, guest: `Mia Gast${stays}`, checkInAt: new Date(Date.now() - 86_400_000), checkOutAt: new Date(Date.now() + 3 * 86_400_000) }));
  await em.flush();
  const r = await orm.em.fork().findOneOrFail(ReservationSchema, id, { populate: ["unit"] });
  const conv = await app.get(ConversationsService).findOrStart({ reservationId: r.id, channel: "app_chat" });
  const cases = app.get(CasesService);
  for (let open = await cases.openCaseOf(conv.id); open; open = await cases.openCaseOf(conv.id)) await cases.setStatus(open.id, "resolved", { type: "system" });
  await app.get(ConversationsService).post(conv.id, { role: "guest", text: said, audience: "everyone" }, { type: "guest" });
  const c = await cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
  return { id: c.id, conversationId: conv.id, reservationId: r.id, first: r.guest.firstName, unit: r.unit.name };
}

beforeAll(async () => {
  orm = await createTestOrm();
  await seedBase(orm);
  const s = services(orm);
  const done = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  await seedDemo({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle: done });
  class TestApp {}
  Module({
    imports: [MikroOrmModule.forRoot({ ...config, clientUrl: orm.config.get("clientUrl") }), EventEmitterModule.forRoot({ wildcard: true, delimiter: "." }), DomainModule, AccessModule, ReadModule, DecisionsModule],
    controllers: [JobsController, CasesController, CaseViewController, ConversationsController],
    providers: [...HTTP_GLOBALS],
  })(TestApp);
  const moduleRef = await Test.createTestingModule({ imports: [TestApp] }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  await app.listen(0, "127.0.0.1");
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
});
afterAll(async () => {
  resetLearnedPlaybooks();
  await app?.close();
  await orm?.close();
});

describe("decisions", () => {
  it("a refund above the limit is a decision: asked, declined with a note, asked again, approved; the stay gets a refund charge, paid with its job", async () => {
    const c = await freshCase(UNIT.loft31);
    const asked = await propose(c, 18_000, "Two nights without hot water.");
    expect(asked.status).toBe(201);
    expect(asked.body).toMatchObject({ kind: "refund", decider: "lead", status: "open", askedBy: { name: "Lena Hartmann" }, reason: "Two nights without hot water." });
    const [first] = await decisionsOf(c.id);
    expect(first).toMatchObject({ id: asked.body.id, kind: "refund", decider: "lead", status: "open", amountCents: 18_000, limitCents: 10_000, reason: "Two nights without hot water." });
    expect(first!.waitingFor).toEqual(expect.arrayContaining(MONEY_LEADS));
    expect(first!.waitingFor).toHaveLength(MONEY_LEADS.length);
    expect(first!.facts).toMatch(new RegExp(`^${c.first} stays at ${c.unit} until \\w{3} \\d{1,2} \\w{3}\\.$`));
    expect(Math.abs(first!.dueAt!.getTime() - first!.askedAt.getTime() - 24 * 3_600_000)).toBeLessThan(1_000);
    expect((await eventsOf(c.id)).filter((e) => e.type === "decision.requested")).toEqual([expect.objectContaining({ decisionId: first!.id, kind: "refund", ticketId: null, amountEur: 180 })]);

    expect((await decide(first!.id, LENA, { outcome: "approve" })).status).toBe(403);
    const no = await decide(first!.id, PRIYA, { outcome: "decline", note: "Offer €60 instead." });
    expect(no.status).toBe(200);
    expect(no.body.decision).toMatchObject({ status: "decided", outcome: "declined", note: "Offer €60 instead.", decidedBy: { name: "Priya Menon" } });

    const again = await propose(c, 15_000, "She has a baby.");
    expect(again.body).toMatchObject({ decider: "lead", status: "open", alreadyCents: 0 });
    const yes = await decide(again.body.id, PRIYA, { outcome: "approve" });
    expect(yes.body.decision).toMatchObject({ status: "decided", outcome: "approved", amountCents: 15_000, decidedBy: { name: "Priya Menon" } });
    const all = await decisionsOf(c.id);
    expect(all.map((x) => [x.status, x.outcome])).toEqual([["decided", "declined"], ["decided", "approved"]]);

    const charge = await orm.em.fork().findOneOrFail(ReservationChargeSchema, { decisionId: again.body.id });
    expect(charge).toMatchObject({ kind: "refund", amountCents: 15_000, status: "pending" });
    const pay = ((await get(`/cases/${c.id}/jobs`, LENA)).body.items as unknown as { key: string; playbookStep: string | null }[]).find((t) => t.playbookStep === `pay_refund:${again.body.id}`)!;
    expect((await call("POST", `/jobs/${pay.key}/move`, LENA, { to: "done", reason: "Paid to the card" })).status).toBe(200);
    expect((await orm.em.fork().findOneOrFail(ReservationChargeSchema, { decisionId: again.body.id })).status).toBe("paid");
  });

  it("taking back a refund that waits for a lead withdraws its decision", async () => {
    const c = await freshCase(UNIT.studio11);
    const asked = await propose(c, 20_000, "The whole stay was cold.");
    expect(asked.body.decider).toBe("lead");
    const gone = await call("POST", `/decisions/${asked.body.id}/withdraw`, LENA, {});
    expect(gone.status).toBe(200);
    expect(gone.body).toMatchObject({ status: "withdrawn", waitingFor: [] });
    expect((await decisionsOf(c.id)).map((x) => x.status)).toEqual(["withdrawn"]);
    expect((await decide(asked.body.id, PRIYA, { outcome: "approve" })).status).toBe(409);
    expect(await orm.em.fork().count(ReservationChargeSchema, { decisionId: asked.body.id })).toBe(0);
  });

  it("an approved refund whose message does not reach the guest is still approved, charged and paid with its job", async () => {
    const c = await freshCase(UNIT.hofgarten3);
    const asked = await propose(c, 15_000, "Cold for two days.");
    const conversations = app.get(ConversationsService);
    const post = conversations.post.bind(conversations);
    const spy = vi.spyOn(conversations, "post").mockImplementation(async (id, input, actor) => {
      if (input.role === "agent" && input.audience === "everyone") throw new Error("chat is down");
      return post(id, input, actor);
    });
    const r = await decide(asked.body.id, PRIYA, { outcome: "approve" });
    spy.mockRestore();
    expect(r.status, JSON.stringify(r.body).slice(0, 300)).toBe(200);
    expect(r.body.decision).toMatchObject({ status: "decided", outcome: "approved" });
    expect(await orm.em.fork().findOne(ReservationChargeSchema, { decisionId: asked.body.id })).toMatchObject({ status: "pending", amountCents: 15_000 });
    const jobs = (await get(`/cases/${c.id}/jobs`, LENA)).body.items as unknown as { playbookStep: string | null }[];
    expect(jobs.some((t) => t.playbookStep === `pay_refund:${asked.body.id}`)).toBe(true);
  });

  it("a refund's ask waits for the stay's lock and then reads the stay's new total", async () => {
    const c = await freshCase(UNIT.balcony21);
    // Another unit of work holds the stay (as a refund on another case of this stay would).
    const holder = orm.em.fork();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const holding = holder.transactional(async (tx) => {
      await tx.getConnection().execute(`select id from reservation where id = ? for update`, [c.reservationId], "all", tx.getTransactionContext());
      locked();
      await held;
      // While it holds the stay, €80 is approved on it: the waiting ask must count it.
      const other = askDecision(tx, { kind: "refund", caseId: c.id, reservationId: c.reservationId, title: "Refund €80", decider: "team", askedBy: { type: "system" }, askedAt: new Date(), limitCents: 10_000, amountCents: 8_000, reason: "Another refund" });
      answerDecision(other, true, null, { type: "system" }, new Date());
    });
    await isLocked;
    let finished = false;
    const asking = propose(c, 5_000, "Cold shower.").then((r) => {
      finished = true;
      return r;
    });
    await settle(400);
    expect(finished).toBe(false);
    expect(await decisionsOf(c.id)).toEqual([]);
    release();
    await holding;
    // €80 already given + €50 is above the €100 limit for the stay: read after the lock, not before it.
    const r = await asking;
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ decider: "lead", alreadyCents: 8_000, amountCents: 5_000 });
    expect((await decide(r.body.id, LENA, { outcome: "approve" })).status).toBe(403);
  });

  it("the owner's OK on a cost is a decision held by the job; the job still says it as ownerApproval", async () => {
    const c = await freshCase(UNIT.kanalblick);
    const { tickets } = await app.get(CaseWorkflowService).escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
    const fix = tickets.find((t) => t.guestFacing)!;
    await app.get(TicketsService).changeStatus(fix.id, { to: "acknowledged" }, SOPHIE);
    const asked = await app.get(OwnersService).estimate(fix.id, { amountEur: 5_000, note: "New boiler" }, SOPHIE);
    expect(asked.ownerApproval).toMatchObject({ status: "pending", amountEur: 5_000, reason: "New boiler" });
    const row = await orm.em.fork().findOneOrFail(DecisionSchema, { ticketId: fix.id });
    expect(row).toMatchObject({ kind: "owner_cost", decider: "owner", status: "open", amountCents: 500_000 });
    const owner = asked.ownerApproval!.ownerId;
    const decided = await app.get(OwnersService).decide(fix.id, owner, { approved: true, note: "Go ahead" }, { type: "owner", ownerId: owner, name: "Owner" });
    expect(decided.ownerApproval).toMatchObject({ status: "approved", note: "Go ahead" });
    expect(await orm.em.fork().findOneOrFail(DecisionSchema, row.id)).toMatchObject({ status: "decided", outcome: "approved" });
    const types = (await orm.em.fork().find(EventSchema, { ticketId: fix.id })).map((e) => e.type);
    expect(types).toEqual(expect.arrayContaining(["decision.requested", "decision.decided"]));
    expect(types.some((t) => t.startsWith("ticket.owner_approval"))).toBe(false);
  });
});

describe("the playbook trace", () => {
  it("an escalation is recorded: the rules that fired, the jobs, the self-help with the playbook's rounds beside the guest's tries", async () => {
    const c = await freshCase(UNIT.loft31);
    expect((await traceOf(c.id))?.stages.find((s) => s.kind === "intake")?.state).toBe("now");
    await app.get(CaseWorkflowService).escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
    const e = (await eventsOf(c.id)).find((x): x is Extract<DomainEvent, { type: "case.escalated" }> => x.type === "case.escalated")!;
    expect(e).toMatchObject({ playbookId: "no_hot_water", revision: null, selfHelp: { outcome: "still_not_working", tries: 1, rounds: 1, skippedBy: null } });
    expect(e.firedRules).toContain("self-serve steps did not help");
    expect(e.skipped).toEqual(expect.arrayContaining([{ templateId: "precheck_next_arrival", reason: "only when next guest arrives within 48h" }]));
    const t = (await traceOf(c.id))!;
    expect(t).toMatchObject({ playbookId: "no_hot_water", recorded: true, revision: null, matchedOn: ["no hot water"], severity: { default: "high", current: "high" } });
    expect(t.stages.find((s) => s.kind === "self_serve")).toMatchObject({ state: "done", detail: expect.stringMatching(/^1 round in the playbook; \w+ tried once · did not help\.$/) });
    expect(t.stages.find((s) => s.kind === "handover")).toMatchObject({ state: "done", detail: "Self-serve steps did not help" });
    expect(t.jobs.find((j) => j.templateId === "fix_boiler")).toMatchObject({ opened: true, ticketKey: expect.stringMatching(/^SF-/) });
    expect(t.stages.find((s) => s.key === "fix_boiler")?.title).toBe(`No hot water at ${c.unit}`);
    expect(t.tips).toEqual(getPlaybook("no_hot_water")!.staffTips);
  });

  it("a published rule that skips the reset (F28) shows as a skipped step with its words, and the case keeps the revision it followed", async () => {
    const code = getPlaybook("no_hot_water")!;
    const changed: Playbook = { ...code, escalateWhen: [...code.escalateWhen, { kind: "guest_says", anyOf: ["F28"], skipsSelfHelp: true }] };
    setLearnedPlaybooks([changed], new Map([["no_hot_water", 2]]));
    try {
      const c = await freshCase(UNIT.stadtbahn, "No hot water, the boiler shows F28.");
      expect((await orm.em.fork().findOneOrFail(CaseSchema, c.id)).playbookRevision).toBe(2);
      await app.get(CaseWorkflowService).escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false }, concierge);
      const t = (await traceOf(c.id))!;
      expect(t.revision).toBe(2);
      expect(t.stages.find((s) => s.kind === "self_serve")).toMatchObject({ state: "skipped", detail: "skipped: the guest said “F28”" });
      expect(t.stages.find((s) => s.kind === "rule")).toMatchObject({ state: "done", detail: "Fired: the guest said “F28”." });
    } finally {
      resetLearnedPlaybooks();
    }
  });
});

describe("a trace that cannot be written", () => {
  it("never stops the command: the work goes through, the case keeps the trace it had", async () => {
    const c = await freshCase(UNIT.balcony21);
    const before = await traceOf(c.id);
    const real = tracer.traceOf;
    tracer.traceOf = () => {
      throw new Error("trace broke");
    };
    try {
      const out = await app.get(CaseWorkflowService).escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
      expect(out.escalated).toBe(true);
      expect((await app.get(CasesService).get(c.id)).status).toBe("escalated");
      expect(await traceOf(c.id)).toEqual(before);
    } finally {
      tracer.traceOf = real;
    }
  });
});

describe("a case's kind and its playbook", () => {
  it("a problem has its playbook; the trace is team only and never reaches the guest's view", async () => {
    const c = await freshCase(UNIT.hofgarten3);
    const dto = await app.get(CasesService).get(c.id);
    expect(dto).toMatchObject({ kind: "problem", playbookId: "no_hot_water" });
    const view = await app.get(CaseWorkflowService).guestCaseView(c.id);
    expect(JSON.stringify(view)).not.toMatch(/stages|tips|playbookTrace|firedRules/);
  });
});
