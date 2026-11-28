/**
 * The street map's base map: OpenFreeMap's hosted vector styles (OpenStreetMap data, no key, use
 * allowed for apps like this one), Positron by day and Dark by night. The style carries its own
 * credit (OpenFreeMap, OpenMapTiles, OpenStreetMap), which MapLibre shows in the map's corner.
 */
export const BASEMAP_HOST = "https://tiles.openfreemap.org";

export const streetStyleUrl = (dark: boolean) => `${BASEMAP_HOST}/styles/${dark ? "dark" : "positron"}`;
