import type { DesignFixture } from "@/lib/fixture-api";

import { caseRoutes } from "./case-wifi";

/** Design fixture `design-G3-1b`: card 1b of the team panel, after Fixie wrote the refund. */
export const design: DesignFixture = {
  clock: "2025-11-27T19:55:00+01:00",
  persona: "lena",
  routes: caseRoutes({ later: true }),
};
