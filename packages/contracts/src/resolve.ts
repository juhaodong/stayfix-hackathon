import { z } from "zod";
import type { Address, CheckInStep, Equipment, EquipmentStatus, Faq, HouseRules, Nearby, OperationalInfo, Parking, PlaceLayer, PointOfContact, UnitProfile, WifiDetails } from "./world.js";

/**
 * A unit with what it inherits from its building, property and city: the unit's own value wins
 * field by field; lists that add up across layers (check-in steps, nearby, contacts, faqs, check-out
 * instructions) are joined, the steps ordered by `order`. Pure.
 */

type LayerSections = {
  resourceId: string;
  layer: PlaceLayer;
  profile?: Record<string, unknown> | null;
  accessInfo?: { parking?: Parking | null; checkInSteps?: CheckInStep[] } | null;
  houseRules?: HouseRules | null;
  nearby?: Nearby[] | null;
  pointOfContacts?: PointOfContact[] | null;
  operationalInfo?: OperationalInfo | null;
  otherDetails?: Record<string, unknown> | null;
};

export type ResolveInput = {
  unit: LayerSections & { profile: UnitProfile; equipmentAndAmenities: Equipment[] };
  building: LayerSections | null;
  property: (LayerSections & { profile: { name: string; address: Address } & Record<string, unknown> }) | null;
  city: (LayerSections & { city: string; country: string }) | null;
};

export const LayerNote = z.object({ layer: z.enum(["city", "property", "building", "unit"]), notes: z.string() });
export type LayerNote = z.infer<typeof LayerNote>;

export type ResolvedUnit = {
  unitId: string;
  name: string;
  propertyName: string | null;
  city: string | null;
  country: string | null;
  address: Address | null;
  profile: UnitProfile;
  wifi: WifiDetails | null;
  parking: Parking | null;
  checkInSteps: CheckInStep[];
  houseRules: HouseRules;
  nearby: Nearby[];
  pointOfContacts: PointOfContact[];
  /** Team only: every layer's notes, the unit's last. */
  notes: LayerNote[];
  faqs: Faq[];
  equipment: Equipment[];
  otherDetails: Record<string, unknown>;
};

const top = <T>(...values: (T | null | undefined)[]): T | null => {
  for (const v of values) if (v !== null && v !== undefined) return v;
  return null;
};

export function resolveUnit({ unit, building, property, city }: ResolveInput): ResolvedUnit {
  const fromUnitUp = [unit, building, property, city].filter((l): l is LayerSections => !!l);
  const fromCityDown = [...fromUnitUp].reverse();
  const rules = fromUnitUp.map((l) => l.houseRules).filter((r): r is HouseRules => !!r);
  const houseRules: HouseRules = {
    checkOutTime: top(...rules.map((r) => r.checkOutTime)),
    latestCheckOutTime: top(...rules.map((r) => r.latestCheckOutTime)),
    serviceRestrictions: top(...rules.map((r) => r.serviceRestrictions)),
    checkOutInstructions: rules.flatMap((r) => r.checkOutInstructions ?? []),
    garbageDisposal: top(...rules.map((r) => r.garbageDisposal)),
    fireSafetyInstructions: top(...rules.map((r) => (r.fireSafetyInstructions?.length ? r.fireSafetyInstructions : null))) ?? [],
    firstAidInstructions: top(...rules.map((r) => (r.firstAidInstructions?.length ? r.firstAidInstructions : null))) ?? [],
  };
  const address = top(unit.profile.address, building?.profile?.address as Address | null | undefined, property?.profile.address);
  const otherDetails = Object.assign({}, ...fromCityDown.map((l) => l.otherDetails ?? {})) as Record<string, unknown>;
  return {
    unitId: unit.resourceId,
    name: unit.profile.name,
    propertyName: property?.profile.name ?? null,
    city: city?.city ?? address?.city ?? null,
    country: city?.country ?? address?.country ?? null,
    address,
    profile: unit.profile,
    wifi: top(unit.profile.wifiDetails, building?.profile?.wifiDetails as WifiDetails | null | undefined, property?.profile?.wifiDetails as WifiDetails | null | undefined),
    parking: top(...fromUnitUp.map((l) => l.accessInfo?.parking)),
    checkInSteps: fromCityDown.flatMap((l) => l.accessInfo?.checkInSteps ?? []).sort((a, b) => a.order - b.order),
    houseRules,
    nearby: fromUnitUp.flatMap((l) => l.nearby ?? []),
    pointOfContacts: fromUnitUp.flatMap((l) => l.pointOfContacts ?? []),
    notes: fromCityDown.flatMap((l) => (l.operationalInfo?.notes ? [{ layer: l.layer, notes: l.operationalInfo.notes }] : [])),
    faqs: fromUnitUp.flatMap((l) => l.operationalInfo?.faqs ?? []),
    equipment: unit.equipmentAndAmenities.filter((e) => !e.suppressed),
    otherDetails,
  };
}

