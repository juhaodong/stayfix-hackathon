/**
 * What the owner needs to decide, and what happens after. Every new field stays
 * owner-safe: no guest's name or contact, no team's text, each owner only their own history.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { RefundsService } from "../src/domain/refunds.service.js";
import { DecisionSchema, OwnerSchema, ReservationSchema, UnitSchema } from "../src/entities/index.js";
import { OwnerPortalService } from "../src/read/owner-portal.service.js";
import { movedLine } from "../src/read/owner-sentences.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { OwnersController } from "../src/http/owners.controller.js";
import { DecisionsService } from "../src/decisions/decisions.service.js";
import { AccessService } from "../src/http/access.js";
import { DecidersService } from "../src/domain/deciders.js";
import { createTeam, createTestOrm, resetDb, services, equipmentOf, legacyReservation } from "./db.js";

const agent: Actor = { type: "agent", agentId: "concierge" };
const tom: Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };
const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
const helga: Actor = { type: "owner", ownerId: "o1", name: "Helga Test" };
const DAY = 86_400_000;
const TZ = "Europe/Berlin";
const at = (d: Date) =>
  `${new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: TZ }).format(d).replace(",", "")} at ${new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: TZ }).format(d)}`;
/** Everything the guest of r1 is, and the team's own words used below: none may reach an owner. */
const PRIVATE = /Anna|anna@example|Test is|5550101|rude|ring twice|Krüger is late/i;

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
  // u2 has another owner (one building, two owners).
  em.create(OwnerSchema, { id: "o2", name: "Otto Zweit", email: "otto@example.com", language: "de", approvalLimitEur: 300 });
  (await em.findOneOrFail(UnitSchema, "u2")).owner = em.getReference(OwnerSchema, "o2");
  (await em.findOneOrFail(UnitSchema, "u1")).equipmentAndAmenities = equipmentOf([
    { kind: "boiler", model: "Junkers Cerapur", selfHelpSteps: ["Press reset once."], lastServicedAt: new Date(Date.now() - 20 * DAY).toISOString(), servicedBy: "Heizungsservice Krüger" },
  ]);
  // Tom is on a maintenance team: his trade is said, not the team's name.
  await createTeam(em, { id: "t_maint", kind: "property_management", name: "Maintenance Test", city: "Berlin", manager: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", people: [{ id: "tom", name: "Tom Weber" }], leadId: null, onDutyId: null, about: null });
  await em.flush();
});

/** The owner's answer through `POST /decisions/:id/decide`: the open decision of the job. */
async function ownerDecides(decisions: DecisionsService, ownerId: string, ticketId: string, input: { approved: boolean; note?: string }, actor: Actor) {
  const d = await orm.em.fork().findOneOrFail(DecisionSchema, { ticketId, deciderId: ownerId, status: "open" });
  return decisions.decide(d.id, { outcome: input.approved ? "approve" : "decline", ...(input.note ? { note: input.note } : {}) }, actor, null);
}

async function hotWater() {
  const s = services(orm);
  const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow, cases: s.cases });
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water! Call me on +49 170 5550101", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water for Anna Test" }, agent);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
  await settle();
  const fix = tickets.find((t) => t.guestFacing)!;
  await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
  await s.tickets.changeStatus(fix.id, { to: "blocked", reason: "Anna Test is rude, ring twice" }, tom);
  await s.owners.estimate(fix.id, { amountEur: 980, note: "Heat exchanger is cracked, needs a new one" }, tom);
  await settle();
  const portal = new OwnerPortalService(orm.em);
  const deciders = new DecidersService(orm.em);
  const refunds = new RefundsService(orm.em, s.bus, s.conversations, s.cases, s.tickets, deciders);
  return { s, settle, c, conv, fix, portal, controller: new OwnersController(portal), decisions: new DecisionsService(orm.em, s.owners, refunds, portal, new AccessService(orm.em), deciders) };
}

