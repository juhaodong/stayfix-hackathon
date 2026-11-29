import { z } from "zod";
import { DeviceKind } from "./fixie-permissions.js";
import { ApplianceKind } from "./property.js";

/**
 * Floor plans and markers. A plan is drawn on our platform: walls first, doors and windows on
 * walls, and what walls and doors enclose is a room; furniture is drawn as simple top-view symbols. An
 * uploaded image or PDF is only a tracing underlay inside the editor, never "the plan". All lengths are
 * metres; the origin is the top-left of the inside of the outer walls.
 */

const Point = z.tuple([z.number(), z.number()]);
export type Point = z.infer<typeof Point>;
const Id = z.string().min(1).max(64);
/** A name a person reads (a room, a piece of furniture, a marker). */
const Name = z.string().trim().min(1).max(80);

export const PlanWall = z.object({
  id: Id,
  /** The wall's centre line. */
  from: Point,
  to: Point,
  /** Thickness in metres: outer walls 0.24, inner walls 0.1 by default. */
  thick: z.number().positive().max(1),
  /** An outer wall: the only kind a window may sit on. */
  outer: z.boolean().optional(),
});
export type PlanWall = z.infer<typeof PlanWall>;

export const PlanOpening = z.object({
  id: Id,
  /** A door swings; an opening has no door (an archway, an open kitchen); a window is on an outer wall. */
  type: z.enum(["door", "opening", "window"]),
  wall: Id,
  /** Metres from the wall's `from` end to the opening's first edge. */
  at: z.number().min(0),
  len: z.number().positive().max(10),
  /** Doors: which end of the opening the hinge is at, along the wall. */
  hinge: z.enum(["start", "end"]).optional(),
  /** Doors: the side it swings to, looking along the wall from `from` to `to`. */
  opens: z.enum(["left", "right"]).optional(),
  /** The way in (one per floor): drawn bold and named. */
  entrance: z.boolean().optional(),
  name: Name.optional(),
});
export type PlanOpening = z.infer<typeof PlanOpening>;

export const PlanRoom = z.object({
  id: Id,
  name: Name,
  /** A point inside the room: the area walls and doors enclose around it carries this name. */
  label: Point,
  /** Worked out from the walls on every save (`findRooms`); never trusted from a client. */
  polygon: z.array(Point).optional(),
  /** m², worked out with the polygon. */
  area: z.number().optional(),
});
export type PlanRoom = z.infer<typeof PlanRoom>;

export const FurnitureType = z.enum([
  "bed2",
  "bed1",
  "sofa",
  "table",
  "wardrobe",
  "counter",
  "sink",
  "hob",
  "fridge",
  "cupboard",
  "bath",
  "shower",
  "wc",
  "basin",
  "washer",
  "desk",
  "cabinet",
  "radiator",
  "bins",
  "racks",
]);
export type FurnitureType = z.infer<typeof FurnitureType>;

export const PlanFurniture = z.object({
  id: Id,
  type: FurnitureType,
  /** What guests and Fixie call it: "Shoe cabinet". */
  name: Name,
  /** The box it takes on the plan, once placed (metres). */
  x: z.number(),
  y: z.number(),
  w: z.number().positive().max(20),
  h: z.number().positive().max(20),
  /** Only which way the symbol faces (0: head or back at the top); `w`/`h` are already the turned box. */
  rot: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
});
export type PlanFurniture = z.infer<typeof PlanFurniture>;

/** One floor's drawing, as stored in `floor_plan.shapes`. */
export const FloorShapes = z.object({
  size: z.tuple([z.number().positive().max(200), z.number().positive().max(200)]),
  walls: z.array(PlanWall).max(400),
  openings: z.array(PlanOpening).max(400),
  rooms: z.array(PlanRoom).max(100),
  furniture: z.array(PlanFurniture).max(400),
});
export type FloorShapes = z.infer<typeof FloorShapes>;

/** What a marker can be. Where it is also an appliance, it uses the appliance's word (a marker links to it). */
export const MarkerKind = z.enum([
  "fuse_box",
  "water_main",
  "boiler",
  "heating",
  "router",
  "washing_machine",
  "spare_key",
  "keybox",
  "bins",
  "fire_extinguisher",
  "first_aid",
  "iron",
  "other",
]);
export type MarkerKind = z.infer<typeof MarkerKind>;
/** Kinds that are always team only (the owner decided): where a key is, is a way in. */
export const TEAM_ONLY_KINDS: readonly MarkerKind[] = ["spare_key", "keybox"];

