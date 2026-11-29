import type { EntityManager } from "@mikro-orm/postgresql";
import { appliancesOf, fixieRulesOf, resolveUnit, type AccessStep, type DoorKind, type Appliance, type BuildingView, type CheckInStep, type GuestSafeContext, type ResolvedUnit, type UnitView } from "@stayfix/contracts";
import { newId } from "./ids.js";
import { knownTimeZoneOf, timeZoneOf } from "./time.js";
import type * as C from "@stayfix/contracts";
import { ReservationSchema, UnitSchema, type Building, type BuildingManagement, type City, type Property, type Unit } from "../entities/index.js";

/**
 * An apartment with what it inherits: its building, property and city are loaded with it and the layers
 * are merged on read (`resolveUnit`, the unit's own values win). Every reader of "what is true about this
 * apartment" goes through here.
 */

export const PLACE_POPULATE = ["building", "building.property", "building.property.city", "building.management", "owner", "manager"] as const;
/** The same through a reservation or a case: `unit.` and its layers. */
export const UNIT_PLACE = ["unit", ...PLACE_POPULATE.map((p) => `unit.${p}` as const)] as const;

/** The unit with its layers loaded, or null. */
export async function loadUnit(em: EntityManager, id: string): Promise<Unit | null> {
  return em.findOne(UnitSchema, { id }, { populate: PLACE_POPULATE });
}

/** The units (all, or those `where` picks) with their layers loaded. */
export async function loadUnits(em: EntityManager, where: Record<string, unknown> = {}): Promise<Unit[]> {
  return em.find(UnitSchema, where, { populate: PLACE_POPULATE, orderBy: { idReference: "asc" } });
}

/** Loads the layers of units already in hand. */
export async function withLayers(em: EntityManager, units: Unit[]): Promise<Unit[]> {
  if (units.length) await em.populate(units, PLACE_POPULATE);
  return units;
}

const propertyOf = (u: Unit): Property | null => {
  const b = u.building as Building | undefined;
  return b && b.property && (b.property as Property).profile ? (b.property as Property) : null;
};
const cityOf = (u: Unit): City | null => {
  const c = propertyOf(u)?.city as City | undefined;
  return c && c.tz ? c : null;
};

/** The apartment's time zone: its city's. */
export const unitTimeZone = (u: Unit): string => knownTimeZoneOf(u.city) ?? cityOf(u)?.tz ?? timeZoneOf(u.city);

/** The unit merged with its building, property and city. Needs the layers loaded (`PLACE_POPULATE`). */
export function resolvedOf(u: Unit): ResolvedUnit {
  const b = u.building as Building;
  const p = propertyOf(u);
  const c = cityOf(u);
  return resolveUnit({
    unit: { ...u, resourceId: u.id, layer: "unit" },
    building: b && b.profile ? { ...b, resourceId: b.id, layer: "building", profile: b.profile as unknown as Record<string, unknown> } : null,
    property: p ? { ...p, resourceId: p.id, layer: "property", profile: p.profile as unknown as { name: string } & Record<string, unknown> & { address: NonNullable<ResolvedUnit["address"]> } } : null,
    city: c ? { ...c, resourceId: c.id, layer: "city", city: c.name, country: c.country } : null,
  });
}

/** What Fixie may do in this apartment on its own. Needs the layers loaded (`PLACE_POPULATE`). */
export function fixieRulesOfUnit(u: Unit): C.FixieRules {
  return fixieRulesOf({ unit: u.fixie, building: (u.building as Building | null)?.fixie, property: propertyOf(u)?.fixie }, u.devices ?? []);
}

/** The rules of the apartment a stay is in; the defaults when the stay is not found. */
export async function fixieRulesOfStay(em: EntityManager, reservationId: string): Promise<C.FixieRules> {
  const r = await em.findOne(ReservationSchema, { id: reservationId }, { populate: UNIT_PLACE });
  return r ? fixieRulesOfUnit(r.unit) : fixieRulesOf({});
}

/** The apartment's appliances as the playbooks read them. */
export const appliancesOfUnit = (u: Unit): Appliance[] => appliancesOf(resolvedOf(u));

