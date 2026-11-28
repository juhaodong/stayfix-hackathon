import type { PlaybookDetail, Team } from "@stayfix/contracts";
import { catalogueEntry, type FlowStats } from "@stayfix/playbook";

import type { FixtureRequest } from "@/lib/fixture-api";

import { fixtureRoutes } from "../playbooks";
import { teams } from "../teams";

/**
 * Shared by the Playbook design fixtures: the ordinary playbook fixtures, with
 * the design's own numbers where it shows some (No hot water used in 41 cases, the steps worked 17 times).
 */
// Each design fixture writes its clock out (2026-11-27T19:55+01:00).

const ordinary = (path: string) => {
  const url = new URL(path, "http://fixtures");
  const req: FixtureRequest = { method: "GET", url, body: {} };
  for (const r of fixtureRoutes) {
    const m = url.pathname.match(r.path);
    if (m && (r.method ?? "GET") === "GET") return r.handle(m, req);
  }
  return null;
};

/** No hot water as the design draws it: 41 cases in the last 30 days, and how they went. */
export const hotWaterRoute = {
  path: /^\/playbooks\/no_hot_water$/,
  handle: async () => {
    const d = (await ordinary("/playbooks/no_hot_water")) as PlaybookDetail;
    return {
      ...d,
      summary: { ...d.summary, cases: 41 },
      history: [],
      flowStats: {
        total: 41,
        worked: 17,
        stillNotWorking: 21,
        askedForPerson: 3,
        ends: { "fixed_confirmed@self_serve": 17, "fixed_confirmed@fix_boiler": 19, "moved@fix_boiler": 3, "refund_sent@fix_boiler": 2, "checked@precheck_next_arrival": 11 },
      },
    } satisfies PlaybookDetail;
  },
};

/** The teams with guest communication's people as the design names them: Lena on duty, Jonas leading. */
export const teamsRoute = {
  path: /^\/teams$/,
  handle: () =>
    teams.map((t): Team =>
      t.kind === "guest_communication"
        ? { ...t, people: [{ id: "jonas", name: "Jonas Becker" }, { id: "lena", name: "Lena Meyer" }], leadId: "jonas", onDutyId: "lena" }
        : t,
    ),
};

/**
 * A catalogue-only playbook with the design's sample counts. The live api has none for it while
 * the engine does not run it (it answers 404, and the page shows "—").
 */
export const catalogueRoute = (id: string, cases: number, flowStats: FlowStats) => ({
  path: new RegExp(`^/playbooks/${id}$`),
  handle: async () => {
    const base = (await ordinary("/playbooks/no_hot_water")) as PlaybookDetail;
    const p = catalogueEntry(id)!;
    return {
      ...base,
      summary: { ...base.summary, id, title: p.title, cases },
      playbook: p,
      chapters: [],
      revision: null,
      history: [],
      flowStats,
    } satisfies PlaybookDetail;
  },
});
