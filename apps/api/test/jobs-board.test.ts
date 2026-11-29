/**
 * The Board page. `GET /jobs` reads every open job with what its card says (late, the
 * guest waiting, why it is on hold, "Take it"), the buildings for the map, and the technicians the
 * viewer may see: only those who share their location (their own choice, off until they turn it on),
 * on shift or with a job, to their team and its leads, and to whoever sees a job they work, within the
 * viewer's manager.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { ORGANISATION_ID, type Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { StaffLocationService } from "../src/domain/staff-location.service.js";
import { BuildingSchema, ManagerSchema, PersonSchema, StaffLocationSchema, TeamMemberSchema, TicketSchema, UnitSchema } from "../src/entities/index.js";
import { inJobScope, JobViewService, metres, seesTechnician } from "../src/read/job-view.js";
import { seedBase } from "../src/seed/base.js";
import { CAST } from "../src/seed/cast.js";
import { seedDemoWithCases } from "./demo-cases.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTeam, createTestOrm, legacyBuilding, services, testUnit } from "./db.js";

let orm: MikroORM;
let jobs: JobViewService;
let locations: StaffLocationService;
let s: ReturnType<typeof services>;
const viewer = (a: Actor & { type: "staff" }) => ({ staffId: a.staffId, name: a.name });
const jonas = viewer(CAST.jonas);
const lena = viewer(CAST.lena);
const sophie = viewer(CAST.sophie);
const kowalczyk = viewer(CAST.kowalczyk);
const katrin = { staffId: "katrin", name: "Katrin Huber" };
const PARTNER = "m_partner";
const LOFT_31_JOB = "No heating at Lindenhof Loft 31";
const OVEN_JOB = "Oven door broken at Kanalblick Work and Stay";
const ALWAYS = [{ days: [0, 1, 2, 3, 4, 5, 6], from: "00:00", to: "00:00", timeZone: "Europe/Berlin", kind: "on_call" as const }];

beforeAll(async () => {
  orm = await createTestOrm();
  await seedBase(orm);
  s = services(orm);
  const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  await seedDemoWithCases({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle });
  jobs = new JobViewService(orm.em, s.conversations);
  locations = new StaffLocationService(orm.em);

  // A job waiting for the owner's OK: a technician took it and the quote is above the owner's limit.
  const oven = await s.cases.openTeam({ playbookId: "other", summary: OVEN_JOB, unitId: "unt-467bd4d4d64f", wholeBuilding: false }, CAST.jonas);
  const t = await s.tickets.create({ caseId: oven.id, title: OVEN_JOB, description: "", team: "property_management", scope: { kind: "unit", unitId: "unt-467bd4d4d64f" }, priority: "p3", slaMinutes: 480, playbookStep: null, guestFacing: false }, CAST.jonas);
  const elektro = { type: "staff" as const, staffId: "dd54e7d341657b56b714fe19", name: "ElektroBlitz Berlin" };
  await s.tickets.take(t.id, { assignee: elektro.name }, elektro);
  await s.owners.estimate(t.id, { amountEur: 640 }, elektro);

  // A partner manager with its own building, apartment, team, technician and a job.
  const em = orm.em.fork();
  const kanalblick = await em.findOneOrFail(BuildingSchema, "bld-51c890fc63a9");
  em.create(ManagerSchema, { id: PARTNER, name: "Partner Homes", kind: "third_party" });
  em.create(BuildingSchema, { ...legacyBuilding({ id: "bld-partner00001", name: "Partner House", city: "Berlin", address: "Partnerweg 1, 10115 Berlin", country: "DE" }), property: kanalblick.property.id, cityRef: kanalblick.cityRef!.id, lat: 52.53, lng: 13.38 });
  em.create(UnitSchema, testUnit("unt-partner00001", 0, { idReference: "LST-9901", name: "Partner Flat 1", building: "bld-partner00001", owner: "2fcb089de60880a30459fbe0", manager: PARTNER }));
  await em.flush();
  await createTeam(em, {
    manager: PARTNER,
    id: "t_partner_pm",
    kind: "property_management",
    name: "Partner Maintenance",
    city: "Berlin",
    leadId: "katrin",
    people: [
      { id: "katrin", name: "Katrin Huber" },
      { id: "david", name: "David Thaler", type: "Technician", shareLocation: true, shifts: ALWAYS },
    ],
  });
  await em.flush();
  const leak = await s.cases.openTeam({ playbookId: "other", summary: "Tap drips at Partner Flat 1", unitId: "unt-partner00001", wholeBuilding: false }, { type: "staff", staffId: "katrin", name: "Katrin Huber" });
  await s.tickets.create({ caseId: leak.id, title: "Tap drips at Partner Flat 1", description: "", team: "property_management", scope: { kind: "unit", unitId: "unt-partner00001" }, priority: "p3", slaMinutes: 480, playbookStep: null, guestFacing: false }, { type: "staff", staffId: "katrin", name: "Katrin Huber" });
  await locations.report("david", { lat: 52.5301, lng: 13.3801 });
  await settle();
});
afterAll(async () => {
  await orm?.close();
});

describe("GET /jobs", () => {
  it("gives each job what its card says, in the words the case board uses", async () => {
    const v = await jobs.board({ scope: "all" }, jonas);
    const heating = v.jobs.find((j) => j.title === LOFT_31_JOB)!;
    // Nobody has it, it is to do, and Jonas is on Property Management Berlin: his to take.
    expect(heating).toMatchObject({ status: "todo", assignee: null, takeable: true, mine: false, team: { name: "Property Management Berlin" }, place: { label: "LST-7304", buildingId: "bld-650cdd7b0c00", city: "Berlin" } });
    expect(heating.case?.key).toMatch(/^C-\d+$/);
    // Its case counts its jobs, done of all, the cancelled left out.
    const tickets = await orm.em.fork().find(TicketSchema, { case: heating.case!.id, status: { $ne: "cancelled" } });
    expect(heating.case?.jobs).toEqual({ done: tickets.filter((t) => t.status === "done").length, total: tickets.length });
    // The oven waits for the owner's OK: the system wrote no reason, the card says what it waits for.
    const owner = (await orm.em.fork().findOneOrFail(UnitSchema, "unt-467bd4d4d64f", { populate: ["owner"] })).owner.name;
    const oven = v.jobs.find((j) => j.title === OVEN_JOB)!;
    expect(oven).toMatchObject({ status: "blocked", assignee: "ElektroBlitz Berlin", holdReason: `Waiting for ${owner} to approve €640`, place: { buildingId: "bld-51c890fc63a9" }, late: false });
    // Done jobs are not in the columns; those of the last day are listed apart.
    expect(v.jobs.every((j) => j.status !== "done" && j.status !== "cancelled")).toBe(true);
    expect(v.doneToday.every((j) => j.status === "done" && j.doneAt)).toBe(true);
    // Every building with apartments, and where it is.
    const withApartments = (await orm.em.fork().find(UnitSchema, {}, { fields: ["building"] })).map((u) => u.building.id);
    expect(v.buildings.map((b) => b.id).sort()).toEqual([...new Set(withApartments)].sort());
    expect(v.buildings.map((b) => b.id)).toEqual(expect.arrayContaining(["bld-2f30329d5c94", "bld-51c890fc63a9", "bld-650cdd7b0c00", "bld-9582c4544209", "bld-c4dd6b9eba2c", "bld-partner00001"]));
    expect(v.buildings.every((b) => typeof b.lat === "number" && typeof b.lng === "number")).toBe(true);
  });

  it("a partner's person sees only their manager's jobs, buildings and technicians", async () => {
    const v = await jobs.board({ scope: "all", manager: PARTNER }, katrin);
    expect(v.jobs.map((j) => j.title)).toEqual(["Tap drips at Partner Flat 1"]);
    expect(v.jobs.every((j) => j.manager?.id === PARTNER)).toBe(true);
    expect(v.buildings.map((b) => b.id)).toEqual(["bld-partner00001"]);
    expect(v.technicians.map((t) => t.name)).toEqual(["David Thaler"]);
  });

  it("scopes: mine is my own and what my team may take; my team is my team's", async () => {
    const mine = await jobs.board({ scope: "mine" }, jonas);
    expect(mine.jobs.length).toBeGreaterThan(0);
    expect(mine.jobs.every((j) => j.mine || j.takeable)).toBe(true);
    const team = await jobs.board({ scope: "team", team: "guest_communication" }, lena);
    expect(team.jobs.length).toBeGreaterThan(0);
    expect(team.jobs.every((j) => j.team.kind === "guest_communication")).toBe(true);
  });
});

describe("technicians on the map", () => {
  // Sophie shares from the seed (Property Management Berlin's colleague on duty); Kowalczyk turns it on,
  // on call all day, somewhere no building is.
  beforeAll(async () => {
    await orm.em.fork().nativeUpdate(PersonSchema, { id: kowalczyk.staffId }, { shareLocation: true, shifts: ALWAYS });
    await locations.report(kowalczyk.staffId, { lat: 52.45, lng: 13.3 });
  });

  it("only their team and its leads see them; guest communication sees none", async () => {
    const forJonas = await jobs.board({ scope: "all" }, jonas);
    // Jonas leads Property Management Berlin: Sophie and Kowalczyk. Not Katharina (Vienna) or David (the partner's).
    expect(forJonas.technicians.map((t) => t.name).sort()).toEqual(["Haustechnik Kowalczyk", "Sophie Wendt"]);
    expect(forJonas.technicians.find((t) => t.name === "Sophie Wendt")!.atBuildingId).toBe("bld-650cdd7b0c00");
    expect(forJonas.technicians.find((t) => t.name === "Haustechnik Kowalczyk")!.atBuildingId).toBeNull();
    expect((await jobs.board({ scope: "all" }, lena)).technicians).toEqual([]);
    // A colleague on the same team sees the others, and themself.
    expect((await jobs.board({ scope: "all" }, sophie)).technicians.map((t) => t.name).sort()).toEqual(["Haustechnik Kowalczyk", "Sophie Wendt"]);
  });

  it("sharing is the technician's own choice: off drops the position, a report while off is refused", async () => {
    await locations.setSharing(sophie.staffId, { on: false });
    expect(await orm.em.fork().findOneOrFail(PersonSchema, { id: sophie.staffId })).toMatchObject({ shareLocation: false });
    expect(await orm.em.fork().findOne(StaffLocationSchema, { person: sophie.staffId })).toBeNull();
    expect((await jobs.board({ scope: "all" }, jonas)).technicians.map((t) => t.name)).toEqual(["Haustechnik Kowalczyk"]);
    await expect(locations.report(sophie.staffId, { lat: 52.5, lng: 13.4 })).rejects.toThrow("Location sharing is off");

    // On again (she is her team's colleague on duty): the next report is kept and shown.
    expect(await locations.setSharing(sophie.staffId, { on: true })).toMatchObject({ sharing: true, onDuty: true, at: null });
    const reported = await locations.report(sophie.staffId, { lat: 52.4901, lng: 13.4301, accuracy: 15 });
    expect(reported.at).not.toBeNull();
    const back = (await jobs.board({ scope: "all" }, jonas)).technicians.find((t) => t.name === "Sophie Wendt")!;
    expect(back).toMatchObject({ lat: 52.4901, lng: 13.4301, atBuildingId: "bld-51c890fc63a9", job: null });
  });

  it("off duty (outside their hours, not on duty, no job) a position is not kept; a job puts them back on the map, with the job", async () => {
    // Kowalczyk's hours are over: his report is not kept; his choice to share stays.
    await orm.em.fork().nativeUpdate(PersonSchema, { id: kowalczyk.staffId }, { shifts: [] });
    expect(await locations.report(kowalczyk.staffId, { lat: 52.51, lng: 13.39 })).toMatchObject({ sharing: true, onDuty: false, at: null });
    expect(await orm.em.fork().findOne(StaffLocationSchema, { person: kowalczyk.staffId })).toBeNull();
    expect((await jobs.board({ scope: "all" }, jonas)).technicians.map((t) => t.name)).not.toContain("Haustechnik Kowalczyk");

    // Kowalczyk takes the heating at Loft 31: on duty by his job, the map shows him heading there.
    const heating = (await jobs.board({ scope: "all" }, jonas)).jobs.find((j) => j.title === LOFT_31_JOB)!;
    await s.tickets.take(heating.id, { assignee: CAST.kowalczyk.name }, CAST.kowalczyk);
    expect((await locations.report(kowalczyk.staffId, { lat: 52.51, lng: 13.39 })).at).not.toBeNull();
    const t = (await jobs.board({ scope: "all" }, jonas)).technicians.find((x) => x.name === "Haustechnik Kowalczyk")!;
    expect(t.job).toMatchObject({ key: heating.key, status: "acknowledged", buildingId: "bld-650cdd7b0c00" });
    // The job is his now, not anyone's to take.
    const forHim = await jobs.board({ scope: "mine" }, kowalczyk);
    expect(forHim.jobs.find((j) => j.id === heating.id)).toMatchObject({ mine: true, takeable: false });
  });
});

describe("whoever works a job shows to whoever sees the job", () => {
  it("Lena (guest communication, not his team) sees Kowalczyk while he has the heating; the partner's Katrin does not; without a working job, Lena sees nobody", async () => {
    const forLena = (await jobs.board({ scope: "all" }, lena)).technicians;
    expect(forLena.map((t) => t.name)).toEqual(["Haustechnik Kowalczyk"]);
    expect(forLena[0]!.job).toMatchObject({ title: LOFT_31_JOB, status: "acknowledged" });
    expect((await jobs.board({ scope: "all", manager: PARTNER }, katrin)).technicians.map((t) => t.name)).not.toContain("Haustechnik Kowalczyk");

    const heating = (await jobs.board({ scope: "all" }, jonas)).jobs.find((j) => j.title === LOFT_31_JOB)!;
    await orm.em.fork().nativeUpdate(TicketSchema, { id: heating.id }, { status: "blocked" });
    expect((await jobs.board({ scope: "all" }, lena)).technicians).toEqual([]);
    await orm.em.fork().nativeUpdate(TicketSchema, { id: heating.id }, { status: "acknowledged" });
  });
});

describe("off duty and a person in two managers' teams", () => {
  it("the sweeper drops the position of whoever is off duty, and keeps the one with a job", async () => {
    // Sophie's day ends: no hours, no longer her team's colleague on duty, no accepted job. Kowalczyk has the heating (accepted).
    const em = orm.em.fork();
    await em.nativeUpdate(PersonSchema, { id: sophie.staffId }, { shifts: [] });
    await em.nativeUpdate(TeamMemberSchema, { person: sophie.staffId }, { onDuty: false });
    expect(await locations.dropOffDuty()).toBeGreaterThanOrEqual(1);
    expect(await orm.em.fork().findOne(StaffLocationSchema, { person: sophie.staffId })).toBeNull();
    // What her browser asks next: still sharing (her choice), off duty, no position: it stops reporting.
    expect(await locations.mine(sophie.staffId)).toMatchObject({ sharing: true, onDuty: false, at: null });
    expect(await orm.em.fork().findOne(StaffLocationSchema, { person: kowalczyk.staffId })).not.toBeNull();
  });

  it("a technician's job on the map is only one the viewer's manager runs", async () => {
    // Kowalczyk also works for the partner now; his job (the heating) is Arbio's.
    const em = orm.em.fork();
    em.create(TeamMemberSchema, { team: "t_partner_pm", person: kowalczyk.staffId, role: "member", onDuty: false });
    await em.flush();
    const forKatrin = (await jobs.board({ scope: "all", manager: PARTNER }, katrin)).technicians.find((t) => t.name === "Haustechnik Kowalczyk");
    expect(forKatrin).toMatchObject({ teamName: "Partner Maintenance", job: null });
    const forJonas = (await jobs.board({ scope: "all" }, jonas)).technicians.find((t) => t.name === "Haustechnik Kowalczyk")!;
    expect(forJonas.job?.title).toBe(LOFT_31_JOB);
  });
});

describe("pure rules", () => {
  it("who sees a technician", () => {
    const teams = [
      { people: [{ id: "jonas", name: "Jonas Albrecht" }, { id: "kowalczyk", name: "Haustechnik Kowalczyk" }], leadId: "jonas", manager: { id: ORGANISATION_ID } },
      { people: [{ id: "olena", name: "Olena Shevchenko" }], leadId: null, manager: { id: ORGANISATION_ID } },
    ] as never;
    expect(seesTechnician("kowalczyk", { staffId: "jonas" }, teams)).toBe(true);
    expect(seesTechnician("olena", { staffId: "jonas" }, teams)).toBe(false);
    expect(seesTechnician("kowalczyk", { staffId: null }, teams)).toBe(false);
    expect(seesTechnician("kowalczyk", { staffId: "jonas" }, teams, "m_partner")).toBe(false);
  });
  it("scope and distance", () => {
    const j = { mine: false, takeable: false, team: { id: "t1", name: "T", kind: "property_management" as const } };
    expect(inJobScope(j, "all", {})).toBe(true);
    expect(inJobScope(j, "mine", {})).toBe(false);
    expect(inJobScope({ ...j, takeable: true }, "mine", {})).toBe(true);
    expect(inJobScope(j, "team", { team: "cleaning" })).toBe(false);
    expect(inJobScope(j, "team", { teamIds: ["t1"] })).toBe(true);
    expect(Math.round(metres({ lat: 52.5275, lng: 13.3935 }, { lat: 52.4998, lng: 13.4215 }))).toBeGreaterThan(3000);
  });
});
