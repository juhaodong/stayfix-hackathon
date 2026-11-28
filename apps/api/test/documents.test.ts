import type { MikroORM } from "@mikro-orm/postgresql";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { conversationContext, scriptedTurn } from "@stayfix/agents";
import { WHEN_WORK_DONE, type Actor, type Document, type DocumentKind, type DocumentSummary, type DomainEvent } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { DocumentSchema } from "../src/documents/document.entity.js";
import { DocumentsController } from "../src/documents/documents.controller.js";
import { DocumentsService } from "../src/documents/documents.service.js";
import { KINDS } from "../src/documents/kinds.js";
import { DOMAIN_EVENT } from "../src/domain/event-bus.js";
import { DecisionSchema, EventSchema, OwnerSchema, ReservationSchema, UnitSchema } from "../src/entities/index.js";
import { DecisionsService } from "../src/decisions/decisions.service.js";
import { AccessService } from "../src/http/access.js";
import { DecidersService } from "../src/http/deciders.js";
import { CaseViewService } from "../src/read/case-view/service.js";
import { OwnerPortalService } from "../src/read/owner-portal.service.js";
import { DispatcherReaction } from "../src/reactions/dispatcher.reaction.js";
import { ChatService } from "../src/chat/chat.service.js";
import { DispatcherAgentService } from "../src/dispatcher/dispatcher-agent.service.js";
import { SuggestionsService } from "../src/domain/suggestions.service.js";
import { JobViewService } from "../src/read/job-view.js";
import { ApartmentsService } from "../src/read/apartments.service.js";
import { time } from "@stayfix/documents";
import { scriptedModel } from "./mock-model.js";
import { createTestOrm, resetDb, services, settle } from "./db.js";

const agent: Actor = { type: "agent", agentId: "concierge" };
const tom: Actor = { type: "staff", staffId: "tom_b", name: "Tom Becker" };
const lena: Actor = { type: "staff", staffId: "lena", name: "Lena Meyer" };
const helga: Actor = { type: "owner", ownerId: "o1", name: "Helga Test" };
const DAY = 86_400_000;

/** What a guest might write: a name and a phone number that must never leave the team. */
const NAME = "Zora Quist";
const PHONE = "+49 170 5550101";
const CHATTY = `Hi, ${NAME} here in U1, call me on ${PHONE}: the hot water is gone`;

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
  // u1's boiler was serviced 20 days ago: a repair now is a warranty claim.
  const u1 = await em.findOneOrFail(UnitSchema, "u1");
  u1.appliances = [
    {
      kind: "boiler",
      model: "Junkers Cerapur",
      location: "Behind the mirror door.",
      selfHelpSteps: ["Press reset once."],
      lastServicedAt: new Date(Date.now() - 20 * DAY).toISOString(),
      servicedBy: "Heizungsservice Krüger",
    },
  ];
  // u2 has another owner, with another limit (one building, two owners).
  em.create(OwnerSchema, { id: "o2", name: "Otto Zweit", email: "otto@example.com", language: "de", approvalLimitEur: 500 });
  (await em.findOneOrFail(UnitSchema, "u2")).owner = em.getReference(OwnerSchema, "o2");
  // The next guest in u1 arrives in 30 hours.
  em.create(ReservationSchema, {
    id: "r_next",
    code: "R-NEXT",
    unit: "u1",
    guest: { name: "Next Guest", email: "next@example.com", language: "de" },
    checkIn: new Date(Date.now() + 30 * 3_600_000),
    checkOut: new Date(Date.now() + 4 * DAY),
    guests: 2,
    channel: "airbnb",
    status: "upcoming",
    purpose: "leisure",
  });
  await em.flush();
});

/** The domain services with DocumentsService listening on their bus, as in the app. */
function wired() {
  const s = services(orm);
  const documents = new DocumentsService(orm.em, s.emitter, s.conversations, s.cases);
  const running: Promise<void>[] = [];
  s.emitter.on(DOMAIN_EVENT, (e: DomainEvent) => running.push(documents.handle(e)));
  const idle = async () => {
    await settle(50);
    while (running.length) await Promise.all(running.splice(0));
  };
  return { ...s, documents, idle };
}
type Wired = ReturnType<typeof wired>;

async function guestCase(s: Wired, playbookId = "no_hot_water", said = CHATTY) {
  const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text: said, audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId, summary: said.slice(0, 120) }, agent);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
  await s.idle();
  return { conv, c, tickets, fix: tickets.find((t) => t.guestFacing) ?? tickets[0]! };
}

const latest = async (s: Wired, caseId: string) => {
  const out: Partial<Record<DocumentKind, DocumentSummary>> = {};
  for (const d of await s.documents.listForCase(caseId)) if (!out[d.kind] || d.createdAt >= out[d.kind]!.createdAt) out[d.kind] = d;
  return out;
};
const all = async (caseId: string) => (await orm.em.fork().find(DocumentSchema, { case: caseId }, { orderBy: { serial: "asc" } })).map((d) => ({ kind: d.kind, serial: d.serial, status: d.status }));
const decisionsOf = (s: Wired) => new DecisionsService(orm.em, s.owners, s.documents, new OwnerPortalService(orm.em), new AccessService(orm.em), new DecidersService(orm.em));
/** The owner's answer through `POST /decisions/:id/decide`: the open decision of the job. */
async function ownerDecides(decisions: DecisionsService, ownerId: string, ticketId: string, input: { approved: boolean; note?: string }, actor: Actor) {
  const d = await orm.em.fork().findOneOrFail(DecisionSchema, { ticketId, deciderId: ownerId, status: "open" });
  return decisions.decide(d.id, { outcome: input.approved ? "approve" : "decline", ...(input.note ? { note: input.note } : {}) }, actor, null);
}

/** The boiler's last service is old: no warranty claim, so an order to its service company is the paper for them. */
const noClaim = () => orm.em.getConnection().execute(`update unit set appliances = jsonb_set(appliances, '{0,lastServicedAt}', to_jsonb(?::text)) where id = 'u1'`, [new Date(Date.now() - 300 * 86_400_000).toISOString()]);

describe("rules", () => {
  it("writes a draft repair order when the work opens and sends it when the team takes it", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    let docs = await latest(s, c.id);
    expect(docs.repair_order).toMatchObject({ status: "draft", line: "Maintenance has the job. Nobody has taken it yet.", audience: "team", unitId: "u1" });
    expect(docs.incident_report).toMatchObject({ status: "planned" });
    expect(docs.case_file).toMatchObject({ status: "planned" });
    expect(docs.warranty_claim).toMatchObject({ status: "needs_ok", title: "Warranty claim to Heizungsservice Krüger" });

    await s.tickets.assign(fix.id, { assignee: "Tom Becker" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
    await s.idle();
    docs = await latest(s, c.id);
    expect(docs.repair_order).toMatchObject({ status: "sent", line: "Maintenance has the job (Tom Becker)." });
    const order = await s.documents.get(docs.repair_order!.id);
    expect(order.body).toMatchObject({ number: `${fix.key} · RO-1`, to: { line: "Accepted by Tom Becker" } });

    // Sent is final: reassigning does not rewrite it.
    await s.tickets.assign(fix.id, { assignee: "Someone Else" }, tom);
    await s.idle();
    expect((await s.documents.get(docs.repair_order!.id)).body.to.line).toBe("Accepted by Tom Becker");
  });

  it("withdraws a draft repair order when its job is cancelled", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    await s.tickets.changeStatus(fix.id, { to: "cancelled" }, lena);
    await s.idle();
    expect((await latest(s, c.id)).repair_order).toMatchObject({ status: "dismissed", line: "The work was cancelled." });
  });

  it("asks the owner on paper, signs it when they approve and sends the order; a higher estimate later is CA-2", async () => {
    const s = wired();
    await noClaim();
    const { c, fix } = await guestCase(s);
    await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
    await s.owners.estimate(fix.id, { amountEur: 480, note: "The heat exchanger needs replacing" }, tom);
    await s.idle();
    let docs = await latest(s, c.id);
    expect(docs.cost_approval).toMatchObject({ status: "waiting_signature", title: "Cost approval, €480", audience: "owner" });
    expect(docs.cost_approval!.line).toMatch(/^Asks Helga Test to approve €480, above the €300 limit\. Sent at \d\d:\d\d, not signed yet\.$/);
    expect(docs.supplier_order).toMatchObject({ status: "draft", line: "If Helga Test signs, Heizungsservice Krüger does the work (The heat exchanger needs replacing) for €480, paid by the owner." });

    await ownerDecides(decisionsOf(s), "o1", fix.id, { approved: true, note: "Go ahead" }, helga);
    docs = await latest(s, c.id);
    expect(docs.cost_approval).toMatchObject({ status: "signed", line: expect.stringMatching(/^Helga Test approved €480 at \d\d:\d\d: the owner pays\.$/) });
    // Nothing leaves the team without a person: the order is ready, a person sends it.
    expect(docs.supplier_order).toMatchObject({ status: "needs_ok", line: "Heizungsservice Krüger does the work (The heat exchanger needs replacing) for €480, paid by the owner. Helga Test signed: ready to send." });
    const order = await s.documents.decide(docs.supplier_order!.id, { decision: "send" }, lena);
    expect(order).toMatchObject({ status: "sent", line: expect.stringMatching(/^Heizungsservice Krüger does the work \(The heat exchanger needs replacing\) for €480, paid by the owner\. Sent at \d\d:\d\d\.$/) });

    await s.owners.estimate(fix.id, { amountEur: 700 }, tom);
    await s.idle();
    expect(await all(c.id)).toEqual(
      expect.arrayContaining([
        { kind: "cost_approval", serial: 1, status: "signed" },
        { kind: "cost_approval", serial: 2, status: "waiting_signature" },
        { kind: "supplier_order", serial: 1, status: "sent" },
        { kind: "supplier_order", serial: 2, status: "draft" },
      ]),
    );
    const second = (await latest(s, c.id)).cost_approval!;
    expect((await s.documents.get(second.id)).body.number).toBe(`${fix.key} · CA-2`);
  });

  it("says no as declined, withdraws the order, and writes a new approval for a new estimate", async () => {
    const s = wired();
    await noClaim();
    const { c, fix } = await guestCase(s);
    await s.owners.estimate(fix.id, { amountEur: 900 }, tom);
    await s.idle();
    await ownerDecides(decisionsOf(s), "o1", fix.id, { approved: false, note: "Get a second quote" }, helga);
    let docs = await latest(s, c.id);
    expect(docs.cost_approval).toMatchObject({ status: "declined", line: expect.stringMatching(/^Helga Test declined €900 at \d\d:\d\d: Get a second quote$/) });
    expect(docs.supplier_order).toMatchObject({ status: "dismissed", line: "The owner declined the cost approval.", decidedBy: { type: "agent", agentId: "fixie" } });
    await s.owners.estimate(fix.id, { amountEur: 600 }, tom);
    await s.idle();
    docs = await latest(s, c.id);
    expect(docs.cost_approval).toMatchObject({ status: "waiting_signature", title: "Cost approval, €600" });
    expect(docs.supplier_order).toMatchObject({ status: "draft" });
  });

  it("names the owner who was asked: the first apartment of the ticket, not the case's", async () => {
    const s = wired();
    const { c } = await guestCase(s);
    const shared = await s.tickets.create(
      { caseId: c.id, title: "Riser pipe", description: "The shared riser leaks.", team: "maintenance", scope: { kind: "building", buildingId: "b1", unitIds: ["u2", "u1"] }, priority: "p2", slaMinutes: 60, playbookStep: null, guestFacing: false },
      lena,
    );
    await s.owners.estimate(shared.id, { amountEur: 450 }, tom); // above Helga's 300, so asked of …
    await s.owners.estimate(shared.id, { amountEur: 650 }, tom); // … Otto, whose limit is 500
    await s.idle();
    const ca = (await latest(s, c.id)).cost_approval!;
    expect(ca.line).toMatch(/^Asks Otto Zweit to approve €650, above the €500 limit\./);
    const body = (await s.documents.get(ca.id)).body;
    expect(body.to.name).toBe("Otto Zweit");
    expect(JSON.stringify(body)).toContain("above €500");
    expect(JSON.stringify(body)).not.toContain("Helga");
  });

  it("writes the incident report and files the case file when the case is resolved, with only what happened", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    await s.tickets.assign(fix.id, { assignee: "Tom Becker" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "in_progress" }, tom);
    await s.owners.estimate(fix.id, { amountEur: 120 }, tom);
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await s.conversations.post(c.conversationId, { role: "guest", text: "Yes, it's hot again, thank you.", audience: "everyone" }, { type: "guest" });
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, agent);
    await s.idle();
    const docs = await latest(s, c.id);
    // Written as a draft when the case closes with its work done: a person sends it.
    expect(docs.incident_report).toMatchObject({ status: "draft", title: "Incident report for the owner", line: "Ready for Helga Test. Send it when you want." });
    expect(docs.case_file).toMatchObject({ status: "filed" });
    const report = (await s.documents.get(docs.incident_report!.id)).body;
    expect(report.about).toEqual({ name: "No hot water", line: expect.stringMatching(/^Fixed in /) });
    expect(report.sections.find((x) => x.kind === "times")).toMatchObject({
      rows: [{ text: "Reported: no hot water." }, { text: "A technician took the job." }, { text: "Work started." }, { text: "Fixed." }, { text: "The guest confirmed it works." }],
    });
    expect(report.sections.find((x) => x.heading === "What it cost")).toEqual({ kind: "money", heading: "What it cost", rows: [{ label: expect.stringMatching(/, within your €300 limit$/), cents: 12000 }, { label: "Total", cents: 12000 }] });
    // The warranty claim still waits for an OK: the report does not claim it was made.
    expect(JSON.stringify(report)).not.toContain("Krüger");
    const file = (await s.documents.get(docs.case_file!.id)).body;
    expect(file.sections.find((x) => x.kind === "facts" && x.heading === "Confirmed by")).toMatchObject({
      rows: [{ label: "Technician", value: expect.stringMatching(/^Tom Becker, \d\d:\d\d$/) }, { label: "Guest", value: expect.stringContaining("“Yes, it's hot again, thank you.”") }],
    });
  });

  it("does not tell the owner a declined, unfixed case was fixed or paid", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    await s.owners.estimate(fix.id, { amountEur: 900 }, tom);
    await s.idle();
    await ownerDecides(decisionsOf(s), "o1", fix.id, { approved: false }, helga);
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: false }, lena);
    await s.idle();
    // Closed, but the repair is still open: the report waits for the work.
    expect((await latest(s, c.id)).incident_report).toMatchObject({ status: "planned", line: "Fixie writes it when the work is done." });
    // The work is never done: there is no report to send the owner, and the withdrawn one says why.
    await s.tickets.changeStatus(fix.id, { to: "cancelled" }, lena);
    await s.idle();
    expect((await latest(s, c.id)).incident_report).toMatchObject({ status: "dismissed", line: "The case closed without the work being done.", decidedBy: { type: "agent", agentId: "fixie" } });
  });

  it("writes no incident report for a case without work", async () => {
    const s = wired();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "unit_not_clean", summary: "No towels" }, agent);
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, agent);
    await s.idle();
    expect(await s.documents.listForCase(c.id)).toEqual([]);
  });

  it("writes the change of apartment on a move, and the confirmations then name the new apartment and its owner", async () => {
    const s = wired();
    const { c } = await guestCase(s);
    await s.relocation.relocate(c.id, { unitId: "u2" }, lena);
    await s.idle();
    const docs = await latest(s, c.id);
    // A draft a person may send the guest (the move itself posted the address in the chat).
    expect(docs.apartment_change).toMatchObject({ status: "draft", line: expect.stringMatching(/^Anna moved to U2 at \d\d:\d\d\. Same dates, same price\./) });
    // Moved, the repair not done yet: the report waits (it is written when the work is done).
    expect(docs.incident_report?.status).toBe("planned");
    const stay = await s.documents.request(c.id, { kind: "stay_confirmation" }, lena);
    expect(stay.body.about.line).toBe("U2");
    const landlord = await s.documents.request(c.id, { kind: "landlord_confirmation" }, lena);
    expect(landlord.body.about.line).toBe("U2");
    expect(landlord.body.sections.find((x) => x.heading === "Landlord")).toMatchObject({ rows: [{ label: "Owner", value: "Otto Zweit" }, {}] });
  });

  it("writes the insurance notice the lost-key playbook asks for", async () => {
    const s = wired();
    const { c } = await guestCase(s, "lost_key", "I lost my key somewhere in town");
    await s.workflow.dispatch(c.id, { type: "agent", agentId: "dispatcher" }); // the lock change follows: the next guest is close
    await s.idle();
    const notice = (await latest(s, c.id)).insurance_notice!;
    expect(notice).toMatchObject({ status: "needs_ok", audience: "insurer", line: expect.stringContaining("The playbook asks for a notice whenever a lost key means the lock has to be changed.") });
    expect((await s.documents.get(notice.id)).body.title).toBe("Notice of a lost key");
  });

  it("drafts the building notice for a person's OK, and sending it posts it in the chat of every guest in house", async () => {
    const s = wired();
    const { c } = await guestCase(s, "lift_out_of_order", "The lift is not working, we are on the 3rd floor");
    const notice = (await latest(s, c.id)).building_notice!;
    expect(notice).toMatchObject({ status: "needs_ok", audience: "guest", line: "Needs an OK before it goes to the guests of 1 apartment in the building." });
    const sent = await s.documents.decide(notice.id, { decision: "send" }, lena);
    expect(sent).toMatchObject({ status: "sent", line: expect.stringMatching(/^Sent to the guests of 1 apartment at/), decidedBy: lena });
    expect(sent.body.footer).toBe(`Written by Fixie from case ${sent.body.number.split(" ·")[0]} and sent to every guest in the building.`);
    const visible = await s.conversations.messages(c.conversationId, { includeInternal: false });
    // A broadcast, not an answer: a visible system line.
    expect(visible.at(-1)).toMatchObject({ role: "system", audience: "everyone", author: { id: "fixie", name: "Fixie" } });
    expect(visible.at(-1)!.text).toContain("We are sorry: lift out of order in your building");
  });
});