export const MarkerVisibility = z.enum(["everyone", "team"]);
export type MarkerVisibility = z.infer<typeof MarkerVisibility>;
export const AnchorRel = z.enum(["in", "on", "under", "above", "next to"]);
export type AnchorRel = z.infer<typeof AnchorRel>;
export const MarkerAnchor = z.object({ furnitureId: Id, rel: AnchorRel });
export type MarkerAnchor = z.infer<typeof MarkerAnchor>;

export const PlanMarker = z.object({
  id: z.string(),
  floorId: z.string(),
  kind: MarkerKind,
  name: Name,
  x: z.number(),
  y: z.number(),
  anchor: MarkerAnchor.nullable(),
  /** For the guest: where exactly, how to use it. Never a code. */
  note: z.string(),
  /** The marker's photo (an attachment), if any. */
  photoId: z.string().nullable(),
  applianceKind: ApplianceKind.nullable(),
  /** The apartment file with its manual, when there is one. */
  fileId: z.string().nullable(),
  visibility: MarkerVisibility,
  /** Other words for it, as people say them ("Fritz box"). */
  aliases: z.array(z.string()),
});
export type PlanMarker = z.infer<typeof PlanMarker>;

/** Where a marker is, in words the guest reads: worked out from the drawing (`placeOf`). */
export const MarkerPlace = z.object({
  floor: z.string(),
  room: z.string().nullable(),
  anchor: z.object({ name: z.string(), rel: AnchorRel }).nullable(),
  landmark: z.object({ name: z.string(), side: z.enum(["left of", "right of", "next to"]) }).nullable(),
});
export type MarkerPlace = z.infer<typeof MarkerPlace>;

export const PlanUnderlay = z.object({
  attachmentId: z.string(),
  /** Pixels of the image per metre of the plan (from the scale line). */
  pxPerM: z.number().positive(),
  /** Where the image's top-left sits on the plan, in metres. */
  offset: Point,
});
export type PlanUnderlay = z.infer<typeof PlanUnderlay>;

export const PlanFloor = z.object({
  id: z.string(),
  name: z.string(),
  /** An apartment's own floor, or one of its building's shared floors (courtyard, cellar). */
  scope: z.enum(["unit", "building"]),
  order: z.number().int(),
  shapes: FloorShapes,
  markers: z.array(PlanMarker),
  updatedAt: z.iso.datetime(),
  updatedBy: z.string(),
});
export type PlanFloor = z.infer<typeof PlanFloor>;

/** `GET /apartments/:code/plan` and `GET /cases/:id/plan`: every floor and every marker (team only). */
export const FloorPlanView = z.object({ code: z.string(), floors: z.array(PlanFloor) }).meta({ audience: "team" });
export type FloorPlanView = z.infer<typeof FloorPlanView>;

/** `GET /apartments/:code/plan/edit`: the same, with each floor's tracing underlay (the editor only). */
export const FloorPlanEditView = z
  .object({ code: z.string(), floors: z.array(PlanFloor.extend({ underlay: PlanUnderlay.nullable() })) })
  .meta({ audience: "team" });
export type FloorPlanEditView = z.infer<typeof FloorPlanEditView>;

/** The owner portal's read-only plan: everyone markers only, no photos, no underlay. */
export const OwnerPlanView = z.object({
  code: z.string(),
  floors: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      shapes: FloorShapes,
      markers: z.array(PlanMarker.pick({ id: true, kind: true, name: true, x: true, y: true, note: true })),
    }),
  ),
});
export type OwnerPlanView = z.infer<typeof OwnerPlanView>;

/** What the guest's plan card shows: one floor's drawing and the one marker Fixie sent. */
export const PlanCard = z.object({
  floor: z.object({ name: z.string(), shapes: FloorShapes }),
  marker: PlanMarker.pick({ id: true, kind: true, name: true, x: true, y: true, note: true, photoId: true }),
  place: MarkerPlace,
});
export type PlanCard = z.infer<typeof PlanCard>;

