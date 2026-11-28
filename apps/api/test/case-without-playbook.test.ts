/**
 * A case without a playbook works like the others. The job a person adds can be the job the
 * guest waits for: the guest's line and chat follow it, the board's main job is the work (not the
 * hand-over), money goes to it, Fixie and the copilot read it, and the incident report says it.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor, DomainEvent, Message } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { copilotFacts } from "../src/copilot/copilot.service.js";
import { DocumentsService } from "../src/documents/documents.service.js";
import { DOMAIN_EVENT } from "../src/domain/event-bus.js";
import { TeamSchema, UnitSchema } from "../src/entities/index.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { OwnerPortalService } from "../src/read/owner-portal.service.js";
import { RoomFactsService } from "../src/read/room-facts.service.js";
import { JobViewService } from "../src/read/job-view.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { KINDS } from "../src/documents/kinds.js";
import { loadCase, problemNameForGuest } from "../src/documents/record.js";
import { ReservationSchema } from "../src/entities/index.js";
import { createTeam, createTestOrm, resetDb, services, equipmentOf } from "./db.js";

const concierge: Actor = { type: "agent", agentId: "concierge" };
const tom: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };
const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
const helga: Actor = { type: "owner", ownerId: "o1", name: "Helga Test" };
const MIN = 60_000;
const JOB = "Oven not heating, kitchen breaker trips";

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
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_c", kind: "guest_communication", name: "Guest Communication", city: null, people: [{ id: "lena", name: "Lena Meyer" }, { id: "jonas", name: "Jonas Becker" }], onDutyId: "lena" });
  await createTeam(em, { manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", id: "t_m", kind: "property_management", name: "Maintenance Berlin", city: "Berlin", people: [{ id: "tom", name: "Tom Weber" }] });
  await em.flush();
});

/** An oven nobody's playbook covers: the catch-all case, escalated, and Lena adds the real job. */
async function oven(opts: { guestWaits?: boolean; summary?: string } = {}) {
  const s = services(orm);
  const settleListeners = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  const documents = new DocumentsService(orm.em, s.emitter, s.conversations, s.cases);
  const docsRunning: Promise<void>[] = [];
  s.emitter.on(DOMAIN_EVENT, (e: DomainEvent) => docsRunning.push(documents.handle(e)));
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await settleListeners();
      while (docsRunning.length) await Promise.all(docsRunning.splice(0));
    }
  };
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "The oven does not heat, the light comes on but it stays cold. Anna", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "other", summary: opts.summary ?? "Oven does not heat: light comes on but stays cold. Anna Test has dinner guests at 19:00." }, concierge);
  await s.workflow.escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false }, concierge);
  await settle();
  const job = await s.tickets.create(
    { caseId: c.id, title: JOB, description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: opts.guestWaits ?? true },
    lena,
  );
  await settle();
  const visible = async (): Promise<Message[]> => (await s.conversations.messages(conv.id, { includeInternal: false })).filter((m) => m.role !== "guest");
  const view = () => s.workflow.guestCaseView(c.id);
  const board = () => new CaseViewService(orm.em, noDocuments).detail(c.id, { staffId: "lena", name: "Lena Meyer" });
  return { s, c, conv, job, settle, visible, view, board, documents };
}

