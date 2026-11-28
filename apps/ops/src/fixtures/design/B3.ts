import type { DesignFixture } from "@/lib/fixture-api";

import { boardRoutes } from "./board-common";
import { caseRoutes } from "./case-wifi";

/** Design fixture `design-B3`: the Board with SF-813's case (VIE-NEU-101 · C-124) open beside it as the case group. */
export const design: DesignFixture = { clock: "2026-11-27T19:55:00+01:00", persona: "jonas", routes: [...boardRoutes, ...caseRoutes({ later: false })] };