describe("privacy", () => {
  /** Every paper that leaves the team, written for a case whose guest wrote a name and a phone number. */
  async function outward(s: Wired) {
    const { c, fix, conv } = await guestCase(s);
    await s.conversations.post(conv.id, { role: "guest", text: `Again, it's ${NAME}, ${PHONE}`, audience: "everyone" }, { type: "guest" });
    await s.tickets.assign(fix.id, { assignee: "Tom Becker" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "acknowledged" }, tom);
    // A second job with a cost: the order is for it (the boiler repair itself is the warranty claim's).
    const job = await s.tickets.create(
      { caseId: c.id, title: "New pressure valve", description: "Fit a new pressure valve.", team: "maintenance", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: 600, playbookStep: null, guestFacing: false },
      lena,
    );
    await s.owners.estimate(job.id, { amountEur: 480 }, tom);
    await s.idle();
    await ownerDecides(decisionsOf(s), "o1", job.id, { approved: true }, helga);
    for (const kind of ["insurance_notice", "compensation", "stay_confirmation", "landlord_confirmation"] as const) await s.documents.request(c.id, { kind }, lena);
    const lift = await s.tickets.create(
      { caseId: c.id, title: "Lift", description: "The lift is stuck.", team: "maintenance", scope: { kind: "building", buildingId: "b1", unitIds: ["u1", "u2"] }, priority: "p2", slaMinutes: 60, playbookStep: null, guestFacing: false },
      lena,
    );
    expect(lift).toBeTruthy();
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, agent);
    await s.idle();
    return c;
  }

  it.each(["cost_approval", "supplier_order", "warranty_claim", "insurance_notice", "building_notice", "compensation", "stay_confirmation", "landlord_confirmation", "incident_report"] as const)(
    "%s carries neither the guest's words nor a colleague's name",
    async (kind) => {
      const s = wired();
      const c = await outward(s);
      const doc = (await latest(s, c.id))[kind];
      expect(doc, kind).toBeTruthy();
      // The paper (what leaves the team); the list line in the console may name colleagues.
      const text = JSON.stringify((await s.documents.get(doc!.id)).body);
      for (const secret of [NAME, "Zora", PHONE, "5550101", "call me", "Tom Becker", "Lena"]) expect(text, `${kind} leaks "${secret}"`).not.toContain(secret);
    },
  );

  it("the apartment change after a move does not quote the guest either", async () => {
    const s = wired();
    const { c } = await guestCase(s);
    await s.relocation.relocate(c.id, { unitId: "u2" }, lena);
    await s.idle();
    const body = JSON.stringify((await s.documents.get((await latest(s, c.id)).apartment_change!.id)).body);
    for (const secret of [NAME, PHONE, "call me"]) expect(body).not.toContain(secret);
  });

  it("outward papers carry only this case's photos", async () => {
    const s = wired();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const old = await s.cases.open({ conversationId: conv.id, playbookId: "wifi_down", summary: "Wi-Fi" }, agent);
    await s.conversations.post(conv.id, { role: "guest", text: "router", audience: "everyone", photos: [{ mediaType: "image/jpeg", data: Buffer.from("old") }] }, { type: "guest" });
    await s.workflow.resolve({ caseId: old.id, guestConfirmed: true }, agent);
    await settle(20);
    await s.conversations.post(conv.id, { role: "guest", text: "boiler", audience: "everyone", photos: [{ mediaType: "image/jpeg", data: Buffer.from("new") }] }, { type: "guest" });
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
    await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
    await s.idle();
    const claim = await s.documents.get((await latest(s, c.id)).warranty_claim!.id);
    expect(claim.body.sections.find((x) => x.kind === "photos")).toMatchObject({ items: [{ attachmentId: expect.any(String) }] });
    expect((claim.body.sections.find((x) => x.kind === "photos") as { items: unknown[] }).items).toHaveLength(1);
  });
});

describe("decisions", () => {
  it("allows only the true moves: send from needs_ok, dismiss from needs_ok, planned, draft; remind while waiting", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    const docs = await latest(s, c.id);
    // A draft repair order cannot be sent by hand, a planned report neither; dismissed stays dismissed.
    await expect(s.documents.decide(docs.repair_order!.id, { decision: "send" }, lena)).rejects.toThrow(/needs an OK/);
    await s.documents.decide(docs.incident_report!.id, { decision: "dismiss" }, lena);
    await expect(s.documents.decide(docs.incident_report!.id, { decision: "send" }, lena)).rejects.toThrow(/dismissed/);
    await expect(s.documents.decide(docs.incident_report!.id, { decision: "dismiss" }, lena)).rejects.toThrow(/dismissed/);
    await expect(s.documents.decide(docs.warranty_claim!.id, { decision: "remind" }, lena)).rejects.toThrow(/waiting for a signature/);
    const claim = await s.documents.decide(docs.warranty_claim!.id, { decision: "send" }, lena);
    expect(claim).toMatchObject({ status: "sent", decidedBy: lena, line: expect.stringMatching(/^Asks Heizungsservice Krüger to pay for the repair: they serviced the boiler on .+\. Sent at \d\d:\d\d\.$/) });
    expect(claim.body.footer).toMatch(/Sent by Arbio\.$/);
    await expect(s.documents.decide(claim.id, { decision: "dismiss" }, lena)).rejects.toThrow(/sent/);

    await s.owners.estimate(fix.id, { amountEur: 640 }, tom);
    await s.idle();
    const ca = (await latest(s, c.id)).cost_approval!;
    await expect(s.documents.decide(ca.id, { decision: "send" }, lena)).rejects.toThrow(/needs an OK/);
    const reminded = await s.documents.decide(ca.id, { decision: "remind" }, lena);
    expect(reminded.line).toMatch(/^Asks Helga Test to approve €640, above the €300 limit\. Sent at \d\d:\d\d, reminded at \d\d:\d\d, not signed yet\.$/);
    expect(reminded.remindedAt).not.toBeNull();
    expect((await s.tickets.get(fix.id)).ownerApproval?.status).toBe("pending"); // reminding touches nothing else
  });

  it("only people decide or ask", async () => {
    const s = wired();
    const { c } = await guestCase(s);
    const claim = (await latest(s, c.id)).warranty_claim!;
    for (const actor of [agent, helga, { type: "system" } as Actor]) {
      await expect(s.documents.decide(claim.id, { decision: "send" }, actor)).rejects.toThrow(/Only a person/);
      await expect(s.documents.request(c.id, { kind: "stay_confirmation" }, actor)).rejects.toThrow(/Only a person/);
    }
  });

  it("sends no placeholder: a refund needs its amount, an insurance notice its insurer", async () => {
    const s = wired();
    const { c } = await guestCase(s);
    const refund = await s.documents.request(c.id, { kind: "compensation" }, lena);
    expect(refund).toMatchObject({ status: "draft", line: "Fixie suggests €30 (25 percent of one night). You set the amount." });
    await expect(s.documents.decide(refund.id, { decision: "send" }, lena)).rejects.toThrow(/amount/);
    const paid = await s.documents.decide(refund.id, { decision: "send", amountCents: 3000 }, lena);
    expect(paid).toMatchObject({ status: "sent", line: expect.stringMatching(/^Sent: €30 to Anna at/) });
    expect(paid.body.sections.find((x) => x.heading === "Your refund")).toMatchObject({ kind: "money", rows: [{ cents: 3000 }] });
    const chat = await s.conversations.messages(c.conversationId, { includeInternal: false });
    expect(chat.at(-1)).toMatchObject({ role: "agent", author: { id: "fixie" }, text: expect.stringContaining("**Refund for your stay**") });

    const notice = await s.documents.request(c.id, { kind: "insurance_notice" }, lena);
    await expect(s.documents.decide(notice.id, { decision: "send" }, lena)).rejects.toThrow(/insurer .* not on file/);
    const em = orm.em.fork();
    Object.assign(await em.findOneOrFail(OwnerSchema, "o1"), { insurer: "Allianz", policyNumber: "WG-1" });
    await em.flush();
    // The owner's terms changed the paper: what would go is not what was read.
    await expect(s.documents.decide(notice.id, { decision: "send" }, lena)).rejects.toMatchObject({ status: 409, message: "The record changed since this was written. Read it again." });
    const sent = await s.documents.decide(notice.id, { decision: "send" }, lena);
    expect(sent.body.to).toEqual({ name: "Allianz", line: "Policy WG-1" });
    expect(sent.body.footer).toMatch(/Sent by Arbio\.$/);
  });

  it("signs the landlord confirmation by the person who sends it", async () => {
    const s = wired();
    const { c } = await guestCase(s);
    const asked = await s.documents.request(c.id, { kind: "landlord_confirmation" }, lena);
    const sent = await s.documents.decide(asked.id, { decision: "send" }, lena);
    expect(sent.body.sections.at(-1)).toMatchObject({ kind: "signatures", rows: [{ role: "Landlord or authorised manager", name: "Lena, for Arbio", signedAt: expect.any(String) }, {}] });
    expect(sent.body.footer).toBe("Filled in by Fixie from the booking and the owner’s details. Signed for the owner by Lena, Arbio.");
  });
});

