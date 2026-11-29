import { readFileSync } from "node:fs";
import { z } from "zod";
import { localInstant } from "../domain/stays.js";
import {
  ApartmentFileKind,
  ApplianceKind,
  CityRecord,
  Equipment,
  EmailRecord,
  KnowledgeRecord,
  PackConversation,
  PackMeta,
  PersonRecord,
  PlaceRecord,
  PlanJobRecord,
  PropertyRecord,
  BuildingRecord,
  ReservationRecord,
  SmartLocksFile,
  Device,
  UnitRecord,
  TeamKind,
  type CheckInStep,
} from "@stayfix/contracts";

/**
 * The data pack (`data/*.json`, unchanged) and our own additions to it (`data/stayfix/`): what the
 * pack has no field for, such as a team's kind and lead, structured shifts and owners' terms.
 */

const DATA_FILES = [
  "_meta.json",
  "properties.json",
  "units.json",
  "reservations.json",
  "conversations.json",
  "knowledge.json",
  "people.json",
  "cleaning_and_repairs.json",
  "smart_locks.json",
  "emails.json",
  "situations.json",
  "stayfix/overlay.json",
  "stayfix/floor_plans.json",
  "stayfix/vacant_units.json",
  "stayfix/appliances.json",
  "stayfix/apartment_files.json",
  "stayfix/devices.json",
] as const;
type DataFile = (typeof DATA_FILES)[number];

const file = (path: DataFile): unknown => {
  if (!(DATA_FILES as readonly string[]).includes(path)) throw new Error(`Not a data file: ${path}`);
  return JSON.parse(readFileSync(new URL(`../../../../data/${path}`, import.meta.url), "utf8"));
};

const ShiftJson = z.object({ days: z.array(z.number().int().min(0).max(6)), from: z.string(), to: z.string(), timeZone: z.string(), kind: z.enum(["shift", "on_call"]) });

export const Overlay = z.object({
  organisation: z.object({ name: z.string(), refundLimitEur: z.number().int(), onDutyPhone: z.string() }),
  teams: z.record(
    z.string(),
    z.object({ kind: TeamKind, name: z.string(), city: z.string().nullable(), leadId: z.string().nullable(), onDutyId: z.string().nullable(), about: z.string(), members: z.array(z.string()).default([]) }),
  ),
  shifts: z.record(z.string(), z.array(ShiftJson)),
  owners: z.record(z.string(), z.object({ approvalLimitEur: z.number().int(), emergencyRule: z.string().optional(), whoPays: z.string().optional(), contractEndsOn: z.iso.date().optional(), insurer: z.string().optional(), policyNumber: z.string().optional() })),
  buildings: z.record(z.string(), z.object({ name: z.string(), district: z.string().nullable(), entrance: z.string().nullable() })),
  unitCodes: z.record(z.string(), z.object({ keybox: z.string().optional() })),
  positions: z.record(z.string(), z.object({ lat: z.number(), lng: z.number() })),
  /** Emails for people who sign in and have none in the pack (the cleaners). */
  emails: z.record(z.string(), z.email()),
});
export type Overlay = z.infer<typeof Overlay>;

/**
 * Our demo apartments, kept free for the demo's new guests (`NewStayService`): units like the pack's,
 * the invented properties and buildings some of them are in (with those buildings' overlay), their smart
 * locks, key box codes and floor plans. No reservations or cleaning plan, so they stay free.
 */
const VacantUnits = z.object({
  places: z.array(PlaceRecord).default([]),
  buildings: Overlay.shape.buildings.default({}),
  units: z.array(UnitRecord),
  devices: SmartLocksFile.shape.devices,
  keyboxes: z.record(z.string(), z.string()),
  floorPlans: z.array(z.unknown()),
});

const readVacant = () => VacantUnits.parse(file("stayfix/vacant_units.json"));

/** The demo apartments a new guest gets first, in this order. */
export const VACANT_DEMO_UNIT_IDS: readonly string[] = readVacant().units.map((u) => u.resourceId);

/**
 * What the pack leaves out about its apartments' appliances: a model and how to use it (`set`, by the
 * equipment's id), and the appliances a flat has that the pack does not list (`add`, by the unit's id).
 */
const Appliances = z.object({
  set: z.record(z.string(), Equipment.pick({ brand: true, model: true, instructions: true }).partial()),
  add: z.record(z.string(), z.array(Equipment)),
});

function withAppliances(units: UnitRecord[]): UnitRecord[] {
  const a = Appliances.parse(file("stayfix/appliances.json"));
  return units.map((u) => ({
    ...u,
    equipmentAndAmenities: [...u.equipmentAndAmenities.map((e) => ({ ...e, ...(a.set[e.resourceId] ?? {}) })), ...(a.add[u.resourceId] ?? [])],
  }));
}

