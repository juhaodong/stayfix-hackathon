/** The demo's technicians (or cleaners) who drive to their job: picked, started through the field app's own path, moving, stopped. */
import type { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { StaffLocationService } from "../src/domain/staff-location.service.js";
import { PersonSchema, StaffLocationSchema, TicketSchema } from "../src/entities/index.js";
import { env } from "../src/env.js";
import { JobViewService } from "../src/read/job-view.js";
import { seedBase } from "../src/seed/base.js";
import { CAST } from "../src/seed/cast.js";
import { seedDemo } from "../src/seed/demo.js";
import { along, DemoTechniciansService, startOf, TRIP } from "../src/seed/demo-technicians.js";
import { createTestOrm, services } from "./db.js";

const FAST = { steps: 3, stepMs: 20 };

let orm: MikroORM;
beforeAll(async () => {
  orm = await createTestOrm();
});
afterAll(async () => {
  await orm?.close();
});

let sim: DemoTechniciansService;
let s: ReturnType<typeof services>;
let locations: StaffLocationService;
beforeEach(async () => {
  await seedBase(orm);
  s = services(orm);
  await seedDemo({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle: async () => {} });
  locations = new StaffLocationService(orm.em, s.emitter);
  sim = new DemoTechniciansService(orm.em, locations, s.tickets);
});
afterEach(() => {
  sim.stop();
  env.demoReset = true;
});

const position = async (staffId: string) => orm.em.fork().findOne(StaffLocationSchema, { person: staffId });
const until = async (ok: () => Promise<boolean>) => {
  for (let i = 0; i < 100 && !(await ok()); i++) await new Promise((r) => setTimeout(r, 20));
};

describe("demo technicians", () => {
  it("a booked technician (else today's cleaner) accepts the job, shares, taps On my way and drives to its building, stopping there", async () => {
    const trips = await sim.start(new Date(), FAST);
    expect(trips.length).toBeGreaterThan(0);
    const trip = trips[0]!;
    const who = trip.staffId;
    expect(sim.driving).toContain(who);
    expect(["Technician", "Cleaner"]).toContain((await orm.em.fork().findOneOrFail(PersonSchema, who)).type);
    const job = await orm.em.fork().findOneOrFail(TicketSchema, { key: trip.jobKey });
    expect(job.status).toBe("acknowledged");
    expect(await orm.em.fork().findOneOrFail(PersonSchema, who)).toMatchObject({ shareLocation: true });
    expect(await locations.mine(who)).toMatchObject({ sharing: true, onDuty: true });
    expect(await position(who)).toMatchObject({ onTheWayTo: job.id });

    await until(async () => sim.driving.length === 0);
    expect(sim.driving).toEqual([]);
    expect(await position(who)).toMatchObject({ lat: trip.to.lat, lng: trip.to.lng });
    // Lena (guest communication) sees them on the map: they work one of her manager's jobs.
    const lena = { staffId: CAST.lena.staffId, name: CAST.lena.name };
    const shown = (await new JobViewService(orm.em, s.conversations).board({ scope: "all" }, lena)).technicians.find((t) => t.staffId === who);
    expect(shown).toMatchObject({ job: { key: trip.jobKey }, lat: trip.to.lat, lng: trip.to.lng });
  });

  it("stop (a demo reset) ends every trip where it is", async () => {
    const [trip] = await sim.start(new Date(), { steps: 1000, stepMs: 20 });
    expect(sim.driving.length).toBeGreaterThan(0);
    sim.stop();
    expect(sim.driving).toEqual([]);
    await new Promise((r) => setTimeout(r, 60));
    const at = (await position(trip!.staffId))!.at;
    await new Promise((r) => setTimeout(r, 100));
    expect((await position(trip!.staffId))!.at).toEqual(at);
  });

  it("never picks the story's people: its technician, or whoever has a job on the story's apartment", async () => {
    const em = orm.em.fork();
    const elsewhere = await em.findOneOrFail(TicketSchema, { department: "maintenance", case: { $ne: null } }, { orderBy: { createdAt: "asc" } });
    await em.nativeUpdate(TicketSchema, { id: elsewhere.id }, { status: "acknowledged", assignee: CAST.kowalczyk.staffId });
    const trips = await sim.start(new Date(), { steps: 1000, stepMs: 20 });
    expect(trips.map((t) => t.staffId)).not.toContain(CAST.kowalczyk.staffId);
  });

  it("a person who reports or taps On my way themselves takes over: their trip ends", async () => {
    const [trip] = await sim.start(new Date(), { steps: 1000, stepMs: 20 });
    await locations.report(trip!.staffId, { lat: 52.4, lng: 13.3 });
    await until(async () => !sim.driving.includes(trip!.staffId));
    expect(sim.driving).not.toContain(trip!.staffId);
    await new Promise((r) => setTimeout(r, 100));
    expect(await position(trip!.staffId)).toMatchObject({ lat: 52.4, lng: 13.3 });
  });

  it("a trip's step never overwrites a position the person reported after the trip's last step", async () => {
    const [trip] = await sim.start(new Date(), { steps: 1000, stepMs: 60_000 });
    const job = await orm.em.fork().findOneOrFail(TicketSchema, { key: trip!.jobKey });
    await locations.report(trip!.staffId, { lat: 52.4, lng: 13.3 });
    expect(await locations.moveOnTrip(trip!.staffId, job.id, trip!.from, trip!.to)).toBe(false);
    expect(await position(trip!.staffId)).toMatchObject({ lat: 52.4, lng: 13.3 });
    expect(await locations.moveOnTrip(trip!.staffId, job.id, { lat: 52.4, lng: 13.3 }, trip!.to)).toBe(true);
  });

  it("starting again (the console's Send technicians on their way) ends the trips still driving and starts them afresh", async () => {
    const first = await sim.start(new Date(), { steps: 1000, stepMs: 20 });
    await new Promise((r) => setTimeout(r, 100));
    const again = await sim.start(new Date(), { steps: 1000, stepMs: 5_000 });
    expect(again.map((t) => t.staffId).sort()).toEqual(first.map((t) => t.staffId).sort());
    expect(sim.driving.sort()).toEqual(again.map((t) => t.staffId).sort());
    expect(await position(again[0]!.staffId)).toMatchObject({ lat: again[0]!.from.lat, lng: again[0]!.from.lng });
  });

  it("does nothing off a demo deployment", async () => {
    env.demoReset = false;
    expect(await sim.start(new Date(), FAST)).toEqual([]);
    expect(await orm.em.fork().count(StaffLocationSchema, { onTheWayTo: { $ne: null } })).toBe(0);
  });

  it("the path: starts the set distance away and ends on the building", () => {
    const to = { lat: 52.5, lng: 13.4 };
    const from = startOf(to, TRIP.startMetres);
    expect(Math.round(Math.hypot((to.lat - from.lat) * 111_320, (to.lng - from.lng) * 111_320 * Math.cos((52.5 * Math.PI) / 180)))).toBe(TRIP.startMetres);
    expect(along({ from, to }, TRIP.steps, TRIP.steps)).toEqual(to);
    expect(along({ from, to }, 0, TRIP.steps)).toEqual(from);
  });
});
