import type { Map as MapLibre } from "maplibre-gl";
import { useEffect, useReducer, useState } from "react";

import { FIXTURE_SCENARIO } from "@/lib/api";

/**
 * The hook a page's map uses: small, so the pages load it at once; MapLibre comes only with
 * `street-map.tsx`, loaded when a street map is shown.
 */

/**
 * A city's street map for a page that draws its own markers on it (the Board's map, the apartments'
 * map): the map's key, its `onView` to hand to `StreetMap`, and where a point is on the screen once the
 * map is up (null until then: the page keeps its drawing).
 */
export function useStreetMap(city: string) {
  // The design fixtures compare the drawn map (their references mask the base map): no street map there.
  const cityKey = FIXTURE_SCENARIO.startsWith("design-") || !city ? null : city.toLowerCase();
  const [street, setStreet] = useState<MapLibre | null>(null);
  const [, moved] = useReducer((n: number) => n + 1, 0);
  useEffect(() => setStreet(null), [cityKey]);
  const onView = (m: MapLibre) => {
    setStreet(m);
    moved();
  };
  const on = !!(cityKey && street);
  return {
    cityKey,
    onView,
    on,
    project: (lat: number, lng: number) => (on ? street!.project([lng, lat]) : null),
  };
}
