/**
 * The resources the console and the owner portal read and write: people, a
 * person's day and the caller; decisions; documents as verbs; the playbooks' reads and drafts.
 */
import { MikroOrmModule } from "@mikro-orm/nestjs";
import type { MikroORM } from "@mikro-orm/postgresql";
import { Module, type INestApplication } from "@nestjs/common";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import { ORGANISATION_ID } from "@stayfix/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HTTP_GLOBALS } from "../src/app.module.js";
import { DecisionsModule } from "../src/decisions/decisions.module.js";
import { DocumentsModule } from "../src/documents/documents.module.js";
import { LearningModule } from "../src/learning/learning.module.js";
import { DomainModule } from "../src/domain/domain.module.js";
import { BuildingSchema, CaseSchema, CitySchema, DecisionSchema, ManagerSchema, OwnerSchema, PropertySchema, ReservationSchema, PersonSchema, TicketSchema, UnitSchema } from "../src/entities/index.js";
import { setSecret } from "../src/domain/access-codes.js";
import { AccessModule } from "../src/http/access.js";
import { PeopleController } from "../src/http/people.controller.js";
import config from "../src/mikro-orm.config.js";
import { hoursLine } from "../src/read/people.service.js";
import { mergePatch } from "@stayfix/playbook";
import { ReadModule } from "../src/read/read.module.js";
import { seedBase } from "../src/seed/base.js";
import { DEMO } from "../src/seed/demo.js";
import { seedDemoWithCases } from "./demo-cases.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTeam, createTestOrm, services, testUnit } from "./db.js";

const LENA = { "x-staff-id": "80204b2637f39f058f9823c3", "x-staff-name": "Lena Hartmann" };
/** Leads Property Management Berlin, Sophie's team. */
const JONAS = { "x-staff-id": "8f743b3dd2a2a18bd68c8663", "x-staff-name": "Jonas Albrecht" };
/** Leads Guest Experience: decides money. */
const PRIYA = { "x-staff-id": "326e4d325e96b1ed479694dd", "x-staff-name": "Priya Menon" };
const KATRIN = { "x-staff-id": "katrin", "x-staff-name": "Katrin Huber" };
const SOPHIE_ID = "ee1603d1d91df0af67ac0065";
const SOPHIE = { "x-staff-id": SOPHIE_ID, "x-staff-name": "Sophie Wendt" };
const OWNER = { "x-owner-id": "7744564f62565b04b93a2314", "x-owner-name": "Lindenhof Grundbesitz GmbH" };
const ISAR = "m_isar";
const KATRIN_ID = "katrin";

/**
 * Isar Homes, a partner manager on the platform: a Munich building with four apartments, Katrin leading
 * its maintenance and deciding its money, its own cleaners.
 */
