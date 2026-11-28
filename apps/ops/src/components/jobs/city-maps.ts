/**
 * The Board's map: a simple drawing of each city, made here from real longitudes and
 * latitudes (rivers, parks, main roads, district names), so the map needs no tile service, no key and
 * no network, and the demo works offline. Not a street map: buildings and technicians are placed on
 * it by their coordinates.
 */
export type LngLat = [number, number];
export type CityMap = {
  /** West, east longitude; north, south latitude. */
  bounds: { west: number; east: number; north: number; south: number };
  water: { line: LngLat[]; wide?: boolean }[];
  parks: LngLat[][];
  roads: LngLat[][];
  labels: { name: string; at: LngLat }[];
};

export const CITY_MAPS: Record<string, CityMap> = {
  Berlin: {
    bounds: { west: 13.33, east: 13.47, north: 52.555, south: 52.47 },
    water: [
      { wide: true, line: [[13.3, 52.523], [13.33, 52.519], [13.345, 52.52], [13.37, 52.522], [13.385, 52.521], [13.395, 52.519], [13.405, 52.515], [13.415, 52.511], [13.43, 52.505], [13.445, 52.499], [13.46, 52.493], [13.48, 52.488]] },
      { line: [[13.3, 52.506], [13.35, 52.505], [13.37, 52.503], [13.39, 52.499], [13.41, 52.497], [13.43, 52.494], [13.445, 52.489], [13.48, 52.486]] },
    ],
    parks: [
      [[13.335, 52.518], [13.372, 52.519], [13.376, 52.513], [13.372, 52.509], [13.335, 52.51]],
      [[13.425, 52.531], [13.44, 52.529], [13.442, 52.524], [13.427, 52.525]],
      [[13.432, 52.4985], [13.442, 52.495], [13.44, 52.4925], [13.43, 52.496]],
      [[13.385, 52.482], [13.415, 52.481], [13.418, 52.466], [13.39, 52.465]],
    ],
    roads: [
      [[13.377, 52.516], [13.4, 52.518], [13.413, 52.522], [13.44, 52.518], [13.47, 52.514]],
      [[13.38, 52.528], [13.4, 52.529], [13.415, 52.528], [13.43, 52.527]],
      [[13.388, 52.535], [13.389, 52.505], [13.39, 52.495]],
      [[13.375, 52.509], [13.4, 52.511], [13.415, 52.512]],
      [[13.33, 52.501], [13.37, 52.501], [13.4, 52.499], [13.42, 52.4995], [13.45, 52.502]],
      [[13.415, 52.528], [13.425, 52.545], [13.43, 52.56]],
      [[13.405, 52.53], [13.412, 52.545], [13.415, 52.56]],
      [[13.425, 52.492], [13.45, 52.478], [13.47, 52.465]],
      [[13.422, 52.49], [13.425, 52.465]],
      [[13.33, 52.527], [13.36, 52.526], [13.39, 52.532], [13.405, 52.532]],
      [[13.375, 52.509], [13.36, 52.495], [13.35, 52.47]],
      [[13.4, 52.505], [13.415, 52.501], [13.43, 52.497], [13.445, 52.493]],
    ],
    labels: [
      { name: "Mitte", at: [13.402, 52.523] },
      { name: "Kreuzberg", at: [13.395, 52.492] },
      { name: "Prenzlauer Berg", at: [13.43, 52.542] },
      { name: "Friedrichshain", at: [13.452, 52.512] },
      { name: "Neukölln", at: [13.445, 52.476] },
      { name: "Tiergarten", at: [13.352, 52.5145] },
      { name: "Moabit", at: [13.345, 52.532] },
      { name: "Schöneberg", at: [13.352, 52.488] },
    ],
  },
  Munich: {
    bounds: { west: 11.53, east: 11.63, north: 48.185, south: 48.12 },
    water: [{ wide: true, line: [[11.553, 48.1], [11.565, 48.115], [11.58, 48.128], [11.588, 48.135], [11.592, 48.145], [11.598, 48.155], [11.605, 48.17], [11.61, 48.19]] }],
    parks: [
      [[11.584, 48.145], [11.594, 48.147], [11.603, 48.163], [11.608, 48.18], [11.597, 48.181], [11.588, 48.162]],
      [[11.545, 48.152], [11.56, 48.152], [11.56, 48.146], [11.545, 48.146]],
    ],
    roads: [
      [[11.581, 48.142], [11.584, 48.16], [11.588, 48.19]],
      [[11.565, 48.145], [11.585, 48.144], [11.585, 48.135], [11.575, 48.13], [11.562, 48.133], [11.565, 48.145]],
      [[11.53, 48.175], [11.56, 48.176], [11.59, 48.173], [11.63, 48.17]],
      [[11.56, 48.161], [11.585, 48.158]],
      [[11.568, 48.15], [11.564, 48.19]],
      [[11.53, 48.14], [11.562, 48.139]],
      [[11.585, 48.138], [11.61, 48.14], [11.63, 48.145]],
      [[11.55, 48.12], [11.567, 48.131]],
    ],
    labels: [
      { name: "Schwabing", at: [11.578, 48.166] },
      { name: "Maxvorstadt", at: [11.57, 48.149] },
      { name: "Altstadt", at: [11.574, 48.138] },
      { name: "Englischer Garten", at: [11.598, 48.157] },
      { name: "Bogenhausen", at: [11.615, 48.148] },
      { name: "Neuhausen", at: [11.545, 48.158] },
      { name: "Haidhausen", at: [11.6, 48.128] },
    ],
  },
  Vienna: {
    bounds: { west: 16.3, east: 16.42, north: 48.235, south: 48.175 },
    water: [
      { line: [[16.34, 48.245], [16.36, 48.232], [16.37, 48.222], [16.38, 48.213], [16.39, 48.207], [16.405, 48.2], [16.42, 48.19]] },
      { wide: true, line: [[16.37, 48.26], [16.4, 48.24], [16.43, 48.22]] },
    ],
    parks: [
      [[16.395, 48.216], [16.42, 48.206], [16.42, 48.194], [16.404, 48.2]],
      [[16.36, 48.211], [16.366, 48.212], [16.366, 48.207], [16.36, 48.206]],
    ],
    roads: [
      [[16.36, 48.21], [16.363, 48.215], [16.372, 48.218], [16.381, 48.215], [16.384, 48.208], [16.378, 48.201], [16.368, 48.2], [16.36, 48.204], [16.36, 48.21]],
      [[16.335, 48.235], [16.338, 48.215], [16.34, 48.197], [16.36, 48.185], [16.39, 48.185]],
      [[16.36, 48.2], [16.34, 48.196], [16.315, 48.192]],
      [[16.35, 48.207], [16.349, 48.195]],
      [[16.36, 48.209], [16.33, 48.21], [16.3, 48.212]],
      [[16.384, 48.208], [16.42, 48.215]],
      [[16.372, 48.218], [16.37, 48.235]],
    ],
    labels: [
      { name: "Neubau", at: [16.343, 48.203] },
      { name: "Innere Stadt", at: [16.372, 48.21] },
      { name: "Leopoldstadt", at: [16.392, 48.222] },
      { name: "Josefstadt", at: [16.348, 48.213] },
      { name: "Mariahilf", at: [16.352, 48.193] },
      { name: "Prater", at: [16.41, 48.205] },
      { name: "Alsergrund", at: [16.357, 48.226] },
    ],
  },
};

/** The drawing's size for a city: 1000 wide, as tall as the city's real proportions. */
export function frameOf(m: CityMap): { width: number; height: number; x: (lng: number) => number; y: (lat: number) => number } {
  const { west, east, north, south } = m.bounds;
  const k = Math.cos((((north + south) / 2) * Math.PI) / 180);
  const width = 1000;
  const height = Math.round((width * (north - south)) / ((east - west) * k));
  return { width, height, x: (lng) => ((lng - west) / (east - west)) * width, y: (lat) => ((north - lat) / (north - south)) * height };
}

/** A city with no drawing (a new one in the data): a plain frame around its buildings. */
export function fallbackMap(points: { lat: number; lng: number }[]): CityMap {
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const pad = 0.02;
  return { bounds: { west: Math.min(...lngs) - pad, east: Math.max(...lngs) + pad, north: Math.max(...lats) + pad, south: Math.min(...lats) - pad }, water: [], parks: [], roads: [], labels: [] };
}