// ---- commands ----
export const CreatePlanFloor = z.object({ name: Name, scope: z.enum(["unit", "building"]).default("unit") });
export type CreatePlanFloor = z.infer<typeof CreatePlanFloor>;
export const PatchPlanFloor = z.object({ name: Name.optional(), order: z.number().int().min(0).max(99).optional() });
export type PatchPlanFloor = z.infer<typeof PatchPlanFloor>;
/** A whole drawing replaces the stored one; `updatedAt` is the one the editor read (else 409). */
export const PutFloorShapes = z.object({ shapes: FloorShapes, updatedAt: z.iso.datetime() });
export type PutFloorShapes = z.infer<typeof PutFloorShapes>;
/** An image as a data URL (`data:image/png;base64,…`); a PDF page is rendered to PNG in the browser first. */
export const PutPlanUnderlay = z.object({ dataUrl: z.string().max(14_000_000), pxPerM: z.number().positive(), offset: Point.default([0, 0]) });
export type PutPlanUnderlay = z.infer<typeof PutPlanUnderlay>;
export const CreatePlanMarker = z.object({
  kind: MarkerKind,
  name: Name,
  x: z.number(),
  y: z.number(),
  anchor: MarkerAnchor.nullable().default(null),
  note: z.string().max(500).default(""),
  applianceKind: ApplianceKind.nullable().default(null),
  fileId: z.string().nullable().default(null),
  /** Default everyone; spare keys and keyboxes are always team (asking for everyone is refused). */
  visibility: MarkerVisibility.optional(),
  aliases: z.array(z.string().trim().min(1).max(60)).max(10).default([]),
});
export type CreatePlanMarker = z.infer<typeof CreatePlanMarker>;
/** Only what is sent changes (no defaults: a missing field keeps its value). */
export const PatchPlanMarker = z
  .object({
    kind: MarkerKind,
    name: Name,
    x: z.number(),
    y: z.number(),
    anchor: MarkerAnchor.nullable(),
    note: z.string().max(500),
    applianceKind: ApplianceKind.nullable(),
    fileId: z.string().nullable(),
    visibility: MarkerVisibility,
    aliases: z.array(z.string().trim().min(1).max(60)).max(10),
  })
  .partial();
export type PatchPlanMarker = z.infer<typeof PatchPlanMarker>;
export const PutMarkerPhoto = z.object({ dataUrl: z.string().max(7_000_000) });
export type PutMarkerPhoto = z.infer<typeof PutMarkerPhoto>;

/**
 * The words people use for each kind, by language. Fixie's tool description lists them and the rules
 * concierge matches them (lowercase, accents folded); a marker's own name and aliases match too.
 */
export const KIND_WORDS: Record<Exclude<MarkerKind, "other">, readonly string[]> = {
  fuse_box: ["fuse box", "fuses", "fuse", "breaker", "breakers", "circuit breaker", "consumer unit", "sicherungskasten", "sicherungen", "sicherung", "stromkasten", "tableau electrique", "disjoncteur", "cuadro electrico", "fusibles", "quadro elettrico", "salvavita", "meterkast", "zekeringkast"],
  water_main: ["main water valve", "water valve", "stop valve", "stopcock", "shut-off valve", "water main", "haupthahn", "wasserhaupthahn", "absperrventil", "robinet d'arret", "llave de paso", "rubinetto centrale", "hoofdkraan"],
  boiler: ["boiler", "water heater", "hot water", "therme", "warmwasser", "chaudiere", "caldera", "caldaia"],
  heating: ["heating", "radiator", "thermostat", "heizung", "heizkorper", "chauffage", "calefaccion", "riscaldamento"],
  router: ["router", "wi-fi router", "wifi router", "modem", "internet box", "wlan", "fritzbox", "fritz!box", "box internet"],
  washing_machine: ["washing machine", "washer", "laundry", "waschmaschine", "lave-linge", "machine a laver", "lavadora", "lavatrice", "wasmachine"],
  spare_key: ["spare key", "second key", "ersatzschlussel", "zweitschlussel", "double des cles", "llave de repuesto"],
  keybox: ["keybox", "key box", "key safe", "schlusselbox", "schlusselsafe", "boite a cles", "caja de llaves"],
  bins: ["bins", "bin", "trash", "rubbish", "garbage", "recycling", "mulltonnen", "mulltonne", "mull", "gelber sack", "biotonne", "poubelles", "poubelle", "basura", "spazzatura", "vuilnisbak"],
  fire_extinguisher: ["fire extinguisher", "extinguisher", "feuerloscher", "extincteur", "extintor", "estintore", "brandblusser"],
  first_aid: ["first aid kit", "first aid", "plasters", "band-aid", "erste-hilfe-kasten", "verbandskasten", "pflaster", "trousse de secours", "botiquin", "cassetta pronto soccorso", "ehbo"],
  iron: ["iron", "ironing board", "bugeleisen", "fer a repasser", "plancha", "ferro da stiro", "strijkijzer"],
};