describe("the job a person adds is the job the guest waits for", () => {
  it("the guest's line and chat follow it with the role's words: taken, the time, done", async () => {
    const { s, job, settle, visible, view } = await oven();
    await s.tickets.take(job.id, { assignee: "Tom Weber" }, tom);
    await settle();
    expect(await view()).toMatchObject({ guestStatus: "A technician has taken this on. I'll tell you here when they are on the way.", stage: "visit", progress: "coming" });
    expect((await visible()).at(-1)).toMatchObject({ kind: "update", text: "A technician has taken this on. I'll tell you here when they are on the way." });
    const eta = new Date(Date.now() + 90 * MIN);
    await s.tickets.setEta(job.id, { eta: eta.toISOString() }, lena); // the console's "Change the time": the same path
    await settle();
    expect((await visible()).at(-1)!.text).toMatch(/^The technician expects to arrive around \d\d:\d\d\.$/);
    expect((await view()).etaLocal).not.toBeNull();
    await s.tickets.changeStatus(job.id, { to: "done" }, tom);
    await settle();
    expect(await view()).toMatchObject({ stage: "confirm", guestStatus: "The technician marked it as done. Is everything working now?" });
    expect((await visible()).at(-1)!.text).toBe("The technician marked it as done. Is everything working now?");
  });

  it("not one the guest waits for: nothing is said to the guest", async () => {
    const { s, job, settle, visible, view } = await oven({ guestWaits: false });
    const before = (await visible()).length;
    await s.tickets.take(job.id, { assignee: "Tom Weber", eta: new Date(Date.now() + 30 * MIN).toISOString() }, tom);
    await settle();
    expect((await visible()).length).toBe(before);
    expect((await view()).etaLocal).toBeNull();
  });

  it("the board's main job is the work: the checklist and its actions follow it, not the hand-over", async () => {
    const { s, job, settle, board } = await oven({ guestWaits: false });
    const d = await board();
    const steps = d.fix.steps.filter((x) => x.ticketId);
    expect(steps.every((x) => x.ticketId === job.id)).toBe(true);
    // An internal job is not the decision about the guest: the review stays, with a note, as a Next row.
    const review = (await s.tickets.list({ caseId: job.caseId! })).find((t) => t.playbookStep === "human_review")!;
    expect(review.status).toBe("todo");
    expect((await s.tickets.timeline(review.id)).at(-1)).toMatchObject({ type: "ticket.comment", text: `Lena Meyer added “${JOB}”.` });
    expect(d.fix.next).toEqual([expect.objectContaining({ ticketId: review.id, actions: ["assign", "take"], onSite: false, guestFacing: false })]);
    // "Who takes this?" is about the real job, not the hand-over.
    expect(d.fix.callouts.find((x) => x.kind === "unassigned")).toMatchObject({ ticketId: job.id });
    await s.tickets.take(job.id, { assignee: "Tom Weber" }, tom);
    await settle();
    const now = await board();
    const current = now.fix.steps.find((x) => x.state === "now" || x.state === "stuck")!;
    expect(current.ticketId).toBe(job.id);
    expect(current.actions).toEqual(expect.arrayContaining(["set_eta", "mark_fixed"]));
    // The console names the main job and the hand-over row opens to the same actions.
    expect(now.fix.main).toMatchObject({ ticketId: job.id, title: JOB, guestFacing: false });
    expect(now.fix).toMatchObject({ guestInHouse: true, guestWaitsFor: null });
  });

  it("money goes to the job: the owner is asked about it by its title, the approval returns it to its team", async () => {
    const { s, job, settle, board } = await oven();
    await s.tickets.take(job.id, { assignee: "Tom Weber" }, tom);
    await s.owners.estimate(job.id, { amountEur: 450, note: "New heating element and fitting" }, lena);
    await settle();
    const t = await s.tickets.get(job.id);
    expect(t).toMatchObject({ status: "blocked", ownerApproval: { status: "pending", amountEur: 450 } });
    const overview = await new OwnerPortalService(orm.em).overview("o1");
    expect(JSON.stringify(overview)).toContain(JOB);
    expect(JSON.stringify(overview)).not.toContain("Guest needs help");
    expect(JSON.stringify(overview)).not.toContain("Anna");
    await s.owners.decide(job.id, "o1", { approved: true, note: null }, helga);
    await settle();
    expect((await s.tickets.get(job.id)).status).toBe("acknowledged");
    const history = JSON.stringify((await board()).fix.steps);
    expect(history).toContain("The owner approved €450");
    expect(history).not.toMatch(/went back to Lena/);
  });

  it("Fixie's guest-safe view and the copilot's facts read the accepted, timed job", async () => {
    const { s, c, conv, job, settle } = await oven();
    await s.tickets.take(job.id, { assignee: "Tom Weber", eta: new Date(Date.now() + 45 * MIN).toISOString() }, tom);
    await settle();
    const stay = await s.workflow.guestContext({ conversationId: conv.id, reservationId: "r1" });
    expect(stay.activeCase).toMatchObject({ stage: "visit", progress: "coming", guestStatus: expect.stringMatching(/^The technician expects to arrive around/) });
    expect(stay.activeCase?.etaLocal).toMatch(/^\d\d:\d\d$/);
    const detail = await new RoomFactsService(orm.em, s.conversations, new JobViewService(orm.em, s.conversations)).of(conv.id);
    const facts = copilotFacts(detail, "Berlin", c.createdAt, new Date(), new Map(), null);
    expect(facts).toMatch(/a technician: someone has it, accepted, expected/);
    expect(facts).not.toMatch(/Work for the guest: none/);
  });

  it("the incident report names the job, what was reported and the real job's times and cost", async () => {
    const { s, c, job, settle, documents } = await oven();
    await s.tickets.take(job.id, { assignee: "Tom Weber" }, tom);
    await s.owners.estimate(job.id, { amountEur: 450, note: "New heating element and fitting" }, lena);
    await s.owners.decide(job.id, "o1", { approved: true, note: null }, helga);
    await settle();
    await s.tickets.changeStatus(job.id, { to: "done" }, tom);
    await settle();
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, concierge);
    await settle();
    const report = (await documents.listForCase(c.id)).filter((d) => d.kind === "incident_report").at(-1)!;
    const body = (await documents.get(report.id)).body;
    expect(body.about.name).toBe(JOB);
    const text = JSON.stringify(body);
    expect(text).toContain("What was reported: Oven does not heat: light comes on but stays cold.");
    expect(text).not.toContain("A problem at");
    expect(text).not.toContain("Anna");
    const times = body.sections.find((x) => x.kind === "times") as { rows: { text: string }[] };
    expect(times.rows.map((r) => r.text)).toEqual(expect.arrayContaining(["A technician took the job.", "Fixed."]));
    const cost = body.sections.find((x) => x.heading === "What it cost") as { rows: { label: string }[] };
    expect(cost.rows[0]!.label).toBe(`${JOB}, approved by you`);
  });
});

