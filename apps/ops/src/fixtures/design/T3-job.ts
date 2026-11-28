import type { JobVisit } from "@stayfix/contracts";

import type { DesignFixture } from "@/lib/fixture-api";

/** The visit booked for "Swap the router": what the group's job card shows. */
export const swapRouterVisit: JobVisit = {
  start: "2026-11-28T09:00:00.000Z",
  end: "2026-11-28T10:00:00.000Z",
  when: "Sat 28 Nov, 10:00–11:00 · 45 min",
  entry: "Anna lets you in · key allowed if she is out",
  key: "From the local team's box at Neubaugasse 12",
  status: "booked",
};

/** Design fixture `design-T3-job`: the group's job card with the visit, the right panel. */
export const design: DesignFixture = { clock: "2026-11-27T19:55:00+01:00", persona: "jonas", routes: [] };
