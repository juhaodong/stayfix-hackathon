#!/usr/bin/env node
/**
 * The Board's street maps: vector tiles for Berlin, Munich and
 * Vienna, z10–z15 (the builds' deepest; the map zooms closer from it), cut from one pinned Protomaps build (OpenStreetMap data, © OpenStreetMap
 * contributors, ODbL), and the glyphs and sprites the grey style needs for street names. Nothing else.
 *
 *   node scripts/map-tiles.mjs            download into apps/ops/public/tiles/ and check every checksum
 *   node scripts/map-tiles.mjs --record   download into a fresh directory, print the checksums to paste
 *                                         into CHECKSUMS below, and delete it again: it never installs
 *                                         (only when the pinned build changes; then run without it)
 *
 * Where it comes from:
 * - Tiles: `https://build.protomaps.com/<BUILD>.pmtiles`, read with HTTP range requests (the `pmtiles`
 *   library); only the tiles inside each city's box are fetched, written as `<city>/<z>/<x>/<y>.mvt`
 *   (uncompressed, so the console's dev server and any static host can serve them as they are).
 *   Protomaps keeps about 60 days of builds: when BUILD is gone, pin a newer one and run --record.
 * - Glyphs and sprites: `protomaps/basemaps-assets` at one commit (ASSETS), the Latin ranges only.
 *
 * The files stay out of git (`apps/ops/public/tiles/` is ignored). A city without tiles keeps the
 * drawn map (`components/jobs/city-maps.ts`); `tiles/cities.json` says which cities have them.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { FetchSource, PMTiles } from "pmtiles";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "apps/ops/public/tiles");
const BUILD = "20261127";
const TILES_URL = `https://build.protomaps.com/${BUILD}.pmtiles`;
const ASSETS = "028c18f713baecad011301ff7a69acc39bcc2ae7";
const ASSETS_URL = `https://raw.githubusercontent.com/protomaps/basemaps-assets/${ASSETS}`;
const MIN_ZOOM = 10;
/** The Protomaps builds stop at z15; the map draws closer zooms from them. */
const MAX_ZOOM = 15;

/** Each city's box: the drawn map's bounds (city-maps.ts) with about 2 km around them. */
const CITIES = {
  berlin: { west: 13.3, east: 13.5, north: 52.575, south: 52.45 },
  munich: { west: 11.5, east: 11.66, north: 48.2, south: 48.105 },
  vienna: { west: 16.27, east: 16.45, north: 48.25, south: 48.16 },
};
const FONTS = ["Noto Sans Regular", "Noto Sans Medium", "Noto Sans Italic"];
/** Latin-1 (ä ö ü ß é), Latin Extended-A (ł ő č), general punctuation (– · ’ …). */
const RANGES = ["0-255", "256-511", "8192-8447"];
const SPRITES = ["grayscale", "dark"].flatMap((s) => [`${s}.json`, `${s}.png`, `${s}@2x.json`, `${s}@2x.png`]);

/** SHA-256 of each city's tiles (over the sorted list of `path sha256`) and of each asset file; recorded from build 20261127 on 2026-11-28. */
const CHECKSUMS = {
  tiles: {
    "berlin": "259fbd2c9cd6a70bae7c07af3c762b032dd4ea2103e4e4ff9735863b20108bbf",
    "munich": "391e05a071628d761f0daa9c071a8af3f794345cf45c753e9e7b6dc1dd19d97e",
    "vienna": "5e506de00adf14c4bfe2462e7266f794e782f47f6d32bd1540ab8a1cf73311f5"
  },
  assets: {
    "fonts/Noto Sans Regular/0-255.pbf": "62c6d49b15fa836eb6aa45e259c7ca6762f44b011b09e47776efbe4a6db1b397",
    "fonts/Noto Sans Regular/256-511.pbf": "2eca7561f9f566bcacfda5dd04fb5880baec1328ec0f5484678289a13994de8a",
    "fonts/Noto Sans Regular/8192-8447.pbf": "8ea977a587352fe31b4159ffdbc9a40be79056f2472017c742ea1e4a931864b9",
    "fonts/Noto Sans Medium/0-255.pbf": "ba2f0118dd024e3041b158e5f9eb49bc0a658019f53f458e9f5c0b8efcd79b91",
    "fonts/Noto Sans Medium/256-511.pbf": "d5e801a1a5b1d409d3298c3a1e1ca76328e2314a751078833a618620e8e66e4d",
    "fonts/Noto Sans Medium/8192-8447.pbf": "cc38e4956207f0edba1aaf749b61e8f6f1678ef1ad443d32ee285b21d0eb67aa",
    "fonts/Noto Sans Italic/0-255.pbf": "43edfca91c285ba1226f09d5e74d68e1473a088c517f02a5212ff6ccb10037dc",
    "fonts/Noto Sans Italic/256-511.pbf": "a6f9f6574c86a4a28aba630ca1017857ceadd2370ed32a1293c35f819ab9bd60",
    "fonts/Noto Sans Italic/8192-8447.pbf": "5dc4e6680116fef01be024e272859d130262613c7e634409a590e5d50ad124ae",
    "sprites/v4/grayscale.json": "ac20291dac76986ff124918e1ac636a7f6a1e47a085b00780bbafc78337c0309",
    "sprites/v4/grayscale.png": "245818d5aa6aaa8e2aa78035cb958930fd8d252324864e5dddd097f1cf81cb9c",
    "sprites/v4/grayscale@2x.json": "74be4f748575cb62ebef6ed21e3da220f2cf5e228927a4d784e3e03b5cbdbf0b",
    "sprites/v4/grayscale@2x.png": "4bb5f77cca2ee3fc71f52517f9b3d25d1c84a9fd65c4b82e066f86c97dbd4e35",
    "sprites/v4/dark.json": "bfac76cf7ed5c2aa2992695904056a1c6b07785b7fd20e6c640cb44fd6244a2e",
    "sprites/v4/dark.png": "8920f68e8f9f7a4188da43e62a81bbc426532579fff7b5f27aad09e130f4246e",
    "sprites/v4/dark@2x.json": "1fb5b123fbe35d2e1f6ac171513ce01df89e671273a417ee89c44886a4c132f0",
    "sprites/v4/dark@2x.png": "6e01b4e366d304f27bbd55390511a3d4e39aa1d03eb3e82f873f7ea32e74cbe4"
  }
};

