/**
 * The guest app, the owner portal and the papers after an owner's decision, a move and a hold.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { DocumentsService } from "../src/documents/documents.service.js";
import { movedLine } from "../src/domain/relocation.service.js";
import { clockTime } from "../src/domain/time.js";
import { EventSchema, OwnerSchema, ReservationSchema, UnitSchema } from "../src/entities/index.js";
import { JobViewService } from "../src/read/job-view.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { OwnerPortalService } from "../src/read/owner-portal.service.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTestOrm, resetDb, services, equipmentOf } from "./db.js";

const agent: Actor = { type: "agent", agentId: "concierge" };
const tech: Actor = { type: "staff", staffId: "debug", name: "Debug Tech" };
const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
const helga: Actor = { type: "owner", ownerId: "o1", name: "Helga Test" };
const DAY = 86_400_000;
const CRACKED = "Heat exchanger is cracked. Needs a new one, with fitting.";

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
  // Serviced 20 days ago: the repair is a warranty claim to the service company.
  const u1 = await em.findOneOrFail(UnitSchema, "u1");
  u1.equipmentAndAmenities = equipmentOf([
    { kind: "boiler", model: "Junkers Cerapur", selfHelpSteps: ["Press reset once."], lastServicedAt: new Date(Date.now() - 20 * DAY).toISOString(), servicedBy: "Heizungsservice Krüger" },
  ]);
  // u2 has another owner: one building, two owners.
  em.create(OwnerSchema, { id: "o2", name: "Otto Zweit", email: "otto@example.com", language: "de", approvalLimitEur: 300 });
  (await em.findOneOrFail(UnitSchema, "u2")).owner = em.getReference(OwnerSchema, "o2");
  await em.flush();
});

/** No hot water, escalated, with the api's listeners (guest line, documents) running. */
async function hotWater() {
  const s = services(orm);
  const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow, cases: s.cases });
  const documents = new DocumentsService(orm.em, s.emitter, s.conversations, s.cases);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "There is no hot water in the shower since this morning", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
  await settle();
  return { s, settle, documents, conv, c, fix: tickets.find((t) => t.guestFacing)! };
}

/** The technician accepts, says 45 minutes, then reports the cracked part and its cost (as the hold dialog does). */
async function blockedAt980(s: Awaited<ReturnType<typeof hotWater>>["s"], ticketId: string) {
  await s.tickets.changeStatus(ticketId, { to: "acknowledged" }, tech);
  const eta = new Date(Date.now() + 45 * 60_000).toISOString();
  await s.tickets.setEta(ticketId, { eta }, tech);
  await s.tickets.changeStatus(ticketId, { to: "blocked", reason: CRACKED }, tech);
  await s.owners.estimate(ticketId, { amountEur: 980, note: CRACKED }, tech);
  return eta;
}

it("the owner's approval clears the old arrival time; the guest and the board say no time", async () => {
  const { s, settle, c, fix } = await hotWater();
  const eta = await blockedAt980(s, fix.id);
  await settle();
  const said = clockTime(new Date(eta), "Europe/Berlin");
  expect((await s.workflow.guestCaseView(c.id)).guestStatus).not.toContain(said);

  await s.owners.decide(fix.id, "o1", { approved: true }, helga);
  await settle();
  const t = await s.tickets.get(fix.id);
  expect(t).toMatchObject({ status: "acknowledged", eta: null });
  const guest = await s.workflow.guestCaseView(c.id);
  expect(guest).toMatchObject({ eta: null, etaLocal: null });
  expect(guest.guestStatus).toBeTruthy();
  expect(guest.guestStatus).not.toContain(said);
  expect(guest.guestStatus).not.toMatch(/arrive|around \d/);
  // The console's case panel is drawn from the board's JobView row.
  const [card] = await new JobViewService(orm.em, s.conversations).viewsOf([fix.id]);
  expect(card!.eta).toBeNull();
  const detail = await new CaseViewService(orm.em, noDocuments).detail(c.id, { staffId: "lena", name: "Lena Meyer" });
  expect(JSON.stringify(detail)).not.toContain(said);
  // The clearing is in the log: the decision event says so.
  const decided = await orm.em.fork().findOneOrFail(EventSchema, { ticketId: fix.id, type: "decision.decided" });
  expect(decided.payload).toMatchObject({ approved: true, etaCleared: true });
});

