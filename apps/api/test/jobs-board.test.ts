/**
 * The Board page. `GET /jobs` reads every open job with what its card says (late, the
 * guest waiting, why it is on hold, "Take it"), the buildings for the map, and the technicians the
 * viewer may see: only those who share their location (their own choice, off until they turn it on),
 * on shift or with a job, to their team and its leads, within the viewer's manager.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { StaffLocationService } from "../src/domain/staff-location.service.js";
import { StaffLocationSchema, StaffSchema, TeamMemberSchema, TicketSchema } from "../src/entities/index.js";
import { inJobScope, JobViewService, metres, seesTechnician } from "../src/read/job-view.js";
import { seedBase } from "../src/seed/base.js";
import { seedDemo } from "../src/seed/demo.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTestOrm, services } from "./db.js";

let orm: MikroORM;
let jobs: JobViewService;
let locations: StaffLocationService;
const jonas = { staffId: "jonas", name: "Jonas Becker" };
const katrin = { staffId: "katrin", name: "Katrin Huber" };
const lena = { staffId: "lena", name: "Lena Meyer" };
const tom = { staffId: "tom", name: "Tom Weber" };

beforeAll(async () => {
  orm = await createTestOrm();
  await seedBase(orm);
  const s = services(orm);
  const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow });
  await seedDemo({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle });
  jobs = new JobViewService(orm.em, s.conversations);
  locations = new StaffLocationService(orm.em);
});
afterAll(async () => {
  await orm?.close();
});

describe("GET /jobs", () => {
  it("gives each job what its card says, in the words the case board uses", async () => {
    const v = await jobs.board({ scope: "all" }, jonas);
    const dishwasher = v.jobs.find((j) => j.title === "Dishwasher leaks at BER-MIT-305")!;
    // Nobody has it, it is to do, and Jonas is on Maintenance Berlin: his to take.
    expect(dishwasher).toMatchObject({ status: "todo", assignee: null, takeable: true, mine: false, team: { name: "Maintenance Berlin" }, place: { label: "BER-MIT-305", buildingId: "b_ber_mitte", city: "Berlin" } });
    expect(dishwasher.case?.key).toMatch(/^C-\d+$/);
    // The lift waits for the owner's OK: the system wrote no reason, the card says what it waits for.
    const lift = v.jobs.find((j) => j.title === "Lift out of order at Linienstraße 112")!;
    expect(lift).toMatchObject({ status: "blocked", assignee: "Erik Lange", holdReason: "Waiting for Helga Weber to approve €640", place: { buildingId: "b_ber_mitte" }, late: false });
    // Done jobs are not in the columns; those of the last day are listed apart.
    expect(v.jobs.every((j) => j.status !== "done" && j.status !== "cancelled")).toBe(true);
    expect(v.doneToday.every((j) => j.status === "done" && j.doneAt)).toBe(true);
    // Every building has where it is.
    // Every building with apartments, the design's eight cities included.
    expect(v.buildings.map((b) => b.id).sort()).toEqual(["b_ber_berg", "b_ber_kreuz", "b_ber_mitte", "b_ber_pberg", "b_cgn_ehr", "b_fra_brg", "b_ham_ott", "b_ham_sch", "b_lej_kls", "b_muc_schw", "b_szg_lnz", "b_vie_neu"]);
    expect(v.buildings.every((b) => typeof b.lat === "number" && typeof b.lng === "number")).toBe(true);
  });

  it("a partner's person sees only their manager's jobs, buildings and technicians", async () => {
    const v = await jobs.board({ scope: "all", manager: "m_isar" }, katrin);
    expect(v.jobs.length).toBeGreaterThan(0);
    expect(v.jobs.every((j) => j.manager?.id === "m_isar")).toBe(true);
    expect(v.buildings.map((b) => b.id)).toEqual(["b_muc_schw"]);
    expect(v.technicians.map((t) => t.name)).toEqual(["David Thaler"]);
  });

  it("scopes: mine is my own and what my team may take; my team is my team's", async () => {
    const mine = await jobs.board({ scope: "mine" }, jonas);
    expect(mine.jobs.length).toBeGreaterThan(0);
    expect(mine.jobs.every((j) => j.mine || j.takeable)).toBe(true);
    const team = await jobs.board({ scope: "team", team: "guest_comms" }, lena);
    expect(team.jobs.every((j) => j.team.kind === "guest_comms")).toBe(true);
  });
});

describe("technicians on the map", () => {
  // These are about a technician with no job: the apartment design's sample gives Tom (the boiler visit
  // at BER-KRZ-101) and Hannes (the worktop) one each; they go back to their teams' lists here.
  beforeAll(async () => {
    await orm.em.fork().nativeUpdate(TicketSchema, { assignee: { $in: ["tom", "hannes"] } }, { assignee: null, status: "todo", eta: null });
  });

  it("only their team and its leads see them; guest communication sees none", async () => {
    const forJonas = await jobs.board({ scope: "all" }, jonas);
    // Jonas leads Maintenance Berlin: Hannes and Tom. Not Marta (cleaning), Erik (building services) or David (Isar).
    expect(forJonas.technicians.map((t) => t.name).sort()).toEqual(["Hannes Haas", "Tom Weber"]);
    const hannes = forJonas.technicians.find((t) => t.name === "Hannes Haas")!;
    expect(hannes.atBuildingId).toBe("b_ber_mitte");
    expect(forJonas.technicians.find((t) => t.name === "Tom Weber")!.atBuildingId).toBeNull();
    expect((await jobs.board({ scope: "all" }, lena)).technicians).toEqual([]);
    // A colleague on the same team sees the others, and themself.
    expect((await jobs.board({ scope: "all" }, tom)).technicians.map((t) => t.name).sort()).toEqual(["Hannes Haas", "Tom Weber"]);
  });

  it("sharing is the technician's own choice: off drops the position, a report while off is refused", async () => {
    await locations.setSharing("hannes", { on: false });
    expect(await orm.em.fork().findOneOrFail(StaffSchema, { id: "hannes" })).toMatchObject({ shareLocation: false });
    expect(await orm.em.fork().findOne(StaffLocationSchema, { staff: "hannes" })).toBeNull();
    expect((await jobs.board({ scope: "all" }, jonas)).technicians.map((t) => t.name)).toEqual(["Tom Weber"]);
    await expect(locations.report("hannes", { lat: 52.5, lng: 13.4 })).rejects.toThrow("Location sharing is off");

    // On again (the demo has him on call): the next report is kept and shown.
    expect(await locations.setSharing("hannes", { on: true })).toMatchObject({ sharing: true, onDuty: true, at: null });
    const reported = await locations.report("hannes", { lat: 52.5001, lng: 13.4212, accuracy: 15 });
    expect(reported.at).not.toBeNull();
    const back = (await jobs.board({ scope: "all" }, jonas)).technicians.find((t) => t.name === "Hannes Haas")!;
    expect(back).toMatchObject({ lat: 52.5001, lng: 13.4212, atBuildingId: "b_ber_kreuz", job: null });
  });

  it("off duty (outside their hours, not on duty, no job) a position is not kept; a job puts them back on the map, with the job", async () => {
    // Tom's hours are over (the demo had him on call): his report is not kept; his choice to share stays.
    await orm.em.fork().nativeUpdate(StaffSchema, { id: "tom" }, { hours: null });
    expect(await locations.report("tom", { lat: 52.51, lng: 13.39 })).toMatchObject({ sharing: true, onDuty: false, at: null });
    expect(await orm.em.fork().findOne(StaffLocationSchema, { staff: "tom" })).toBeNull();
    expect((await jobs.board({ scope: "all" }, jonas)).technicians.map((t) => t.name)).not.toContain("Tom Weber");

    // Tom takes the dishwasher: on duty by his job, the map shows him heading there.
    const s = services(orm);
    const dishwasher = (await jobs.board({ scope: "all" }, jonas)).jobs.find((j) => j.title === "Dishwasher leaks at BER-MIT-305")!;
    await s.tickets.assign(dishwasher.id, { assignee: "Tom Weber" }, { type: "staff", staffId: "tom", name: "Tom Weber" });
    await s.tickets.changeStatus(dishwasher.id, { to: "acknowledged" }, { type: "staff", staffId: "tom", name: "Tom Weber" });
    expect((await locations.report("tom", { lat: 52.51, lng: 13.39 })).at).not.toBeNull();
    const t = (await jobs.board({ scope: "all" }, jonas)).technicians.find((x) => x.name === "Tom Weber")!;
    expect(t.job).toMatchObject({ key: dishwasher.key, status: "acknowledged", buildingId: "b_ber_mitte" });
    // The job is his now, not anyone's to take.
    const forTom = await jobs.board({ scope: "mine" }, tom);
    expect(forTom.jobs.find((j) => j.id === dishwasher.id)).toMatchObject({ mine: true, takeable: false });
  });
});

describe("off duty and a person in two managers' teams", () => {
  it("the sweeper drops the position of whoever is off duty, and keeps the one with a job", async () => {
    // Hannes's hours end too; he has no job. Tom has the dishwasher (accepted).
    await orm.em.fork().nativeUpdate(StaffSchema, { id: "hannes" }, { hours: null });
    expect(await locations.dropOffDuty()).toBeGreaterThanOrEqual(1);
    expect(await orm.em.fork().findOne(StaffLocationSchema, { staff: "hannes" })).toBeNull();
    // What his browser asks next: still sharing (his choice), off duty, no position: it stops reporting.
    expect(await locations.mine("hannes")).toMatchObject({ sharing: true, onDuty: false, at: null });
    expect(await orm.em.fork().findOne(StaffLocationSchema, { staff: "tom" })).not.toBeNull();
  });

  it("a technician's job on the map is only one the viewer's manager runs", async () => {
    // Tom also works for Isar Homes now; his job (the dishwasher) is Arbio's.
    const em = orm.em.fork();
    em.create(TeamMemberSchema, { team: "t_maint_munich", staff: "tom" });
    await em.flush();
    const forKatrin = (await jobs.board({ scope: "all", manager: "m_isar" }, katrin)).technicians.find((t) => t.name === "Tom Weber");
    expect(forKatrin).toMatchObject({ teamName: "Isar Homes Maintenance", job: null });
    const forJonas = (await jobs.board({ scope: "all" }, jonas)).technicians.find((t) => t.name === "Tom Weber")!;
    expect(forJonas.job?.title).toBe("Dishwasher leaks at BER-MIT-305");
  });
});

describe("pure rules", () => {
  it("who sees a technician", () => {
    const teams = [
      { people: [{ id: "jonas", name: "Jonas Becker" }, { id: "tom", name: "Tom Weber" }], leadId: "jonas", manager: { id: "m_arbio" } },
      { people: [{ id: "marta", name: "Marta Kowalski" }], leadId: null, manager: { id: "m_arbio" } },
    ] as never;
    expect(seesTechnician("tom", { staffId: "jonas" }, teams)).toBe(true);
    expect(seesTechnician("marta", { staffId: "jonas" }, teams)).toBe(false);
    expect(seesTechnician("tom", { staffId: null }, teams)).toBe(false);
    expect(seesTechnician("tom", { staffId: "jonas" }, teams, "m_isar")).toBe(false);
  });
  it("scope and distance", () => {
    const j = { mine: false, takeable: false, team: { id: "t1", name: "T", kind: "maintenance" as const } };
    expect(inJobScope(j, "all", {})).toBe(true);
    expect(inJobScope(j, "mine", {})).toBe(false);
    expect(inJobScope({ ...j, takeable: true }, "mine", {})).toBe(true);
    expect(inJobScope(j, "team", { team: "cleaning" })).toBe(false);
    expect(inJobScope(j, "team", { teamIds: ["t1"] })).toBe(true);
    expect(Math.round(metres({ lat: 52.5275, lng: 13.3935 }, { lat: 52.4998, lng: 13.4215 }))).toBeGreaterThan(3000);
  });
});
