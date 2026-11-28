import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor, OwnerTicketView } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { OwnerSchema, UnitSchema } from "../src/entities/index.js";
import { OwnerPortalService } from "../src/read/owner-portal.service.js";
import { createTestOrm, resetDb, services } from "./db.js";

// "Recent work" says why a job is on hold in fixed sentences from facts only. No free text of
// the team (a hold's reason, an estimate's note, a note) ever reaches an owner, and each owner reads
// only their own history.

const agent: Actor = { type: "agent", agentId: "concierge" };
const tom: Actor = { type: "staff", staffId: "tom0", name: "Tom" };
const helga: Actor = { type: "owner", ownerId: "o1", name: "Helga Test" };
const otto: Actor = { type: "owner", ownerId: "o2", name: "Otto Zweit" };
const TZ = "Europe/Berlin";
const SINCE = /^Paused on (Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday) at \d\d:\d\d\.$/;
const weekday = (d: Date) => new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: TZ }).format(d);
const expects = (d: Date) =>
  `The team expects to go on ${new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: TZ }).format(d).replace(",", "")} at ${new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: TZ }).format(d)}.`;

let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});
beforeEach(async () => {
  await resetDb(orm);
  // u2 has another owner: one building, two owners.
  const em = orm.em.fork();
  em.create(OwnerSchema, { id: "o2", name: "Otto Zweit", email: "otto@example.com", language: "de", approvalLimitEur: 300 });
  (await em.findOneOrFail(UnitSchema, "u2")).owner = em.getReference(OwnerSchema, "o2");
  await em.flush();
});

async function hotWater() {
  const s = services(orm);
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: "No hot water!", audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
  return { s, fix: tickets.find((t) => t.guestFacing)! };
}

/** A job about the whole building, with no case and so no reservation (no guest to mask). */
async function buildingJob() {
  const s = services(orm);
  const job = await s.tickets.create({ caseId: null, title: "Water off in the building", description: "", team: "property_management", scope: { kind: "building", buildingId: "b1", unitIds: ["u1", "u2"] }, priority: "p2", slaMinutes: null, playbookStep: null, guestFacing: false }, tom);
  return { s, job };
}

const seen = async (key: string, owner = "o1", now = new Date()) => {
  const o = await new OwnerPortalService(orm.em).overview(owner, now);
  const t: OwnerTicketView = [...o.recent, ...o.awaitingApproval].find((x) => x.key === key)!;
  return { o, t, all: JSON.stringify(o) };
};

it("a Can't do with a cost within the limit: nothing of its text reaches the owner, even its first sentence", async () => {
  const { s, fix } = await hotWater();
  await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
  expect((await seen(fix.key)).t.onHold).toBeNull();
  // On hold with €120: the hold's reason, then the estimate with it as its note.
  const said = "Weber won't pay, part arrives after the holidays. Anna Test knows, ring twice";
  await s.tickets.comment(fix.id, { text: "Anna Test is difficult, call +49 170 1234567 first", internal: true }, tom);
  await s.tickets.changeStatus(fix.id, { to: "blocked", reason: said }, tom);
  await s.owners.estimate(fix.id, { amountEur: 120, note: said }, tom);
  const { t, all } = await seen(fix.key);
  expect(t.status).toBe("blocked");
  expect(t.onHold).toMatch(SINCE);
  for (const bit of ["won't pay", "part arrives", "holidays", "ring twice", "Anna", "anna@example.com", "1234567", "difficult"]) expect(all).not.toContain(bit);
});

it("a building-wide job without a reservation: a name in the team's reason reaches no owner", async () => {
  const { s, job } = await buildingJob();
  await s.tickets.changeStatus(job.id, { to: "blocked", reason: "Told Mr Krüger in 3 the water is off" }, tom);
  await s.owners.estimate(job.id, { amountEur: 80, note: "Mr Krüger in 3 will let us in" }, tom);
  for (const owner of ["o1", "o2"]) {
    const { t, all } = await seen(job.key, owner);
    expect(t.onHold).toMatch(SINCE);
    expect(all).not.toContain("Krüger");
  }
});