describe("two jobs, one Next row with its actions", () => {
  it("a second job added later is a Next job that opens to the same actions", async () => {
    const { s, c, job, settle, board } = await oven();
    const second = await s.tickets.create({ caseId: c.id, title: "Check the fuse box", description: "", team: "property_management", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, lena);
    await settle();
    const d = await board();
    expect(d.fix.main).toMatchObject({ ticketId: job.id, guestFacing: true });
    expect(d.fix.next).toEqual([expect.objectContaining({ ticketId: second.id, actions: ["assign", "take"], guestFacing: false })]);
    expect(d.fix.guestWaitsFor).toMatchObject({ ticketId: job.id });
  });
});

const job = (caseId: string, title: string, guestFacing: boolean) =>
  ({ caseId, title, description: "", team: "property_management" as const, scope: { kind: "unit" as const, unitId: "u1" }, priority: "p3" as const, slaMinutes: null, playbookStep: null, guestFacing });

describe("one job the guest waits for, and what reaches the guest", () => {
  it("the closing review: added for the guest, it closes; a review in someone else's hands stays", async () => {
    const { s, c, job: oven1 } = await oven();
    const review = (await s.tickets.list({ caseId: c.id })).find((t) => t.playbookStep === "human_review")!;
    expect(review.status).toBe("done");
    expect((await s.tickets.timeline(review.id)).at(-1)).toMatchObject({ text: `Next step decided: “${JOB}”` });
    expect(oven1.guestFacing).toBe(true);
  });

  it("a review Jonas has stays his when Lena adds the job the guest waits for", async () => {
    const s = services(orm);
    const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await s.conversations.post(conv.id, { role: "guest", text: "The oven does not heat.", audience: "everyone" }, { type: "guest" });
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "other", summary: "Oven does not heat" }, concierge);
    await s.workflow.escalate({ caseId: c.id, selfServeFailed: false, selfServeRounds: 0, guestRequestedHuman: false }, concierge);
    const review = (await s.tickets.list({ caseId: c.id })).find((t) => t.playbookStep === "human_review")!;
    await s.tickets.assign(review.id, { assignee: "Jonas Becker" }, { type: "staff", staffId: "jonas", name: "Jonas Becker" });
    await s.tickets.create(job(c.id, JOB, true), lena);
    await settle();
    expect((await s.tickets.get(review.id)).status).toBe("todo");
    expect((await s.tickets.timeline(review.id)).at(-1)).toMatchObject({ type: "ticket.comment", text: `Lena Meyer added “${JOB}”.` });
  });

  it("a second job the guest waits for is refused; so is one for a guest who has left", async () => {
    const { s, c } = await oven();
    await expect(s.tickets.create(job(c.id, "Check the fuse box", true), lena)).rejects.toThrow(`Anna already waits for “${JOB}”.`);
    const em = orm.em.fork();
    const r = await em.findOneOrFail(ReservationSchema, "r1");
    r.lifecycleState = "completed";
    r.checkOutAt = new Date(Date.now() - MIN);
    await em.flush();
    const internal = await s.tickets.create(job(c.id, "Check the fuse box", false), lena);
    await expect(s.tickets.setGuestFacing(internal.id, { guestFacing: true }, lena)).rejects.toThrow("Anna is no longer in the apartment: nobody waits for this job");
  });

  it("a playbook case: during the confirmation the done job is still the one the guest waits for", async () => {
    const s = services(orm);
    const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
    const em = orm.em.fork();
    const u1 = await em.findOneOrFail(UnitSchema, "u1");
    u1.equipmentAndAmenities = equipmentOf([{ kind: "boiler", model: "Junkers", selfHelpSteps: ["Press reset."] }]);
    await em.flush();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await s.conversations.post(conv.id, { role: "guest", text: "No hot water", audience: "everyone" }, { type: "guest" });
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, concierge);
    const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, concierge);
    const fix = tickets.find((t) => t.guestFacing)!;
    await s.tickets.take(fix.id, { assignee: "Tom Weber" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await settle();
    const ask = "The technician marked the boiler as fixed. Is the water hot now?";
    expect((await s.workflow.guestCaseView(c.id)).guestStatus).toBe(ask);
    const d = await new CaseViewService(orm.em, noDocuments).detail(c.id, { staffId: "lena", name: "Lena Meyer" });
    expect(d.fix.guestWaitsFor).toMatchObject({ ticketId: fix.id });
    await expect(s.tickets.create(job(c.id, "Replace shower head", true), lena)).rejects.toThrow("Anna already waits for “No hot water at Unit u1”.");
    // An internal job added during the confirmation changes nothing the guest reads.
    await s.tickets.create(job(c.id, "Replace shower head", false), lena);
    await settle();
    expect(await s.workflow.guestCaseView(c.id)).toMatchObject({ guestStatus: ask, stage: "confirm" });
  });

  it("the choice changes later: on, the guest hears; off, nothing more and the line no longer promises it", async () => {
    const { s, c, conv, settle, visible } = await oven({ guestWaits: false });
    const internal = (await s.tickets.list({ caseId: c.id })).find((t) => t.title === JOB)!;
    await s.tickets.setGuestFacing(internal.id, { guestFacing: true }, lena);
    await settle();
    expect((await visible()).at(-1)).toMatchObject({ kind: "update", text: "I've asked for a technician to look at this. I'll tell you here as soon as someone is on the way." });
    await s.tickets.take(internal.id, { assignee: "Tom Weber" }, tom);
    await settle();
    expect((await s.workflow.guestCaseView(c.id)).guestStatus).toBe("A technician has taken this on. I'll tell you here when they are on the way.");
    await s.tickets.setGuestFacing(internal.id, { guestFacing: false }, lena);
    await settle();
    expect(await s.workflow.guestCaseView(c.id)).toMatchObject({ status: "escalated", guestStatus: "I've passed this to a colleague. I'll tell you here as soon as someone has it." });
    expect((await s.tickets.timeline(internal.id)).map((e) => e.type)).toContain("ticket.guest_facing_changed");
    // A colleague answers the guest: "as soon as someone has it" is over.
    await s.conversations.post(c.conversationId, { role: "staff", text: "Hi, Lena here, I'm looking into it.", audience: "everyone" }, lena);
    await settle();
    expect(await s.workflow.guestCaseView(c.id)).toMatchObject({ guestStatus: null, statusIsEscalation: false });
    void conv;
  });

  it("cancelling the hand-added job: no 'is it fixed?' about an older job; the review comes back", async () => {
    const { s, c, job: j, settle, view } = await oven();
    await s.tickets.take(j.id, { assignee: "Tom Weber" }, tom);
    await settle();
    await s.tickets.changeStatus(j.id, { to: "cancelled", reason: "Not needed" }, lena);
    await settle();
    const v = await view();
    expect(v.stage).not.toBe("confirm");
    expect(v.guestStatus).toBe("I've passed this to a colleague. I'll tell you here as soon as someone has it.");
    const review = (await s.tickets.list({ caseId: c.id })).find((t) => t.playbookStep === "human_review")!;
    expect(review.status).toBe("todo");
  });

  it("guest papers never take a job's title; the owner's report never prints a phone number from the summary", async () => {
    const { s, c, settle, documents } = await oven({ guestWaits: false, summary: "Oven does not heat, call me on +49 170 5550101" });
    await s.tickets.create(job(c.id, "Order heating element from supplier", false), lena);
    await settle();
    const rec = (await loadCase(orm.em.fork(), c.id))!;
    expect(problemNameForGuest(rec)).toBe("A problem with the apartment");
    const refund = KINDS.compensation.render(rec, { status: "draft", amountCents: 6000, serial: 1, writtenAt: new Date(), sentAt: null, signedAt: null } as never, new Map());
    const text = JSON.stringify(refund);
    // The apartment's code once, as the line under the name.
    expect((refund.body as { about: { name: string; line: string } }).about).toEqual({ name: "A problem with the apartment", line: "U1" });
    expect(text).not.toContain("heating element");
    expect(text).not.toContain(JOB);
    // The owner's report: the case's own title with the phone number taken out.
    const all = (await s.tickets.list({ caseId: c.id })).filter((t) => t.status !== "done");
    for (const t of all) await s.tickets.changeStatus(t.id, { to: "done" }, lena);
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, concierge);
    await settle();
    const report = (await documents.listForCase(c.id)).filter((d) => d.kind === "incident_report").at(-1)!;
    expect(report.status).toBe("draft");
    const body = JSON.stringify((await documents.get(report.id)).body);
    expect(body).not.toContain("5550101");
    expect(body).not.toContain("heating element");
    expect(body).not.toContain(JOB);
  });
});