/** The street address the guest is sent to. */
export const addressOf = (u: Unit): string => resolvedOf(u).address?.fullAddress ?? (u.building as Building).address;

/** Which code a check-in step needs: the guest's personal code, a keybox's, or none. */
export function codeOfStep(s: CheckInStep): AccessStep["code"] {
  if (s.accessMethods.some((m) => m.type === "pin_code")) return "door";
  if (s.accessMethods.some((m) => m.type === "key_box" || m.type === "key_locker")) return "keybox";
  return null;
}

/** The check-in steps as the console's Access tab lists them. */
export function accessStepsOf(r: Pick<ResolvedUnit, "checkInSteps">): AccessStep[] {
  return r.checkInSteps.map((s) => ({
    title: s.name,
    text: [s.description, ...s.accessMethods.map((m) => m.instructions)].filter((x): x is string => !!x).join(" "),
    code: codeOfStep(s),
  }));
}

/** The house rules as lines a person reads: check-out time and instructions, trash, quiet hours from the notes the guest may read. */
export function houseRuleLines(r: Pick<ResolvedUnit, "houseRules">): string[] {
  const h = r.houseRules;
  return [
    ...(h.checkOutTime ? [`Check-out until ${h.checkOutTime}.`] : []),
    ...h.checkOutInstructions.map((i) => (i.description ? `${i.name}: ${i.description}` : i.name)),
    ...(h.garbageDisposal?.trashLocationInstructions ?? []).map((i) => (i.description ? `${i.name}: ${i.description}` : i.name)),
    ...(h.garbageDisposal?.wasteSeparationInfo ? [h.garbageDisposal.wasteSeparationInfo] : []),
  ];
}

/** The apartment for staff-side readers and agents: its row and everything it inherits. */
export function unitViewOf(u: Unit): UnitView {
  const place = resolvedOf(u);
  const b = u.building as Building;
  return {
    id: u.id,
    idReference: u.idReference,
    name: u.name,
    buildingId: b.id,
    propertyId: propertyOf(u)?.id ?? "",
    ownerId: (u.owner as { id: string } | null)?.id ?? null,
    managerId: (u.manager as { id: string }).id,
    city: u.city,
    timeZone: unitTimeZone(u),
    floor: u.floor ?? null,
    bedrooms: u.bedrooms,
    maxOccupancy: u.maxOccupancy,
    place,
    appliances: appliancesOf(place),
  };
}

/** The building for staff-side readers: where it is and who manages its common parts. */
export function buildingViewOf(b: Building): BuildingView {
  const m = b.management as BuildingManagement | null | undefined;
  return {
    id: b.id,
    name: b.name,
    city: b.city,
    address: b.address,
    country: b.country,
    management: m ? { id: m.id, name: m.name, contactName: m.contactName ?? null, email: m.email ?? null, phone: m.phone ?? null, emergencyLine: m.emergencyLine ?? null } : null,
  };
}

/**
 * The apartment as the concierge may know it: guest-safe only. No team notes, no owner or contacts, no
 * equipment notes; codes only as the caller passes them (from check-in day, the Wi-Fi only while staying).
 */
/** How the apartment door is locked: its own primary step, else the other primary steps. */
export function doorKindOf(u: Unit): DoorKind {
  const primary = resolvedOf(u).checkInSteps.filter((s) => s.lock.classification === "primary");
  const door = primary.filter((s) => s.accessPoint === "apartment_door");
  const steps = door.length ? door : primary;
  if (steps.some((s) => s.lock.type === "smart_lock")) return "smart_lock";
  return steps.some((s) => s.lock.storageType || s.accessMethods.some((m) => m.type === "key_box")) ? "key_box" : "physical_key";
}

