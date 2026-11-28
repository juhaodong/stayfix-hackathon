import { ApiError } from "@/lib/api";
import type { FixtureRoute } from "@/lib/fixture-api";

import { withScenario } from "./scenario";

/**
 * Ticket commands with fixtures: they succeed, except in the `offline` scenario, where they fail as
 * the api would when it is not reached (to see "Mark as fixed" fail). `?fixture=offline`.
 */
export const fixtureRoutes: FixtureRoute[] = withScenario([
  {
    method: "POST",
    path: /^\/jobs\/([^/]+)\/(move|set-eta|assign|take)$/,
    handle: ([, id]) => {
      if (!id) throw new ApiError(404, "Job not found");
      return {};
    },
  },
]);