describe("requests", () => {
  it("a guest's request without a problem opens a document request case: not the guest's problem, closed when nothing waits", async () => {
    const s = wired();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const { doc: asked, outcome } = await s.documents.requestForConversation(conv.id, "stay_confirmation", agent);
    expect(outcome).toBe("waiting");
    expect(asked).toMatchObject({ kind: "stay_confirmation", status: "needs_ok", title: "Stay confirmation for Anna", createdBy: agent });
    const c = await s.cases.get(asked.caseId!);
    expect(c).toMatchObject({ kind: "document_request", playbookId: null, summary: "Asked for a confirmation of stay", guestStatus: null });
    // Not the guest's problem: the concierge and the guest app do not see it, a problem opens beside it.
    expect(await s.cases.openCaseOf(conv.id)).toBeNull();
    expect(await s.cases.latestCaseOf(conv.id)).toBeNull();
    const problem = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
    expect(problem.id).not.toBe(c.id);
    // A second paper joins the request case; it stays open while one waits.
    const { doc: second } = await s.documents.requestForConversation(conv.id, "landlord_confirmation", agent);
    expect(second.caseId).toBe(problem.id); // there is an open problem now: it hangs there
    const ll = await s.documents.request(c.id, { kind: "landlord_confirmation" }, lena);
    await s.documents.decide(asked.id, { decision: "send" }, lena);
    expect((await s.cases.get(c.id)).status).not.toBe("resolved");
    await s.documents.decide(ll.id, { decision: "dismiss" }, lena);
    const closed = await s.cases.get(c.id);
    expect(closed).toMatchObject({ status: "resolved", guestStatus: null });
    expect(s.published.filter((e) => e.type === "case.status_changed" && e.caseId === c.id && e.to === "resolved")).toHaveLength(1);
    // The board: closed, its line says what happened, never solved by Fixie.
    const board = new CaseViewService(orm.em, s.documents);
    const card = (await board.detail(c.id, { staffId: "lena", name: "Lena Meyer" })).card;
    expect(card).toMatchObject({ solvedByFixie: false, line: expect.stringMatching(/^Sent by Lena at \d\d:\d\d\.$|^Not needed\.$/) });

    // Asked again: what is true. Sent: it says so; a colleague's no: they are asked again, nothing comes back.
    const again = await s.documents.requestForConversation(conv.id, "stay_confirmation", agent);
    expect(again).toMatchObject({ outcome: "already_sent", doc: { id: asked.id } });
    // (the guest's landlord confirmation waits on the problem; take it out of the way to reach the dismissed one)
    await s.documents.decide(second.id, { decision: "dismiss" }, lena);
    const no = await s.documents.requestForConversation(conv.id, "landlord_confirmation", agent);
    expect(no).toMatchObject({ outcome: "asked_again", doc: { status: "dismissed" } });
    const notes = await s.conversations.messages(conv.id, { includeInternal: true });
    expect(notes.at(-1)).toMatchObject({ internal: true, text: expect.stringContaining("asked again") });
    // … a person asking for the dismissed one writes the next, numbered across the booking's cases.
    const back = await s.documents.request(c.id, { kind: "landlord_confirmation" }, lena);
    expect(back).toMatchObject({ status: "needs_ok", createdBy: lena });
    expect(back.body.number).not.toBe(ll.body.number);
  });

  it("keeps who first asked and answers a duplicate with the same paper", async () => {
    const s = wired();
    const { c } = await guestCase(s);
    const first = await s.documents.request(c.id, { kind: "stay_confirmation" }, lena);
    const announced = s.published.filter((e) => e.type === "document.changed").length;
    const [a, b] = await Promise.all([s.documents.request(c.id, { kind: "stay_confirmation" }, { ...lena, staffId: "jonas", name: "Jonas" }), s.documents.request(c.id, { kind: "stay_confirmation" }, lena)]);
    expect([a.id, b.id]).toEqual([first.id, first.id]);
    expect(a.createdBy).toEqual(lena);
    expect(s.published.filter((e) => e.type === "document.changed")).toHaveLength(announced);
  });

  it("the concierge's request_document and the rules concierge ask for a paper that waits for a person", async () => {
    const s = wired();
    const agents = new AgentsService(s.cases, s.tickets, s.workflow, undefined, undefined, undefined, s.documents);
    const tools = (await agents.mastra.getAgent("concierge").listTools()) as Record<string, { execute: (input: unknown, ctx?: unknown) => Promise<unknown> }>;
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const scope = { conversationId: conv.id, reservationId: "r1" };
    const answer = await tools.request_document!.execute({ kind: "landlord_confirmation" }, { requestContext: conversationContext(scope) });
    expect(answer).toEqual({ status: "waiting", guestMessage: "A colleague checks the landlord's confirmation for the registration office and sends it to you here." });
    const turn = await scriptedTurn(agents.deps.concierge, scope, "Could I get a confirmation of my stay for my employer?");
    expect(turn).toMatchObject({ activities: expect.arrayContaining(["Preparing your document…"]), reply: expect.stringContaining("confirmation of your stay") });
    const kinds = (await orm.em.fork().find(DocumentSchema, { kind: { $in: ["landlord_confirmation", "stay_confirmation"] } })).map((d) => `${d.kind}:${d.status}`).sort();
    expect(kinds).toEqual(["landlord_confirmation:needs_ok", "stay_confirmation:needs_ok"]);
    expect((await scriptedTurn(agents.deps.concierge, scope, "I need the Wohnungsgeberbestätigung")).reply).toContain("landlord's confirmation");
  });
});

describe("team cases", () => {
  it("a lift found by the team: repair order, a cost approval for the owner, an order held back, a building notice waiting; closing by itself writes the report", async () => {
    const s = wired();
    const dispatcher = new DispatcherReaction(s.workflow);
    const running: Promise<void>[] = [];
    s.emitter.on(DOMAIN_EVENT, (e: DomainEvent) => running.push(dispatcher.handle(e)));
    const c = await s.cases.openTeam({ playbookId: "lift_out_of_order", summary: "Lift stuck between floors, found by Marta", unitId: "u1", wholeBuilding: true }, lena);
    const lift = await s.tickets.create(
      { caseId: c.id, title: "Lift out of order", description: "The door sensor is broken.", team: "maintenance", scope: { kind: "building", buildingId: "b1", unitIds: ["u1", "u2"] }, priority: "p2", slaMinutes: 480, playbookStep: null, guestFacing: false },
      lena,
    );
    await s.owners.estimate(lift.id, { amountEur: 640, note: "The door sensor has to be replaced" }, tom);
    await s.idle();
    await Promise.all(running.splice(0));
    let docs = await latest(s, c.id);
    // No supplier on file for this lift: no order at all.
    expect(Object.fromEntries(Object.entries(docs).map(([k, d]) => [k, d!.status]))).toEqual({
      repair_order: "draft",
      cost_approval: "waiting_signature",
      building_notice: "needs_ok",
      incident_report: "planned",
      case_file: "planned",
    });
    const ca = (await s.documents.get(docs.cost_approval!.id)).body;
    expect(ca).toMatchObject({ about: { name: "Lift out of order", line: "Test 1, whole building" }, to: { name: "Helga Test" } });
    expect(JSON.stringify(ca)).not.toContain("Marta");
    // Nothing reaches a guest's chat while the notice waits.
    const guestChat = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    expect((await s.conversations.messages(guestChat.id, { includeInternal: true })).filter((m) => m.author?.id === "fixie")).toEqual([]);
    // No guest: no stay confirmation, said plainly.
    await expect(s.documents.request(c.id, { kind: "stay_confirmation" }, lena)).rejects.toMatchObject({ status: 400 });
    await expect(s.documents.request(c.id, { kind: "compensation" }, lena)).rejects.toMatchObject({ status: 400 });

    await ownerDecides(decisionsOf(s), "o1", lift.id, { approved: true }, helga);
    await s.tickets.assign(lift.id, { assignee: "Erik Lange" }, tom);
    await s.tickets.changeStatus(lift.id, { to: "done" }, tom);
    await s.idle();
    await Promise.all(running.splice(0));
    await s.idle();
    expect((await s.cases.get(c.id)).status).toBe("resolved");
    docs = await latest(s, c.id);
    expect(docs.cost_approval?.status).toBe("signed");
    expect(docs.supplier_order).toBeUndefined();
    expect(docs.incident_report?.status).toBe("draft");
    expect(docs.case_file?.status).toBe("filed");
    const report = (await s.documents.get(docs.incident_report!.id)).body;
    expect(report.about.line).toMatch(/^Fixed in /);
    expect(report.sections.find((x) => x.heading === "What it cost")).toMatchObject({ rows: [{ label: "Lift out of order, approved by you", cents: 64000 }, { label: "Total", cents: 64000 }] });
  });

  it("the board reads the documents: the case detail lists them and one waiting for an OK puts the case into needs you", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    const board = new CaseViewService(orm.em, s.documents);
    const viewer = { staffId: "lena", name: "Lena Meyer" };
    const detail = await board.detail(c.id, viewer);
    expect(detail.documents.map((d) => d.kind)).toEqual((await s.documents.listForCase(c.id)).map((d) => d.kind));
    expect(detail.documents[0]).toMatchObject({ kind: "warranty_claim", status: "needs_ok" });
    // Nobody has taken the repair the guest waits for: that comes before a paper.
    expect((await board.board({ scope: "all" }, viewer)).needsYou.find((x) => x.caseId === c.id)?.needsYou?.reason).toBe("unassigned");
    await s.tickets.assign(fix.id, { assignee: "Tom Becker" }, tom);
    const view = await board.board({ scope: "all" }, viewer);
    expect(view.needsYou.find((x) => x.caseId === c.id)?.needsYou?.reason).toBe("document");

    // Once nothing waits for an OK, the document reason is gone.
    await s.documents.decide(detail.documents[0]!.id, { decision: "dismiss" }, lena);
    const after = (await board.board({ scope: "all" }, viewer)).needsYou.find((x) => x.caseId === c.id);
    expect(after?.needsYou?.reason).not.toBe("document");
  });
});

describe("events", () => {
  it("handles the same event twice without a second document or announcement, and nothing loops", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    await s.tickets.assign(fix.id, { assignee: "Tom Becker" }, tom);
    await s.idle();
    const rows = async () => (await orm.em.fork().find(DocumentSchema, {})).map((d) => `${d.kind}:${d.serial}:${d.status}:${d.updatedAt.getTime()}`).sort();
    const before = await rows();
    const assigned = s.published.find((e) => e.type === "ticket.assigned")!;
    const announced = s.published.filter((e) => e.type === "document.changed").length;
    const stored = await orm.em.fork().count(EventSchema, {});

    await s.documents.handle(assigned);
    await s.documents.handle(assigned);
    await Promise.all([s.documents.syncCase(c.id), s.documents.syncCase(c.id)]);
    await s.idle();
    expect(await rows()).toEqual(before);
    expect(s.published.filter((e) => e.type === "document.changed")).toHaveLength(announced);

    const changed = s.published.find((e) => e.type === "document.changed")!;
    await s.documents.handle(changed);
    expect(await rows()).toEqual(before);
    expect(new Set(s.published.filter((e) => e.actor.type === "agent" && e.actor.agentId === "fixie").map((e) => e.type))).toEqual(new Set(["document.changed"]));
    expect(await orm.em.fork().count(EventSchema, {})).toBe(stored);
  });

  it("announces a document only when its list entry changes", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    const announced = () => s.published.filter((e) => e.type === "document.changed").length;
    const n = announced();
    await s.tickets.changePriority(fix.id, { to: "p1" }, lena);
    await s.tickets.comment(fix.id, { text: "on it", internal: true }, tom);
    await s.tickets.setEta(fix.id, { eta: new Date(Date.now() + 3_600_000).toISOString() }, tom); // the planned case file's body changes; its line does not
    await s.idle();
    expect(announced()).toBe(n);
    expect((await latest(s, c.id)).case_file?.status).toBe("planned");
  });

  it("lists what needs an OK first, then what waits for a signature, then the rest", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    await s.owners.estimate(fix.id, { amountEur: 640 }, tom);
    await s.idle();
    await s.documents.request(c.id, { kind: "stay_confirmation" }, lena);
    const order = (await s.documents.listForCase(c.id)).map((d) => `${d.kind}:${d.status}`);
    expect(order.slice(0, 3)).toEqual(["warranty_claim:needs_ok", "stay_confirmation:needs_ok", "cost_approval:waiting_signature"]);
    expect((await s.documents.forCases([c.id])).map((d) => `${d.kind}:${d.status}`)).toEqual(order);
  });

  it("skips a template that throws and never fails the command that triggered it", async () => {
    const s = wired();
    const spec = KINDS.repair_order;
    const render = spec.render;
    spec.render = () => {
      throw new Error("template broke");
    };
    try {
      const { c, fix } = await guestCase(s);
      expect(fix.status).toBe("todo");
      const kinds = (await s.documents.listForCase(c.id)).map((d) => d.kind);
      expect(kinds).not.toContain("repair_order");
      expect(kinds).toEqual(expect.arrayContaining(["warranty_claim", "incident_report", "case_file"]));
    } finally {
      spec.render = render;
    }
  });
});

