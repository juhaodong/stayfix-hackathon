import { defineEntity, p, type InferEntity } from "@mikro-orm/core";
import type {
  AccessInfoLayer,
  AccessLogKind,
  AccessSecretKind,
  Actor,
  ApplianceKind,
  ApartmentFileKind,
  BuildingProfile,
  Device,
  Equipment,
  FixieLayer,
  FloorShapes,
  HouseRules,
  MarkerAnchor,
  MarkerKind,
  MarkerVisibility,
  Nearby,
  OperationalInfo,
  PlanUnderlay,
  PointOfContact,
  PropertyProfile,
  UnitProfile,
} from "@stayfix/contracts";
import { PersonSchema } from "./people.js";
import { ManagerSchema, OwnerSchema } from "./stays.js";

/** Places: the pack's layers (city, property, building, unit), their locks and secrets, and the days they cannot be used. */

const layer = {
  /** The pack's `pmsId`: the place's path ("7001.7101.7201"). */
  pmsId: p.string().unique(),
  idReference: p.string(),
  /** The parent layer's `pmsId`. */
  parent: p.string().nullable(),
  nearby: p.json<Nearby[]>().default([]),
  operationalInfo: p.json<OperationalInfo>().nullable(),
};

/** What Fixie may do here on its own; absent keys come from the layer above (`fixieRulesOf`). Not on a city. */
const fixie = p.json<FixieLayer>().nullable();

