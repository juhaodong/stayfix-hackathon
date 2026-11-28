/**
 * An owner's three decisions on Kanalblick Work and Stay, made on their own days (`onDay`), so the papers,
 * the events and the trace agree: the owner portal shows each decision with its cost approval.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import type { Actor } from "@stayfix/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DocumentSchema } from "../src/documents/document.entity.js";
import { CaseSchema, DecisionSchema, TicketSchema, UnitSchema } from "../src/entities/index.js";
import { OwnerPortalService } from "../src/read/owner-portal.service.js";
import { CAST } from "../src/seed/cast.js";
import { onDay } from "../src/seed/clock.js";
import { seedBase } from "../src/seed/base.js";
import { seedDemo } from "../src/seed/demo.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTestOrm, services } from "./db.js";

const UNIT = "unt-467bd4d4d64f";
const TZ = "Europe/Berlin";
let orm: MikroORM;
let ownerId: string;
const berlinDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d);
const daysAgo = (n: number) => berlinDay(new Date(Date.now() - n * 86_400_000));

/** A day from today (in Berlin) at this hour, Berlin time. */
function localAt(daysFromToday: number, hour: number): Date {
  const base = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
  const day = new Date(Date.parse(`${base}T00:00:00Z`) + daysFromToday * 86_400_000).toISOString().slice(0, 10);
  const guess = new Date(`${day}T${String(hour).padStart(2, "0")}:00:00Z`);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(guess).map((x) => [x.type, x.value]));
  const wall = Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!);
  return new Date(guess.getTime() - (wall - guess.getTime()));
}

const SAMPLE = [
  { title: "Replace the washing machine", amountEur: 1180, eur: "€1,180", days: 55, outcome: "approved", paper: "signed", then: "done" },
  { title: "New sofa bed", amountEur: 920, eur: "€920", days: 37, outcome: "declined", paper: "declined", then: "cancel" },
  { title: "New kitchen worktop", amountEur: 1450, eur: "€1,450", days: 15, outcome: "approved", paper: "signed", then: "fit" },
] as const;

beforeAll(async () => {
  orm = await createTestOrm();
  await seedBase(orm);
  const s = services(orm);
  // With the cases service the papers are written by rule, as in the api and `pnpm db:seed`.
  const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow, cases: s.cases });
  await seedDemo({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle });

  const unit = await orm.em.fork().findOneOrFail(UnitSchema, UNIT, { populate: ["owner"] });
  ownerId = unit.owner.id;
  const owner: Actor = { type: "owner", ownerId, name: unit.owner.name };
  const { jonas, kowalczyk: who } = CAST;
  // Asked in the morning, decided in the afternoon of that day; the worktop's fitting time is given today.
  for (const r of SAMPLE) {
    const { kase, t } = await onDay(localAt(-r.days, 10), async () => {
      const kase = await s.cases.openTeam({ playbookId: "other", summary: r.title, unitId: UNIT, wholeBuilding: false }, jonas);
      const t = await s.tickets.create({ caseId: kase.id, title: r.title, description: "", team: "property_management", scope: { kind: "unit", unitId: UNIT }, priority: "p3", slaMinutes: null, playbookStep: null, guestFacing: false }, jonas);
      await s.tickets.take(t.id, { assignee: who.name }, who);
      await s.owners.estimate(t.id, { amountEur: r.amountEur }, who);
      await settle();
      return { kase, t };
    });
    await onDay(localAt(-r.days, 14), async () => {
      await s.owners.decide(t.id, ownerId, { approved: r.outcome === "approved" }, owner);
      if (r.then === "done") {
        await s.tickets.changeStatus(t.id, { to: "in_progress" }, who);
        await s.tickets.changeStatus(t.id, { to: "done", reason: "Fitted and tested" }, who);
      } else if (r.then === "cancel") {
        await s.tickets.changeStatus(t.id, { to: "cancelled", reason: "The owner declined: wait for the spring." }, jonas);
      }
      await settle();
      if (r.then === "cancel") await s.cases.setStatus(kase.id, "closed", jonas);
      else await s.workflow.closeTeamCaseIfDone(kase.id, jonas);
      await settle();
    });
    if (r.then === "fit") await s.tickets.setEta(t.id, { eta: localAt(10, 9).toISOString() }, who);
  }
  await settle();
});
afterAll(async () => {
  await orm?.close();
});