describe("through Nest", () => {
  let app: INestApplication;
  let base: string;
  let s: Wired;
  beforeEach(async () => {
    s = wired();
    // Vitest's transform emits no constructor metadata: say what the controller takes.
    Reflect.defineMetadata("design:paramtypes", [DocumentsService], DocumentsController);
    const module = await Test.createTestingModule({ controllers: [DocumentsController], providers: [{ provide: DocumentsService, useValue: s.documents }] }).compile();
    app = module.createNestApplication({ logger: false });
    await app.listen(0, "127.0.0.1");
    base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
  });
  afterAll(async () => app?.close());

  const call = (method: string, path: string, body?: unknown, staff = true) =>
    fetch(`${base}${path}`, {
      method,
      headers: { "content-type": "application/json", ...(staff ? { "x-staff-id": "lena", "x-staff-name": "Lena Meyer" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });

  it("serves the list, one paper, decisions and requests, and refuses who is not staff", async () => {
    const { c } = await guestCase(s);
    const list = ((await (await call("GET", `/cases/${c.id}/documents`)).json()) as { documents: DocumentSummary[] }).documents;
    expect(list[0]).toMatchObject({ kind: "warranty_claim", status: "needs_ok" });
    expect(list[0]).not.toHaveProperty("body");
    const one = (await (await call("GET", `/documents/${list[0]!.id}`)).json()) as Document;
    expect(one.body.title).toBe("Warranty claim");
    expect((await call("GET", "/documents/doc_nope")).status).toBe(404);

    expect((await call("POST", `/documents/${one.id}/send`, {}, false)).status).toBe(403);
    expect((await call("POST", `/cases/${c.id}/documents`, { kind: "stay_confirmation" }, false)).status).toBe(403);
    expect((await call("POST", `/documents/${one.id}/send`, { amountCents: 5 })).status).toBe(400);
    expect((await call("POST", `/cases/${c.id}/documents`, { kind: "apartment_change" })).status).toBe(400);

    const sent = await call("POST", `/documents/${one.id}/send`, {});
    expect(sent.status).toBe(200);
    expect(((await sent.json()) as Document).status).toBe("sent");
    expect((await call("POST", `/documents/${one.id}/send`, {})).status).toBe(409);
    const asked = await call("POST", `/cases/${c.id}/documents`, { kind: "insurance_notice" });
    expect(asked.status).toBe(201);
    expect((await call("POST", `/documents/${((await asked.json()) as Document).id}/send`, {})).status).toBe(422);
  });
});

describe("papers: request cases, privacy and withdrawal", () => {
  const say = async (s: Wired, agents: AgentsService, convId: string, text: string) => {
    await s.conversations.post(convId, { role: "guest", text, audience: "everyone" }, { type: "guest" });
    const t = await scriptedTurn(agents.deps.concierge, { conversationId: convId, reservationId: "r1" }, text);
    await s.conversations.post(convId, { role: "agent", text: t.reply, audience: "everyone" }, agent);
    await s.idle();
    return t.reply;
  };

  it("a request case does not swallow a real problem, never says fixed, and closes once its paper is sent", async () => {
    const s = wired();
    const agents = new AgentsService(s.cases, s.tickets, s.workflow, undefined, undefined, undefined, s.documents);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    expect(await say(s, agents, conv.id, "Could I get a confirmation of my stay for my employer?")).toContain("A colleague checks");
    const [paper] = await orm.em.fork().find(DocumentSchema, { kind: "stay_confirmation" });
    const request = await s.cases.get(paper!.case!.id);
    expect(request).toMatchObject({ kind: "document_request", playbookId: null });
    // The guest app gets no case card for it.
    expect((await s.workflow.guestContext({ conversationId: conv.id, reservationId: "r1" })).activeCase).toBeNull();
    // "Thanks" closes nothing and says nothing about a fix.
    expect(await say(s, agents, conv.id, "Great, thank you!")).not.toMatch(/fixed|sorted/i);
    expect((await s.cases.get(request.id)).status).not.toBe("resolved");
    // A real problem opens its own case and its work.
    expect(await say(s, agents, conv.id, "Also there is no hot water in the shower")).not.toMatch(/is it working now/i);
    const problem = (await s.cases.openCaseOf(conv.id))!;
    expect(problem).toMatchObject({ playbookId: "no_hot_water" });
    expect(problem.id).not.toBe(request.id);
    // The board: the request waits for the person.
    const board = new CaseViewService(orm.em, s.documents);
    const viewer = { staffId: "lena", name: "Lena Meyer" };
    expect((await board.detail(request.id, viewer)).card.needsYou?.reason).toBe("document");
    await s.documents.decide(paper!.id, { decision: "send" }, lena);
    await s.idle();
    expect(await s.cases.get(request.id)).toMatchObject({ status: "resolved", guestStatus: null });
    const after = (await board.detail(request.id, viewer)).card;
    expect(after).toMatchObject({ needsYou: null, solvedByFixie: false, line: expect.stringMatching(/^Sent by Lena at \d\d:\d\d\.$/) });
    expect((await s.cases.get(problem.id)).status).not.toBe("resolved");
    // Asked again: the truth.
    expect(await say(s, agents, conv.id, "Can you send me a confirmation of my stay?")).toMatch(/already sent to you here on/);
  });

  it("a closed case keeps its waiting paper in needs you until it is decided", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, agent);
    await s.idle();
    await orm.em.getConnection().execute(`update guest_case set updated_at = ? where id = ?`, [new Date(Date.now() - 5 * 86_400_000), c.id]);
    const board = new CaseViewService(orm.em, s.documents);
    const viewer = { staffId: "lena", name: "Lena Meyer" };
    const card = (await board.board({ scope: "all" }, viewer)).needsYou.find((x) => x.caseId === c.id);
    expect(card?.needsYou?.reason).toBe("document"); // the warranty claim waits
    await s.documents.decide((await latest(s, c.id)).warranty_claim!.id, { decision: "dismiss" }, lena);
    expect((await board.board({ scope: "all" }, viewer)).needsYou.find((x) => x.caseId === c.id)).toBeUndefined();
  });

  it("masks the guest's name in an estimate's note and warns on a phone number in a waiting paper; the cost approval mirrors the owner's request", async () => {
    const s = wired();
    const { c } = await guestCase(s);
    const job = await s.tickets.create(
      { caseId: c.id, title: "Heat exchanger: call Anna Test on +49 170 5550199", description: "Ring twice.", team: "maintenance", scope: { kind: "unit", unitId: "u1" }, priority: "p2", slaMinutes: 60, playbookStep: null, guestFacing: false },
      lena,
    );
    await s.owners.estimate(job.id, { amountEur: 480, note: "Anna Test wants it done by Friday, ring +49 170 5550199" }, tom);
    await s.idle();
    let docs = await latest(s, c.id);
    expect(docs.cost_approval).toMatchObject({ status: "waiting_signature" }); // not held: the owner is asked anyway
    await ownerDecides(decisionsOf(s), "o1", job.id, { approved: true }, helga);
    docs = await latest(s, c.id);
    expect(docs.cost_approval?.status).toBe("signed");
    expect(docs.supplier_order).toMatchObject({
      status: "needs_ok",
      // the guest's name in the note is masked before any paper prints it; the phone is still warned about.
      line: "Heizungsservice Krüger does the work (the guest wants it done by Friday, ring +49 170 5550199) for €480, paid by the owner. Helga Test signed: ready to send. Mentions a phone number: read it before you send.",
    });
    // A warning, not a gate.
    expect((await s.documents.decide(docs.supplier_order!.id, { decision: "send" }, lena)).status).toBe("sent");
  });

  it("the privacy check reads whole words, timestamps aside, and a team case's guests in house", async () => {
    const s = wired();
    const em = orm.em.fork();
    em.create(ReservationSchema, { id: "r_berlin", code: "R-B", unit: "u2", guest: { name: "Klara Berliner", email: "k@example.com", language: "de" }, checkIn: new Date(Date.now() - DAY), checkOut: new Date(Date.now() + DAY), guests: 1, channel: "direct", status: "in_house", purpose: "leisure" });
    await em.flush();
    const c = await s.cases.openTeam({ playbookId: "lift_out_of_order", summary: "Lift", unitId: "u1", wholeBuilding: true }, lena);
    await s.tickets.create(
      { caseId: c.id, title: "Lift: Klara Berliner on the 2nd floor needs help", description: "x", team: "maintenance", scope: { kind: "building", buildingId: "b1", unitIds: ["u1", "u2"] }, priority: "p2", slaMinutes: 480, playbookStep: null, guestFacing: false },
      lena,
    );
    await s.idle();
    // The notice names nobody, so no warning; a name inside a word that is the city ("Berliner") is still caught on papers that carry it.
    expect((await latest(s, c.id)).building_notice?.line).not.toContain("Mentions");
    const lift = (await s.tickets.list({ caseId: c.id }))[0]!;
    await s.owners.estimate(lift.id, { amountEur: 640, note: "2026-11-26T10:00 Klara Berliner asked" }, tom);
    await s.idle();
    await ownerDecides(decisionsOf(s), "o1", lift.id, { approved: true }, helga);
    await em.getConnection().execute(`update building set service_companies = ? where id = 'b1'`, [JSON.stringify([{ playbook: "lift_out_of_order", name: "Lift Co", line: "Lifts" }])]);
    await s.documents.syncCase(c.id);
    // the in-house guest's name in the note is masked (a team case's guests in house count);
    // the timestamp is not taken for a phone number.
    const line = (await latest(s, c.id)).supplier_order?.line ?? "";
    expect(line).toContain("(2026-11-26T10:00 the guest asked)");
    expect(line).not.toContain("Mentions");
  });

  it("a waiting paper outlives nothing: cancelled work withdraws it with a reason, send refuses, the reason's return brings it back", async () => {
    const s = wired();
    const { c, tickets } = await guestCase(s, "lift_out_of_order", "The lift is not working");
    const lift = tickets.find((t) => t.scope.kind === "building")!;
    const notice = (await latest(s, c.id)).building_notice!;
    await s.tickets.changeStatus(lift.id, { to: "cancelled", reason: "false alarm" }, lena);
    await s.idle();
    const withdrawnNotice = (await latest(s, c.id)).building_notice!;
    expect(withdrawnNotice).toMatchObject({ status: "dismissed", line: "The work was cancelled.", decidedBy: { type: "agent", agentId: "fixie" } });
    await expect(s.documents.decide(notice.id, { decision: "send" }, lena)).rejects.toMatchObject({ status: 409 });
    await s.tickets.changeStatus(lift.id, { to: "todo" }, lena);
    await s.idle();
    expect((await latest(s, c.id)).building_notice).toMatchObject({ status: "needs_ok", decidedBy: null });
    // Fixed: withdrawn again, and send is refused while it is not waiting.
    await s.tickets.changeStatus(lift.id, { to: "done" }, tom);
    await s.idle();
    expect((await latest(s, c.id)).building_notice).toMatchObject({ status: "dismissed", line: "The work is done." });
  });

  it("send re-checks the paper still applies: a warranty claim whose repair was cancelled meanwhile is not sent", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    const claim = (await latest(s, c.id)).warranty_claim!;
    // The rules have not run yet (the listener is late): the claim still waits, but the repair is gone.
    await orm.em.getConnection().execute(`update ticket set status = 'cancelled' where id = ?`, [fix.id]);
    await expect(s.documents.decide(claim.id, { decision: "send" }, lena)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("no longer applies") });
    expect((await s.documents.get(claim.id)).status).toBe("needs_ok");
  });

  it("'Write it again' brings back a paper a person dismissed, by its rule", async () => {
    const s = wired();
    const { c } = await guestCase(s);
    const claim = (await latest(s, c.id)).warranty_claim!;
    await s.documents.decide(claim.id, { decision: "dismiss" }, lena);
    const back = await s.documents.request(c.id, { kind: "warranty_claim" }, lena);
    expect(back).toMatchObject({ kind: "warranty_claim", status: "needs_ok", body: { number: expect.stringMatching(/WC-2$/) } });
    await expect(s.documents.request(c.id, { kind: "building_notice" }, lena)).rejects.toMatchObject({ status: 400 });
  });

  it("the incident report tells this owner only their own costs, for work that was done", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    const shared = await s.tickets.create(
      { caseId: c.id, title: "Riser pipe", description: "The shared riser leaks.", team: "maintenance", scope: { kind: "building", buildingId: "b1", unitIds: ["u2", "u1"] }, priority: "p2", slaMinutes: 60, playbookStep: null, guestFacing: false },
      lena,
    );
    await s.owners.estimate(shared.id, { amountEur: 650 }, tom);
    await s.idle();
    await ownerDecides(decisionsOf(s), "o2", shared.id, { approved: true }, { type: "owner", ownerId: "o2", name: "Otto Zweit" });
    await s.tickets.changeStatus(shared.id, { to: "done" }, tom);
    await s.owners.estimate(fix.id, { amountEur: 120 }, tom);
    await s.tickets.changeStatus(fix.id, { to: "cancelled" }, lena);
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: false }, lena);
    await s.idle();
    const report = (await s.documents.get((await latest(s, c.id)).incident_report!.id)).body;
    expect(report.to.name).toBe("Helga Test");
    expect(report.sections.find((x) => "heading" in x && x.heading === "What it cost")).toBeUndefined();
    expect(JSON.stringify(report)).not.toMatch(/approved by you|€650|€120/);
  });

  it("a building's own lift company gets the order when the owner signs, after the privacy check", async () => {
    const s = wired();
    const em = orm.em.fork();
    await em.getConnection().execute(`update building set service_companies = ? where id = 'b1'`, [JSON.stringify([{ playbook: "lift_out_of_order", name: "Aufzugtechnik Berger GmbH", line: "Service partner for the lift" }])]);
    const c = await s.cases.openTeam({ playbookId: "lift_out_of_order", summary: "Lift stuck", unitId: "u1", wholeBuilding: true }, lena);
    const lift = await s.tickets.create(
      { caseId: c.id, title: "Lift out of order", description: "Door sensor.", team: "maintenance", scope: { kind: "building", buildingId: "b1", unitIds: ["u1", "u2"] }, priority: "p2", slaMinutes: 480, playbookStep: null, guestFacing: false },
      lena,
    );
    await s.owners.estimate(lift.id, { amountEur: 640, note: "The door sensor has to be replaced" }, tom);
    await s.idle();
    expect((await latest(s, c.id)).supplier_order?.status).toBe("draft");
    await ownerDecides(decisionsOf(s), "o1", lift.id, { approved: true }, helga);
    const po = (await latest(s, c.id)).supplier_order!;
    expect(po).toMatchObject({ status: "needs_ok", line: "Aufzugtechnik Berger GmbH does the work (The door sensor has to be replaced) for €640, paid by the owner. Helga Test signed: ready to send." });
    // What is ordered is the estimate's note; the problem is what it is about.
    expect((await s.documents.get(po.id)).body.sections[0]).toMatchObject({ rows: [{ label: "Work", value: "The door sensor has to be replaced" }, {}] });
    const sent = await s.documents.decide(po.id, { decision: "send" }, lena);
    expect(sent).toMatchObject({ status: "sent", line: expect.stringMatching(/^Aufzugtechnik Berger GmbH does the work .*\. Sent at \d\d:\d\d\.$/), body: { footer: expect.stringContaining("after cost approval CA-1 was signed") } });
  });

  it("a building notice is a broadcast: a visible system line, not an answer to a waiting guest", async () => {
    const s = wired();
    const em = orm.em.fork();
    em.create(ReservationSchema, { id: "r2", code: "R-2", unit: "u2", guest: { name: "Bob Other", email: "bob@example.com", language: "en" }, checkIn: new Date(Date.now() - DAY), checkOut: new Date(Date.now() + 2 * DAY), guests: 1, channel: "direct", status: "in_house", purpose: "leisure" });
    await em.flush();
    const conv2 = await s.conversations.findOrStart({ reservationId: "r2", channel: "app_chat" });
    const c2 = await s.cases.open({ conversationId: conv2.id, playbookId: "no_heating", summary: "Heating is off" }, agent);
    const waiting = await s.conversations.post(conv2.id, { role: "guest", text: "Hello? It is freezing.", audience: "everyone" }, { type: "guest" });
    await orm.em.getConnection().execute(`update message set created_at = ? where id = ?`, [new Date(Date.now() - 10 * 60_000), waiting.id]);
    const { c } = await guestCase(s, "lift_out_of_order", "The lift is not working");
    const sent = await s.documents.decide((await latest(s, c.id)).building_notice!.id, { decision: "send" }, lena);
    expect(sent.line).toMatch(/^Sent to the guests of 2 apartments at/);
    const bob = await s.conversations.messages(conv2.id, { includeInternal: false });
    expect(bob.at(-1)).toMatchObject({ role: "system", audience: "everyone" });
    const board = new CaseViewService(orm.em, s.documents);
    expect((await board.detail(c2.id, { staffId: "lena", name: "Lena Meyer" })).card.needsYou?.reason).toBe("guest_waiting");
  });

  it("sent papers carry no placeholder, no staff instruction and none of the guest's or colleagues' free text", async () => {
    const s = wired();
    const { c, fix, conv } = await guestCase(s);
    // Markers in every free-text source the papers must not print.
    await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 2, guestRequestedHuman: true, note: `Note: ${NAME} ${PHONE}` }, agent);
    await s.tickets.comment(fix.id, { text: `Comment: ${NAME} ${PHONE}`, internal: true }, tom);
    await s.conversations.post(conv.id, { role: "guest", text: `Chat: ${NAME} ${PHONE}`, audience: "everyone" }, { type: "guest" });
    await orm.em.getConnection().execute(`update ticket set description = ? where id = ?`, [`Description: ${NAME} ${PHONE}`, fix.id]);
    await s.owners.estimate(fix.id, { amountEur: 480 }, tom); // blocks with a reason
    await s.idle();
    await ownerDecides(decisionsOf(s), "o1", fix.id, { approved: true, note: `Owner: ${NAME} ${PHONE}` }, helga);
    const em = orm.em.fork();
    Object.assign(await em.findOneOrFail(OwnerSchema, "o1"), { insurer: "Allianz", policyNumber: "WG-1" });
    await em.flush();
    for (const kind of ["insurance_notice", "compensation", "stay_confirmation", "landlord_confirmation"] as const) {
      const d = await s.documents.request(c.id, { kind }, lena);
      await s.documents.decide(d.id, { decision: "send", ...(kind === "compensation" ? { amountCents: 3000 } : {}) }, lena);
    }
    await s.documents.decide((await latest(s, c.id)).warranty_claim!.id, { decision: "send" }, lena);
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, agent);
    await s.idle();
    await s.documents.decide((await latest(s, c.id)).incident_report!.id, { decision: "send" }, lena);
    const docs = await latest(s, c.id);
    for (const kind of ["cost_approval", "warranty_claim", "insurance_notice", "compensation", "stay_confirmation", "landlord_confirmation", "incident_report"] as const) {
      const d = await s.documents.get(docs[kind]!.id);
      expect(["sent", "signed"], `${kind} is ${d.status}: ${d.line}`).toContain(d.status);
      const text = JSON.stringify(d.body);
      for (const secret of [NAME, "Zora", PHONE, "5550101", "Tom Becker", "Lena Meyer", "Read the conversation"]) expect(text, `${kind} carries "${secret}"`).not.toContain(secret);
      expect(text, `${kind} has a placeholder`).not.toMatch(/\[[A-Z][^\]"]*\]/);
    }
    // A paper for the guest names a colleague by first name only.
    expect(JSON.stringify((await s.documents.get(docs.compensation!.id)).body)).toContain("set by Lena.");
  });

  it("numbers a booking's papers across its cases and refuses a refund outside €1 to €1,000", async () => {
    const s = wired();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const first = (await s.documents.requestForConversation(conv.id, "stay_confirmation", agent)).doc;
    await s.documents.decide(first.id, { decision: "dismiss" }, lena);
    const second = await s.documents.request(first.caseId!, { kind: "stay_confirmation" }, lena);
    expect([first.body.number, second.body.number]).toEqual(["R-1 · SC-1", "R-1 · SC-2"]);
    const { c } = await guestCase(s);
    const refund = await s.documents.request(c.id, { kind: "compensation" }, lena);
    await expect(s.documents.decide(refund.id, { decision: "send", amountCents: 1 }, lena)).rejects.toMatchObject({ status: 400 });
    await expect(s.documents.decide(refund.id, { decision: "send", amountCents: 99_999_900 }, lena)).rejects.toMatchObject({ status: 400 });
  });

  it("a repair order whose job went straight to done is sent", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await s.idle();
    expect((await latest(s, c.id)).repair_order?.status).toBe("sent");
  });
});