const record = process.argv.includes("--record");
const sha = (buf) => createHash("sha256").update(buf).digest("hex");

/** Tile x/y ranges of a box at zoom z (Web Mercator). */
function range(box, z) {
  const n = 2 ** z;
  const x = (lng) => Math.floor(((lng + 180) / 360) * n);
  const y = (lat) => Math.floor(((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
  return { x0: x(box.west), x1: x(box.east), y0: y(box.north), y1: y(box.south) };
}

async function pool(items, limit, work) {
  let i = 0;
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (i < items.length) await work(items[i++]);
    }),
  );
}

function filesUnder(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(join(dir, e.name)) : [join(dir, e.name)]));
}

async function tiles(archive, city, box, into) {
  const jobs = [];
  for (let z = MIN_ZOOM; z <= MAX_ZOOM; z++) {
    const r = range(box, z);
    for (let x = r.x0; x <= r.x1; x++) for (let y = r.y0; y <= r.y1; y++) jobs.push([z, x, y]);
  }
  let done = 0;
  let bytes = 0;
  await pool(jobs, 12, async ([z, x, y]) => {
    const t = await archive.getZxy(z, x, y);
    done++;
    if (t?.data) {
      let data = Buffer.from(t.data);
      if (data[0] === 0x1f && data[1] === 0x8b) data = gunzipSync(data);
      const file = join(into, city, String(z), String(x), `${y}.mvt`);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, data);
      bytes += data.length;
    }
    if (done % 200 === 0 || done === jobs.length) process.stdout.write(`\r  ${city}: ${done}/${jobs.length} tiles, ${(bytes / 1e6).toFixed(1)} MB`);
  });
  process.stdout.write("\n");
  return filesUnder(join(into, city))
    .sort()
    .map((f) => `${relative(join(into, city), f)} ${sha(readFileSync(f))}`)
    .join("\n");
}

async function asset(path, into) {
  const res = await fetch(`${ASSETS_URL}/${path.split("/").map(encodeURIComponent).join("/")}`);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  const data = Buffer.from(await res.arrayBuffer());
  const file = join(into, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
  return sha(data);
}

async function main() {
  // A fresh directory every time: nothing old is kept by mistake; it replaces the old one only when every check holds.
  const fresh = `${OUT}.download-${Date.now()}`;
  mkdirSync(fresh, { recursive: true });
  const got = { tiles: {}, assets: {} };
  try {
    const archive = new PMTiles(new FetchSource(TILES_URL));
    const header = await archive.getHeader();
    console.log(`Protomaps build ${BUILD} (${TILES_URL}), z${header.minZoom}–${header.maxZoom}; cutting z${MIN_ZOOM}–${MAX_ZOOM}`);
    for (const [city, box] of Object.entries(CITIES)) got.tiles[city] = sha(await tiles(archive, city, box, fresh));
    for (const font of FONTS) for (const r of RANGES) got.assets[`fonts/${font}/${r}.pbf`] = await asset(`fonts/${font}/${r}.pbf`, fresh);
    for (const s of SPRITES) got.assets[`sprites/v4/${s}`] = await asset(`sprites/v4/${s}`, fresh);

    if (record) {
      // Recording only: what was never checked is never installed. Paste, then run without --record.
      console.log("\nCHECKSUMS = " + JSON.stringify(got, null, 2));
      rmSync(fresh, { recursive: true, force: true });
      console.log("Nothing installed. Paste CHECKSUMS into the script, then run it without --record.");
      return;
    } else {
      const bad = [
        ...Object.entries(got.tiles).filter(([k, v]) => CHECKSUMS.tiles[k] !== v).map(([k]) => `tiles of ${k}`),
        ...Object.entries(got.assets).filter(([k, v]) => CHECKSUMS.assets[k] !== v).map(([k]) => k),
      ];
      if (bad.length) throw new Error(`Checksums do not match (or none is recorded) for: ${bad.join(", ")}. Nothing was installed.`);
    }
    writeFileSync(join(fresh, "cities.json"), JSON.stringify({ build: BUILD, minZoom: MIN_ZOOM, maxZoom: MAX_ZOOM, cities: Object.fromEntries(Object.entries(CITIES).map(([k, b]) => [k, b])) }, null, 2));
    if (existsSync(OUT)) rmSync(OUT, { recursive: true });
    renameSync(fresh, OUT);
    const size = filesUnder(OUT).reduce((n, f) => n + statSync(f).size, 0);
    console.log(`Installed into ${relative(ROOT, OUT)} (${(size / 1e6).toFixed(1)} MB).`);
  } catch (e) {
    rmSync(fresh, { recursive: true, force: true });
    console.error(String(e instanceof Error ? e.message : e));
    process.exit(1);
  }
}

await main();
