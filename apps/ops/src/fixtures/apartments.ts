import type { Manager } from "@stayfix/contracts";

import { ApiError } from "@/lib/api";
import type { FixtureRoute } from "@/lib/fixture-api";

import { ACCESS, CALENDAR, DETAILS, TEAMS, VIEW } from "./design/apartment-detail-common";
import { CITIES, ROWS } from "./design/apartments-common";
import { withScenario } from "./scenario";

/**
 * The apartments the fixtures answer (the live shapes): Berlin's rows and the cities from the
 * design's sample data, and BER-KRZ-101's page and tabs. Another apartment's page is a 404.
 */
export const managers: Manager[] = [
  { id: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", name: "Arbio", kind: "first_party" },
  { id: "m_isar", name: "Isar Homes GmbH", kind: "third_party" },
];

const PAGE: Record<string, unknown> = { "": VIEW, calendar: CALENDAR, teams: TEAMS, details: DETAILS, access: ACCESS };

export const fixtureRoutes: FixtureRoute[] = withScenario([
  // `?manager=` filters, as the api does.
  { empty: [], path: /^\/apartments$/, handle: (_m, { url }) => structuredClone(ROWS.filter((r) => !url.searchParams.get("manager") || r.managedBy.id === url.searchParams.get("manager"))) },
  { empty: [], path: /^\/apartments\/cities$/, handle: () => structuredClone(CITIES) },
  {
    path: /^\/apartments\/([^/]+)(?:\/(calendar|teams|details|access))?$/,
    handle: ([, code, part]) => {
      if (decodeURIComponent(code!).toUpperCase() !== VIEW.code) throw new ApiError(404, `No apartment ${decodeURIComponent(code!)}`);
      return structuredClone(PAGE[part ?? ""]);
    },
  },
  { empty: [], path: /^\/managers$/, handle: () => structuredClone(managers) },
]);