describe("papers: each belongs to its own ticket", () => {
  const viewer = { staffId: "lena", name: "Lena Meyer" };

  it("a request case never cuts the record of the problem beside it", async () => {
    const s = wired();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const { doc } = await s.documents.requestForConversation(conv.id, "stay_confirmation", agent);
    await s.conversations.post(conv.id, { role: "guest", text: "No hot water", audience: "everyone", photos: [{ mediaType: "image/jpeg", data: Buffer.from("boiler") }] }, { type: "guest" });
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
    const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
    await s.idle();
    await s.documents.decide(doc.id, { decision: "send" }, lena);
    await s.tickets.changeStatus(tickets.find((t) => t.guestFacing)!.id, { to: "done" }, tom);
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, agent);
    await s.idle();
    const docs = await latest(s, c.id);
    const photosIn = async (id: string) => ((await s.documents.get(id)).body.sections.find((x) => x.kind === "photos") as { items: unknown[] } | undefined)?.items.length ?? 0;
    expect(await photosIn(docs.warranty_claim!.id)).toBe(1);
    expect(await photosIn(docs.case_file!.id)).toBe(1);
  });

  it("a paper belongs to its own ticket: the repair cancelled withdraws the claim though a follow-up lives; the lock change cancelled withdraws the notice", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    await s.workflow.dispatch(c.id, { type: "agent", agentId: "dispatcher" }); // the pre-arrival check
    await s.idle();
    expect((await s.tickets.list({ caseId: c.id })).length).toBeGreaterThan(1);
    await s.tickets.changeStatus(fix.id, { to: "cancelled" }, lena);
    await s.idle();
    expect((await latest(s, c.id)).warranty_claim).toMatchObject({ status: "dismissed", line: "The repair was cancelled." });

  });

  it("the lost-key notice belongs to the lock change: that job cancelled withdraws it, and its footer names nobody who did not ask", async () => {
    const s2 = wired();
    const lost = await guestCase(s2, "lost_key", "I lost my key");
    await s2.workflow.dispatch(lost.c.id, { type: "agent", agentId: "dispatcher" });
    await s2.idle();
    const notice = (await latest(s2, lost.c.id)).insurance_notice!;
    expect((await s2.documents.get(notice.id)).body.footer).not.toContain("colleague");
    const lock = (await s2.tickets.list({ caseId: lost.c.id })).find((t) => t.playbookStep === "change_lock_code")!;
    await s2.tickets.changeStatus(lock.id, { to: "cancelled" }, lena);
    await s2.idle();
    expect((await latest(s2, lost.c.id)).insurance_notice).toMatchObject({ status: "dismissed", line: "The work was cancelled." });
    await expect(s2.documents.decide(notice.id, { decision: "send" }, lena)).rejects.toMatchObject({ status: 409 });
  });

  it("nobody takes a request case for the conversation's case, and nobody opens one by hand", async () => {
    const s = wired();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await s.documents.requestForConversation(conv.id, "stay_confirmation", agent);
    await expect(s.cases.open({ conversationId: conv.id, playbookId: "document_request", summary: "x" }, lena)).rejects.toMatchObject({ status: 400 });
    const { JobViewService } = await import("../src/read/job-view.js");
    const { ApartmentsService } = await import("../src/read/apartments.service.js");
    const board = new JobViewService(orm.em, s.conversations);
    const apartments = new ApartmentsService(orm.em, board, new CaseViewService(orm.em, s.documents), s.documents);
    expect((await apartments.list()).find((a) => a.code === "U1")?.openCase).toBeNull();
    // Taking over the chat hands nothing of the request case to the colleague.
    await s.workflow.answerGuest(conv.id, { mode: "assisted", assigneeId: "lena" }, lena);
    expect(await s.tickets.list({})).toEqual([]);
  });

  it("the incident report sums what was done and paid by this owner", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    const extra = await s.tickets.create(
      { caseId: c.id, title: "New thermostat", description: "x", team: "maintenance", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: 600, playbookStep: null, guestFacing: false },
      lena,
    );
    await s.owners.estimate(fix.id, { amountEur: 120 }, tom);
    await s.owners.estimate(extra.id, { amountEur: 200 }, tom);
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await s.tickets.changeStatus(extra.id, { to: "done" }, tom);
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, agent);
    await s.idle();
    const report = (await s.documents.get((await latest(s, c.id)).incident_report!.id)).body;
    expect(report.sections.find((x) => "heading" in x && x.heading === "What it cost")).toMatchObject({ rows: [{ cents: 12000 }, { label: expect.stringContaining("New thermostat"), cents: 20000 }, { label: "Total", cents: 32000 }] });
  });

  it("the rules concierge: the problem first, then the paper; 'register' alone is no paper", async () => {
    const s = wired();
    const agents = new AgentsService(s.cases, s.tickets, s.workflow, undefined, undefined, undefined, s.documents);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const scope = { conversationId: conv.id, reservationId: "r1" };
    const turn = await scriptedTurn(agents.deps.concierge, scope, "There is no hot water, and could I get a confirmation of my stay for my employer?");
    expect(turn.reply).toMatch(/confirmation of your stay/);
    expect((await s.cases.openCaseOf(conv.id))?.playbookId).toBe("no_hot_water");
    const { paperAsked } = await import("@stayfix/agents");
    expect(paperAsked("The wifi wants me to register before it works")).toBeNull();
    expect(paperAsked("I need a confirmation for the registration office")).toBe("landlord_confirmation");
  });

  it("one building notice per building problem, and none to an empty building", async () => {
    const s = wired();
    const first = await guestCase(s, "lift_out_of_order", "The lift is not working");
    const em = orm.em.fork();
    em.create(ReservationSchema, { id: "r2", code: "R-2", unit: "u2", guest: { name: "Bob Other", email: "bob@example.com", language: "en" }, checkIn: new Date(Date.now() - DAY), checkOut: new Date(Date.now() + 2 * DAY), guests: 1, channel: "direct", status: "in_house", purpose: "leisure" });
    await em.flush();
    const conv2 = await s.conversations.findOrStart({ reservationId: "r2", channel: "app_chat" });
    const c2 = await s.cases.open({ conversationId: conv2.id, playbookId: "lift_out_of_order", summary: "Lift broken" }, agent);
    await s.workflow.escalate({ caseId: c2.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
    await s.idle();
    expect((await latest(s, first.c.id)).building_notice?.status).toBe("needs_ok");
    expect((await latest(s, c2.id)).building_notice?.status ?? "none").not.toBe("needs_ok");
    // Nobody in house any more: it cannot be sent.
    await orm.em.getConnection().execute(`update reservation set status = 'checked_out'`);
    await expect(s.documents.decide((await latest(s, first.c.id)).building_notice!.id, { decision: "send" }, lena)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("Nobody is staying") });
  });

  it("a request case reads as one in the console, and closing it by hand writes no guest status", async () => {
    const s = wired();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const { doc } = await s.documents.requestForConversation(conv.id, "stay_confirmation", agent);
    const board = new CaseViewService(orm.em, s.documents);
    const d = await board.detail(doc.caseId!, viewer);
    expect(d.fix.steps.map((x) => x.label)).toEqual(["Asked for a paper", "Written by Fixie", "Waiting for an OK", "Sent or not needed", "Closed"]);
    expect(JSON.stringify(d.fix)).not.toMatch(/steps that usually fix|Fixed/);
    await s.workflow.resolve({ caseId: doc.caseId!, guestConfirmed: false }, lena);
    expect((await s.cases.get(doc.caseId!)).guestStatus).toBeNull();
  });

  it("small things: write it again on a withdrawn paper, papers not sent in the case file, amounts only on refunds, a second refund says the first, numbers per booking", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    await s.tickets.changeStatus(fix.id, { to: "cancelled" }, lena);
    await s.idle();
    await expect(s.documents.request(c.id, { kind: "repair_order" }, lena)).rejects.toMatchObject({ status: 409 });
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: false }, lena);

    const { c: c2, fix: fix2 } = await guestCase(s);
    const claim = (await latest(s, c2.id)).warranty_claim!;
    await expect(s.documents.decide(claim.id, { decision: "send", amountCents: 500 }, lena)).rejects.toMatchObject({ status: 400 });
    const r1 = await s.documents.request(c2.id, { kind: "compensation" }, lena);
    await s.documents.decide(r1.id, { decision: "send", amountCents: 3000 }, lena);
    const r2 = await s.documents.request(c2.id, { kind: "compensation" }, lena);
    expect(r2.line).toMatch(/An earlier refund of €30 was sent on/);
    await s.tickets.changeStatus(fix2.id, { to: "done" }, tom);
    await s.workflow.resolve({ caseId: c2.id, guestConfirmed: true }, agent);
    await s.idle();
    const file = (await s.documents.get((await latest(s, c2.id)).case_file!.id)).body;
    expect(file.sections.find((x) => x.kind === "facts" && x.heading === "In this file")).toMatchObject({ rows: expect.arrayContaining([{ label: "Documents", value: expect.stringContaining("Warranty claim to Heizungsservice Krüger (not sent)") }]) });

    // Two cases of one booking asking for the same paper: two numbers.
    const a = await s.documents.request(c.id, { kind: "landlord_confirmation" }, lena);
    const b = await s.documents.request(c2.id, { kind: "landlord_confirmation" }, lena);
    expect(a.caseId).not.toBe(b.caseId);
    expect(new Set([a.body.number, b.body.number]).size).toBe(2);
  });
});