export function guestUnitOf(u: Unit, secrets: { wifi: string | null; door: string | null; keybox?: string | null }): GuestSafeContext["unit"] {
  const r = resolvedOf(u);
  const steps = r.checkInSteps.filter((s) => s.lock.classification === "primary" && s.lock.isVisible);
  return {
    code: u.idReference,
    name: u.name,
    city: u.city,
    timeZone: unitTimeZone(u),
    floor: u.floor ?? 0,
    address: r.address?.fullAddress ?? (u.building as Building).address,
    locationInBuilding: r.profile.locationInBuilding ?? null,
    wifi: { ssid: r.wifi?.ssid ?? "", password: secrets.wifi, routerLocation: r.wifi?.routerLocation ?? null, instructions: r.wifi?.instructions ?? null },
    access: {
      type: steps.some((s) => s.lock.type === "smart_lock") ? "smart_lock" : steps.some((s) => s.lock.storageType) ? "keybox" : "keypad",
      door: doorKindOf(u),
      instructions: (() => {
        const all = accessStepsOf({ checkInSteps: steps });
        return all.length === 1 ? all[0]!.text : all.map((s, i) => `${i + 1}. ${s.title}: ${s.text}`).join("\n");
      })(),
      code: secrets.door,
      keyboxCode: secrets.keybox ?? null,
    },
    checkInSteps: accessStepsOf({ checkInSteps: steps }),
    appliances: appliancesOf(r).map(({ kind, model, location, selfHelpSteps, status }) => ({ kind, model, location, selfHelpSteps, status })),
    equipment: r.equipment.map((e) => ({ name: e.name, type: e.type, location: e.location, status: e.status, statusNote: e.statusNote, onRequest: e.isOnDemand, instructions: e.instructions.map((i) => (i.description ? `${i.name}: ${i.description}` : i.name)) })),
    houseRules: houseRuleLines(r),
    checkOutTime: r.houseRules.checkOutTime ?? null,
    parking: r.parking?.instructions ?? null,
    faqs: r.faqs.filter((f) => f.category === "guest").map((f) => ({ title: f.title, text: f.description })),
    nearby: r.nearby.map((n) => ({ title: n.title, text: n.description ?? "" })),
  };
}

/** An apartment by its id (`unt-…`) or its listing reference (`LST-7304`), as the routes address it. */
export const unitWhere = (codeOrId: string): { id: string } | { idReference: string } => (codeOrId.startsWith("unt-") ? { id: codeOrId } : { idReference: codeOrId.toUpperCase() });

/** The smart locks a guest's code opens on the way into this apartment (gate, house door, apartment door). */
export const lockIdsOf = (u: Unit): string[] => [...new Set(resolvedOf(u).checkInSteps.flatMap((s) => (s.lock.smartLockResourceId ? [s.lock.smartLockResourceId] : [])))];

/**
 * The unit layer's own check-in steps after a colleague edited the whole list: steps that read as an
 * inherited one (same title and text) stay inherited; every other step is the unit's, ordered after
 * the inherited ones it follows. A step kept from before keeps its id and lock.
 */
export function unitStepsFrom(edited: AccessStep[], u: Unit): CheckInStep[] {
  const all = resolvedOf(u).checkInSteps;
  const own = new Set((u.accessInfo.checkInSteps ?? []).map((s) => s.resourceId));
  const inherited = all.filter((s) => !own.has(s.resourceId));
  const sameAs = (a: AccessStep, s: CheckInStep) => accessStepsOf({ checkInSteps: [s] })[0]!.title === a.title && accessStepsOf({ checkInSteps: [s] })[0]!.text === a.text;
  const out: CheckInStep[] = [];
  let order = 0;
  for (const a of edited) {
    const kept = inherited.find((s) => sameAs(a, s));
    if (kept) {
      order = kept.order;
      continue;
    }
    const before = all.find((s) => own.has(s.resourceId) && s.name === a.title);
    order += 1;
    out.push({
      resourceId: before?.resourceId ?? newId("cis"),
      order,
      name: a.title,
      description: null,
      accessPoint: before?.accessPoint ?? "apartment_door",
      accessMethods: [{ resourceId: before?.accessMethods[0]?.resourceId ?? newId("acm"), type: a.code === "door" ? "pin_code" : a.code === "keybox" ? "key_box" : "open_door", instructions: a.text }],
      lock: before?.lock ?? { type: a.code === "keybox" ? "physical_key" : "keypad", classification: "primary", provider: null, externalId: null, smartLockResourceId: null, brand: null, subtype: null, solution: null, defaultCode: null, storageType: a.code === "keybox" ? "keybox" : null, storageBrand: null, isVisible: true, additionalInfo: null },
      additionalInfo: null,
      images: [],
      videoUrl: null,
    });
  }
  return out;
}
