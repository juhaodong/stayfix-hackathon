import type { CaseWork, FixCallout } from "@stayfix/contracts";
import { describe, expect, it } from "vitest";

import { DETAILS, LIFT_APPROVED } from "@/fixtures/cases";
import { viewOfDetail, workOfDetail } from "@/fixtures/case-view";

import { toPanelCase } from "./panel-case";

/**
 * The adapter builds the panel's shape from the view, the Work and the papers; nothing
 * of a callout, a step, a next job or a paper is lost on the way.
 */
describe("toPanelCase", () => {
  const NOW = "2026-11-27T19:55:00.000Z";

  it("gives every fixture case back as it was: card, room, status, Work, papers, group", () => {
    for (const d of [...Object.values(DETAILS), LIFT_APPROVED]) {
      const back = toPanelCase(viewOfDetail(d, NOW), workOfDetail(d), d.documents);
      const { basedOn: _b, ...rest } = back;
      expect(rest).toEqual({
        ...d,
        closed: !!d.closed,
        guestNowIn: d.guestNowIn ?? null,
        jobTitles: d.jobTitles ?? [],
        unitCode: d.unitCode ?? "",
        group: { members: d.group?.members ?? [], events: d.group?.events ?? [], ...(d.group?.jobs ? { jobs: d.group.jobs } : {}) },
        fix: { ...d.fix, lead: d.fix.lead ?? null, lines: d.fix.lines ?? [], main: d.fix.main ?? null },
      });
    }
  });

  it("passes every kind of callout through untouched (owner's OK, refund, suggestion, who takes it, hold with the guest, not fixed, the guest's answer)", () => {
    const kinds = ["nothing_needed", "owner_approval", "refund_request", "suggestion", "unassigned", "hold_with_guest", "not_fixed", "guest_answered"] as const;
    const callouts = kinds.map((kind) => ({ kind, marker: `callout-${kind}` }) as unknown as FixCallout);
    const d = Object.values(DETAILS)[0]!;
    const work: CaseWork = { ...workOfDetail(d), callouts, lead: "callout-not_fixed" };
    const back = toPanelCase(viewOfDetail(d, NOW), work, d.documents);
    expect(back.fix.callouts).toEqual(callouts);
    expect(back.fix.lead).toBe("callout-not_fixed");
  });
});
