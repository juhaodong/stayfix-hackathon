import type { Team, TeamWork } from "@stayfix/contracts";

import type { FixtureRoute } from "@/lib/fixture-api";

import { withScenario } from "./scenario";

/** The design's teams as GET /teams answers: people, the line, the work, the word, the tone. */
const none: TeamWork = { guestsWaiting: 0, toPickUp: 0, inProgress: 0, blocked: 0, late: 0 };
const team = (t: Pick<Team, "id" | "kind" | "name" | "city" | "line" | "word" | "tone"> & { managerId?: string; work?: Partial<TeamWork>; about?: string }): Team => ({
 
  managerId: t.managerId ?? "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f",
  about: t.about ?? null,
  ...t,
  work: { ...none, ...t.work },
});

export const teams: Team[] = [
  team({ id: "guest-comms", kind: "guest_communication", name: "Guest Communication", city: null, line: "Lena Meyer is on tonight.", work: { guestsWaiting: 1 }, word: "1 guest waiting", tone: "alert" }),
  team({ id: "maint-berlin", kind: "property_management", name: "Maintenance Berlin", city: "Berlin", line: "Jonas Becker leads. Hannes Haas, Tom Weber.", work: { toPickUp: 1, inProgress: 1 }, word: "1 to pick up", tone: "strong" }),
  team({ id: "cleaning-berlin", kind: "cleaning", name: "Cleaning Berlin", city: "Berlin", line: "Marta Kowalski and 4 others.", work: { inProgress: 1 }, word: "1 in progress", tone: "quiet" }),
  team({ id: "local-berlin", kind: "property_management", name: "Local team Berlin", city: "Berlin", line: "Check-ins, keys, checks before arrival.", about: "Check-ins, keys, checks before arrival.", work: { toPickUp: 2 }, word: "2 to pick up", tone: "strong" }),
  team({ id: "building-berlin", kind: "property_management", name: "Building services", city: "Berlin", line: "Erik Lange. Lifts, hallways, shared heating.", work: { blocked: 1 }, word: "1 blocked", tone: "alert" }),
  team({ id: "isar-maint", kind: "property_management", name: "Isar Homes Maintenance", city: "Munich", managerId: "m_isar", line: "David Thaler. Works for Isar Homes.", word: "Nothing open", tone: "quiet" }),
  team({ id: "local-vienna", kind: "property_management", name: "Local team Vienna", city: "Vienna", line: "Check-ins, keys and small repairs.", word: "Nothing open", tone: "quiet" }),
];

export const fixtureRoutes: FixtureRoute[] = withScenario([
  // `?manager=` filters, as the api does.
  { empty: [], path: /^\/teams$/, handle: (_m, { url }) => structuredClone(url.searchParams.get("manager") ? teams.filter((t) => t.managerId === url.searchParams.get("manager")) : teams) },
]);
