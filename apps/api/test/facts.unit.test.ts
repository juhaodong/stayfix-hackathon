/** The facts API's `workFactsOf`, with a case and for a job without one (a building's or a team's job). */
import { describe, expect, it } from "vitest";
import { workFactsOf, type TicketFacts } from "../src/read/facts.js";

const now = new Date("2026-11-28T10:00:00Z");
const job = (over: Partial<TicketFacts> = {}): TicketFacts =>
  ({ id: "t1", key: "SF-1", title: "Lift door", status: "todo", assignee: null, dueAt: null, slaBreachedAt: null, createdAt: new Date("2026-11-28T08:00:00Z"), blockedAt: null, blockReason: null, ownerApproval: null, ownerName: null, ...over }) as TicketFacts;

describe("workFactsOf without a case (a building's or a team's job)", () => {
  it("says late, on hold and the owner's OK by the same rules, and never that a guest waits", () => {
    expect(workFactsOf(null, job(), now)).toEqual({ late: false, lateSince: null, guestWaitingSince: null, onHold: null, waitsForOwner: null, untaken: true });
    const late = workFactsOf(null, job({ dueAt: new Date("2026-11-28T09:00:00Z"), assignee: "Erik Lange" }), now);
    expect(late).toMatchObject({ late: true, lateSince: "2026-11-28T09:00:00.000Z", untaken: false, guestWaitingSince: null });
    const held = workFactsOf(null, job({ status: "blocked", blockedAt: new Date("2026-11-28T09:30:00Z"), blockReason: "Part ordered", assignee: "Erik Lange" }), now);
    expect(held.onHold).toEqual({ since: "2026-11-28T09:30:00.000Z", reason: "Part ordered" });
    const owner = workFactsOf(null, job({ status: "blocked", ownerName: "Helga Weber", ownerApproval: { status: "pending", amountEur: 640, requestedAt: "2026-11-28T09:00:00.000Z" } as TicketFacts["ownerApproval"] }), now);
    expect(owner.waitsForOwner).toEqual({ since: "2026-11-28T09:00:00.000Z", amountEur: 640 });
    expect(owner.onHold?.reason).toBe("Waiting for Helga Weber to approve €640");
  });

  it("with no job either, says nothing", () => {
    expect(workFactsOf(null, null, now)).toEqual({ late: false, lateSince: null, guestWaitingSince: null, onHold: null, waitsForOwner: null, untaken: false });
  });
});
