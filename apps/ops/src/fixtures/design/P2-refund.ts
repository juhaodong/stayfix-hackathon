import type { DesignFixture } from "@/lib/fixture-api";

import { catalogueRoute, teamsRoute } from "./playbooks-common";

/** Design fixture `design-P2-refund`: the lanes of Refund request with the design's sample counts. */
export const design: DesignFixture = {
  clock: "2026-11-27T19:55:00+01:00",
  persona: "lena",
  routes: [
    teamsRoute,
    catalogueRoute("refund_request", 23, { total: 23, worked: 0, stillNotWorking: 0, askedForPerson: 0, ends: { "answered@rules": 5, "refund_sent@papers": 12, "no_refund@papers": 6 } }),
  ],
};