it("a time the technician set after the block (not waiting for the owner) stays when the owner approves", async () => {
  const { s, settle, c, fix } = await hotWater();
  await blockedAt980(s, fix.id);
  await s.tickets.changeStatus(fix.id, { to: "in_progress" }, tech);
  const eight = new Date(Date.now() + 90 * 60_000).toISOString();
  await new Promise((r) => setTimeout(r, 5));
  await s.tickets.setEta(fix.id, { eta: eight }, tech);
  await s.owners.decide(fix.id, "o1", { approved: true }, helga);
  await settle();
  expect((await s.tickets.get(fix.id)).eta).toBe(eight);
  // The job is back in progress: the guest's line is about the work and carries no time.
  expect((await s.workflow.guestCaseView(c.id)).eta).toBeNull();
  const decided = await orm.em.fork().findOneOrFail(EventSchema, { ticketId: fix.id, type: "decision.decided" });
  expect(decided.payload).not.toHaveProperty("etaCleared");
});

it("a decline clears the time too, so a later unblock does not bring the old one back", async () => {
  const { s, settle, c, fix } = await hotWater();
  await blockedAt980(s, fix.id);
  await s.owners.decide(fix.id, "o1", { approved: false, note: "Too expensive." }, helga);
  await settle();
  expect((await s.tickets.get(fix.id)).eta).toBeNull();
  await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tech);
  await settle();
  expect(await s.workflow.guestCaseView(c.id)).toMatchObject({ eta: null, stage: "visit" });
});

it("a guest who was moved is 'moved', not 'fixed', and the line does not repeat the headline or the address", async () => {
  const { s, settle, c } = await hotWater();
  await s.relocation.relocate(c.id, { unitId: "u2" }, lena);
  await settle();
  const view = await s.workflow.guestCaseView(c.id);
  const u2 = await orm.em.fork().findOneOrFail(UnitSchema, "u2", { populate: ["building"] });
  expect(view.stage).toBe("moved");
  expect(view.guestStatus).toBe(movedLine(u2.name));
  expect(view.guestStatus).toBe(`Your new apartment is ${u2.name}. The address and how to get in are in the chat.`);
  expect(view.guestStatus).not.toContain(u2.building.address);
  // Reopened after the move and closed again by a fix: the latest close is the fix's, so "fixed".
  await new Promise((r) => setTimeout(r, 2_100));
  await s.cases.setStatus(c.id, "in_progress", lena);
  await s.workflow.resolve({ caseId: c.id, guestConfirmed: false }, lena);
  expect((await s.workflow.guestCaseView(c.id)).stage).toBe("fixed");
  // A case the guest confirmed stays "fixed".
  const other = await hotWater();
  await other.s.workflow.resolve({ caseId: other.c.id, guestConfirmed: true }, agent);
  expect((await other.s.workflow.guestCaseView(other.c.id)).stage).toBe("fixed");
});

it("after a decline and a new estimate, the owner's card is the new request, with the earlier answer in their words", async () => {
  const { s, settle, fix } = await hotWater();
  await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tech);
  await s.tickets.comment(fix.id, { text: "Door sensor is dead. New one is €640 with fitting.", internal: true }, tech);
  await s.owners.estimate(fix.id, { amountEur: 640, note: "A new door sensor, with fitting" }, tech);
  await s.owners.decide(fix.id, "o1", { approved: false, note: "Too expensive. Please get a second quote first." }, helga);
  await settle();
  await new Promise((r) => setTimeout(r, 1_100)); // the new request comes later than the decision
  await s.owners.estimate(fix.id, { amountEur: 580, note: "A new door sensor, with fitting" }, lena);
  await settle();

  const overview = await new OwnerPortalService(orm.em).overview("o1");
  const card = overview.awaitingApproval.find((t) => t.id === fix.id)!;
  expect(card.approval).toMatchObject({ amountEur: 580, reason: "A new door sensor, with fitting", limitEur: 300 });
  expect(card.askedBy).toBe("Lena Meyer");
  expect(card.notes).toEqual([]);
  expect(card.earlier).toEqual([expect.stringMatching(/^You declined €640 on \w+day at \d\d:\d\d: “Too expensive\. Please get a second quote first\.”$/)]);
  const text = JSON.stringify(card);
  expect(text).not.toContain("Find another way");
  expect(text).not.toContain("New one is €640");
  expect(text).not.toContain("Waiting for");
});

