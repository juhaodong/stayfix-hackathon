import type { DesignFixture } from "@/lib/fixture-api";

import { clock, detailRoutes } from "./apartment-detail-common";

/** `design-A4-closed`: A4's month with no popover open, so the clickable audit reaches every chip. Not a design frame. */
export const design: DesignFixture = { clock, persona: "jonas", routes: detailRoutes };