/** Lowercase, accents and umlauts folded, spaces collapsed: how words are compared. Pure. */
export function foldWords(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ß/g, "ss")
    .replace(/[’`]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The kinds a guest's words name, best first: the longest matching phrase wins ("fuse box" over "box").
 * Whole words only. Pure.
 */
export function kindsIn(text: string): MarkerKind[] {
  const t = ` ${foldWords(text).replace(/[^\p{L}\p{N}'!\- ]+/gu, " ")} `;
  const hits: { kind: MarkerKind; len: number }[] = [];
  for (const [kind, words] of Object.entries(KIND_WORDS) as [MarkerKind, readonly string[]][])
    for (const w of words) {
      const f = foldWords(w);
      const found = t.includes(` ${f} `) || t.includes(` ${f}s `);
      if (found) hits.push({ kind, len: f.length });
    }
  hits.sort((a, b) => b.len - a.len);
  return [...new Set(hits.map((h) => h.kind))];
}

/** What a message carries besides its text: a plan card Fixie sent, drawn from the marker as it is now. */
export const PlanPart = z.object({ type: z.literal("plan"), markerId: z.string() });
export type PlanPart = z.infer<typeof PlanPart>;
/** A web page Fixie read in a search, on a team note. Untrusted third-party content. */
export const WebSourcePart = z.object({ type: z.literal("web"), title: z.string(), url: z.string(), fetchedAt: z.iso.datetime() });
export type WebSourcePart = z.infer<typeof WebSourcePart>;
/** Fixie set a device for the guest: the chat draws it (the blinds open or closed) and says it in one line. */
export const DevicePart = z.object({ type: z.literal("device"), kind: DeviceKind, name: z.string(), state: z.string() });
export type DevicePart = z.infer<typeof DevicePart>;
export const MessagePart = z.discriminatedUnion("type", [PlanPart, WebSourcePart, DevicePart]);
export type MessagePart = z.infer<typeof MessagePart>;

/**
 * What Fixie's `where_is` answers. `card`: the plan card to attach to the reply. `place` and
 * `sentence` say where in English; Fixie says it in the guest's language. A team-only marker is never
 * located for a guest: `team_only` carries no place and never the team's name for it (only its kind),
 * with an alternative everyone may see. Keys and keyboxes are neither confirmed nor denied: `access`, and
 * Fixie treats the question as one about getting in (the lock-out playbook, or a person).
 */
export type WhereIsFound = { name: string; kind: MarkerKind; note: string; place: MarkerPlace; sentence: string; card: PlanPart };
export type WhereIsResult =
  | ({ status: "found" } & WhereIsFound)
  | { status: "several"; markers: WhereIsFound[] }
  | { status: "team_only"; kind: MarkerKind; alternative: WhereIsFound | null }
  | { status: "access" }
  | { status: "not_marked"; kind: MarkerKind | null }
  | { status: "no_plan" }
  | { status: "not_now"; fromLocal: string };

/** What a kind is called when the team's own name for a marker may not be said: "the main water valve". */
export const KIND_NOUN: Record<MarkerKind, string> = {
  fuse_box: "fuse box",
  water_main: "main water valve",
  boiler: "boiler",
  heating: "heating",
  router: "Wi-Fi router",
  washing_machine: "washing machine",
  spare_key: "key",
  keybox: "keybox",
  bins: "bins",
  fire_extinguisher: "fire extinguisher",
  first_aid: "first aid kit",
  iron: "iron",
  other: "that",
};

/**
 * Whether the guest's words are about a key at all: any key word in any language, compounds
 * included ("Ersatz-Schlüssel", "reservesleutel", "clé de secours"), "lockbox", "key safe",
 * "keybox". Fixie then neither confirms nor denies (where_is answers `access`). Whole words only:
 * "keyboard" is not a key; "llave de paso" (the stop valve) is not one either. Pure.
 */
export function asksForKey(text: string): boolean {
  const t = foldWords(text).replace(/\bllaves? (de paso|del? agua)\b/g, " ");
  return /\b(keys?|key ?box(es)?|key ?safes?|lock ?box(es)?|[a-z]*schlu(e)?ssel[a-z]*|cles?|clefs?|llaves?|chiav[ei]|[a-z]*sleutel[a-z]*|klucz[a-z]*)\b/.test(t);
}