/** What the playbooks call a piece of equipment: the appliance kinds a problem is about. */
export const ApplianceKind = z.enum(["boiler", "heating", "ac", "oven", "washing_machine", "dishwasher", "router", "smart_lock", "tv", "water_main"]);
export type ApplianceKind = z.infer<typeof ApplianceKind>;

const KIND_OF_NAME: [RegExp, ApplianceKind][] = [
  [/\b(gas ?boiler|gastherme|boiler|therme|hot water)\b/i, "boiler"],
  [/\b(heater|heating|radiator|heizung)\b/i, "heating"],
  [/\b(air ?condition|a\/?c|klima)\b/i, "ac"],
  [/\b(oven|stove|hob|cooker|herd)\b/i, "oven"],
  [/\b(washing ?machine|washer|waschmaschine)\b/i, "washing_machine"],
  [/\b(dishwasher|geschirrsp)/i, "dishwasher"],
  [/\b(router|wi-?fi|fritz|modem)\b/i, "router"],
  [/\b(smart ?lock|keypad|lock)\b/i, "smart_lock"],
  [/\b(tv|television|fernseher)\b/i, "tv"],
  [/\b(water (main|valve)|stop ?valve|haupthahn)\b/i, "water_main"],
];

/** The appliance kind a piece of equipment is, by its name; null when it is none the playbooks know. */
export function applianceKindOf(name: string): ApplianceKind | null {
  for (const [re, kind] of KIND_OF_NAME) if (re.test(name)) return kind;
  return null;
}

/**
 * The apartment's appliances as the playbooks read them: its equipment, the heating and hot water
 * from its technical profile, and the router from its Wi-Fi details. `status` is the equipment's.
 */
export const Appliance = z.object({
  kind: ApplianceKind,
  name: z.string(),
  model: z.string().optional(),
  location: z.string().optional(),
  /** `location` in other languages, written by hand ({ de: "…" }). */
  locations: z.record(z.string(), z.string()).optional(),
  /** Steps a guest can safely do alone: the equipment's own instructions. */
  selfHelpSteps: z.array(z.string()).default([]),
  status: z.custom<EquipmentStatus>().default("operational"),
  statusNote: z.string().nullable().optional(),
  /** The last service, when the equipment's `fields` carry one: a repair within 6 months is a warranty claim. */
  lastServicedAt: z.iso.datetime().optional(),
  servicedBy: z.string().optional(),
  serviceEveryMonths: z.number().int().positive().optional(),
});
export type Appliance = z.infer<typeof Appliance>;

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

export function appliancesOf(u: Pick<ResolvedUnit, "equipment" | "profile" | "wifi">): Appliance[] {
  const out: Appliance[] = [];
  for (const e of u.equipment) {
    if (e.type !== "equipment") continue;
    const kind = applianceKindOf(e.name);
    if (!kind) continue;
    out.push({
      kind,
      name: e.name,
      model: [e.brand, e.model].filter(Boolean).join(" ") || undefined,
      location: e.location ?? undefined,
      selfHelpSteps: e.instructions.map((i) => (i.description ? `${i.name}: ${i.description}` : i.name)),
      status: e.status,
      statusNote: e.statusNote,
      ...(e.fields.locations && typeof e.fields.locations === "object" ? { locations: e.fields.locations as Record<string, string> } : {}),
      lastServicedAt: str(e.fields.lastServicedAt),
      servicedBy: str(e.fields.servicedBy),
      ...(typeof e.fields.serviceEveryMonths === "number" ? { serviceEveryMonths: e.fields.serviceEveryMonths } : {}),
    });
  }
  const t = u.profile.technical ?? {};
  const has = (k: ApplianceKind) => out.some((a) => a.kind === k);
  if (t.boiler && !has("boiler")) out.push({ kind: "boiler", name: "Boiler", model: t.boiler, selfHelpSteps: [], status: "operational" });
  if (t.heating && !has("heating")) out.push({ kind: "heating", name: "Heating", model: t.heating, selfHelpSteps: [], status: "operational" });
  if (t.water && !has("water_main")) out.push({ kind: "water_main", name: "Water main", location: t.water, selfHelpSteps: [], status: "operational" });
  if (u.wifi && !has("router")) out.push({ kind: "router", name: "Router", location: u.wifi.routerLocation ?? undefined, selfHelpSteps: u.wifi.instructions ? [u.wifi.instructions] : [], status: "operational" });
  return out;
}

/** Equipment a guest should not be told works: anything not operational. */
export const notWorking = (e: { status: EquipmentStatus }) => e.status !== "operational";
