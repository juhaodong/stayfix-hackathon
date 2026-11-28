import type { DesignFixture } from "@/lib/fixture-api";

import { clock, detailRoutes } from "./apartment-detail-common";

/** Design fixture `design-A6-teams`: BER-KRZ-101's page as the apartment design shows it. */
export const design: DesignFixture = { clock, persona: "jonas", routes: detailRoutes };
