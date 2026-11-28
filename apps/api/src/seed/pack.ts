import { readFileSync } from "node:fs";
import { z } from "zod";
import { localInstant } from "../domain/stays.js";
import {
  CityRecord,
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

export function readPack() {
  const places = z.array(PlaceRecord).parse(file("properties.json"));
  return {
    meta: PackMeta.parse(file("_meta.json")),
    cities: places.filter((p): p is CityRecord => p.layer === "city"),
    properties: places.filter((p): p is PropertyRecord => p.layer === "property"),
    buildings: places.filter((p): p is BuildingRecord => p.layer === "building"),
    units: z.array(UnitRecord).parse(file("units.json")),
    reservations: z.array(ReservationRecord).parse(file("reservations.json")),
    conversations: z.array(PackConversation).parse(file("conversations.json")),
    knowledge: z.array(KnowledgeRecord).parse(file("knowledge.json")),
    people: z.array(PersonRecord).parse(file("people.json")),
    jobs: z.array(PlanJobRecord).parse(file("cleaning_and_repairs.json")),
    locks: SmartLocksFile.parse(file("smart_locks.json")),
    emails: z.array(EmailRecord).parse(file("emails.json")),
    overlay: Overlay.parse(file("stayfix/overlay.json")),
  };
}
export type Pack = ReturnType<typeof readPack>;

export const readStayfix = (name: "floor_plans.json"): unknown => file(`stayfix/${name}`);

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
