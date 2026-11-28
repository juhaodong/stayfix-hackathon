import { defineEntity, p, type InferEntity } from "@mikro-orm/core";
import type { AccessInfo, AccessLogKind, AccessSecretKind, Actor, Appliance, ApplianceKind, ApartmentFileKind, Building as BuildingDto, FloorShapes, MarkerAnchor, MarkerKind, MarkerVisibility, PlanUnderlay } from "@stayfix/contracts";
import { StaffSchema } from "./people.js";
import { ManagerSchema, OwnerSchema } from "./stays.js";

/** Places: cities, buildings and apartments (units), their secrets and the days they cannot be used. */

/** A city with apartments: the city picker, a map's centre, the time zone. */
export const CitySchema = defineEntity({
  name: "City",
  properties: {
    id: p.string().primary(),
    name: p.string().unique(),
    /** ISO 3166 alpha-2. */
    country: p.string(),
    /** IANA time zone. */
    tz: p.string(),
    lat: p.double().$type<number>(),
    lng: p.double().$type<number>(),
    zoom: p.double().$type<number>(),
  },
});
export type City = InferEntity<typeof CitySchema>;

export const BuildingSchema = defineEntity({
  name: "Building",
  properties: {
    id: p.string().primary(),
    name: p.string(),
    city: p.string(),
    address: p.string(),
    /** Who services the building itself, by playbook (a lift company). */
    serviceCompanies: p.json<NonNullable<BuildingDto["serviceCompanies"]>>().nullable(),
    /** The country it is in (ISO 3166 alpha-2): a danger's emergency numbers. Required: no country is guessed. */
    country: p.string(),
    /** The gas network's emergency line for this building, when known. */
    gasEmergencyLine: p.string().nullable(),
    /** Where it is, for the Board's map. Written once in the data, never looked up at run time. */
    lat: p.double().$type<number>().nullable(),
    lng: p.double().$type<number>().nullable(),
    /**
     * Its city. Nullable only so the migration runs on a database that holds old rows (no data
     * migration: the seed sets it on every building). `city` keeps the city's name for the readers.
     */
    cityRef: () => p.manyToOne(CitySchema).fieldName("city_id").nullable(),
    /** How to find the way in from the street. */
    entrance: p.text().nullable(),
    /** The district the apartments list names after the postcode ("10999 Kreuzberg"). */
    district: p.string().nullable(),
  },
});
export type Building = InferEntity<typeof BuildingSchema>;

export const UnitSchema = defineEntity({
  name: "Unit",
  properties: {
    id: p.string().primary(),
    code: p.string().unique(),
    name: p.string(),
    building: () => p.manyToOne(BuildingSchema),
    owner: () => p.manyToOne(OwnerSchema),
    manager: () => p.manyToOne(ManagerSchema),
    city: p.string(),
    floor: p.integer(),
    bedrooms: p.integer(),
    maxGuests: p.integer(),
    /** How to get in, without the codes: those live encrypted in `access_code`. */
    access: p.json<Omit<AccessInfo, "code">>(),
    /** The network's name; the password lives encrypted in `access_code`. */
    wifi: p.json<{ ssid: string }>(),
    appliances: p.json<Appliance[]>(),
    houseRules: p.json<string[]>(),
    notes: p.text().nullable(),
  },
});
export type Unit = InferEntity<typeof UnitSchema>;

/**
 * One secret of an apartment: a door or keybox code, the Wi-Fi password. Encrypted (AES-256-GCM,
 * `domain/secret-box.ts`); never in an event, a log line or a json column. A change adds a row from
 * `validFrom` and ends the one before at that moment (`replacedAt`), so a code can change at the next
 * turnover while the guest in house keeps theirs. Written only by `domain/access-codes.ts`.
 */
export const AccessCodeSchema = defineEntity({
  name: "AccessCode",
  indexes: [{ name: "access_code_unit_id_which_index", properties: ["unit", "which"] }],
  properties: {
    id: p.string().primary(),
    unit: () => p.manyToOne(UnitSchema),
    which: p.string().$type<AccessSecretKind>(),
    cipher: p.text(),
    validFrom: p.datetime(),
    replacedAt: p.datetime().nullable(),
    /** Who set it: a staff id, "seed", or "system". */
    by: p.string(),
  },
});
export type AccessCode = InferEntity<typeof AccessCodeSchema>;

/**
 * Who did what with an apartment's secrets: one row per code given to a stay ("sent"), changed,
 * steps edited, or shown to a colleague or an assistant. `detail` is a sentence about it, never the code.
 * Not a domain event: the event log is kept for ever and is read widely.
 */
export const AccessLogSchema = defineEntity({
  name: "AccessLog",
  indexes: [{ name: "access_log_unit_id_at_index", properties: ["unit", "at"] }],
  properties: {
    id: p.string().primary(),
    unit: () => p.manyToOne(UnitSchema),
    /** The colleague who did it; none for the system, a guest's stay or an assistant. */
    staff: () => p.manyToOne(StaffSchema).nullable(),
    which: p.string().$type<AccessSecretKind | "steps">(),
    kind: p.string().$type<AccessLogKind>(),
    detail: p.text().nullable(),
    /** The stay a "sent" row is for: one such row per stay and secret. */
    reservationId: p.string().nullable(),
    at: p.datetime(),
  },
});
export type AccessLog = InferEntity<typeof AccessLogSchema>;