export function readPack() {
  const vacant = readVacant();
  const places = [...z.array(PlaceRecord).parse(file("properties.json")), ...vacant.places];
  const locks = SmartLocksFile.parse(file("smart_locks.json"));
  const overlay = Overlay.parse(file("stayfix/overlay.json"));
  return {
    meta: PackMeta.parse(file("_meta.json")),
    cities: places.filter((p): p is CityRecord => p.layer === "city"),
    properties: places.filter((p): p is PropertyRecord => p.layer === "property"),
    buildings: places.filter((p): p is BuildingRecord => p.layer === "building"),
    units: [...withAppliances(z.array(UnitRecord).parse(file("units.json"))), ...vacant.units],
    reservations: z.array(ReservationRecord).parse(file("reservations.json")),
    conversations: z.array(PackConversation).parse(file("conversations.json")),
    knowledge: z.array(KnowledgeRecord).parse(file("knowledge.json")),
    people: z.array(PersonRecord).parse(file("people.json")),
    jobs: z.array(PlanJobRecord).parse(file("cleaning_and_repairs.json")),
    locks: { ...locks, devices: [...locks.devices, ...vacant.devices] },
    emails: z.array(EmailRecord).parse(file("emails.json")),
    overlay: { ...overlay, buildings: { ...overlay.buildings, ...vacant.buildings }, unitCodes: { ...overlay.unitCodes, ...Object.fromEntries(Object.entries(vacant.keyboxes).map(([id, keybox]) => [id, { keybox }])) } },
  };
}
export type Pack = ReturnType<typeof readPack>;

/** The floor plans drawn on our platform: the pack's apartments' and the demo apartments'. */
const ApartmentFilesJson = z.object({
  files: z.array(
    z.object({
      id: z.string(),
      unitId: z.string(),
      kind: ApartmentFileKind,
      title: z.string(),
      applianceKind: ApplianceKind.nullable(),
      pages: z.array(z.array(z.string())),
    }),
  ),
});

/** Every apartment's files written by our team (guides to its appliances, house rules, check-in, Wi-Fi, the building, emergencies), as pages of lines. */
/** Smart devices Fixie can set, by apartment id (the pack has none). */
export const readDevices = (): Record<string, Device[]> => z.record(z.string(), z.array(Device)).parse(file("stayfix/devices.json"));
export const readApartmentFiles = () => ApartmentFilesJson.parse(file("stayfix/apartment_files.json")).files;

export const readFloorPlans = (): unknown[] => [...(file("stayfix/floor_plans.json") as unknown[]), ...readVacant().floorPlans];

const SituationJson = z.object({ id: z.string(), title: z.string(), whatIsGoingOn: z.string(), refs: z.object({ reservationResourceIds: z.array(z.string()).optional() }).passthrough() }).passthrough();

/** The pack's example situations: id, title, what is going on, the stays they are about. */
export const readSituations = () => z.array(SituationJson).parse(file("situations.json"));

/** The IANA zone of a pack country. */
export const ZONE_OF_COUNTRY: Record<string, string> = { DE: "Europe/Berlin", AT: "Europe/Vienna" };

/**
 * How far to move every time in the pack: a whole number of weeks, so the snapshot lands in the current
 * week on the same weekday and time (the situations happen on a Saturday).
 */
export function weeksShift(snapshotAt: string, now = new Date()): number {
  const week = 7 * 86_400_000;
  return Math.round((now.getTime() - Date.parse(snapshotAt)) / week) * week;
}

/** A local date moved by the shift (whole days). */
export const shiftDay = (ymd: string, shift: number): string => new Date(Date.parse(`${ymd}T12:00:00Z`) + shift).toISOString().slice(0, 10);

/** The pack's check-in steps with every device code taken out: the codes live encrypted in `access_code`. */
export const withoutCodes = (steps: CheckInStep[]): CheckInStep[] => steps.map((s) => ({ ...s, lock: { ...s.lock, defaultCode: null } }));

/** A pack time moved by the shift on the pack's local wall clock: a check-in at 15:00 stays at 15:00 across a change of summer time. */
export function packClock(meta: { timezone: string }, shift: number) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: meta.timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  return (iso: string): Date => {
    const d = new Date(iso);
    const p = Object.fromEntries(parts.formatToParts(d).map((x) => [x.type, x.value]));
    const local = localInstant(shiftDay(`${p.year}-${p.month}-${p.day}`, shift), `${p.hour}:${p.minute}:${p.second}`, meta.timezone);
    return new Date(local.getTime() + d.getUTCMilliseconds());
  };
}
