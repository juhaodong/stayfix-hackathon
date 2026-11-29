import type { Insights } from "@stayfix/contracts";

import type { FixtureRoute } from "@/lib/fixture-api";

import { withScenario } from "./scenario";

/** GET /insights as the seeded world answers it. */
const insights: Insights = {
  from: "2026-10-30T12:00:00.000Z",
  to: "2026-11-29T12:00:00.000Z",
  days: 30,
  cases: { opened: 34, open: 9, closed: 20 },
  fixieResolved: { closed: 20, byFixie: 5 },
  firstResponse: { fixie: { medianS: 12, count: 41 }, colleague: { medianS: 360, count: 14 } },
  fixTime: {
    medianS: 7_800,
    count: 20,
    byProblem: [
      { playbookId: "no_hot_water", problem: "No hot water", medianS: 9_750, count: 6 },
      { playbookId: "other", problem: "Something else", medianS: 600, count: 9 },
      { playbookId: "wifi_down", problem: "Wi-Fi down", medianS: 540, count: 3 },
    ],
  },
  refunds: { count: 3, totalCents: 14_500, team: { count: 2, totalCents: 4_500 }, lead: { count: 1, totalCents: 10_000 } },
  clusters: [
    { unitCode: "LST-7302", unitName: "Lindenhof Balcony 21", playbookId: "no_hot_water", problem: "No hot water", cases: 3 },
    { unitCode: "LST-7304", unitName: "Lindenhof Loft 31", playbookId: "no_hot_water", problem: "No hot water", cases: 2 },
  ],
  lateJobs: { total: 19, byTeam: [{ team: "guest_communication", count: 14 }, { team: "property_management", count: 5 }] },
};

export const fixtureRoutes: FixtureRoute[] = withScenario([{ empty: { ...insights, clusters: [], lateJobs: { total: 0, byTeam: [] } }, path: /^\/insights$/, handle: () => structuredClone(insights) }]);
