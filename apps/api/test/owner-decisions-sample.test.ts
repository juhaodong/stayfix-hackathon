/**
 * The apartment page's sample on BER-KRZ-101, as the demo seeds it. The owner's three
 * decisions are made on their own days (`onDay`), so the papers, the events and the trace agree: the
 * owner portal shows each decision with its cost approval.
 */
import type { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DocumentSchema } from "../src/documents/document.entity.js";
import { CaseSchema, DecisionSchema, TicketSchema } from "../src/entities/index.js";
import { OwnerPortalService } from "../src/read/owner-portal.service.js";
import { onDay } from "../src/seed/apartment.js";
import { seedBase } from "../src/seed/base.js";
import { seedDemo } from "../src/seed/demo.js";
import { wireDemoListeners } from "../src/seed/listeners.js";
import { createTestOrm, services } from "./db.js";

let orm: MikroORM;
const berlinDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(d);
const daysAgo = (n: number) => berlinDay(new Date(Date.now() - n * 86_400_000));

beforeAll(async () => {
  orm = await createTestOrm();
  await seedBase(orm);
  const s = services(orm);
  // With the cases service the papers are written by rule, as in the api and `pnpm db:seed`.
  const settle = wireDemoListeners({ orm, emitter: s.emitter, conversations: s.conversations, tickets: s.tickets, workflow: s.workflow, cases: s.cases });
  await seedDemo({ orm, conversations: s.conversations, cases: s.cases, tickets: s.tickets, workflow: s.workflow, owners: s.owners, settle });
});
afterAll(async () => {
  await orm?.close();
});

const SAMPLE = [
  { title: "Replace the washing machine", eur: "€1,180", days: 55, outcome: "approved", paper: "signed" },
  { title: "New sofa bed", eur: "€920", days: 37, outcome: "declined", paper: "declined" },
  { title: "New kitchen worktop", eur: "€1,450", days: 15, outcome: "approved", paper: "signed" },
] as const;

describe("the owner's three decisions at BER-KRZ-101", () => {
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
      await expect(portal.paper("o_kaiser", paper.id)).resolves.toMatchObject({ id: paper.id, title: `Cost approval, ${r.eur}` });
    }
    // The portal lists what is open or moved in the last 30 days: the worktop (decided 15 days ago, fitted
    // on the blocked days) with its decision and paper. The washing machine and the sofa bed are older.
    const overview = await portal.overview("o_kaiser");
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