/** A city: the top layer, the city picker, a map's centre, the time zone. */
export const CitySchema = defineEntity({
  name: "City",
  properties: {
    /** The pack's `resourceId` (`cty-…`). */
    id: p.string().primary(),
    ...layer,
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

/** A property: one address with one or more buildings around it (a courtyard house, a new build). */
export const PropertySchema = defineEntity({
  name: "Property",
  properties: {
    /** The pack's `resourceId` (`prp-…`). */
    id: p.string().primary(),
    ...layer,
    fixie,
    city: () => p.manyToOne(CitySchema).eager(),
    sku: p.string(),
    profile: p.json<PropertyProfile>(),
    accessInfo: p.json<AccessInfoLayer>(),
    houseRules: p.json<HouseRules>().nullable(),
    pointOfContacts: p.json<PointOfContact[]>().default([]),
    customFieldValues: p.json<Record<string, unknown>>(),
  },
});
export type Property = InferEntity<typeof PropertySchema>;

/**
 * Who runs a building's common parts (Hausverwaltung): heating for the whole house, the house door,
 * the garage. Not Arbio and not the owner; Property Management contacts them.
 */
export const BuildingManagementSchema = defineEntity({
  name: "BuildingManagement",
  properties: {
    id: p.string().primary(),
    name: p.string(),
    contactName: p.string().nullable(),
    email: p.string().nullable(),
    phone: p.string().nullable(),
    emergencyLine: p.string().nullable(),
  },
});
export type BuildingManagement = InferEntity<typeof BuildingManagementSchema>;

export const BuildingSchema = defineEntity({
  name: "Building",
  properties: {
    /** The pack's `resourceId` (`bld-…`). */
    id: p.string().primary(),
    ...layer,
    fixie,
    property: () => p.manyToOne(PropertySchema).eager(),
    /** What people call it: the property's name and the building's own ("Lindenhof, back building"). */
    name: p.string(),
    /** The city's name. */
    city: p.string(),
    /** The property's full address. */
    address: p.string(),
    /** ISO 3166 alpha-2: a danger's emergency numbers. */
    country: p.string(),
    /** The gas network's emergency line for this building, when known. */
    gasEmergencyLine: p.string().nullable(),
    lat: p.double().$type<number>().nullable(),
    lng: p.double().$type<number>().nullable(),
    cityRef: () => p.manyToOne(CitySchema).fieldName("city_id"),
    /** How to find the way in from the street. */
    entrance: p.text().nullable(),
    /** The district after the postcode ("12047 Neukölln"). */
    district: p.string().nullable(),
    management: () => p.manyToOne(BuildingManagementSchema).nullable().eager(),
    profile: p.json<BuildingProfile>(),
    accessInfo: p.json<AccessInfoLayer>(),
    otherDetails: p.json<Record<string, unknown>>().nullable(),
  },
});
export type Building = InferEntity<typeof BuildingSchema>;

/**
 * An apartment as the pack stores its own layer. What it inherits from its building, property and city
 * is resolved on read (`domain/places.ts`, `resolveUnit`). Codes and the Wi-Fi password are not in its
 * json: they live encrypted in `access_code` and `lock_access_code`.
 */
export const UnitSchema = defineEntity({
  name: "Unit",
  properties: {
    /** The pack's `resourceId` (`unt-…`). */
    id: p.string().primary(),
    ...layer,
    fixie,
    /** The listing's reference (`LST-7304`): what the console's links and the plan use. */
    idReference: p.string().unique(),
    sku: p.string(),
    /** `profile.name`. */
    name: p.string(),
    building: () => p.manyToOne(BuildingSchema),
    owner: () => p.manyToOne(OwnerSchema),
    manager: () => p.manyToOne(ManagerSchema),
    /** The city's name. */
    city: p.string(),
    floor: p.integer().nullable(),
    category: p.string().nullable(),
    listingType: p.string(),
    maxOccupancy: p.integer(),
    bedrooms: p.integer(),
    bathrooms: p.integer(),
    balconies: p.integer(),
    avgRating: p.double().$type<number>().nullable(),
    minNights: p.integer(),
    maxNights: p.integer(),
    maxChildrenAllowed: p.integer(),
    maxInfantsAllowed: p.integer(),
    maxPetsAllowed: p.integer(),
    profile: p.json<UnitProfile>(),
    accessInfo: p.json<AccessInfoLayer>(),
    houseRules: p.json<HouseRules>().nullable(),
    pointOfContacts: p.json<PointOfContact[]>().default([]),
    otherDetails: p.json<Record<string, unknown>>().nullable(),
    equipmentAndAmenities: p.json<Equipment[]>().default([]),
    /** Smart devices Fixie can set for the guest. */
    devices: p.json<Device[]>().default([]),
    links: p.json<unknown[]>().default([]),
    customFieldValues: p.json<Record<string, unknown>>(),
    createdAt: p.datetime(),
    updatedAt: p.datetime(),
  },
});
export type Unit = InferEntity<typeof UnitSchema>;

/** A lock device at a gate, a house door or an apartment door (`smart_locks.json`). */
export const SmartLockSchema = defineEntity({
  name: "SmartLock",
  properties: {
    /** The pack's `resourceId` (`sml-…`). */
    id: p.string().primary(),
    provider: p.string(),
    externalId: p.string(),
    name: p.string(),
    type: p.string(),
    deviceKind: p.string(),
    hasKeypad: p.boolean(),
    status: p.string(),
    batteryLevel: p.integer().nullable(),
    lockState: p.string().nullable(),
    /** "open" or "closed", as the lock last reported. */
    doorState: p.string().default("closed"),
    lastSeenAt: p.datetime().nullable(),
  },
});
export type SmartLock = InferEntity<typeof SmartLockSchema>;

/**
 * A reservation's code on one lock (`slc-…`), encrypted like every code (`domain/secret-box.ts`), read and
 * written only by `domain/access-codes.ts`.
 */
export const LockAccessCodeSchema = defineEntity({
  name: "LockAccessCode",
  properties: {
    id: p.string().primary(),
    lock: () => p.manyToOne(SmartLockSchema),
    reservationId: p.string().index(),
    cipher: p.text(),
    validFrom: p.datetime(),
    validUntil: p.datetime(),
    status: p.string(),
  },
});
export type LockAccessCode = InferEntity<typeof LockAccessCodeSchema>;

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
    staff: () => p.manyToOne(PersonSchema).nullable(),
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
