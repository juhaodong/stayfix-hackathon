import type { DesignFixture } from "@/lib/fixture-api";

import { caseRoutes } from "./case-wifi";

/** Design fixture `design-G2-live`: the live route, the panel at 19:45, the team panel closed, Lena asking Fixie privately. */
export const design: DesignFixture = {
  clock: "2025-11-27T19:55:00+01:00",
  persona: "lena",
  routes: caseRoutes({ later: false, withPrivate: true }),
};
