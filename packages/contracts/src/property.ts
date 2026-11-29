import { z } from "zod";
import { Appliance, type ResolvedUnit } from "./resolve.js";
import { ChannelName, LifecycleState, ReservationRecord } from "./world.js";

export { Appliance, ApplianceKind, applianceKindOf, appliancesOf, notWorking, resolveUnit, type ResolvedUnit, type ResolveInput } from "./resolve.js";

/** One step of getting in, as the console's Access tab shows it: what to do there, and which code it needs (never the code). */
export const AccessStep = z.object({ title: z.string().min(1), text: z.string(), code: z.enum(["door", "keybox", "wifi"]).nullable() });
export type AccessStep = z.infer<typeof AccessStep>;

/**
 * The owner of apartments Arbio runs (a person of type Owner) and the terms of their management
 * contract. Repairs above their approval limit need their OK first. Owners never see guests' names or contacts.
 */
export const Owner = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  language: z.string(),
  approvalLimitEur: z.number().int().nonnegative(),
  /** What may be done before asking: "Water, gas, no heating in winter: act first, tell the owner within 24 hours." */
  emergencyRule: z.string().optional(),
  contractEndsOn: z.iso.date().optional(),
  whoPays: z.string().optional(),
  insurer: z.string().optional(),
  policyNumber: z.string().optional(),
});
export type Owner = z.infer<typeof Owner>;

/** `GET /owners`: the owner portal's mock sign-in switcher: who, nothing more. */
/** The mock sign-in's list: who, their apartments' names and how many repairs wait for their OK, for the picker. */
export const OwnerListItem = Owner.pick({ id: true, name: true }).extend({ apartments: z.array(z.string()).default([]), waiting: z.number().int().default(0) });
export type OwnerListItem = z.infer<typeof OwnerListItem>;

/** Who runs the apartments day to day: the organisation (first party), or a partner on the platform with its own teams. */
export const Manager = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(["first_party", "third_party"]),
  /** The number guests call when an urgent problem is open. */
  onDutyPhone: z.string().nullable().optional(),
  /** Guest Communication refunds up to this alone; above it Guest Experience decides. */
  refundLimitEur: z.number().int().nonnegative().optional(),
});
export type Manager = z.infer<typeof Manager>;

/** A building's management (Hausverwaltung): the common parts of the building. Not Arbio and not the owner. */
export const BuildingManagement = z.object({
  id: z.string(),
  name: z.string(),
  contactName: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  emergencyLine: z.string().nullable(),
});
export type BuildingManagement = z.infer<typeof BuildingManagement>;

export const BookingChannel = ChannelName;
export type BookingChannel = ChannelName;

export const ReservationStatus = LifecycleState;
export type ReservationStatus = LifecycleState;

/** The channel's name as a person reads it. */
export const CHANNEL_LABEL: Record<ChannelName, string> = { airbnbOfficial: "Airbnb", bookingcom: "Booking.com", expedia: "Expedia", homeaway: "Vrbo", direct: "Direct" };

/** A stay as the api reads it: the pack's reservation, with when it starts and ends as instants in the apartment's zone. */
export const Reservation = ReservationRecord.omit({ resourceId: true, unitResourceId: true }).extend({
  id: z.string(),
  unitId: z.string(),
  /** `arrivalDate` at `checkInTime`, in the apartment's time zone. */
  checkInAt: z.iso.datetime(),
  /** `departureDate` at `checkOutTime`, in the apartment's time zone. */
  checkOutAt: z.iso.datetime(),
});
export type Reservation = z.infer<typeof Reservation>;

/** An apartment for the staff side: its row and everything it inherits, resolved (`resolveUnit`). Notes included: team only. */
export const UnitView = z.object({
  id: z.string(),
  idReference: z.string(),
  name: z.string(),
  buildingId: z.string(),
  propertyId: z.string(),
  ownerId: z.string().nullable(),
  managerId: z.string(),
  city: z.string(),
  timeZone: z.string(),
  floor: z.number().int().nullable(),
  bedrooms: z.number().int(),
  maxOccupancy: z.number().int(),
  place: z.custom<ResolvedUnit>(),
  appliances: z.array(Appliance),
  /** Only for a reader that may have it (a staff-side agent while the guest stays). */
  wifiPassword: z.string().nullable().optional(),
});
export type UnitView = z.infer<typeof UnitView>;

/** A building for the staff side: where it is and who manages its common parts. */
export const BuildingView = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  address: z.string(),
  country: z.string(),
  management: BuildingManagement.nullable(),
});
export type BuildingView = z.infer<typeof BuildingView>;
