import type { PlaybookProposal } from "@stayfix/contracts";

import type { DesignFixture } from "@/lib/fixture-api";

import { proposals } from "../playbooks";

/** At a time on a day before the design's clock (Fri 27 Nov 2026). */
const day = (daysBefore: number, hhmm: string) => new Date(`2026-11-${String(27 - daysBefore).padStart(2, "0")}T${hhmm}:00+01:00`).toISOString();
const cases = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => `${prefix}_${i + 1}`);

/** The design's list: F28 today, the refund amount yesterday, the hob on Monday; two decided with their cases. */
const WHEN: Record<string, Partial<PlaybookProposal>> = {
  prop_f28: { createdAt: day(0, "07:00") },
  prop_refund_amount: { createdAt: day(1, "07:00"), caseIds: cases(9, "case_refund") },
  prop_hob: { createdAt: day(4, "07:00") },
  prop_router_photo: { createdAt: day(3, "07:00"), decidedAt: day(2, "09:00"), caseIds: cases(7, "case_wifi") },
  prop_locksmith: { createdAt: day(2, "07:00"), decidedAt: day(1, "09:00"), caseIds: cases(4, "case_lock") },
};

/** Design fixture `design-P4`: Suggestions with the design's sample data. */
export const design: DesignFixture = {
  clock: "2026-11-27T19:55:00+01:00",
  persona: "lena",
  routes: [{ path: /^\/playbooks\/proposals$/, handle: () => proposals.filter((p) => WHEN[p.id]).map((p) => ({ ...structuredClone(p), ...WHEN[p.id] })) }],
};
