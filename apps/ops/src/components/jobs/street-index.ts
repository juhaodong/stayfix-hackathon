import { queryOptions, useQuery } from "@tanstack/react-query";
import type { Map as MapLibre } from "maplibre-gl";
import { useEffect, useReducer, useState } from "react";

import { FIXTURE_SCENARIO } from "@/lib/api";

/**
 * Which cities have street tiles, and the hook a page's map uses: small, so the pages load it
 * at once; MapLibre and the style come only with `street-map.tsx`, loaded when a street map is shown.
 */

export type Box = { west: number; east: number; north: number; south: number };
/** `/tiles/cities.json`: which cities have tiles, and their boxes (absent: nobody ran the script). */
export type TileIndex = { build: string; minZoom: number; maxZoom: number; cities: Record<string, Box> };

export const tileIndexQuery = queryOptions({
  queryKey: ["map-tiles"],
  queryFn: async (): Promise<TileIndex | null> => {
    // The design fixtures compare the drawn map (their references mask the base map): no street map there.
    if (FIXTURE_SCENARIO.startsWith("design-")) return null;
    const res = await fetch("/tiles/cities.json").catch(() => null);
    if (!res?.ok || !res.headers.get("content-type")?.includes("json")) return null;
    return (await res.json()) as TileIndex;
  },
  staleTime: Infinity,
  retry: false,
});

/** The tiles' key of a city as the Board names it ("Berlin" → "berlin"), when it has tiles. */
export function tileKeyOf(index: TileIndex | null | undefined, city: string): string | null {
  const key = city.toLowerCase();
  return index?.cities[key] ? key : null;
}

/**
 * A city's street map for a page that draws its own markers on it (the Board's map, the apartments'
 * map): whether the city has tiles, the map's `onView` to hand to `StreetMap`, and where a point is on
 * the screen once the map is up (null while there is no street map: the page keeps its drawing).
 */
export function useStreetMap(city: string) {
  const { data: index } = useQuery(tileIndexQuery);
  const tileKey = tileKeyOf(index, city);
  const [street, setStreet] = useState<MapLibre | null>(null);
  const [, moved] = useReducer((n: number) => n + 1, 0);
  useEffect(() => setStreet(null), [tileKey]);
  const onView = (m: MapLibre) => {
    setStreet(m);
    moved();
  };
  const on = !!(tileKey && index && street);
  return {
    tileKey,
    index: index ?? null,
    onView,
    on,
    project: (lat: number, lng: number) => (on ? street!.project([lng, lat]) : null),
  };
}