async function seedIsarHomes(orm: MikroORM) {
  const em = orm.em.fork();
  em.create(ManagerSchema, { id: ISAR, name: "Isar Homes", kind: "third_party" });
  em.create(OwnerSchema, { id: "o_isar", name: "Isar Eigentum GmbH", email: "eigentum@example.com", language: "de", approvalLimitEur: 300 });
  const address = { country: "DE", city: "Munich", street: "Schellingstraße", houseNumber: "12", zipCode: "80799", fullAddress: "Schellingstraße 12, 80799 Munich" };
  em.create(CitySchema, { id: "cty-muc000000001", pmsId: "9001", idReference: "MUC", parent: null, nearby: [], operationalInfo: null, name: "Munich", country: "DE", tz: "Europe/Berlin", lat: 48.15, lng: 11.57, zoom: 12 });
  em.create(PropertySchema, { id: "prp-muc000000001", pmsId: "9001.9101", idReference: "PRP-MUC", parent: "9001", nearby: [], operationalInfo: null, city: "cty-muc000000001", sku: "MUC_SCH", profile: { name: "Schelling", headline: null, description: null, address, smartLockCompatible: false, fees: [] }, accessInfo: { checkInSteps: [] }, houseRules: null, pointOfContacts: [], customFieldValues: {} });
  em.create(BuildingSchema, { id: "bld-muc000000001", pmsId: "9001.9101.9201", idReference: "BLD-MUC", parent: "9001.9101", nearby: [], operationalInfo: null, property: "prp-muc000000001", name: "Schelling", city: "Munich", address: address.fullAddress, country: "DE", gasEmergencyLine: null, lat: 48.15, lng: 11.57, cityRef: "cty-muc000000001", entrance: null, district: null, management: null, profile: { wifiDetails: null, address: null, smartLockCompatible: false, photos: [] }, accessInfo: { checkInSteps: [] }, otherDetails: null });
  for (const i of [1, 2, 3, 4]) {
    const id = `unt-muc00000000${i}`;
    const code = `MUC-SCH-10${i}`;
    em.create(UnitSchema, testUnit(id, 90 + i, { pmsId: `9001.9101.9201.${i}`, idReference: code, parent: "9001.9101.9201", sku: `MUC_SCH_10${i}`, name: `Schelling 10${i}`, building: "bld-muc000000001", owner: "o_isar", manager: ISAR, city: "Munich" }));
    const from = new Date(Date.now() - 400 * 86_400_000);
    await setSecret(em, { unitId: id, which: "door", secret: "482913", by: "seed", from });
    await setSecret(em, { unitId: id, which: "wifi", secret: "isar-wifi", by: "seed", from });
  }
  await em.flush();
  await createTeam(em, { manager: ISAR, id: "t_isar_pm", kind: "property_management", name: "Isar Maintenance", city: "Munich", leadId: KATRIN_ID, people: [{ id: KATRIN_ID, name: "Katrin Huber" }, { id: "isar_tech", name: "Max Brenner" }] });
  await createTeam(em, { manager: ISAR, id: "t_isar_gx", kind: "guest_experience", name: "Isar Guest Experience", city: "Munich", leadId: KATRIN_ID, people: [{ id: KATRIN_ID, name: "Katrin Huber" }] });
  await createTeam(em, { manager: ISAR, id: "t_isar_clean", kind: "cleaning", name: "Isar Cleaning", city: "Munich", people: [{ id: "isar_cleaner", name: "Rosa Lehner", type: "Cleaner" }] });
  await em.flush();
}


let orm: MikroORM;
let app: INestApplication;
let base: string;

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

