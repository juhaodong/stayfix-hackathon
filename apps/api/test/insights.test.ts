import type { Actor, DomainEvent } from "@stayfix/contracts";
import { describe, expect, it } from "vitest";

import { insightsOf, median, type InsightCase, type InsightEvent, type InsightInput } from "../src/read/insights.js";

const NOW = new Date("2026-11-29T12:00:00Z");
const FROM = new Date("2026-10-30T12:00:00Z");
const min = (m: number, base = new Date("2026-11-20T10:00:00Z")) => new Date(base.getTime() + m * 60_000);

const fixie: Actor = { type: "agent", agentId: "concierge" };
const guest: Actor = { type: "guest" };
const lena: Actor = { type: "staff", staffId: "s-lena", name: "Lena Meyer" };

function aCase(id: string, over: Partial<InsightCase> = {}): InsightCase {
  return { id, origin: "guest", status: "resolved", playbookId: "wifi_down", problem: "Wi-Fi down", ofApartment: true, unitCode: "LST-1", unitName: "Loft 1", conversationId: `cnv-${id}`, ticketIds: [], openedAt: min(0), ...over };
}
const ev = (at: Date, actor: Actor, payload: Record<string, unknown>, keys: Partial<Pick<InsightEvent, "caseId" | "conversationId" | "ticketId">> = {}): InsightEvent => ({
  at,
  actor,
  caseId: keys.caseId ?? null,
  conversationId: keys.conversationId ?? null,
  ticketId: keys.ticketId ?? null,
  payload: { id: "evt", at: at.toISOString(), actor, ...payload } as DomainEvent,
});
const msg = (at: Date, actor: Actor, conversationId: string, role: "guest" | "agent" | "staff") =>
  ev(at, actor, { type: "message.received", conversationId, messageId: "m", role, audience: "everyone", internal: false }, { conversationId });
const status = (at: Date, actor: Actor, caseId: string, to: string) => ev(at, actor, { type: "case.status_changed", caseId, from: "triage", to }, { caseId });

function input(over: Partial<InsightInput>): InsightInput {
  return { from: FROM, to: NOW, cases: [], events: [], conversationIds: new Set(), refunds: [], lateTeams: [], ...over };
}

describe("median", () => {
  it("is the middle value, or the mean of the two middle ones", () => {
    expect(median([])).toBeNull();
    expect(median([30, 10, 20])).toBe(20);
    expect(median([40, 10, 20, 30])).toBe(25);
  });
});