describe("papers: what goes out is what was read", () => {
  const viewer = { staffId: "lena", name: "Lena Meyer" };
  const photosIn = (body: { sections: { kind: string }[] }) => ((body.sections.find((x) => x.kind === "photos") as { items: unknown[] } | undefined)?.items.length ?? 0);

  it("what goes out is what the person read: a changed record answers 409 and the paper is written again; a guest's photo refreshes a waiting paper", async () => {
    const s = wired();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    await s.conversations.post(conv.id, { role: "guest", text: "No hot water", audience: "everyone", photos: [{ mediaType: "image/jpeg", data: Buffer.from("1") }] }, { type: "guest" });
    const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
    await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
    await s.idle();
    const claim = (await latest(s, c.id)).warranty_claim!;
    expect(photosIn((await s.documents.get(claim.id)).body)).toBe(1);
    // A new photo through the domain: the waiting paper follows.
    await s.conversations.post(conv.id, { role: "guest", text: "the display", audience: "everyone", photos: [{ mediaType: "image/jpeg", data: Buffer.from("2") }] }, { type: "guest" });
    await s.idle();
    const refreshed = await s.documents.get(claim.id);
    expect(photosIn(refreshed.body)).toBe(2);
    expect(refreshed.updatedAt > claim.updatedAt).toBe(true);
    // A change the paper has not seen (written behind its back): send refuses, and the paper now shows what would go.
    const em = orm.em.fork();
    await em.getConnection().execute(`insert into attachment (id, owner_kind, owner_id, sha256, media_type, size, data, created_at) values ('att_x', 'message', 'msg_x', 'x', 'image/jpeg', 1, '\\x33', now())`);
    await em.getConnection().execute(`insert into message (id, conversation_id, role, text, audience, attachments, created_at) values ('msg_x', ?, 'guest', 'one more', 'everyone', '[{"id":"att_x","mediaType":"image/jpeg"}]', now())`, [conv.id]);
    await expect(s.documents.decide(claim.id, { decision: "send" }, lena)).rejects.toMatchObject({ status: 409, message: "The record changed since this was written. Read it again." });
    expect(photosIn((await s.documents.get(claim.id)).body)).toBe(3);
    const sent = await s.documents.decide(claim.id, { decision: "send" }, lena);
    expect(photosIn(sent.body)).toBe(3);
  });

  it("the demo path: fixed and confirmed, the pre-arrival check untaken, the claim waiting: the card says both and keeps 'Who takes this?'", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    await s.workflow.dispatch(c.id, { type: "agent", agentId: "dispatcher" });
    await s.tickets.assign(fix.id, { assignee: "Tom Becker" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, agent);
    await s.idle();
    const board = new CaseViewService(orm.em, s.documents);
    const d = await board.detail(c.id, viewer);
    expect(d.card.needsYou?.reason).toBe("document");
    expect(d.card.line).toMatch(/^Warranty claim to Heizungsservice Krüger waits for your OK\. Nobody has taken “.+” yet\.$/);
    expect(d.fix.callouts.map((x) => x.kind)).toContain("unassigned");
    expect(d.status).toBe("Waiting for you");
  });

  it("the apartment change is a draft a person sends the guest, or dismisses", async () => {
    const s = wired();
    const { c } = await guestCase(s);
    await s.relocation.relocate(c.id, { unitId: "u2" }, lena);
    await s.idle();
    const ac = (await latest(s, c.id)).apartment_change!;
    expect(ac.status).toBe("draft");
    const sent = await s.documents.decide(ac.id, { decision: "send" }, lena);
    expect(sent.status).toBe("sent");
    const chat = await s.conversations.messages(c.conversationId, { includeInternal: false });
    expect(chat.at(-1)).toMatchObject({ role: "agent", author: { id: "fixie" }, text: expect.stringContaining("**Change of apartment**") });
  });

  it("the rules concierge does not take an answer or an ordinary sentence for a paper", async () => {
    const s = wired();
    const agents = new AgentsService(s.cases, s.tickets, s.workflow, undefined, undefined, undefined, s.documents);
    const { c, fix, conv } = await guestCase(s);
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await s.idle();
    await s.workflow.syncGuestStatus(c.id, { type: "system" });
    const turn = await scriptedTurn(agents.deps.concierge, { conversationId: conv.id, reservationId: "r1" }, "Yes, I confirm it works now. Lovely stay so far!");
    expect(turn.reply).not.toMatch(/colleague checks/);
    expect((await s.cases.get(c.id)).status).toBe("resolved");
    expect(await orm.em.fork().count(DocumentSchema, { kind: "stay_confirmation" })).toBe(0);
    const { paperAsked } = await import("@stayfix/agents");
    expect(paperAsked("I need written confirmation that someone is coming")).toBeNull();
    expect(paperAsked("Could I have proof of stay for my company?")).toBe("stay_confirmation");
  });

  it("the supplier order says what is true in each state and names the approval it follows", async () => {
    const s = wired();
    await noClaim();
    const { c, fix } = await guestCase(s);
    await s.owners.estimate(fix.id, { amountEur: 480 }, tom);
    await s.idle();
    await ownerDecides(decisionsOf(s), "o1", fix.id, { approved: true }, helga);
    let po = await s.documents.get((await latest(s, c.id)).supplier_order!.id);
    expect(po.body).toMatchObject({ dateLine: "Goes out when a person sends it", footer: expect.stringContaining("Cost approval CA-1 is signed; it goes out when a person sends it.") });
    await s.documents.decide(po.id, { decision: "send" }, lena);
    await s.owners.estimate(fix.id, { amountEur: 700 }, tom);
    await s.idle();
    await ownerDecides(decisionsOf(s), "o1", fix.id, { approved: true }, helga);
    po = await s.documents.get((await latest(s, c.id)).supplier_order!.id);
    expect(po.body.number).toMatch(/PO-2$/);
    expect(po.body.footer).toContain("CA-2");
  });

  it("a partner's incident report goes from the partner to the owner; nothing promised that nobody sends", async () => {
    const s = wired();
    await orm.em.getConnection().execute(`update unit set manager_id = 'm_partner' where id = 'u1'`);
    const { c, fix } = await guestCase(s);
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, agent);
    await s.idle();
    const report = (await s.documents.get((await latest(s, c.id)).incident_report!.id)).body;
    expect(report).toMatchObject({ issuer: "Partner Homes", to: { name: "Helga Test", line: "Owner, U1" } });
    const claim = (await s.documents.get((await latest(s, c.id)).warranty_claim!.id)).body;
    expect(JSON.stringify(claim)).not.toMatch(/follows as soon as/);
    const lift = await guestCase(wired(), "lift_out_of_order", "The lift is not working");
    expect(JSON.stringify((await s.documents.get((await latest(s, lift.c.id)).building_notice!.id)).body)).not.toMatch(/tell you|as soon as it is fixed/);
  });

  it("the case file counts its own case's messages", async () => {
    const s = wired();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const old = await s.cases.open({ conversationId: conv.id, playbookId: "wifi_down", summary: "Wi-Fi" }, agent);
    for (const t of ["a", "b", "c"]) await s.conversations.post(conv.id, { role: "guest", text: t, audience: "everyone" }, { type: "guest" });
    await s.workflow.resolve({ caseId: old.id, guestConfirmed: true }, agent);
    await settle(20);
    const { c, fix } = await guestCase(s); // one guest message
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await s.conversations.post(conv.id, { role: "guest", text: "works", audience: "everyone" }, { type: "guest" });
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, agent);
    await s.idle();
    const file = (await s.documents.get((await latest(s, c.id)).case_file!.id)).body;
    expect(file.sections.find((x) => x.kind === "facts" && x.heading === "In this file")).toMatchObject({ rows: expect.arrayContaining([{ label: "Conversation", value: expect.stringMatching(/^2 messages with the guest/) }]) });
  });

  it("the guest's problems come before a request case in a conversation's list, and a request case's steps follow its paper", async () => {
    const s = wired();
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const problem = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: "No hot water" }, agent);
    await s.workflow.resolve({ caseId: problem.id, guestConfirmed: true }, agent);
    const { doc } = await s.documents.requestForConversation(conv.id, "stay_confirmation", agent);
    expect((await s.cases.list({ conversationId: conv.id })).map((x) => x.playbookId ?? x.kind)).toEqual(["no_hot_water", "document_request"]);
    const steps = (await new CaseViewService(orm.em, s.documents).detail(doc.caseId!, viewer)).fix.steps;
    expect(steps.map((x) => `${x.label}:${x.state}`)).toEqual(["Asked for a paper:done", "Written by Fixie:done", "Waiting for an OK:now", "Sent or not needed:todo", "Closed:todo"]);
  });
});

describe("who repairs and who pays, the same facts everywhere", () => {
  const viewer = { staffId: "lena", name: "Lena Meyer" };

  it("hot water with a warranty claim: the claim is the paper for the service company, no order at the owner's cost; each line says its part", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    await s.tickets.assign(fix.id, { assignee: "Tom Becker" }, tom);
    await s.owners.estimate(fix.id, { amountEur: 380, note: "New heating element and valve" }, tom);
    await s.idle();
    await ownerDecides(decisionsOf(s), "o1", fix.id, { approved: true }, helga);
    const docs = await latest(s, c.id);
    expect(docs.repair_order?.line).toBe("Maintenance has the job (Tom Becker, not accepted yet).");
    expect(docs.cost_approval?.line).toMatch(/^Helga Test approved €380 at \d\d:\d\d: the owner pays, unless Heizungsservice Krüger pays for the repair under the warranty\.$/);
    expect(docs.warranty_claim?.line).toMatch(/^Asks Heizungsservice Krüger to pay for the repair \(€380\): they serviced the boiler on \d+ \w+\.$/);
    expect(docs.supplier_order).toBeUndefined();
    // The claim names its basis: the service on file.
    const claim = (await s.documents.get(docs.warranty_claim!.id)).body;
    expect(claim.sections.find((x) => "heading" in x && x.heading === "What this is based on")).toMatchObject({ rows: [{ label: "Last service", value: expect.stringMatching(/, by Heizungsservice Krüger$/) }, { label: "On file for", value: "U1, Junkers Cerapur" }] });
  });

  it("Fixie reads the same service record the claim is based on", async () => {
    const s = wired();
    const board = new JobViewService(orm.em, s.conversations);
    const apartments = new ApartmentsService(orm.em, board, new CaseViewService(orm.em, s.documents), s.documents);
    const agents = new AgentsService(s.cases, s.tickets, s.workflow, undefined, board, apartments, s.documents);
    const tools = (await agents.mastra.getAgent("assistant").listTools()) as Record<string, { execute: (input: unknown, ctx?: unknown) => Promise<unknown> }>;
    const a = (await tools.get_apartment!.execute({ code: "U1" })) as { appliances: { kind: string; lastServicedAt?: string; servicedBy?: string }[] };
    expect(a.appliances[0]).toMatchObject({ kind: "boiler", servicedBy: "Heizungsservice Krüger", lastServicedAt: expect.any(String) });
  });

  it("the dispatcher's brief lists the case's papers and says a paper request is handled by the paper", async () => {
    const s = wired();
    const { c } = await guestCase(s);
    const stay = await s.documents.request(c.id, { kind: "stay_confirmation" }, lena);
    await s.documents.decide(stay.id, { decision: "send" }, lena);
    const agents = new AgentsService(s.cases, s.tickets, s.workflow);
    const runner = new DispatcherAgentService(orm.em, agents, s.cases, s.conversations, s.tickets, s.workflow, new SuggestionsService(orm.em, s.bus, s.tickets, s.relocation), s.relocation, new ApartmentsService(orm.em, new JobViewService(orm.em, s.conversations), new CaseViewService(orm.em, s.documents)));
    const brief = await runner.brief(c.id);
    expect(brief).toContain("Papers of this case (a paper the guest asked for is handled by the paper, not by a ticket):");
    expect(brief).toMatch(/- Stay confirmation for Anna: sent at /);
    expect(brief).toMatch(/- Warranty claim to Heizungsservice Krüger: waiting for a person's OK/);
  });

  it("the model concierge drafts the paper a guest asks for (request_document), and the note tells it so", async () => {
    const s = wired();
    const { model, prompts } = scriptedModel([
      { tools: [{ name: "request_document", input: { kind: "stay_confirmation" } }] },
      { text: "Of course. A colleague checks the confirmation of your stay and sends it to you here." },
    ]);
    const agents = new AgentsService(s.cases, s.tickets, s.workflow, model, undefined, undefined, s.documents);
    const chat = new ChatService(agents, s.conversations);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const reader = chat.turn(conv.id, "Could I get a confirmation of my stay for my employer?").getReader();
    while (!(await reader.read()).done);
    await s.idle();
    const [paper] = await orm.em.fork().find(DocumentSchema, { kind: "stay_confirmation" });
    expect(paper).toMatchObject({ status: "needs_ok" });
    expect(JSON.stringify(prompts[0])).toContain('\\"paperRequested\\":\\"stay_confirmation\\"');
  });

  it("a guest's copy shows the issuer and the date, no ticket key and no paper number", async () => {
    const s = wired();
    const { c } = await guestCase(s);
    const stay = await s.documents.request(c.id, { kind: "stay_confirmation" }, lena);
    await s.documents.decide(stay.id, { decision: "send" }, lena);
    const text = (await s.conversations.messages(c.conversationId, { includeInternal: false })).at(-1)!.text;
    expect(text).toMatch(/\nArbio · \d{1,2} \w+ 20\d\d$/);
    expect(text).not.toMatch(/SF-\d|SC-\d|R-1 ·/);
  });

  it("the cost approval says who is affected now; a waiting paper waits since it became sendable", async () => {
    const s = wired();
    const c = await s.cases.openTeam({ playbookId: "lift_out_of_order", summary: "Lift", unitId: "u1", wholeBuilding: true }, lena);
    await orm.em.getConnection().execute(`update building set service_companies = ? where id = 'b1'`, [JSON.stringify([{ playbook: "lift_out_of_order", name: "Lift Co", line: "Lifts" }])]);
    const lift = await s.tickets.create(
      { caseId: c.id, title: "Lift out of order", description: "x", team: "maintenance", scope: { kind: "building", buildingId: "b1", unitIds: ["u1", "u2"] }, priority: "p2", slaMinutes: 480, playbookStep: null, guestFacing: false },
      lena,
    );
    await s.owners.estimate(lift.id, { amountEur: 640, note: "A new door sensor, with fitting" }, tom);
    await s.idle();
    const ca = (await s.documents.get((await latest(s, c.id)).cost_approval!.id)).body;
    expect(ca.sections.find((x) => "heading" in x && x.heading === "Why now")).toMatchObject({ rows: expect.arrayContaining([{ label: "Guests now", value: "Guests are staying in 1 apartment of the building." }]) });
    const draft = (await latest(s, c.id)).supplier_order!;
    expect(draft.waitingSince ?? null).toBeNull(); // a draft order is not sendable
    await settle(30);
    await ownerDecides(decisionsOf(s), "o1", lift.id, { approved: true }, helga);
    const po = await s.documents.get((await latest(s, c.id)).supplier_order!.id);
    expect(po.status).toBe("needs_ok");
    expect(Date.parse(po.waitingSince!)).toBeGreaterThan(Date.parse(po.createdAt));
  });
});