it("the other owner of a building after a decline: only that the cost waits for an OK, never the answer", async () => {
  const { s, job } = await buildingJob();
  await s.tickets.changeStatus(job.id, { to: "acknowledged" }, tom);
  await s.owners.estimate(job.id, { amountEur: 900, note: "New main valve" }, tom); // u1 first: o1 is asked
  expect((await seen(job.key, "o1")).t.onHold).toBe("On hold until you decide on €900.");
  expect((await seen(job.key, "o2")).t.onHold).toBe("The cost is not approved yet.");

  await s.owners.decide(job.id, "o1", { approved: false, note: "Get a second quote" }, helga);
  const decided = (await seen(job.key, "o1")).t;
  expect(decided.onHold).toBe(`You declined €900 on ${weekday(new Date(decided.approval!.decidedAt!))}.`);
  const other = await seen(job.key, "o2");
  expect(other.t.onHold).toBe("The cost is not approved yet.");
  expect(other.all).not.toMatch(/declined|second quote|Helga/i);
  await expect(s.owners.decide(job.id, "o2", { approved: true }, otto)).rejects.toThrow(/isn't waiting for you/);
});

it("the other owner of a building after an approval: nothing is on hold, and a later hold says only since when", async () => {
  const { s, job } = await buildingJob();
  await s.tickets.changeStatus(job.id, { to: "acknowledged" }, tom);
  await s.owners.estimate(job.id, { amountEur: 900 }, tom);
  await s.owners.decide(job.id, "o1", { approved: true, note: "Fine" }, helga);
  for (const owner of ["o1", "o2"]) expect((await seen(job.key, owner)).t.onHold).toBeNull();
  await s.tickets.changeStatus(job.id, { to: "blocked", reason: "Supplier is late again" }, tom);
  const other = await seen(job.key, "o2");
  expect(other.t.onHold).toMatch(SINCE);
  expect(other.all).not.toMatch(/approved|Helga|Supplier/i);
  expect((await seen(job.key, "o1")).t.onHold).toMatch(SINCE);
});

it("two holds in a row: a time from the first hold is not the second's; a time set during it is", async () => {
  const { s, fix } = await hotWater();
  await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
  await s.tickets.changeStatus(fix.id, { to: "blocked" }, tom);
  const first = new Date(Date.now() + 86_400_000);
  first.setUTCMinutes(0, 0, 0);
  await s.tickets.setEta(fix.id, { eta: first.toISOString() }, tom);
  expect((await seen(fix.key)).t.onHold).toBe(expects(first));

  await s.tickets.changeStatus(fix.id, { to: "in_progress" }, tom);
  expect((await seen(fix.key)).t.onHold).toBeNull();
  await new Promise((r) => setTimeout(r, 5)); // the second hold starts after the first's time was set
  await s.tickets.changeStatus(fix.id, { to: "blocked" }, tom);
  expect((await seen(fix.key)).t.onHold).toMatch(SINCE);

  const second = new Date(Date.now() + 2 * 86_400_000);
  second.setUTCMinutes(30, 0, 0);
  await s.tickets.setEta(fix.id, { eta: second.toISOString() }, tom);
  expect((await seen(fix.key)).t.onHold).toBe(expects(second));
});

it("a time that has passed is not shown", async () => {
  const { s, fix } = await hotWater();
  await s.tickets.changeStatus(fix.id, { to: "blocked" }, tom);
  const soon = new Date(Date.now() + 3_600_000);
  await s.tickets.setEta(fix.id, { eta: soon.toISOString() }, tom);
  expect((await seen(fix.key)).t.onHold).toBe(expects(soon));
  expect((await seen(fix.key, "o1", new Date(Date.now() + 2 * 3_600_000))).t.onHold).toMatch(SINCE);
});

it("an agent's reason is not passed on either, and nothing is said once work goes on", async () => {
  const { s, fix } = await hotWater();
  await s.tickets.changeStatus(fix.id, { to: "blocked", reason: "Anna Test said the boiler room is locked" }, agent);
  const { t, all } = await seen(fix.key);
  expect(t.onHold).toMatch(SINCE);
  expect(all).not.toMatch(/Anna|boiler room/);
  await s.tickets.changeStatus(fix.id, { to: "in_progress" }, tom);
  expect((await seen(fix.key)).t.onHold).toBeNull();
});