describe("insights", () => {
  it("counts guest cases opened in the window, still open now whenever opened, and closed in the window", () => {
    const v = insightsOf(
      input({
        cases: [
          aCase("new-open", { status: "in_progress" }),
          aCase("new-closed"),
          aCase("old-open", { status: "escalated", openedAt: min(-60 * 24 * 40) }),
          aCase("old-closed-now", { openedAt: min(-60 * 24 * 40) }),
          aCase("closed-long-ago", { openedAt: min(-60 * 24 * 40) }),
          aCase("team-open", { origin: "team", status: "in_progress" }),
        ],
        events: [status(min(-60 * 24 * 39), fixie, "closed-long-ago", "resolved"), status(min(9), fixie, "new-closed", "resolved"), status(min(9), lena, "old-closed-now", "resolved")].sort(
          (x, y) => x.at.getTime() - y.at.getTime(),
        ),
      }),
    );
    expect(v.cases).toEqual({ opened: 2, open: 2, closed: 2 });
    expect(v.cases.closed).toBe(v.fixieResolved.closed);
  });

  it("counts guest cases Fixie closed alone against all guest cases closed in the window", () => {
    const solo = aCase("a");
    const helped = aCase("b");
    const old = aCase("c", { openedAt: min(-60 * 24 * 40) });
    const team = aCase("d", { origin: "team" });
    const v = insightsOf(
      input({
        cases: [solo, helped, old, team],
        events: [
          status(min(9), fixie, "a", "resolved"),
          msg(min(5), lena, "cnv-b", "staff"),
          status(min(9), fixie, "b", "resolved"),
          status(min(-60 * 24 * 39), fixie, "c", "resolved"),
          status(min(9), lena, "d", "resolved"),
        ].sort((x, y) => x.at.getTime() - y.at.getTime()),
      }),
    );
    expect(v.fixieResolved).toEqual({ closed: 2, byFixie: 1 });
  });

  it("times Fixie from a guest's first unanswered message to its answer, and a colleague from the hand-over to picking it up", () => {
    const c = aCase("a", { status: "in_progress" });
    const v = insightsOf(
      input({
        cases: [c],
        conversationIds: new Set(["cnv-a", "cnv-x"]),
        events: [
          msg(min(0), guest, "cnv-a", "guest"),
          msg(min(0.5), guest, "cnv-a", "guest"),
          msg(min(1), fixie, "cnv-a", "agent"),
          status(min(2), fixie, "a", "escalated"),
          ev(min(2), lena, { type: "ticket.created", ticketId: "job-1", caseId: "a" }, { caseId: "a", ticketId: "job-1" }),
          msg(min(3), guest, "cnv-x", "guest"),
          msg(min(6), fixie, "cnv-x", "agent"),
          msg(min(10), guest, "cnv-a", "guest"),
          msg(min(32), lena, "cnv-a", "staff"),
        ],
      }),
    );
    expect(v.firstResponse.fixie).toEqual({ medianS: 120, count: 2 });
    expect(v.firstResponse.colleague).toEqual({ medianS: 30 * 60, count: 1 });
  });

  it("times report to fixed per problem, slowest first, for cases a person worked on, reported and closed in the window", () => {
    const joined = (at: Date, conversationId: string) => ev(at, lena, { type: "conversation.members_changed", conversationId, memberId: "s-lena", memberName: "Lena Meyer", joined: true }, { conversationId });
    const v = insightsOf(
      input({
        cases: [aCase("a"), aCase("b"), aCase("c", { playbookId: "no_heating", problem: "No heating" }), aCase("solo")],
        events: [
          joined(min(5), "cnv-a"),
          status(min(10), fixie, "a", "resolved"),
          joined(min(5), "cnv-b"),
          status(min(30), fixie, "b", "resolved"),
          status(min(120), lena, "c", "closed"),
          status(min(2), fixie, "solo", "resolved"),
        ].sort((x, y) => x.at.getTime() - y.at.getTime()),
      }),
    );
    expect(v.fixieResolved).toEqual({ closed: 4, byFixie: 1 });
    expect(v.fixTime).toMatchObject({ medianS: 30 * 60, count: 3 });
    expect(v.fixTime.byProblem).toEqual([
      { playbookId: "no_heating", problem: "No heating", medianS: 120 * 60, count: 1 },
      { playbookId: "wifi_down", problem: "Wi-Fi down", medianS: 20 * 60, count: 2 },
    ]);
  });

  it("adds refunds up by who decided them", () => {
    const v = insightsOf(input({ refunds: [{ decider: "team", amountCents: 2500 }, { decider: "lead", amountCents: 12000 }, { decider: "team", amountCents: 1000 }] }));
    expect(v.refunds).toEqual({ count: 3, totalCents: 15500, team: { count: 2, totalCents: 3500 }, lead: { count: 1, totalCents: 12000 } });
  });

  it("lists apartments with two or more cases of one problem of the place, leaving out the stay's own", () => {
    const v = insightsOf(
      input({
        cases: [aCase("a"), aCase("b"), aCase("c", { unitCode: "LST-2" }), aCase("d", { playbookId: "other", ofApartment: false }), aCase("e", { playbookId: "other", ofApartment: false })],
      }),
    );
    expect(v.clusters).toEqual([{ unitCode: "LST-1", unitName: "Loft 1", playbookId: "wifi_down", problem: "Wi-Fi down", cases: 2 }]);
  });

  it("counts late jobs by team, the most first", () => {
    const v = insightsOf(input({ lateTeams: ["cleaning", "property_management", "property_management"] }));
    expect(v.lateJobs).toEqual({ total: 3, byTeam: [{ team: "property_management", count: 2 }, { team: "cleaning", count: 1 }] });
  });
});
