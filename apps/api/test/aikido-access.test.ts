/**
 * A partner's person reads only their manager's: the copilot's job list, Ask Fixie's knowledge, mail and
 * playbook numbers, a suggestion's finding. A staff id wins over an owner id in the same request.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { ROUTE_ARGS_METADATA } from "@nestjs/common/constants.js";
import type { ExecutionContext } from "@nestjs/common";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { BuildingSchema, EmailSchema, KnowledgeEntrySchema, KnowledgeRevisionSchema, ReservationSchema, UnitSchema } from "../src/entities/index.js";
import { AccessService } from "../src/http/access.js";
import { CurrentActor } from "../src/http/actor.js";
import { PlaybooksService } from "../src/learning/playbooks.service.js";
import { KnowledgeService } from "../src/read/knowledge.service.js";
import { createTeam, createTestOrm, legacyBuilding, legacyReservation, legacyUnit, resetDb, services } from "./db.js";

const agent: Actor = { type: "agent", agentId: "concierge" };
const DAY = 86_400_000;
const katrin = { channel: "console" as const, staffId: "katrin", name: "Katrin Huber", managers: ["m_partner"], manager: "m_partner" };
const lena = { channel: "console" as const, staffId: "lena", name: "Lena Meyer" };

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
  em.create(BuildingSchema, legacyBuilding({ id: "b2", name: "Partner 1", city: "Berlin", address: "Partnerweg 1, Berlin", country: "DE" }));
  const u1 = await em.findOneOrFail(UnitSchema, "u1");
  em.create(UnitSchema, legacyUnit({ ...u1, id: "u3", code: "PAR-TNR-301", name: "PAR-TNR-301", building: "b2", manager: "m_partner", owner: "o1" }) as never);
  em.create(ReservationSchema, legacyReservation({ id: "r3", code: "R-3", unit: "u3", guest: { name: "Pia Partner", email: "pia@example.com", language: "en" }, checkIn: new Date(Date.now() - DAY), checkOut: new Date(Date.now() + 2 * DAY), guests: 1, channel: "direct", status: "in_house", purpose: "leisure" }));
  await createTeam(em, { id: "t_partner", kind: "property_management", name: "Partner Maintenance", city: "Berlin", manager: "m_partner", people: [{ id: "katrin", name: "Katrin Huber" }], leadId: "katrin", onDutyId: null, about: null });
  await em.flush();
});

async function guestCase(s: ReturnType<typeof services>, reservationId: string, text: string) {
  const conv = await s.conversations.findOrStart({ reservationId, channel: "app_chat" });
  await s.conversations.post(conv.id, { role: "guest", text, audience: "everyone" }, { type: "guest" });
  const c = await s.cases.open({ conversationId: conv.id, playbookId: "no_hot_water", summary: text }, agent);
  const { tickets } = await s.workflow.escalate({ caseId: c.id, selfServeFailed: true, selfServeRounds: 1, guestRequestedHuman: false }, agent);
  return { conv, c, tickets };
}

function wired(s: ReturnType<typeof services>) {
  const access = new AccessService(orm.em);
  const knowledge = new KnowledgeService(orm.em);
  const agents = new AgentsService(s.cases, s.tickets, s.workflow, undefined, undefined, undefined, undefined, access, undefined, undefined, undefined, knowledge);
  return { access, knowledge, agents };
}

it("the copilot's job list without a filter holds only the bound room's manager's jobs", async () => {
  const s = services(orm);
  const arbio = await guestCase(s, "r1", "No hot water");
  const partner = await guestCase(s, "r3", "No hot water either");
  const { agents } = wired(s);
  const forPartner = await agents.deps.staff!.listTickets({}, { conversationId: partner.conv.id });
  expect(forPartner.map((t) => t.id).sort()).toEqual(partner.tickets.map((t) => t.id).sort());
  const forArbio = await agents.deps.staff!.listTickets({}, { conversationId: arbio.conv.id });
  expect(forArbio.map((t) => t.id).sort()).toEqual(arbio.tickets.map((t) => t.id).sort());
});

it("Ask Fixie's knowledge and mail stay with a partner's managers; the platform reads everything", async () => {
  const s = services(orm);
  const em = orm.em.fork();
  const entry = (id: string, unitId: string, title: string) => {
    em.create(KnowledgeEntrySchema, { id, status: "published", aiEligible: true, links: [], placeIds: [unitId], latestRevision: 1 });
    em.create(KnowledgeRevisionSchema, { id: `${id}-1`, entry: id, revision: 1, title, summary: null, tags: [], bodyMarkdown: `${title}: the boiler needs a kick`, createdAt: new Date(), createdBy: null });
  };
  entry("kne-000000000001", "u1", "Arbio boiler");
  entry("kne-000000000003", "u3", "Partner boiler");
  em.create(EmailSchema, { id: "eml-000000000001", receivedAt: new Date(), fromName: "Hausverwaltung", fromEmail: "hv@example.com", to: [], cc: [], subject: "Boiler service", body: "The boiler is serviced on Monday", attachments: [], read: false, mailbox: "ops" } as never);
  await em.flush();
  const { agents } = wired(s);
  const ops = agents.deps.ops!;
  expect((await ops.knowledge!({ question: "boiler" }, katrin)).map((h) => h.title)).toEqual(["Partner boiler"]);
  expect((await ops.knowledge!({ question: "boiler", apartment: "u1" }, katrin)).map((h) => h.title)).toEqual([]);
  expect((await ops.knowledge!({ question: "boiler" }, lena)).map((h) => h.title).sort()).toEqual(["Arbio boiler", "Partner boiler"]);
  expect(await ops.mail!({ question: "boiler" }, katrin)).toEqual([]);
  expect((await ops.mail!({ question: "boiler" }, lena)).map((m) => m.subject)).toEqual(["Boiler service"]);
});

it("Ask Fixie's playbook numbers count only a partner's own cases", async () => {
  const s = services(orm);
  await guestCase(s, "r1", "No hot water");
  const partner = await guestCase(s, "r3", "No hot water either");
  const { agents } = wired(s);
  const playbooks = new PlaybooksService(orm.em, s.bus, undefined, agents);
  await playbooks.onApplicationBootstrap();
  const forKatrin = await agents.deps.ops!.playbookStats!("no_hot_water", katrin);
  expect(forKatrin).toMatchObject({ casesLast30Days: 1 });
  expect((forKatrin as { sources: { key: string }[] }).sources.map((x) => x.key)).toEqual([partner.c.key]);
  expect(await agents.deps.ops!.playbookStats!("no_hot_water", lena)).toMatchObject({ casesLast30Days: 2 });
});

it("a suggestion a partner reads keeps only their cases and no finding written from others'", async () => {
  const s = services(orm);
  const arbio = await guestCase(s, "r1", "No hot water");
  const partner = await guestCase(s, "r3", "No hot water either");
  const access = new AccessService(orm.em);
  const proposal = { id: "pps-000000000001", caseIds: [arbio.c.id, partner.c.id], headline: "2 guests had the same problem this month", finding: "In 2 of 2 cases the boiler showed F28." };
  const [kept] = await access.keep(["m_partner"], "proposal", [proposal]);
  expect(kept).toMatchObject({ caseIds: [partner.c.id], headline: "1 of your guests had the same problem this month", finding: "Seen in one of your cases." });
  expect(await access.keep(null, "proposal", [proposal])).toEqual([proposal]);
});

it("a staff id wins over an owner id in the same request, as the guard reads it", () => {
  class Probe {
    handle(_actor: Actor) {}
  }
  CurrentActor()(Probe.prototype, "handle", 0);
  const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, Probe, "handle") as Record<string, { factory: (data: unknown, ctx: ExecutionContext) => Actor }>;
  const factory = Object.values(args)[0]!.factory;
  const ctx = (headers: Record<string, string>) =>
    ({ switchToHttp: () => ({ getRequest: () => ({ method: "GET", query: {}, header: (name: string) => headers[name] }) }) }) as unknown as ExecutionContext;
  expect(factory(undefined, ctx({ "x-staff-id": "kowalczyk", "x-owner-id": "o1" }))).toMatchObject({ type: "staff", staffId: "kowalczyk" });
  expect(factory(undefined, ctx({ "x-owner-id": "o1" }))).toMatchObject({ type: "owner", ownerId: "o1" });
});
