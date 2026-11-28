import type { PlaybookProposal } from "@stayfix/contracts";

import type { DesignFixture } from "@/lib/fixture-api";

import { proposals } from "../playbooks";

/** Design fixture `design-P1`: the catalogue as the design shows it, with its two suggestions (F28, the refund amount). */
export const design: DesignFixture = {
  clock: "2026-11-27T19:55:00+01:00",
  persona: "lena",
  routes: [{ path: /^\/playbooks\/proposals$/, handle: (): PlaybookProposal[] => proposals.filter((p) => p.id === "prop_f28" || p.id === "prop_refund_amount") }],
};
