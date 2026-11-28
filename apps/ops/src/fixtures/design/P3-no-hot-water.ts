import type { DesignFixture } from "@/lib/fixture-api";

import { hotWaterRoute, teamsRoute } from "./playbooks-common";

/** Design fixture `design-P3-no-hot-water`: No hot water with the design's numbers. */
export const design: DesignFixture = { clock: "2026-11-27T19:55:00+01:00", persona: "lena", routes: [hotWaterRoute, teamsRoute] };
