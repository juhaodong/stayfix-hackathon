import type { PlaybookDetail, PlaybookProposal } from "@stayfix/contracts";
import type { Playbook } from "@stayfix/playbook";

import type { DesignFixture } from "@/lib/fixture-api";

import { hotWaterRoute, teamsRoute } from "./playbooks-common";

/**
 * Design fixture `design-P5-ask-fixie`: Jonas
 * edits No hot water with Fixie beside it: the draft Fixie wrote has the two changes the design draws
 * (the F28 rule, and what the guest reads when the job opens), and the suggestion it came from is that draft.
 */
const draftRoute = {
  path: hotWaterRoute.path,
  handle: async () => {
    const d = (await hotWaterRoute.handle()) as PlaybookDetail;
    const f28 = d.proposals.find((p) => p.id === "prop_f28")!;
    const base = f28.draft as Playbook;
    const draft: PlaybookProposal = {
      ...f28,
      id: "draft_f28",
      kind: "edit",
      writtenWith: "fixie",
      author: { type: "staff", staffId: "jonas", name: "Jonas Becker" },
      draft: {
        ...base,
        // The design's steps line names the rule's exception; its job line gets "Most come the same day."
        ...(base.selfServe ? { selfServe: { ...base.selfServe, summary: "Find the boiler, check the pressure, reset it (not with F28), run the tap" } } : {}),
        guestComms: { ...base.guestComms, escalated: `${base.guestComms.escalated} Most come the same day.` },
      },
    };
    return { ...d, proposals: [], draft } satisfies PlaybookDetail;
  },
};

export const design: DesignFixture = { clock: "2026-11-27T19:55:00+01:00", persona: "jonas", routes: [draftRoute, teamsRoute] };
