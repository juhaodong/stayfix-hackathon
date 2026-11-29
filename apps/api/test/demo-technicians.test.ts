/** The demo's technicians who drive to their repair: picked, started through the field app's own path, moving, stopped. */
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

const ELEKTRO = "dd54e7d341657b56b714fe19";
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
  it("ElektroBlitz accepts the washing machine's repair, shares, taps On my way and drives to Kanalblick, stopping there", async () => {
    const [trip] = await sim.start(new Date(), FAST);
    expect(trip).toMatchObject({ staffId: ELEKTRO });
    expect(sim.driving).toEqual([ELEKTRO]);
    const job = await orm.em.fork().findOneOrFail(TicketSchema, { key: trip!.jobKey });
    expect(job.status).toBe("acknowledged");
    expect(await orm.em.fork().findOneOrFail(PersonSchema, ELEKTRO)).toMatchObject({ shareLocation: true });
    expect(await locations.mine(ELEKTRO)).toMatchObject({ sharing: true, onDuty: true });
    expect(await position(ELEKTRO)).toMatchObject({ onTheWayTo: job.id, lat: trip!.from.lat, lng: trip!.from.lng });

    await until(async () => sim.driving.length === 0);
    expect(sim.driving).toEqual([]);
    expect(await position(ELEKTRO)).toMatchObject({ lat: trip!.to.lat, lng: trip!.to.lng });
    // Lena (guest communication) sees him on the map: he works one of her manager's jobs.
    const lena = { staffId: CAST.lena.staffId, name: CAST.lena.name };
    const shown = (await new JobViewService(orm.em, s.conversations).board({ scope: "all" }, lena)).technicians.find((t) => t.staffId === ELEKTRO);
    expect(shown).toMatchObject({ job: { key: trip!.jobKey }, lat: trip!.to.lat, lng: trip!.to.lng });
  });

  it("stop (a demo reset) ends every trip where it is", async () => {
    await sim.start(new Date(), { steps: 1000, stepMs: 20 });
    expect(sim.driving).toHaveLength(1);
    sim.stop();
    expect(sim.driving).toEqual([]);
    const at = (await position(ELEKTRO))!.at;
    await new Promise((r) => setTimeout(r, 100));
    expect((await position(ELEKTRO))!.at).toEqual(at);
  });

  it("does nothing off a demo deployment", async () => {
    env.demoReset = false;
    expect(await sim.start(new Date(), FAST)).toEqual([]);
    expect(await position(ELEKTRO)).toBeNull();
  });

  it("the path: starts the set distance away and ends on the building", () => {
    const to = { lat: 52.5, lng: 13.4 };
    const from = startOf(to, TRIP.startMetres);
    expect(Math.round(Math.hypot((to.lat - from.lat) * 111_320, (to.lng - from.lng) * 111_320 * Math.cos((52.5 * Math.PI) / 180)))).toBe(TRIP.startMetres);
    expect(along({ from, to }, TRIP.steps, TRIP.steps)).toEqual(to);
    expect(along({ from, to }, 0, TRIP.steps)).toEqual(from);
  });
});