/** Days an apartment cannot be used: from and to are local dates, both included. */
export const UnitBlockSchema = defineEntity({
  name: "UnitBlock",
  properties: {
    id: p.string().primary(),
    unit: () => p.manyToOne(UnitSchema),
    /** YYYY-MM-DD, the first day it cannot be used. */
    fromDay: p.string(),
    /** YYYY-MM-DD, the last day it cannot be used. */
    toDay: p.string(),
    reason: p.text(),
    by: p.string(),
    createdAt: p.datetime(),
    removedAt: p.datetime().nullable(),
  },
});
export type UnitBlock = InferEntity<typeof UnitBlockSchema>;

/**
 * A file of an apartment: a manual, house rules, check-in instructions, a floor plan, photos,
 * the management contract. Its bytes are an `attachment` (`ownerKind: "apartment_file"`). Replacing it
 * writes a new row (`version` + 1) and marks the old one `replacedBy`; removing it sets `removedAt`.
 * `fixieMayUse`: Fixie may quote it to guests; a contract never (the api refuses it).
 */
export const ApartmentFileSchema = defineEntity({
  name: "ApartmentFile",
  indexes: [{ name: "apartment_file_unit_index", properties: ["unit"] }],
  properties: {
    id: p.string().primary(),
    unit: () => p.manyToOne(UnitSchema),
    kind: p.string().$type<ApartmentFileKind>(),
    title: p.string(),
    /** The second line: "48 pages · boiler". */
    subtitle: p.string(),
    applianceKind: p.string().$type<ApplianceKind>().nullable(),
    attachmentId: p.string(),
    mediaType: p.string(),
    pages: p.integer().nullable(),
    version: p.integer().default(1),
    /** The file's first version: every version of one file shares it. */
    lineage: p.string(),
    replacedBy: p.string().nullable(),
    fixieMayUse: p.boolean().default(false),
    uploadedBy: p.json<Actor>(),
    createdAt: p.datetime(),
    removedAt: p.datetime().nullable(),
  },
});
export type ApartmentFile = InferEntity<typeof ApartmentFileSchema>;

/**
 * One page of a file's text, for Fixie's search: Postgres full-text search over
 * `to_tsvector('simple', text)` with a GIN index. Door codes are taken out before it is stored.
 */
export const FileChunkSchema = defineEntity({
  name: "FileChunk",
  indexes: [
    { name: "file_chunk_file_index", properties: ["file"] },
    { name: "file_chunk_tsv_index", expression: `create index "file_chunk_tsv_index" on "file_chunk" using gin (to_tsvector('simple', "text"))` },
  ],
  properties: {
    id: p.string().primary(),
    file: () => p.manyToOne(ApartmentFileSchema),
    /** 1-based; null for a file without pages. */
    page: p.integer().nullable(),
    text: p.text(),
  },
});
export type FileChunk = InferEntity<typeof FileChunkSchema>;

/**
 * One floor of a plan: an apartment's own floor, or one of its building's shared floors
 * (courtyard, cellar), drawn once for every apartment there. Exactly one of `unit` and `building`.
 * `shapes` is the drawing on our platform; `underlay` an uploaded image to trace over, the editor's only.
 */
export const FloorPlanSchema = defineEntity({
  name: "FloorPlan",
  checks: [{ name: "floor_plan_one_place_check", expression: "(unit_id IS NULL) <> (building_id IS NULL)" }],
  properties: {
    id: p.string().primary(),
    unit: () => p.manyToOne(UnitSchema).nullable().index(),
    building: () => p.manyToOne(BuildingSchema).nullable().index(),
    name: p.string(),
    order: p.integer(),
    shapes: p.json<FloorShapes>(),
    underlay: p.json<PlanUnderlay>().nullable(),
    updatedBy: p.string(),
    updatedAt: p.datetime(),
  },
});
export type FloorPlan = InferEntity<typeof FloorPlanSchema>;

/** A marker on a floor: what it is and where; `visibility` team never reaches a guest or an owner. */
export const PlanMarkerSchema = defineEntity({
  name: "PlanMarker",
  properties: {
    id: p.string().primary(),
    floor: () => p.manyToOne(FloorPlanSchema).deleteRule("cascade").index(),
    kind: p.string().$type<MarkerKind>(),
    name: p.string(),
    x: p.double().$type<number>(),
    y: p.double().$type<number>(),
    anchor: p.json<MarkerAnchor>().nullable(),
    note: p.text(),
    photoId: p.string().nullable(),
    applianceKind: p.string().$type<ApplianceKind>().nullable(),
    /** The apartment file with its manual, when there is one. */
    fileId: p.string().nullable(),
    visibility: p.string().$type<MarkerVisibility>(),
    aliases: p.json<string[]>(),
    createdAt: p.datetime(),
    updatedAt: p.datetime(),
  },
});
export type PlanMarker = InferEntity<typeof PlanMarkerSchema>;
