import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import type { Actor } from "@stayfix/contracts";
import { DEMO_RESET } from "../domain/event-bus.js";
import { StaffLocationService } from "../domain/staff-location.service.js";
import { TicketsService } from "../domain/tickets.service.js";
import { BuildingSchema, PersonSchema, TicketSchema, UnitSchema } from "../entities/index.js";
import { env } from "../env.js";
import { DEMO } from "./demo.js";

/** How far from the building a simulated trip starts, and in how many steps of how long it arrives. */
export const TRIP = { startMetres: 2_500, steps: 40, stepMs: 3_000 } as const;
const MAX_TRIPS = 2;

type Point = { lat: number; lng: number };
export type Trip = { staffId: string; jobKey: string; from: Point; to: Point };

/** A point `metres` from `to`, towards the south-west: the trip's start. */
export const startOf = (to: Point, metres: number): Point => ({ lat: to.lat - metres / 111_320 / Math.SQRT2, lng: to.lng - metres / (111_320 * Math.cos((to.lat * Math.PI) / 180)) / Math.SQRT2 });
/** Where the trip is after `step` of `steps`: on the straight line, at the building on the last step. */
export const along = (t: Pick<Trip, "from" | "to">, step: number, steps: number): Point => {
  const f = Math.min(1, step / steps);
  return { lat: t.from.lat + (t.to.lat - t.from.lat) * f, lng: t.from.lng + (t.to.lng - t.from.lng) * f };
};

/**
 * Demo deployments only: one or two technicians with a repair booked (else cleaners with today's
 * cleaning) drive to it. Each one's job
 * is accepted (as they would in the field app) if it is not yet, their sharing is turned on, they
 * tap "On my way", and their position moves along a straight line to the building every few
 * seconds, through the same `StaffLocationService` the field app reports to, so the Board's map and
 * the guest's distance and time read the same. It stops at the building; a demo reset stops it.
 * The story's own apartment is left alone.
 */
@Injectable()
export class DemoTechniciansService implements OnModuleDestroy {
  private readonly log = new Logger(DemoTechniciansService.name);
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly em: EntityManager,
    private readonly locations: StaffLocationService,
    private readonly tickets: TicketsService,
  ) {}

  /** The technicians driving now. */
  get driving(): string[] {
    return [...this.timers.keys()];
  }

  /** `pace`: the trip's steps and their length (`TRIP` unless a test asks for a faster one). */
  async start(now = new Date(), pace: Pick<typeof TRIP, "steps" | "stepMs"> = TRIP): Promise<Trip[]> {
    if (!env.demoReset) return [];
    const trips = await this.pick(now);
    for (const t of trips) {
      try {
        await this.begin(t, now, pace);
      } catch (err) {
        this.log.warn(`demo trip for ${t.jobKey} not started: ${(err as Error).message}`);
      }
    }
    return trips.filter((t) => this.timers.has(t.staffId));
  }

  @OnEvent(DEMO_RESET)
  stop(): void {
    for (const t of this.timers.values()) clearInterval(t);
    this.timers.clear();
  }

  onModuleDestroy(): void {
    this.stop();
  }

  /**
   * Repairs booked with a technician company (accepted ones first), then today's cleanings booked
   * with a cleaner: one trip per person, at a building with coordinates, never the story's apartment.
   */
  private async pick(now: Date): Promise<Trip[]> {
    const em = this.em.fork();
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(now);
    const open = { status: { $in: ["acknowledged", "todo"] as ("acknowledged" | "todo")[] }, assignee: { $ne: null } };
    const repairs = await em.find(TicketSchema, { ...open, department: "maintenance" }, { orderBy: { status: "asc", createdAt: "asc" } });
    const cleanings = await em.find(TicketSchema, { ...open, department: "housekeeping", scheduledDate: today }, { orderBy: { scheduledTime: "asc" } });
    const out: Trip[] = [];
    for (const [jobs, type] of [[repairs, "Technician"], [cleanings, "Cleaner"]] as const) {
      for (const j of jobs) {
        if (out.length >= MAX_TRIPS) return out;
        const staffId = j.assignee!.id;
        if (out.some((t) => t.staffId === staffId) || this.timers.has(staffId)) continue;
        if ((await em.findOne(PersonSchema, staffId, { fields: ["type"] }))?.type !== type) continue;
        const unitId = j.scope.kind === "building" ? null : j.scope.unitId;
        if (unitId === DEMO.anna.unitId) continue;
        const buildingId = j.scope.kind === "building" ? j.scope.buildingId : (await em.findOne(UnitSchema, unitId!, { fields: ["building"] }))?.building.id;
        const b = buildingId ? await em.findOne(BuildingSchema, buildingId, { fields: ["lat", "lng"] }) : null;
        if (b?.lat == null || b.lng == null) continue;
        const to = { lat: b.lat, lng: b.lng };
        out.push({ staffId, jobKey: j.key, from: startOf(to, TRIP.startMetres), to });
      }
    }
    return out;
  }

  private async begin(trip: Trip, now: Date, pace: Pick<typeof TRIP, "steps" | "stepMs">): Promise<void> {
    const as: Actor = { type: "staff", staffId: trip.staffId, name: (await this.em.fork().findOneOrFail(PersonSchema, trip.staffId, { fields: ["name"] })).name };
    const job = await this.tickets.get(trip.jobKey);
    if (job.status === "todo") await this.tickets.changeStatus(trip.jobKey, { to: "acknowledged" }, as);
    await this.locations.setSharing(trip.staffId, { on: true });
    await this.locations.report(trip.staffId, along(trip, 0, pace.steps), now);
    await this.locations.startOnTheWay(trip.staffId, trip.jobKey, now);
    let step = 0;
    const timer = setInterval(() => {
      step++;
      const last = step >= pace.steps;
      if (last) clearInterval(timer);
      void this.locations
        .report(trip.staffId, along(trip, step, pace.steps))
        .catch((err) => this.log.warn(`demo trip for ${trip.jobKey}: ${(err as Error).message}`))
        .finally(() => last && this.timers.get(trip.staffId) === timer && this.timers.delete(trip.staffId));
    }, pace.stepMs);
    timer.unref();
    this.timers.set(trip.staffId, timer);
  }
}
