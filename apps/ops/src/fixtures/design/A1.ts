import type { DesignFixture } from "@/lib/fixture-api";

import { apartmentRoutes, clock } from "./apartments-common";

/** Design fixture `design-A1`: Berlin's apartments as the design's list shows them. */
export const design: DesignFixture = { clock, persona: "jonas", routes: apartmentRoutes };