beforeAll(async () => {
  orm = await createTestOrm();
  await seedBase(orm);
  const s = services(orm);
  const done = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  await seedDemoWithCases({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle: done });
  await seedIsarHomes(orm);
  // A repair waiting for its owner's OK: Anna's boiler job (S01), estimated above the owner's limit.
  const anna = await orm.em.fork().findOneOrFail(TicketSchema, { scope: { reservationId: DEMO.anna.reservationId }, team: "property_management" } as never);
  const sophie = { type: "staff", staffId: SOPHIE_ID, name: "Sophie Wendt" } as const;
  await s.tickets.changeStatus(anna.id, { to: "acknowledged" }, sophie);
  await s.owners.estimate(anna.id, { amountEur: 5_000, note: "New boiler" }, sophie);
  class TestApp {}
  Module({
    imports: [MikroOrmModule.forRoot({ ...config, clientUrl: orm.config.get("clientUrl") }), EventEmitterModule.forRoot({ wildcard: true, delimiter: "." }), DomainModule, AccessModule, ReadModule, DocumentsModule, DecisionsModule, LearningModule],
    controllers: [PeopleController],
    providers: [...HTTP_GLOBALS],
  })(TestApp);
  const moduleRef = await Test.createTestingModule({ imports: [TestApp] }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  await app.listen(0, "127.0.0.1");
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
});
afterAll(async () => {
  await app?.close();
  await orm?.close();
});

describe("people", () => {
  it("a colleague: their teams, their hours as a line, on duty, for any colleague; whether their day is the viewer's to read", async () => {
    const sophie = await get(`/people/${SOPHIE_ID}`, JONAS);
    expect(sophie.status).toBe(200);
    expect(sophie.body).toMatchObject({ id: SOPHIE_ID, name: "Sophie Wendt" });
    expect(sophie.body.teams.some((t: { kind: string }) => t.kind === "property_management")).toBe(true);
    expect(sophie.body.mayReadDay).toBe(true);
    expect((await get(`/people/${SOPHIE_ID}`, SOPHIE)).body.mayReadDay).toBe(true);
    // The Teams page links every colleague: the profile is anyone's of the platform, the day not (it names guests).
    const byLena = await get(`/people/${SOPHIE_ID}`, LENA);
    expect(byLena.status).toBe(200);
    expect(byLena.body).toMatchObject({ id: SOPHIE_ID, mayReadDay: false });
    // A partner's person reads only their managers' people.
    expect((await get(`/people/${SOPHIE_ID}`, KATRIN)).status).toBe(404);
    expect((await get("/people/katrin", KATRIN)).status).toBe(200);
    expect((await get("/people/nobody", JONAS)).status).toBe(404);
    // An owner, a guest, nobody signed in: never a colleague's page; a team route, 401 for them.
    expect((await get(`/people/${SOPHIE_ID}`, OWNER)).status).toBe(401);
    expect((await get(`/people/${SOPHIE_ID}`, {})).status).toBe(401);
  });

  it("their day: the jobs with a time on it, the hours between free; only the person, their team and the manager's leads", async () => {
    // A job of Sophie's with a time today, in his zone.
    const em = orm.em.fork();
    const t = (await em.find(TicketSchema, { team: "property_management", status: { $nin: ["done", "cancelled"] } }, { limit: 1 }))[0]!;
    const zone = "Europe/Berlin";
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    t.assignee = em.getReference(PersonSchema, SOPHIE_ID);
    t.status = "acknowledged";
    t.eta = new Date(`${today}T10:00:00+01:00`);
    await em.flush();

    const day = await get(`/people/${SOPHIE_ID}/day?date=${today}`, SOPHIE);
    expect(day.status).toBe(200);
    const visit = day.body.blocks.find((b: { kind: string; title: string }) => b.kind === "visit" && b.title.includes(t.title));
    expect(visit).toMatchObject({ status: "booked", start: t.eta.toISOString() });
    expect(day.body.blocks.some((b: { kind: string }) => b.kind === "free")).toBe(true);
    expect(day.body.line).toMatch(/visits? booked\.$/);
    expect((await get(`/people/${SOPHIE_ID}/day?date=${today}`, JONAS)).status).toBe(200);
    expect((await get(`/people/${SOPHIE_ID}/day?date=${today}`, LENA)).status).toBe(404);
    expect((await get(`/people/${SOPHIE_ID}/day?date=${today}`, KATRIN)).status).toBe(404);
    expect((await get(`/people/${SOPHIE_ID}/day?date=tomorrow`, SOPHIE)).status).toBe(400);
    // The day names guests: an owner, a guest or nobody signed in reads it as missing.
    const owner = await get(`/people/${SOPHIE_ID}/day?date=${today}`, OWNER);
    expect(owner.status).toBe(401);
    expect(JSON.stringify(owner.body)).not.toContain(t.title);
    expect((await get(`/people/${SOPHIE_ID}/day?date=${today}`, {})).status).toBe(401);
  });

  it("the caller: their teams, whom they decide money for, the partner managers they work for", async () => {
    const priya = await get("/me", PRIYA);
    expect(priya.body).toMatchObject({ id: PRIYA["x-staff-id"], managers: null });
    expect(priya.body.decidesMoneyFor).toContain(ORGANISATION_ID);
    // A lead of Property Management leads a team, and decides no money.
    expect((await get("/me", JONAS)).body.decidesMoneyFor).toEqual([]);
    const katrin = await get("/me", KATRIN);
    expect(katrin.body.managers).toEqual([ISAR]);
    expect(katrin.body.decidesMoneyFor).toEqual([ISAR]);
    expect((await get("/me", {})).status).toBe(401);
  });

  it("hours as one line", () => {
    expect(hoursLine([{ days: [1, 2, 3, 4, 5, 6], from: "08:00", to: "18:00", timeZone: "Europe/Vienna", kind: "shift" }])).toBe("Works Mon–Sat, 08:00–18:00");
    expect(hoursLine([{ days: [0, 1, 2, 3, 4, 5, 6], from: "00:00", to: "24:00", timeZone: "Europe/Berlin", kind: "shift" }])).toBe("Works Mon–Sun, 00:00–24:00");
    expect(hoursLine([{ days: [1, 2, 3, 4, 5], from: "09:00", to: "17:00", timeZone: "Europe/Berlin", kind: "shift" }, { days: [6], from: "18:00", to: "08:00", timeZone: "Europe/Berlin", kind: "on_call" }])).toBe("Works Mon–Fri, 09:00–17:00; on call Sat, 18:00–08:00");
    expect(hoursLine([])).toBeNull();
    expect(hoursLine(null)).toBeNull();
  });
});

describe("decisions", () => {
  it("an owner reads their own decisions without guests' names, and only they decide one", async () => {
    const em = orm.em.fork();
    const open = await em.findOne(DecisionSchema, { decider: "owner", status: "open" });
    expect(open, "a repair waits for its owner").toBeTruthy();
    const owner = { "x-owner-id": open!.deciderId!, "x-owner-name": "The owner" };
    const list = await get("/decisions", owner);
    expect(list.status).toBe(200);
    expect(list.body.map((d: { id: string }) => d.id)).toContain(open!.id);
    // No guest's name in what the owner reads (the case's guest, if any).
    const c = open!.case ? await em.findOne(CaseSchema, open!.case.id, { populate: ["reservation"] }) : null;
    const guest = c?.reservation ? (await em.findOneOrFail(ReservationSchema, c.reservation.id)).guest.fullName : null;
    expect(guest).toBeTruthy();
    for (const part of guest!.split(" ")) expect(JSON.stringify(list.body)).not.toContain(part);
    // Another owner, or a colleague: not there.
    expect((await call("POST", `/decisions/${open!.id}/decide`, { "x-owner-id": "o_nobody", "x-owner-name": "Nobody" }, { outcome: "approve" })).status).toBe(404);
    expect((await call("POST", `/decisions/${open!.id}/decide`, JONAS, { outcome: "approve" })).status).toBe(404);
    const yes = await call("POST", `/decisions/${open!.id}/decide`, owner, { outcome: "approve", note: "Go ahead" });
    expect(yes.status).toBe(200);
    expect(yes.body.decision).toMatchObject({ id: open!.id, status: "decided", outcome: "approved" });
    expect((await call("POST", `/decisions/${open!.id}/decide`, owner, { outcome: "approve" })).status).toBe(409);
  });

  it("a colleague's list: mine is what they may answer, all within what they may see", async () => {
    expect((await get("/decisions?scope=all", JONAS)).status).toBe(200);
    const katrin = await get("/decisions?scope=all", KATRIN);
    expect(katrin.status).toBe(200);
    expect(katrin.body.every((d: { place: string | null }) => !d.place || d.place.startsWith("MUC"))).toBe(true);
    expect((await get("/decisions?scope=maybe", JONAS)).status).toBe(400);
  });
});

describe("playbooks", () => {
  it("a merge patch never reaches the object's prototype", () => {
    const out = mergePatch({ title: "Wi-Fi" }, JSON.parse('{"__proto__": {"polluted": true}, "constructor": {"x": 1}, "prototype": 1, "staffTips": ["a"]}')) as Record<string, unknown>;
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(Object.keys(out).sort()).toEqual(["staffTips", "title"]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("the catalogue by group, a playbook with its flow's counts, a catalogue-only workflow, its suggestions", async () => {
    const cat = await get("/playbooks", LENA);
    expect(cat.status).toBe(200);
    expect(cat.body.rows.length).toBeGreaterThanOrEqual(18);
    expect(cat.body.rows.find((r: { names: { id: string }[] }) => r.names.some((n) => n.id === "getting_in"))).toMatchObject({ isNew: true });
    const hw = await get("/playbooks/no_hot_water", LENA);
    expect(hw.body.flowStats).toMatchObject({ total: expect.any(Number) });
    const gi = await get("/playbooks/getting_in", LENA);
    expect(gi.status).toBe(200);
    expect(gi.body).toMatchObject({ summary: { id: "getting_in", cases: 0 }, history: [] });
    expect(gi.body.flowStats).toBeUndefined();
    expect((await get("/playbooks/refund_request/suggestions", LENA)).body.some((p: { playbookTitle: string }) => p.playbookTitle === "Refund request")).toBe(true);
    expect((await get("/playbooks/nope/suggestions", LENA)).status).toBe(404);
  });

  it("a person's draft: Arbio's leads only, one open per playbook, checked as written, published or discarded", async () => {
    expect((await call("POST", "/playbooks/wifi_down/drafts", LENA, {})).status).toBe(403);
    const opened = await call("POST", "/playbooks/wifi_down/drafts", JONAS, {});
    expect(opened.status).toBe(200);
    expect(opened.body).toMatchObject({ kind: "edit", playbookId: "wifi_down", status: "pending", writtenWith: null });
    // The one open draft comes back.
    expect((await call("POST", "/playbooks/wifi_down/drafts", JONAS, {})).body.id).toBe(opened.body.id);
    // A team's name in the guest's words: refused, nothing stored.
    const bad = await call("PATCH", `/playbooks/drafts/${opened.body.id}`, JONAS, { patch: { guestComms: { escalated: "I've asked Maintenance Berlin to come." } } });
    expect(bad.status).toBe(422);
    expect(bad.body.error.issues.join(" ")).toMatch(/roles, never team names/);
    const tip = "Ask for a photo of the router lights first.";
    const ok = await call("PATCH", `/playbooks/drafts/${opened.body.id}`, JONAS, { patch: { staffTips: [tip] }, why: "Ask for a photo first" });
    expect(ok.status).toBe(200);
    expect(ok.body.draft.draft.staffTips).toEqual([tip]);
    expect(ok.body.draft.changes.length).toBeGreaterThan(0);
    // Another person's way in: the id stays.
    expect((await call("PATCH", `/playbooks/drafts/${opened.body.id}`, JONAS, { patch: { id: "other" } })).status).toBe(422);
    expect((await call("POST", `/playbooks/drafts/${opened.body.id}/publish`, LENA)).status).toBe(403);
    const published = await call("POST", `/playbooks/drafts/${opened.body.id}/publish`, JONAS);
    expect(published.status).toBe(200);
    expect((await get("/playbooks/wifi_down", LENA)).body.playbook.staffTips).toEqual([tip]);
    // A new draft can be opened and thrown away.
    const again = await call("POST", "/playbooks/wifi_down/drafts", JONAS, {});
    expect(again.body.id).not.toBe(opened.body.id);
    // A draft is not a suggestion: the suggestions' route does not see it, so nobody
    // dismisses another's draft there, brings a discarded one back beside the open one, or swaps it at publish.
    expect((await call("POST", `/playbooks/proposals/${again.body.id}/decide`, LENA, { decision: "dismiss" })).status).toBe(404);
    expect((await call("POST", `/playbooks/proposals/${again.body.id}/decide`, JONAS, { decision: "publish", draft: { id: "wifi_down" } })).status).toBe(404);
    expect((await call("DELETE", `/playbooks/drafts/${again.body.id}`, JONAS)).body.status).toBe("dismissed");
    expect((await call("POST", `/playbooks/proposals/${again.body.id}/decide`, JONAS, { decision: "bring_back" })).status).toBe(404);
    const third = await call("POST", "/playbooks/wifi_down/drafts", JONAS, {});
    expect(third.body.id).not.toBe(again.body.id);
    expect((await call("POST", `/playbooks/proposals/${opened.body.id}/decide`, JONAS, { decision: "bring_back" })).status).toBe(404);
    await call("DELETE", `/playbooks/drafts/${third.body.id}`, JONAS);
    // A catalogue-only workflow has no draft (the engine does not run it).
    expect((await call("POST", "/playbooks/getting_in/drafts", JONAS, {})).status).toBe(404);
  });
});