const view = async (portal: OwnerPortalService, owner: string, key: string) => {
  const o = await portal.overview(owner);
  return { o, t: [...o.awaitingApproval, ...o.recent].find((x) => x.key === key)!, all: JSON.stringify(o) };
};

it("the approval card says who is affected, the next arrival within 7 days, and who asks with their trade", async () => {
  const em = orm.em.fork();
  const soon = new Date(Date.now() + 2 * DAY);
  soon.setUTCMinutes(0, 0, 0);
  for (const [id, checkIn] of [["r2", soon], ["r3", new Date(Date.now() + 10 * DAY)]] as const) {
    em.create(ReservationSchema, legacyReservation({ id, code: id.toUpperCase(), unit: "u1", guest: { name: "Bea Later", email: "bea@example.com", language: "en" }, checkIn, checkOut: new Date(checkIn.getTime() + 3 * DAY), guests: 2, channel: "direct", status: "upcoming", purpose: "leisure" }));
  }
  await em.flush();
  const { portal, fix } = await hotWater();
  const { t, all } = await view(portal, "o1", fix.key);
  expect(t.situation).toEqual(["Guests are staying there now.", `The next guests arrive on ${at(soon)}.`]);
  expect(t.timeZone).toBe(TZ);
  // To an owner: the company and what the team does, never a person's name.
  expect(t.askedByTeam).toBe("Arbio repair");
  expect(all).not.toMatch(PRIVATE);
  expect(all).not.toContain("Bea");
});

it("nobody staying: the card says so; the other owner of the building gets no situation of a request that is not theirs", async () => {
  const { s, portal, fix } = await hotWater();
  const em = orm.em.fork();
  (await em.findOneOrFail(ReservationSchema, "r1")).lifecycleState = "completed";
  await em.flush();
  expect((await view(portal, "o1", fix.key)).t.situation).toEqual(["Nobody is staying there right now."]);
  await s.tickets.changeScope(fix.id, { scope: { kind: "building", buildingId: "b1", unitIds: ["u1", "u2"] }, reason: "the whole building" }, lena);
  const otto = await view(portal, "o2", fix.key);
  expect(otto.t.situation).toBeUndefined();
  expect(otto.t.history?.map((h) => h.text)).not.toEqual(expect.arrayContaining([expect.stringMatching(/asked you|You (approved|declined)/)]));
  expect(otto.all).not.toMatch(/€980|Heat exchanger/);
});

it("after the decision: what happens next, with a time still to come; a decline with a note says the team has it", async () => {
  const { s, settle, portal, fix, decisions } = await hotWater();
  const declined = await ownerDecides(decisions, "o1", fix.id, { approved: false, note: "Too expensive. Is this not under warranty?" }, helga);
  expect(declined.outcome).toBe("You declined €980. The team has your note.");
  expect((await view(portal, "o1", fix.key)).t.onHold).toMatch(/^You declined €980 on \w+day\.$/);

  await s.owners.estimate(fix.id, { amountEur: 850, note: "Second quote" }, tom);
  const approved = await ownerDecides(decisions, "o1", fix.id, { approved: true, note: "OK, before Saturday please" }, helga);
  expect(approved.outcome).toBe("You approved €850. The team goes on with the repair.");
  const eta = new Date(Date.now() + DAY);
  eta.setUTCMinutes(0, 0, 0);
  await s.tickets.setEta(fix.id, { eta: eta.toISOString() }, tom);
  await settle();
  const { t, all } = await view(portal, "o1", fix.key);
  expect(t.onHold).toBeNull();
  expect(t.outcome).toBe(`You approved €850. The team goes on with the repair. They expect to go on ${at(eta)}.`);
  expect(t.history?.map((h) => h.text)).toEqual([
    "Reported.",
    "A technician took the job.",
    "On hold.",
    "We asked you to approve €980.",
    "You declined €980: “Too expensive. Is this not under warranty?”",
    "We asked you to approve €850.",
    "You approved €850: “OK, before Saturday please”",
    "Work went on.",
  ]);
  expect(t.history?.every((h) => /^\w{3} \d+ \w{3}, \d\d:\d\d$/.test(h.when))).toBe(true);
  expect(all).not.toMatch(PRIVATE);
});