it("the €980 card says the reason once, and the sent warranty claim in one sentence", async () => {
  const { s, settle, documents, c, fix } = await hotWater();
  await blockedAt980(s, fix.id);
  await settle();
  const portal = new OwnerPortalService(orm.em);
  let card = (await portal.overview("o1")).awaitingApproval.find((t) => t.id === fix.id)!;
  expect(card.approval?.reason).toBe(CRACKED);
  expect(card.notes).toEqual([]);
  // Not sent yet: the fact from the appliance's record and what is true about it, no promise.
  expect(card.warranty).toMatch(/^The boiler was serviced on \d+ \w+\. We are checking whether the warranty covers this\.$/);

  const claim = (await documents.listForCase(c.id)).find((d) => d.kind === "warranty_claim")!;
  await documents.decide(claim.id, { decision: "send" }, lena);
  card = (await portal.overview("o1")).awaitingApproval.find((t) => t.id === fix.id)!;
  expect(card.warranty).toBe("We have asked Heizungsservice Krüger to pay for this under the warranty. We will tell you what they answer.");
});

it("the papers say why the work was put on hold, say it once, and say the guest was moved", async () => {
  const { s, settle, documents, c, fix } = await hotWater();
  await blockedAt980(s, fix.id);
  await s.owners.decide(fix.id, "o1", { approved: true }, helga);
  // A second hold with an internal reason: the paper never prints it.
  await s.tickets.changeStatus(fix.id, { to: "blocked", reason: "Waiting for Tom to bring the key, Weber won't pay" }, tech);
  await settle();
  await s.relocation.relocate(c.id, { unitId: "u2" }, lena);
  await settle();
  const claim = (await documents.listForCase(c.id)).find((d) => d.kind === "warranty_claim")!;
  const body = (await documents.get(claim.id)).body;
  const times = body.sections.find((x) => x.kind === "times") as { rows: { text: string }[] } | undefined;
  const rows = times!.rows.map((r) => r.text);
  // "18:23, the work was put on hold: …" with the estimate's words, once (the second hold has no
  // words meant for outside the team), then the move, without where to.
  expect(rows.filter((r) => r.includes("put on hold"))).toEqual([
    expect.stringMatching(/^\d\d:\d\d, the work was put on hold: heat exchanger is cracked\. Needs a new one, with fitting\.$/),
    expect.stringMatching(/^\d\d:\d\d, the work was put on hold\.$/),
  ]);
  expect(rows.at(-1)).toMatch(/^\d\d:\d\d, the guest was moved to another apartment\.$/);
  expect(rows.join(" ")).not.toContain("U2");
  expect(rows.join(" ")).not.toContain("case was closed");
  expect(JSON.stringify(body)).not.toMatch(/Tom|Weber/);
});

it("the refund suggests euros with the basis, and the paper says from when the guest told us", async () => {
  const { s, c, documents } = await hotWater();
  void s;
  const refund = await documents.request(c.id, { kind: "compensation" }, lena);
  expect(refund.line).toMatch(/^Fixie suggests €\d+ \(25 percent of one night\)\. You set the amount\.$/);
  expect(JSON.stringify(refund.body)).toMatch(/You had no hot water\. You told us at \d\d:\d\d on \d+ \w+\./);
});

it("a building job seen by two owners: each reads only their own history, and never as another's 'You'", async () => {
  const { s, settle, fix } = await hotWater();
  // Widened to the building with u2 first: its owner (o2) is asked, and declines.
  await s.tickets.changeScope(fix.id, { scope: { kind: "building", buildingId: "b1", unitIds: ["u2", "u1"] }, reason: "the whole building" }, lena);
  await s.owners.estimate(fix.id, { amountEur: 640, note: "A new pump" }, tech);
  await s.owners.decide(fix.id, "o2", { approved: false, note: "Not mine to pay." }, { type: "owner", ownerId: "o2", name: "Otto Zweit" });
  await new Promise((r) => setTimeout(r, 1_100));
  // Now u1 first: Helga (o1) is asked.
  await s.tickets.changeScope(fix.id, { scope: { kind: "building", buildingId: "b1", unitIds: ["u1", "u2"] }, reason: "u1 first" }, lena);
  await s.owners.estimate(fix.id, { amountEur: 580, note: "A new pump" }, lena);
  await settle();
  const portal = new OwnerPortalService(orm.em);
  const helgas = (await portal.overview("o1")).awaitingApproval.find((t) => t.id === fix.id)!;
  expect(helgas).toMatchObject({ askedBy: "Lena Meyer", earlier: [] });
  const ottos = (await portal.overview("o2")).recent.find((t) => t.id === fix.id)!;
  expect(ottos).toMatchObject({ askedBy: null, earlier: [], approval: null });
  // Otto reads his own request and answer (the owner's history, with their note), never Helga's.
  expect(JSON.stringify(ottos)).not.toMatch(/A new pump|€580/);
  expect(ottos.history?.map((h) => h.text)).toEqual(expect.arrayContaining(["We asked you to approve €640.", "You declined €640: “Not mine to pay.”"]));
  // And Helga's history holds nothing of Otto's request, amount or note.
  const helgasRow = JSON.stringify({ history: helgas.history, earlier: helgas.earlier, papers: helgas.papers, onHold: helgas.onHold });
  expect(helgasRow).not.toMatch(/€640|Not mine|Otto/);
  expect(helgas.history?.map((h) => h.text)).toEqual(expect.arrayContaining(["We asked you to approve €580."]));
});

