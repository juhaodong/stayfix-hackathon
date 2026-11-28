import type { DesignFixture } from "@/lib/fixture-api";

import { catalogueRoute, teamsRoute } from "./playbooks-common";

/** Design fixture `design-P2-getting-in`: the lanes of Getting in with the design's sample counts. */
export const design: DesignFixture = {
  clock: "2026-11-27T19:55:00+01:00",
  persona: "lena",
  routes: [
    teamsRoute,
    catalogueRoute("getting_in", 71, {
      total: 71,
      worked: 60,
      stillNotWorking: 8,
      askedForPerson: 3,
      steps: { answers: { total: 71, worked: 60, failed: 8, person: 3 }, self_serve: { total: 8, worked: 5, failed: 3, person: 0 } },
      ends: { "goes_to@rules:1": 3, "answered@answers": 60, "answered@self_serve": 5, "fixed_confirmed@handover": 6 },
    }),
  ],
};