describe("an owner's three decisions at Kanalblick Work and Stay", () => {
  it("are made on their own days: the decision, its events, its one cost approval and the trace say that day", async () => {
    const em = orm.em.fork();
    for (const r of SAMPLE) {
      const t = await em.findOneOrFail(TicketSchema, { title: r.title });
      const d = await em.findOneOrFail(DecisionSchema, { ticketId: t.id, kind: "owner_cost" });
      expect(d).toMatchObject({ status: "decided", outcome: r.outcome });
      expect(berlinDay(d.askedAt)).toBe(daysAgo(r.days));
      expect(berlinDay(d.decidedAt!)).toBe(daysAgo(r.days));
      expect(berlinDay(t.createdAt)).toBe(daysAgo(r.days));
      // One cost approval, written for exactly this request (its ref is how the portal matches them).
      const papers = await em.find(DocumentSchema, { kind: "cost_approval", ref: { $like: `${t.id}@%` } });
      expect(papers).toHaveLength(1);
      expect(papers[0]).toMatchObject({ ref: `${t.id}@${d.askedAt.toISOString()}`, status: r.paper });
      expect(berlinDay(papers[0]!.createdAt)).toBe(daysAgo(r.days));
      // The playbook's trace started that day too (it is written with the case's events).
      const c = await em.findOneOrFail(CaseSchema, t.case!.id);
      expect(c.playbookTrace?.startedAt && berlinDay(new Date(c.playbookTrace.startedAt))).toBe(daysAgo(r.days));
    }
  });

  it("the owner portal serves each cost approval; the worktop (still open) shows with its paper", async () => {
    const portal = new OwnerPortalService(orm.em);
    const em = orm.em.fork();
    for (const r of SAMPLE) {
      const t = await em.findOneOrFail(TicketSchema, { title: r.title });
      const paper = await em.findOneOrFail(DocumentSchema, { kind: "cost_approval", ref: { $like: `${t.id}@%` } });
      await expect(portal.paper(ownerId, paper.id)).resolves.toMatchObject({ id: paper.id, title: `Cost approval, ${r.eur}` });
    }
    // The portal lists what is open or moved in the last 30 days: the worktop (decided 15 days ago, its
    // fitting time given today) with its decision and paper. The washing machine and the sofa bed are older.
    const overview = await portal.overview(ownerId);
    const worktop = [...overview.recent, ...overview.awaitingApproval].find((v) => v.title === "New kitchen worktop")!;
    expect(worktop.approval).toMatchObject({ status: "approved", amountEur: 1450 });
    expect(worktop.papers?.map((p) => p.title)).toContain("Cost approval, €1,450");
    expect(overview.recent.map((v) => v.title)).not.toContain("New sofa bed");
  });
});

describe("onDay", () => {
  it("runs on the given day's clock, then gives the real clock back", async () => {
    const day = new Date("2026-10-04T12:00:00Z");
    const inside = await onDay(day, async () => [Date.now(), new Date().getTime(), new Date(0).getTime()]);
    expect(Math.abs(inside[0]! - day.getTime())).toBeLessThan(1_000);
    expect(Math.abs(inside[1]! - day.getTime())).toBeLessThan(1_000);
    expect(inside[2]).toBe(0);
    // A date made before the window is still a Date inside it (the ORM and the pg driver ask `instanceof Date`).
    const before = new Date();
    expect(await onDay(day, async () => before instanceof Date && new Date() instanceof Date)).toBe(true);
    expect(Math.abs(Date.now() - day.getTime())).toBeGreaterThan(86_400_000);
    // Thrown inside: the real clock is back all the same.
    await expect(onDay(day, async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect(Math.abs(Date.now() - day.getTime())).toBeGreaterThan(86_400_000);
  });
});