it("the owner gets no team notes: internal comments never reach the portal", async () => {
  const { s, settle, fix } = await hotWater();
  await s.owners.estimate(fix.id, { amountEur: 640, note: "A new pump" }, tech);
  await s.tickets.comment(fix.id, { text: "Weber won't pay, call Tom on +49 170 5550101", internal: true }, lena);
  await settle();
  const card = (await new OwnerPortalService(orm.em).overview("o1")).awaitingApproval.find((t) => t.id === fix.id)!;
  expect(card.notes).toEqual([]);
  expect(JSON.stringify(card)).not.toContain("5550101");
});

it("a time set during the block stays when the price is corrected (a new request) and then approved", async () => {
  const { s, settle, fix } = await hotWater();
  await blockedAt980(s, fix.id);
  await new Promise((r) => setTimeout(r, 5));
  const tomorrow = new Date(Date.now() + 15 * 3_600_000).toISOString();
  await s.tickets.setEta(fix.id, { eta: tomorrow }, tech);
  await new Promise((r) => setTimeout(r, 5));
  await s.owners.estimate(fix.id, { amountEur: 900, note: CRACKED }, tech);
  expect((await s.tickets.get(fix.id)).ownerApproval).toMatchObject({ status: "pending", amountEur: 900 });
  await s.owners.decide(fix.id, "o1", { approved: true }, helga);
  await settle();
  expect((await s.tickets.get(fix.id)).eta).toBe(tomorrow);
});

it("the estimate's note is masked in the papers: no guest's name goes to the company", async () => {
  const { s, settle, documents, c, fix } = await hotWater();
  const guest = (await orm.em.fork().findOneOrFail(ReservationSchema, "r1")).guest.fullName;
  const first = guest.split(" ")[0]!;
  await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tech);
  await s.tickets.changeStatus(fix.id, { to: "blocked", reason: "x" }, tech);
  await s.owners.estimate(fix.id, { amountEur: 980, note: `${first} wants it today; a new pump` }, tech);
  await settle();
  const docs = await documents.listForCase(c.id);
  for (const kind of ["warranty_claim", "cost_approval"] as const) {
    const body = JSON.stringify((await documents.get(docs.find((d) => d.kind === kind)!.id)).body);
    expect(body.toLowerCase(), kind).toContain("the guest wants it today; a new pump");
    expect(body, kind).not.toContain(first);
  }
});

it("one rule for 'moved': resolved → closed after a move stays moved; reopened and closed by a fix is not", async () => {
  const { s, settle, documents, c, fix } = await hotWater();
  await s.relocation.relocate(c.id, { unitId: "u2" }, lena);
  await settle();
  await new Promise((r) => setTimeout(r, 2_100));
  await s.cases.setStatus(c.id, "closed", lena);
  await settle();
  expect((await s.workflow.guestCaseView(c.id)).stage).toBe("moved");
  const rowsOf = async () => {
    const claim = (await documents.listForCase(c.id)).find((d) => d.kind === "warranty_claim")!;
    const times = (await documents.get(claim.id)).body.sections.find((x) => x.kind === "times") as { rows: { text: string }[] };
    return times.rows.map((r) => r.text);
  };
  expect((await rowsOf()).filter((r) => r.includes("moved to another apartment"))).toHaveLength(1);

  // Reopened, fixed, closed by staff: not moved; the paper says the later close as closed.
  await s.cases.setStatus(c.id, "in_progress", lena);
  await s.tickets.changeStatus(fix.id, { to: "done" }, tech);
  await s.workflow.resolve({ caseId: c.id, guestConfirmed: false }, lena);
  await settle();
  expect((await s.workflow.guestCaseView(c.id)).stage).toBe("fixed");
  const rows = await rowsOf();
  expect(rows.at(-1)).toMatch(/the case was closed\.$/);
});