describe("papers: edge cases", () => {
  const approve = async (s: Wired, ticketId: string) => ownerDecides(decisionsOf(s), "o1", ticketId, { approved: true }, helga);

  it("a claim dismissed after the signature: the order applies again and the cost approval drops the 'unless'", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    await s.owners.estimate(fix.id, { amountEur: 380, note: "New heating element and valve" }, tom);
    await s.idle();
    await approve(s, fix.id);
    expect((await latest(s, c.id)).supplier_order).toBeUndefined();
    await s.documents.decide((await latest(s, c.id)).warranty_claim!.id, { decision: "dismiss" }, lena);
    const docs = await latest(s, c.id);
    expect(docs.supplier_order).toMatchObject({ status: "needs_ok", line: "Heizungsservice Krüger does the work (New heating element and valve) for €380, paid by the owner. Helga Test signed: ready to send." });
    expect(docs.cost_approval?.line).toMatch(/: the owner pays\.$/);
  });

  it("a claim dismissed before the estimate: a draft order, then needs_ok on the signature; a claim sent: still no order", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    await s.documents.decide((await latest(s, c.id)).warranty_claim!.id, { decision: "dismiss" }, lena);
    await s.owners.estimate(fix.id, { amountEur: 380 }, tom);
    await s.idle();
    expect((await latest(s, c.id)).supplier_order?.status).toBe("draft");
    await approve(s, fix.id);
    expect((await latest(s, c.id)).supplier_order?.status).toBe("needs_ok");

    const s2 = wired();
    await resetDb(orm);
    const em = orm.em.fork();
    const u1 = await em.findOneOrFail(UnitSchema, "u1");
    u1.appliances = [{ kind: "boiler", model: "Junkers Cerapur", selfHelpSteps: ["Reset."], lastServicedAt: new Date(Date.now() - 20 * DAY).toISOString(), servicedBy: "Heizungsservice Krüger" }];
    await em.flush();
    const other = await guestCase(s2);
    await s2.documents.decide((await latest(s2, other.c.id)).warranty_claim!.id, { decision: "send" }, lena);
    await s2.owners.estimate(other.fix.id, { amountEur: 380 }, tom);
    await s2.idle();
    await approve(s2, other.fix.id);
    expect((await latest(s2, other.c.id)).supplier_order).toBeUndefined();
  });

  it("waitingSince: the write's own time, kept by a reminder and by a rewrite after a 409, cleared once a paper is sent or dismissed", async () => {
    const s = wired();
    const { c, conv } = await guestCase(s);
    const claim = (await latest(s, c.id)).warranty_claim!;
    expect(claim.waitingSince).toBeTruthy();
    const em = orm.em.fork();
    await em.getConnection().execute(`insert into attachment (id, owner_kind, owner_id, sha256, media_type, size, data, created_at) values ('att_w', 'message', 'msg_w', 'x', 'image/jpeg', 1, '\\x33', now())`);
    await em.getConnection().execute(`insert into message (id, conversation_id, role, text, audience, attachments, created_at) values ('msg_w', ?, 'guest', 'x', 'everyone', '[{"id":"att_w","mediaType":"image/jpeg"}]', now())`, [conv.id]);
    await expect(s.documents.decide(claim.id, { decision: "send" }, lena)).rejects.toMatchObject({ status: 409 });
    expect((await s.documents.get(claim.id)).waitingSince).toBe(claim.waitingSince);
    const sent = await s.documents.decide(claim.id, { decision: "send" }, lena);
    expect(sent.waitingSince).toBeNull();
    const stay = await s.documents.request(c.id, { kind: "stay_confirmation" }, lena);
    expect(Date.parse(stay.waitingSince!)).toBe(Date.parse(stay.createdAt));
    expect((await s.documents.decide(stay.id, { decision: "dismiss" }, lena)).waitingSince).toBeNull();
  });

  it("a reminder does not move waitingSince; the owner portal shows when the owner was reminded, and no guest's name", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    await s.owners.estimate(fix.id, { amountEur: 640 }, tom);
    await s.idle();
    const ca = (await latest(s, c.id)).cost_approval!;
    const reminded = await s.documents.decide(ca.id, { decision: "remind" }, lena);
    expect(reminded.waitingSince ?? null).toBe(ca.waitingSince ?? null);
    const overview = await new OwnerPortalService(orm.em).overview("o1");
    const t = overview.awaitingApproval.find((x) => x.id === fix.id)!;
    expect(t.approval?.remindedAt).toBe(reminded.remindedAt);
    expect(JSON.stringify(overview)).not.toContain("Anna");
  });

  it("the note's paperRequested follows the rules' detector: not in an answer to 'is it working now?', not for 'no longer need'", async () => {
    const { paperRequested } = await import("@stayfix/agents");
    expect(paperRequested("Yes, I can confirm we are staying, it works now", "confirm")).toBeNull();
    expect(paperRequested("I don't need a stay confirmation any more", null)).toBeNull();
    expect(paperRequested("Could I get a confirmation of my stay?", null)).toBe("stay_confirmation");
    // And the model's paper opens no problem case.
    const s = wired();
    const { model } = scriptedModel([{ tools: [{ name: "request_document", input: { kind: "stay_confirmation" } }] }, { text: "A colleague checks it." }]);
    const chat = new ChatService(new AgentsService(s.cases, s.tickets, s.workflow, model, undefined, undefined, s.documents), s.conversations);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const reader = chat.turn(conv.id, "Could I get a confirmation of my stay for my employer?").getReader();
    while (!(await reader.read()).done);
    await s.idle();
    expect((await s.cases.list({ conversationId: conv.id })).map((x) => x.playbookId ?? x.kind)).toEqual(["document_request"]);
    expect(await s.cases.openCaseOf(conv.id)).toBeNull();
  });

  it("lines that stay true: a pending approval names the limit it was asked against; a long note is cut in the line, whole in the paper", async () => {
    const s = wired();
    await noClaim();
    const { c, fix } = await guestCase(s);
    const long = "Replace the heat exchanger and the pressure valve. The old ones are corroded and leak at the joint, so both have to go.";
    await s.owners.estimate(fix.id, { amountEur: 480, note: long }, tom);
    await s.idle();
    await orm.em.getConnection().execute(`update owner set approval_limit_eur = 900 where id = 'o1'`);
    await s.documents.syncCase(c.id);
    const docs = await latest(s, c.id);
    expect(docs.cost_approval?.line).toMatch(/above the €300 limit/);
    expect(docs.supplier_order?.line).toBe("If Helga Test signs, Heizungsservice Krüger does the work (Replace the heat exchanger and the pressure valve) for €480, paid by the owner.");
    expect((await s.documents.get(docs.supplier_order!.id)).body.sections[0]).toMatchObject({ rows: [{ label: "Work", value: long }, {}] });
  });
});

describe("papers: more edge cases", () => {
  it("an undelivered building notice keeps its failure note, in the answer and after a sync", async () => {
    const s = wired();
    const em = orm.em.fork();
    em.create(ReservationSchema, { id: "r2", code: "R-2", unit: "u2", guest: { name: "Bob Other", email: "bob@example.com", language: "en" }, checkIn: new Date(Date.now() - DAY), checkOut: new Date(Date.now() + 2 * DAY), guests: 1, channel: "direct", status: "in_house", purpose: "leisure" });
    await em.flush();
    const bob = await s.conversations.findOrStart({ reservationId: "r2", channel: "app_chat" });
    const { c } = await guestCase(s, "lift_out_of_order", "The lift is not working");
    const post = s.conversations.post.bind(s.conversations);
    s.conversations.post = (async (id: string, ...rest: Parameters<typeof post> extends [string, ...infer R] ? R : never) => {
      if (id === bob.id) throw new Error("chat down");
      return post(id, ...rest);
    }) as typeof s.conversations.post;
    const sent = await s.documents.decide((await latest(s, c.id)).building_notice!.id, { decision: "send" }, lena);
    s.conversations.post = post;
    expect(sent.line).toMatch(/^Sent to the guests of 1 apartment at \d\d:\d\d\. The guests of 1 apartment could not be reached\.$/);
    await s.documents.syncCase(c.id);
    expect((await s.documents.get(sent.id)).line).toBe(sent.line);
  });

  it("a sent claim keeps its amount after a new estimate and says the new one; a filed case file keeps its line after a reopen", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    await s.owners.estimate(fix.id, { amountEur: 120 }, tom);
    await s.idle();
    const claim = await s.documents.decide((await latest(s, c.id)).warranty_claim!.id, { decision: "send" }, lena);
    expect(claim.line).toMatch(/\(€120\)/);
    await s.owners.estimate(fix.id, { amountEur: 480 }, tom);
    await s.idle();
    const after = await s.documents.get(claim.id);
    // The paper stays what was sent; its row says the amount it was sent for and the repair's now.
    expect(JSON.stringify(after.body)).toBe(JSON.stringify(claim.body));
    expect(after.line).toMatch(/^Asks Heizungsservice Krüger to pay for the repair: they serviced the boiler on \d+ \w+\. Sent for €120\. The estimate is now €480\.$/);

    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, agent);
    await s.idle();
    const file = (await latest(s, c.id)).case_file!;
    expect(file.status).toBe("filed");
    await s.cases.setStatus(c.id, "in_progress", lena);
    await s.idle();
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: false }, lena);
    await s.idle();
    expect((await s.documents.get(file.id)).line).toBe(file.line);
  });

  it("a 'no' counts only right before the paper's name", async () => {
    const { paperRequested } = await import("@stayfix/agents");
    for (const t of [
      "I don't want to bother you, but could I get a confirmation of my stay?",
      "The hot water is not working any more. Also I need a confirmation of stay for my employer.",
      "I need a confirmation of my stay, I do not want the cleaning tomorrow.",
      "I can't wait any longer, I need a confirmation of my stay.",
    ])
      expect(paperRequested(t, null), t).toBe("stay_confirmation");
    for (const t of ["I no longer need the stay confirmation", "I don't need a confirmation of stay any more"]) expect(paperRequested(t, null), t).toBeNull();

    // Through the rules concierge: the paper is drafted and no problem case opened.
    const s = wired();
    const agents = new AgentsService(s.cases, s.tickets, s.workflow, undefined, undefined, undefined, s.documents);
    const conv = await s.conversations.findOrStart({ reservationId: "r1", channel: "app_chat" });
    const turn = await scriptedTurn(agents.deps.concierge, { conversationId: conv.id, reservationId: "r1" }, "I don't want to bother you, but could I get a confirmation of my stay?");
    expect(turn.reply).toMatch(/confirmation of your stay/);
    expect((await s.cases.list({ conversationId: conv.id })).map((x) => x.playbookId ?? x.kind)).toEqual(["document_request"]);
  });

  it("the limit asked against is stored on the request", async () => {
    const s = wired();
    const { fix } = await guestCase(s);
    const t = await s.owners.estimate(fix.id, { amountEur: 480 }, tom);
    expect(t.ownerApproval).toMatchObject({ status: "pending", limitEur: 300 });
  });
});

describe("papers on the board", () => {
  it("a waiting order's card waits since the owner's signature, not since the order was first written", async () => {
    const s = wired();
    await orm.em.getConnection().execute(`update building set service_companies = ? where id = 'b1'`, [JSON.stringify([{ playbook: "lift_out_of_order", name: "Lift Co", line: "Lifts" }])]);
    const c = await s.cases.openTeam({ playbookId: "lift_out_of_order", summary: "Lift", unitId: "u1", wholeBuilding: true }, lena);
    const lift = await s.tickets.create(
      { caseId: c.id, title: "Lift out of order", description: "x", team: "maintenance", scope: { kind: "unit", unitId: "u1" }, priority: "p2", slaMinutes: 480, playbookStep: null, guestFacing: false },
      lena,
    );
    await s.tickets.assign(lift.id, { assignee: "Erik Lange" }, tom);
    await s.owners.estimate(lift.id, { amountEur: 640, note: "A new door sensor, with fitting" }, tom);
    await s.idle();
    await settle(40);
    await ownerDecides(decisionsOf(s), "o1", lift.id, { approved: true }, helga);
    const po = await s.documents.get((await latest(s, c.id)).supplier_order!.id);
    expect(po.status).toBe("needs_ok");
    const card = (await new CaseViewService(orm.em, s.documents).detail(c.id, { staffId: "lena", name: "Lena Meyer" })).card;
    expect(card.needsYou).toMatchObject({ reason: "document", since: po.waitingSince });
    expect(Date.parse(card.needsYou!.since)).toBeGreaterThan(Date.parse(po.createdAt));
  });
});

