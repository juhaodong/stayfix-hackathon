import { z } from "zod";

/** A building can hold several units; some tickets are scoped to it (e.g. the lift is broken). */
export const Building = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  address: z.string(),
  /**
   * Companies that service the building itself (the lift, the roof), by the playbook of the problem.
   * A supplier order about the building goes to the one for its playbook.
   */
  serviceCompanies: z.array(z.object({ playbook: z.string(), name: z.string(), line: z.string() })).optional(),
  /** The country (ISO 3166 alpha-2) for a danger's emergency numbers. */
  country: z.string().regex(/^[A-Z]{2}$/).optional(),
  /** The gas network's emergency line for this building, when known. */
  gasEmergencyLine: z.string().optional(),
  /** Where it is, for the Board's map. */
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional(),
  /** Its city: `City.id`. */
  cityId: z.string().optional(),
  /** How to find the way in from the street, one or two sentences a colleague reads. */
  entrance: z.string().optional(),
  /** The district: "Kreuzberg". */
  district: z.string().optional(),
});
export type Building = z.infer<typeof Building>;

/**
 * A city with apartments: the console's city picker, a map's centre and zoom, the time zone.
 * A building belongs to one; an apartment's city is its building's.
 */
export const City = z.object({
  id: z.string(),
  name: z.string(),
  /** ISO 3166 alpha-2. */
  country: z.string().regex(/^[A-Z]{2}$/),
  /** IANA time zone. */
  tz: z.string(),
  lat: z.number(),
  lng: z.number(),
  zoom: z.number(),
});
export type City = z.infer<typeof City>;

export const ApplianceKind = z.enum([
  "boiler",
  "heating",
  "ac",
  "oven",
  "washing_machine",
  "dishwasher",
  "router",
  "smart_lock",
  "tv",
  /** The apartment's water stop valve; `location` says where it is. */
  "water_main",
]);
export type ApplianceKind = z.infer<typeof ApplianceKind>;

export const Appliance = z.object({
  kind: ApplianceKind,
  model: z.string().optional(),
  location: z.string().optional(),
  /** `location` in other languages, written by hand ({ de: "…" }): a danger's safety message says it in the guest's language. */
  locations: z.record(z.string(), z.string()).optional(),
  /** Steps a guest can safely do alone. The agent walks the guest through these first. */
  selfHelpSteps: z.array(z.string()).default([]),
  /** The last service. A repair within 6 months of it is a warranty claim to whoever did it. */
  lastServicedAt: z.iso.datetime().optional(),
  servicedBy: z.string().optional(),
  /** How often it is serviced, in months: the next service is `lastServicedAt` plus this. */
  serviceEveryMonths: z.number().int().positive().optional(),
});
export type Appliance = z.infer<typeof Appliance>;

/** One step of getting in: what to do there, and the code it needs, if any (never the code itself). */
export const AccessStep = z.object({ title: z.string().min(1), text: z.string(), code: z.enum(["door", "keybox", "wifi"]).nullable() });
export type AccessStep = z.infer<typeof AccessStep>;

export const AccessInfo = z.object({
  type: z.enum(["keypad", "keybox", "smart_lock", "reception"]),
  /** Getting in, step by step (the Access tab); absent: one step from `instructions`. */
  steps: z.array(AccessStep).optional(),
  /** Never shown to the guest before check-in day. Data only: the seed moves it into access_code. */
  code: z.string().optional(),
  /** The apartment's keybox code, when it has one: data only, moved into access_code like `code`. */
  keyboxCode: z.string().optional(),
  instructions: z.string(),
});
export type AccessInfo = z.infer<typeof AccessInfo>;

/**
 * The owner (Eigentümer) of apartments Arbio manages. Repairs above their approval limit need
 * their OK first. Owners never see guests' names or contact details.
 */
export const Owner = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  language: z.string(),
  approvalLimitEur: z.number().int().nonnegative(),
  // The management contract's terms the documents quote (console v2).
  /** What may be done before asking: "Water, gas, no heating in winter: act first, tell the owner within 24 hours." */
  emergencyRule: z.string().optional(),
  /** The contract runs until this day. */
  contractEndsOn: z.iso.date().optional(),
  /** "Wear and tear: the owner. Damage by a guest: the guest’s deposit first." */
  whoPays: z.string().optional(),
  /** The building's insurer and policy, for an insurance notice. */
  insurer: z.string().optional(),
  policyNumber: z.string().optional(),
});
export type Owner = z.infer<typeof Owner>;

/** `GET /owners`: the owner portal's mock sign-in switcher: who, nothing more. */
export const OwnerListItem = Owner.pick({ id: true, name: true });
export type OwnerListItem = z.infer<typeof OwnerListItem>;

/**
 * Who runs the apartment day to day (Verwalter): Arbio itself (first party), or a partner
 * property manager on the platform with its own teams (third party).
 */
export const Manager = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(["first_party", "third_party"]),
  /** The number guests call when an urgent problem is open. */
  onDutyPhone: z.string().nullable().optional(),
  /** A refund above this goes out only with a lead's OK. */
  refundLimitEur: z.number().int().nonnegative().optional(),
});
export type Manager = z.infer<typeof Manager>;

export const Unit = z.object({
  id: z.string(),
  code: z.string(), // e.g. BER-MIT-12
  name: z.string(),
  buildingId: z.string(),
  ownerId: z.string(),
  managerId: z.string(),
  city: z.string(),
  floor: z.number().int(),
  bedrooms: z.number().int(),
  maxGuests: z.number().int(),
  access: AccessInfo,
  wifi: z.object({ ssid: z.string(), password: z.string() }),
  appliances: z.array(Appliance),
  houseRules: z.array(z.string()),
  notes: z.string().optional(),
});
export type Unit = z.infer<typeof Unit>;

export const BookingChannel = z.enum(["airbnb", "booking", "direct", "expedia"]);
export type BookingChannel = z.infer<typeof BookingChannel>;

export const ReservationStatus = z.enum(["upcoming", "in_house", "checked_out", "cancelled"]);
export type ReservationStatus = z.infer<typeof ReservationStatus>;

export const Reservation = z.object({
  id: z.string(),
  code: z.string(), // e.g. R-240117
  unitId: z.string(),
  guest: z.object({
    name: z.string(),
    email: z.string(),
    phone: z.string().optional(),
    language: z.string().default("en"),
  }),
  checkIn: z.iso.datetime(),
  checkOut: z.iso.datetime(),
  guests: z.number().int(),
  channel: BookingChannel,
  status: ReservationStatus,
  purpose: z.enum(["leisure", "business"]).default("leisure"),
});
export type Reservation = z.infer<typeof Reservation>;
