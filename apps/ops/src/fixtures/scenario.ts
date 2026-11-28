import { ApiError, FIXTURE_SCENARIO } from "@/lib/api";
import type { FixtureRoute } from "@/lib/fixture-api";

/**
 * The shell's `?fixture=` scenarios for the reference pages and documents: `loading` never answers
 * a read, `offline` fails it as if the api were not reached, `empty` answers a list with nothing
 * (`empty` in the route says what nothing is; reads of one thing stay as they are).
 */
export function withScenario(routes: (FixtureRoute & { empty?: unknown })[]): FixtureRoute[] {
  return routes.map(({ empty, ...r }) => ({
    ...r,
    handle: (m, req) => {
      if (req.method === "GET" && FIXTURE_SCENARIO === "loading") return new Promise(() => {});
      if (FIXTURE_SCENARIO === "offline") throw new ApiError(0, "No connection");
      if (req.method === "GET" && FIXTURE_SCENARIO === "empty" && empty !== undefined) return structuredClone(empty);
      return r.handle(m, req);
    },
  }));
}