it("the decision's answer does not fail on what comes after it", async () => {
  const { portal, fix, decisions } = await hotWater();
  portal.outcomeAfterDecision = () => Promise.reject(new Error("boom"));
  const r = await ownerDecides(decisions, "o1", fix.id, { approved: true }, helga);
  expect(r).toMatchObject({ decision: { ticketId: fix.id, status: "decided" }, outcome: null });
});

it("the portal and the decisions answer only the owner signed in: header and path must agree, matched by ids even when two owners share a name", async () => {
  const { decisions, controller, fix } = await hotWater();
  const otto: Actor = { type: "owner", ownerId: "o2", name: "Otto Zweit" };
  expect(() => controller.overview("o1", otto)).toThrow(/Sign in as this owner/);
  expect(() => controller.overview("o1", lena)).toThrow(/Sign in as this owner/);
  await expect(controller.overview("o1", helga)).resolves.toMatchObject({ owner: { id: "o1" } });
  // Two owners, one name: only ids tell them apart.
  const em = orm.em.fork();
  (await em.findOneOrFail(OwnerSchema, "o2")).name = "Helga Test";
  await em.flush();
  const twin: Actor = { type: "owner", ownerId: "o2", name: "Helga Test" };
  const mine = await decisions.list("mine", helga, null);
  expect(mine.map((d) => d.ticketId)).toEqual([fix.id]);
  expect(await decisions.list("mine", twin, null)).toEqual([]);
  await expect(ownerDecides(decisions, "o1", fix.id, { approved: true }, twin)).rejects.toThrow(/No decision/);
});

it("the owner's name stays intact where the guest shares a surname; the owner's decisions never name the guest", async () => {
  const { decisions, portal, fix } = await hotWater();
  const o = await portal.overview("o1");
  expect(o.owner.name).toBe("Helga Test"); // the guest is Anna Test: "Test" stays in the owner's name
  const rows = await decisions.list("mine", helga, null);
  expect(rows).toEqual([expect.objectContaining({ ticketId: fix.id, kind: "owner_cost", status: "open", amountCents: 98_000 })]);
  expect(JSON.stringify(rows)).not.toMatch(/Anna|5550101|rude|ring twice/);
});

it("the apartment card says why it is free after a move and lists what is open there, in the owner's words", async () => {
  const { s, settle, portal, c, fix } = await hotWater();
  await s.owners.decide(fix.id, "o1", { approved: true }, helga);
  await s.relocation.relocate(c.id, { unitId: "u2" }, lena);
  await settle();
  const o = await portal.overview("o1");
  const u1 = o.units.find((u) => u.code === "U1")!;
  expect(u1.occupied).toBe(false);
  expect(u1.note).toBe("Free tonight. The guests were moved while the hot water is repaired.");
  expect(u1.timeZone).toBe(TZ);
  expect(u1.open?.map((x) => x.key)).toContain(fix.key);
  expect(u1.open?.length).toBe(u1.openIssues);
  expect(JSON.stringify(o)).not.toMatch(PRIVATE);
  expect(JSON.stringify(o)).not.toContain("U2"); // never where to
});

it("movedLine uses the playbook's own words for the thing, and nothing made from a title", () => {
  expect(movedLine("the hot water", true)).toBe("Free tonight. The guests were moved while the hot water is repaired.");
  expect(movedLine("the heating", true)).toBe("Free tonight. The guests were moved while the heating is repaired.");
  expect(movedLine(undefined, true)).toBe("Free tonight. The guests were moved to another apartment.");
  expect(movedLine("the hot water", false)).toBe("Free tonight. The guests were moved to another apartment.");
});