describe("a case's closing papers wait until its work is over", () => {
  const dispatcher: Actor = { type: "agent", agentId: "dispatcher" };
  const berlin = (iso: string | Date) => time(typeof iso === "string" ? iso : iso.toISOString(), "Europe/Berlin");
  /** Everything that happened in the case so far happened three hours ago: the move and what is done now fall on different minutes. */
  const earlier = async (caseId: string) => {
    const conn = orm.em.getConnection();
    await conn.execute(
      `update domain_event set at = at - interval '3 hours', payload = jsonb_set(payload::jsonb, '{at}', to_jsonb(to_char((at - interval '3 hours') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) where case_id = ?`,
      [caseId],
    );
    await conn.execute(`update guest_case set created_at = created_at - interval '3 hours' where id = ?`, [caseId]);
  };
  const doneAt = async (ticketId: string, to: "done" | "cancelled") =>
    (await orm.em.fork().find(EventSchema, { ticketId, type: "ticket.status_changed" }, { orderBy: { at: "desc" } })).map((e) => e.payload).find((e) => e.type === "ticket.status_changed" && e.to === to)!.at;

  /** The demo story: no hot water, the owner approves €980, the guest is moved; the repair and the pre-arrival check stay open. */
  async function moved(s: Wired) {
    await noClaim();
    const g = await guestCase(s);
    await s.workflow.dispatch(g.c.id, dispatcher);
    await s.tickets.assign(g.fix.id, { assignee: "Tom Becker" }, tom);
    await s.tickets.changeStatus(g.fix.id, { to: "acknowledged" }, tom);
    await s.owners.estimate(g.fix.id, { amountEur: 980, note: "A new boiler" }, tom);
    await s.idle();
    await ownerDecides(decisionsOf(s), "o1", g.fix.id, { approved: true }, helga);
    await s.relocation.relocate(g.c.id, { unitId: "u2" }, lena);
    await s.idle();
    const tickets = await s.tickets.list({ caseId: g.c.id });
    const check = tickets.find((t) => t.id !== g.fix.id && t.team !== "guest_comms" && ["todo", "acknowledged", "in_progress", "blocked"].includes(t.status));
    expect(check, "the pre-arrival check is open").toBeTruthy();
    return { ...g, check: check! };
  }

  const closeAt = async (caseId: string) => (await orm.em.fork().findOneOrFail(EventSchema, { caseId, type: "case.status_changed" }, { orderBy: { at: "desc" } })).payload.at;
  const filedAt = (iso: string) => `Filed at ${berlin(iso)}. Nothing in it can be changed.`;
  const lowerFirst = (x: string) => `${x.charAt(0).toLowerCase()}${x.slice(1)}`;

  it("1. moved with the repair and the check open: both wait; the repair done, the check still open: draft listing the check, filed at the repair's done time", async () => {
    const s = wired();
    const { c, fix, check } = await moved(s);
    let docs = await latest(s, c.id);
    expect(docs.case_file).toMatchObject({ status: "planned", line: "Fixie files it when the work is done." });
    expect(docs.incident_report).toMatchObject({ status: "planned", line: "Fixie writes it when the work is done." });
    expect(docs.apartment_change?.status).toBe("draft");
    // The board agrees: closed for the guest, work goes on.
    expect((await new CaseViewService(orm.em, s.documents).detail(c.id, { staffId: "lena", name: "Lena Meyer" })).closed).toBe(false);

    await earlier(c.id);
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await s.idle();
    docs = await latest(s, c.id);
    expect(docs.incident_report).toMatchObject({ status: "draft", line: "Ready for Helga Test. Send it when you want." });
    const report = (await s.documents.get(docs.incident_report!.id)).body;
    expect(report.about.line).toMatch(/^Guest moved after /);
    // Never where to: the owner reads this paper.
    expect(JSON.stringify(report)).toContain("The guest was moved to another apartment for the rest of the stay.");
    expect(JSON.stringify(report)).not.toContain("U2");
    expect(JSON.stringify(report)).not.toContain("The repair is still to be done.");
    expect(report.sections.find((x) => x.kind === "times")).toMatchObject({ rows: expect.arrayContaining([expect.objectContaining({ text: "Fixed." })]) });
    expect(report.sections.find((x) => x.heading === "What it cost")).toMatchObject({ rows: [{ label: expect.stringMatching(/, approved by you$/), cents: 98000 }, { label: "Total", cents: 98000 }] });
    expect(report.sections.find((x) => x.heading === "What we are doing about it")).toMatchObject({ lines: [`Still to do: ${lowerFirst(check.title)}.`] });
    const fixed = await doneAt(fix.id, "done");
    const move = (await orm.em.fork().findOneOrFail(EventSchema, { caseId: c.id, type: "reservation.relocated" })).payload.at;
    expect(berlin(fixed)).not.toBe(berlin(move));
    expect(docs.case_file).toMatchObject({ status: "filed", line: filedAt(fixed) });
    expect((await s.documents.get(docs.case_file!.id)).body.dateLine).toContain(berlin(fixed));
    // The check done afterwards moves nothing.
    await s.tickets.changeStatus(check.id, { to: "done" }, tom);
    await s.idle();
    expect((await latest(s, c.id)).case_file).toMatchObject({ status: "filed", line: filedAt(fixed) });
    expect((await latest(s, c.id)).incident_report?.status).toBe("draft");
  });

  it("2. the repair cancelled, a new repair opened by hand, then the guest moved: both wait", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    await s.tickets.changeStatus(fix.id, { to: "cancelled" }, lena);
    await s.tickets.create(
      { caseId: c.id, title: "Replace the boiler", description: "x", team: "maintenance", scope: { kind: "reservation", reservationId: "r1", unitId: "u1" }, priority: "p2", slaMinutes: 240, playbookStep: null, guestFacing: true },
      lena,
    );
    await s.idle();
    await s.relocation.relocate(c.id, { unitId: "u2" }, lena);
    await s.idle();
    const docs = await latest(s, c.id);
    expect(docs.case_file).toMatchObject({ status: "planned", line: "Fixie files it when the work is done." });
    expect(docs.incident_report).toMatchObject({ status: "planned", line: "Fixie writes it when the work is done." });
  });

  it("3. moved, then every open team job cancelled: no report, the file filed at the last cancel", async () => {
    const s = wired();
    const { c, fix, check } = await moved(s);
    expect((await latest(s, c.id)).case_file?.status).toBe("planned");
    await earlier(c.id);
    await s.tickets.changeStatus(fix.id, { to: "cancelled" }, lena);
    await settle(20);
    await s.tickets.changeStatus(check.id, { to: "cancelled" }, lena);
    await s.idle();
    const docs = await latest(s, c.id);
    expect(docs.incident_report).toMatchObject({ status: "dismissed", line: "The case closed without the work being done.", decidedBy: { type: "agent", agentId: "fixie" } });
    const last = await doneAt(check.id, "cancelled");
    expect(berlin(last)).not.toBe(berlin(await closeAt(c.id)));
    expect(docs.case_file).toMatchObject({ status: "filed", line: filedAt(last) });
  });

  it("4. the main demo path: the repair done, the guest confirms with the pre-arrival check open: draft and filed at the closing", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    await s.workflow.dispatch(c.id, dispatcher);
    await s.tickets.assign(fix.id, { assignee: "Tom Becker" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, agent);
    await s.idle();
    expect((await s.tickets.list({ caseId: c.id })).some((t) => t.id !== fix.id && t.team !== "guest_comms" && t.status === "todo")).toBe(true);
    const docs = await latest(s, c.id);
    expect(docs.incident_report).toMatchObject({ status: "draft", line: "Ready for Helga Test. Send it when you want." });
    const report = (await s.documents.get(docs.incident_report!.id)).body;
    expect(report.sections.find((x) => x.heading === "What we are doing about it")).toMatchObject({ lines: expect.arrayContaining([expect.stringMatching(/^Still to do: /)]) });
    expect(docs.case_file).toMatchObject({ status: "filed", line: filedAt(await closeAt(c.id)) });
  });

  it("5. the seeded-demo shape: the guest let in, 'Inspect lock' still open at the close: draft and filed at the closing", async () => {
    const s = wired();
    const { c, tickets } = await guestCase(s, "locked_out", "I'm locked out, the door code doesn't work");
    const letIn = tickets.find((t) => t.playbookStep === "let_guest_in")!;
    const inspect = tickets.find((t) => t.playbookStep === "inspect_lock")!;
    expect(inspect.title).toMatch(/^Inspect lock/);
    await s.tickets.changeStatus(letIn.id, { to: "done" }, tom);
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, agent);
    await s.idle();
    const docs = await latest(s, c.id);
    expect(docs.incident_report?.status).toBe("draft");
    expect(docs.case_file).toMatchObject({ status: "filed", line: filedAt(await closeAt(c.id)) });
    expect((await s.tickets.list({ caseId: c.id })).find((t) => t.id === inspect.id)?.status).toBe("todo");
  });

  it("7. deliberate change: the guest confirms while the technician's ticket is open and untouched: both wait; then done: draft, filed at the done", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, agent);
    await s.idle();
    let docs = await latest(s, c.id);
    expect(docs.incident_report).toMatchObject({ status: "planned", line: "Fixie writes it when the work is done." });
    expect(docs.case_file).toMatchObject({ status: "planned", line: "Fixie files it when the work is done." });
    await earlier(c.id);
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await s.idle();
    docs = await latest(s, c.id);
    expect(docs.incident_report?.status).toBe("draft");
    expect(docs.case_file).toMatchObject({ status: "filed", line: filedAt(await doneAt(fix.id, "done")) });
  });

  it("a case that closes with its work done in one go: papers as before, filed at the closing", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, agent);
    await s.idle();
    const docs = await latest(s, c.id);
    const close = (await orm.em.fork().findOneOrFail(EventSchema, { caseId: c.id, type: "case.status_changed" }, { orderBy: { at: "desc" } })).payload.at;
    expect(docs.incident_report).toMatchObject({ status: "draft", line: "Ready for Helga Test. Send it when you want." });
    expect(docs.case_file).toMatchObject({ status: "filed", line: `Filed at ${berlin(close)}. Nothing in it can be changed.` });
    // Still open, nothing closed: the lines a case that is simply open had.
    const open = await guestCase(s, "no_hot_water", "No hot water at all");
    const docs2 = await latest(s, open.c.id);
    expect(docs2.incident_report).toMatchObject({ status: "planned", line: "Fixie writes it when the case closes." });
    expect(docs2.case_file).toMatchObject({ status: "planned", line: "The full record with photos, as proof." });
  });

  it("the two waiting lines end with the ending the console reads (WHEN_WORK_DONE)", async () => {
    const s = wired();
    const { c } = await moved(s);
    const docs = await latest(s, c.id);
    expect(docs.incident_report!.line.endsWith(WHEN_WORK_DONE)).toBe(true);
    expect(docs.case_file!.line.endsWith(WHEN_WORK_DONE)).toBe(true);
  });

  it("done, reopened, then the guest moved: the file is filed at the real done, not at the move", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom); // 08:00
    await s.tickets.changeStatus(fix.id, { to: "todo" }, lena); // 09:00: still broken
    await s.idle();
    await s.relocation.relocate(c.id, { unitId: "u2" }, lena); // 10:00
    await s.idle();
    let docs = await latest(s, c.id);
    expect(docs.incident_report?.status).toBe("planned");
    expect(docs.case_file?.status).toBe("planned");
    await earlier(c.id);
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom); // 12:00
    await s.idle();
    docs = await latest(s, c.id);
    expect(docs.incident_report?.status).toBe("draft");
    const fixed = await doneAt(fix.id, "done");
    expect(berlin(fixed)).not.toBe(berlin(await closeAt(c.id)));
    expect(docs.case_file).toMatchObject({ status: "filed", line: filedAt(fixed) });
    expect((await s.documents.get(docs.case_file!.id)).body.dateLine).toContain(berlin(fixed));
  });

  it("done, reopened, cancelled, then the close, then another job done: filed at that done", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    await s.workflow.dispatch(c.id, dispatcher);
    const check = (await s.tickets.list({ caseId: c.id })).find((t) => t.id !== fix.id && t.team !== "guest_comms" && t.status === "todo")!;
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await s.tickets.changeStatus(fix.id, { to: "todo" }, lena);
    await s.tickets.changeStatus(fix.id, { to: "cancelled" }, lena);
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: false }, lena);
    await s.idle();
    let docs = await latest(s, c.id);
    expect(docs.incident_report).toMatchObject({ status: "planned", line: "Fixie writes it when the work is done." });
    expect(docs.case_file?.status).toBe("planned");
    await earlier(c.id);
    await s.tickets.changeStatus(check.id, { to: "done" }, tom);
    await s.idle();
    docs = await latest(s, c.id);
    expect(docs.incident_report?.status).toBe("draft");
    const done = await doneAt(check.id, "done");
    expect(berlin(done)).not.toBe(berlin(await closeAt(c.id)));
    expect(docs.case_file).toMatchObject({ status: "filed", line: filedAt(done) });
  });

  it("wifi_down closed by the guest's confirmation while the router job is open: both wait; the router done: draft, filed then", async () => {
    const s = wired();
    const { c, tickets } = await guestCase(s, "wifi_down", "The wifi is down and I have a call");
    const comms = tickets.find((t) => t.team === "guest_comms" && t.guestFacing)!;
    const router = await s.tickets.create(
      { caseId: c.id, title: "Check router at U1", description: "x", team: "maintenance", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: 24 * 60, playbookStep: "replace_router", guestFacing: false },
      lena,
    );
    await s.tickets.changeStatus(comms.id, { to: "done" }, lena);
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, agent);
    await s.idle();
    let docs = await latest(s, c.id);
    expect(docs.incident_report).toMatchObject({ status: "planned", line: "Fixie writes it when the work is done." });
    expect(docs.case_file).toMatchObject({ status: "planned", line: "Fixie files it when the work is done." });
    await earlier(c.id);
    await s.tickets.changeStatus(router.id, { to: "done" }, tom);
    await s.idle();
    docs = await latest(s, c.id);
    expect(docs.incident_report?.status).toBe("draft");
    expect(docs.case_file).toMatchObject({ status: "filed", line: filedAt(await doneAt(router.id, "done")) });
  });

  it("6. a filed case file is never rewritten by a later event", async () => {
    const s = wired();
    const { c, fix } = await guestCase(s);
    await s.tickets.changeStatus(fix.id, { to: "done" }, tom);
    await s.workflow.resolve({ caseId: c.id, guestConfirmed: true }, agent);
    await s.idle();
    const filed = await s.documents.get((await latest(s, c.id)).case_file!.id);
    expect(filed.status).toBe("filed");
    // New work on the closed case, then done: the file stays exactly as it was filed.
    const extra = await s.tickets.create(
      { caseId: c.id, title: "Replace the shower head", description: "x", team: "maintenance", scope: { kind: "unit", unitId: "u1" }, priority: "p3", slaMinutes: 480, playbookStep: null, guestFacing: false },
      lena,
    );
    await s.idle();
    await s.tickets.changeStatus(extra.id, { to: "done" }, tom);
    await s.idle();
    expect(await all(c.id)).toEqual(expect.arrayContaining([{ kind: "case_file", serial: 1, status: "filed" }]));
    expect((await all(c.id)).filter((d) => d.kind === "case_file")).toHaveLength(1);
    const after = await s.documents.get(filed.id);
    expect(after).toMatchObject({ status: "filed", line: filed.line, body: filed.body, updatedAt: filed.updatedAt });
  });
});
