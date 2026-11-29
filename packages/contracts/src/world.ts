import { z } from "zod";

/**
 * The world as the data pack stores it (`data/*.json`): places by layer, locks, reservations, people,
 * knowledge, the cleaning and repair plan, mail and the conversations' history. Field names are the pack's.
 */

const RESOURCE_ID = /^[a-z]{3}-[0-9a-f]{12}$/;
export const ResourceId = z.string().regex(RESOURCE_ID);

export const PlaceLayer = z.enum(["city", "property", "building", "unit"]);
export type PlaceLayer = z.infer<typeof PlaceLayer>;

export const Address = z.object({
  country: z.string(),
  state: z.string().nullable().optional(),
  city: z.string(),
  street: z.string(),
  houseNumber: z.string(),
  zipCode: z.string(),
  geoLocation: z.object({ lat: z.number(), lng: z.number() }).nullable().optional(),
  fullAddress: z.string(),
  publicAddress: z.string().nullable().optional(),
});
export type Address = z.infer<typeof Address>;

export const NamedText = z.object({ name: z.string(), description: z.string().nullable() });
export type NamedText = z.infer<typeof NamedText>;

export const Nearby = z.object({
  title: z.string(),
  description: z.string().nullable(),
  urls: z.array(z.string()).default([]),
  images: z.array(z.string()).default([]),
  type: z.string(),
  subType: z.string().nullable().optional(),
});
export type Nearby = z.infer<typeof Nearby>;

export const PointOfContactType = z.enum(["owner", "property_manager_external", "property_manager_arbio"]);
export const PointOfContact = z.object({
  firstName: z.string(),
  lastName: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  type: z.string(),
});
export type PointOfContact = z.infer<typeof PointOfContact>;

export const Faq = z.object({ title: z.string(), description: z.string(), category: z.string().nullable().optional() });
export type Faq = z.infer<typeof Faq>;

export const OperationalInfo = z.object({
  notes: z.string().nullable(),
  faqs: z.array(Faq).default([]),
  checkInHints: z.string().nullable().optional(),
  legacyIds: z.unknown().optional(),
});
export type OperationalInfo = z.infer<typeof OperationalInfo>;

export const AccessPoint = z.enum(["main_gate", "building_door", "apartment_door"]);
export type AccessPoint = z.infer<typeof AccessPoint>;

export const AccessMethodType = z.enum(["pin_code", "open_door", "key_box", "key_locker", "handover", "physical_key"]);
export type AccessMethodType = z.infer<typeof AccessMethodType>;

export const AccessMethod = z.object({ resourceId: ResourceId, type: AccessMethodType, instructions: z.string() });
export type AccessMethod = z.infer<typeof AccessMethod>;

export const LockInfo = z.object({
  type: z.enum(["smart_lock", "keypad", "physical_key"]),
  classification: z.enum(["primary", "backup"]),
  provider: z.string().nullable(),
  externalId: z.string().nullable(),
  smartLockResourceId: ResourceId.nullable(),
  brand: z.string().nullable(),
  subtype: z.string().nullable(),
  solution: z.string().nullable(),
  /** A code set on the device itself (a building keypad's). Data only: the seed seals it into `access_code`. */
  defaultCode: z.string().nullable(),
  storageType: z.string().nullable(),
  storageBrand: z.string().nullable(),
  isVisible: z.boolean(),
  additionalInfo: z.string().nullable(),
});
export type LockInfo = z.infer<typeof LockInfo>;

export const CheckInStep = z.object({
  resourceId: ResourceId,
  order: z.number().int(),
  name: z.string(),
  description: z.string().nullable(),
  accessPoint: AccessPoint,
  accessMethods: z.array(AccessMethod),
  lock: LockInfo,
  additionalInfo: z.string().nullable(),
  images: z.array(z.string()).default([]),
  videoUrl: z.string().nullable(),
});
export type CheckInStep = z.infer<typeof CheckInStep>;

export const Parking = z.object({
  instructions: z.string().nullable(),
  video: z.string().nullable().optional(),
  numberOfSpaces: z.number().int().nullable().optional(),
  parkingIncluded: z.boolean().nullable().optional(),
});
export type Parking = z.infer<typeof Parking>;

export const AccessInfoLayer = z.object({
  parking: Parking.nullable().optional(),
  checkInSteps: z.array(CheckInStep).default([]),
  accessGroupExternalId: z.string().nullable().optional(),
});
export type AccessInfoLayer = z.infer<typeof AccessInfoLayer>;

export const HouseRules = z.object({
  checkOutTime: z.string().nullable().optional(),
  /** The latest a guest may stay on the departure day, local `HH:MM`; ours, not in the pack. */
  latestCheckOutTime: z.string().nullable().optional(),
  serviceRestrictions: z.string().nullable().optional(),
  checkOutInstructions: z.array(NamedText).default([]),
  garbageDisposal: z
    .object({
      collectionSchedule: z.string().nullable(),
      wasteSeparationInfo: z.string().nullable(),
      trashLocationInstructions: z.array(NamedText).default([]),
      trashLocationVideo: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
  fireSafetyInstructions: z.array(NamedText).default([]),
  firstAidInstructions: z.array(NamedText).default([]),
});
export type HouseRules = z.infer<typeof HouseRules>;

export const WifiDetails = z.object({
  ssid: z.string(),
  /** Data only: the seed seals it into `access_code` and stores the layer without it. */
  password: z.string().nullable().optional(),
  routerLocation: z.string().nullable(),
  instructions: z.string().nullable(),
});
export type WifiDetails = z.infer<typeof WifiDetails>;

export const EquipmentStatus = z.enum(["operational", "out_of_order", "maintenance", "not_available", "to_be_replaced"]);
export type EquipmentStatus = z.infer<typeof EquipmentStatus>;

export const Equipment = z.object({
  resourceId: ResourceId,
  type: z.enum(["equipment", "amenity"]),
  name: z.string(),
  description: z.string().nullable(),
  instructions: z.array(NamedText).default([]),
  location: z.string().nullable(),
  brand: z.string().nullable(),
  model: z.string().nullable(),
  status: EquipmentStatus,
  statusNote: z.string().nullable(),
  availabilityType: z.string(),
  isOnDemand: z.boolean(),
  notes: z.string().nullable(),
  fields: z.record(z.string(), z.unknown()).default({}),
  suppressed: z.boolean(),
});
export type Equipment = z.infer<typeof Equipment>;

export const KnowledgeLink = z.object({ resourceType: PlaceLayer, resourceId: ResourceId, linkMode: z.string() });
export type KnowledgeLink = z.infer<typeof KnowledgeLink>;

export const UnitProfile = z.object({
  name: z.string(),
  headline: z.string().nullable(),
  description: z.string().nullable(),
  unitNumber: z.string().nullable(),
  unitType: z.string().nullable(),
  area: z.number().nullable(),
  floor: z.number().int().nullable(),
  viewType: z.string().nullable(),
  locationInBuilding: z.string().nullable(),
  beds: z.array(z.object({ name: z.string(), type: z.string(), size: z.object({ width: z.number(), length: z.number() }).nullable().optional() })).default([]),
  rooms: z.array(z.object({ name: z.string(), type: z.string().optional() })).default([]),
  facilities: z.record(z.string(), z.string().nullable()).default({}),
  technical: z.object({ heating: z.string().nullable(), boiler: z.string().nullable(), water: z.string().nullable(), electrical: z.string().nullable() }).partial().default({}),
  wifiDetails: WifiDetails.nullable(),
  address: Address.nullable().optional(),
});
export type UnitProfile = z.infer<typeof UnitProfile>;

export const PropertyProfile = z.object({
  name: z.string(),
  headline: z.string().nullable(),
  description: z.string().nullable(),
  address: Address,
  smartLockCompatible: z.boolean(),
  fees: z.array(z.object({ name: z.string(), amount: z.number(), currency: z.string(), type: z.string() })).default([]),
});
export type PropertyProfile = z.infer<typeof PropertyProfile>;

export const BuildingProfile = z.object({
  wifiDetails: WifiDetails.nullable(),
  address: Address.nullable(),
  smartLockCompatible: z.boolean(),
  photos: z.array(z.string()).default([]),
});
export type BuildingProfile = z.infer<typeof BuildingProfile>;

const layerBase = {
  resourceId: ResourceId,
  pmsId: z.string(),
  idReference: z.string(),
  nearby: z.array(Nearby).default([]),
  operationalInfo: OperationalInfo.nullable().default(null),
};

export const CityRecord = z.object({ ...layerBase, layer: z.literal("city"), parent: z.null(), city: z.string(), country: z.string().regex(/^[A-Z]{2}$/) });
export type CityRecord = z.infer<typeof CityRecord>;

export const PropertyRecord = z.object({
  ...layerBase,
  layer: z.literal("property"),
  parent: z.string(),
  sku: z.string(),
  profile: PropertyProfile,
  accessInfo: AccessInfoLayer,
  houseRules: HouseRules.nullable().default(null),
  pointOfContacts: z.array(PointOfContact).default([]),
  customFieldValues: z.record(z.string(), z.unknown()).default({}),
});
export type PropertyRecord = z.infer<typeof PropertyRecord>;

export const BuildingRecord = z.object({
  ...layerBase,
  layer: z.literal("building"),
  parent: z.string(),
  profile: BuildingProfile,
  accessInfo: AccessInfoLayer,
  otherDetails: z.record(z.string(), z.unknown()).nullable().default(null),
});
export type BuildingRecord = z.infer<typeof BuildingRecord>;

export const UnitRecord = z.object({
  ...layerBase,
  layer: z.literal("unit"),
  parent: z.string(),
  sku: z.string(),
  category: z.string().nullable(),
  listingType: z.string(),
  maxOccupancy: z.number().int(),
  bedrooms: z.number().int(),
  bathrooms: z.number().int(),
  balconies: z.number().int(),
  avgRating: z.number().nullable(),
  minNights: z.number().int(),
  maxNights: z.number().int(),
  maxChildrenAllowed: z.number().int(),
  maxInfantsAllowed: z.number().int(),
  maxPetsAllowed: z.number().int(),
  profile: UnitProfile,
  pointOfContacts: z.array(PointOfContact).default([]),
  otherDetails: z.record(z.string(), z.unknown()).nullable(),
  accessInfo: AccessInfoLayer,
  equipmentAndAmenities: z.array(Equipment).default([]),
  links: z.array(z.unknown()).default([]),
  houseRules: HouseRules.nullable(),
  customFieldValues: z.record(z.string(), z.unknown()).default({}),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type UnitRecord = z.infer<typeof UnitRecord>;

export const PlaceRecord = z.discriminatedUnion("layer", [CityRecord, PropertyRecord, BuildingRecord]);
export type PlaceRecord = z.infer<typeof PlaceRecord>;

export const SmartLockDevice = z.object({
  resourceId: ResourceId,
  provider: z.string(),
  externalId: z.string(),
  name: z.string(),
  type: z.string(),
  deviceKind: z.string(),
  hasKeypad: z.boolean(),
  status: z.string(),
  batteryLevel: z.number().nullable(),
  lockState: z.string().nullable(),
  /** "open" or "closed"; absent in the pack, where every door starts closed. */
  doorState: z.string().nullable().optional(),
  lastSeenAt: z.iso.datetime({ offset: true }).nullable(),
});
export type SmartLockDevice = z.infer<typeof SmartLockDevice>;

export const LockAccessCodeStatus = z.enum(["active", "scheduled", "expired", "revoked"]);
export const LockAccessCodeRecord = z.object({
  resourceId: ResourceId,
  smartLockResourceId: ResourceId,
  reservationResourceId: ResourceId,
  code: z.string(),
  validFrom: z.iso.datetime({ offset: true }),
  validUntil: z.iso.datetime({ offset: true }),
  status: z.string(),
});
export type LockAccessCodeRecord = z.infer<typeof LockAccessCodeRecord>;

export const SmartLocksFile = z.object({ devices: z.array(SmartLockDevice), accessCodes: z.array(LockAccessCodeRecord) });

export const LifecycleState = z.enum(["booked", "confirmed", "pre_checkin", "during_stay", "post_checkout", "completed", "cancelled", "expired", "no_show"]);
export type LifecycleState = z.infer<typeof LifecycleState>;

export const PaymentState = z.enum(["pending", "awaiting_charge", "payment_invalid", "charge_failed", "partially_paid", "paid", "refunded", "partially_refunded"]);
export type PaymentState = z.infer<typeof PaymentState>;

export const ChannelName = z.enum(["airbnbOfficial", "bookingcom", "expedia", "homeaway", "direct"]);
export type ChannelName = z.infer<typeof ChannelName>;

export const GuestComposition = z.object({
  numberOfGuests: z.number().int(),
  adults: z.number().int(),
  children: z.number().int(),
  infants: z.number().int(),
  pets: z.number().int(),
});
export type GuestComposition = z.infer<typeof GuestComposition>;

export const ReservationGuest = z.object({
  firstName: z.string(),
  lastName: z.string(),
  fullName: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  reservationPagePhone: z.string().nullable().optional(),
  country: z.string().nullable(),
  city: z.string().nullable(),
  address: z.string().nullable().optional(),
  zipCode: z.string().nullable().optional(),
  composition: GuestComposition,
  identity: z.record(z.string(), z.unknown()).nullable().optional(),
  trip: z
    .object({ purposeOfTravel: z.string().nullable(), estimatedArrivalTime: z.string().nullable(), estimatedDepartureTime: z.string().nullable() })
    .partial()
    .nullable()
    .optional(),
  preferredLanguage: z.string(),
});
export type ReservationGuest = z.infer<typeof ReservationGuest>;

export const Pricing = z.object({
  accommodation: z.number(),
  nightlyRate: z.number(),
  taxAmount: z.number(),
  cleaningFee: z.number(),
  securityDepositFee: z.number(),
  currency: z.string(),
  couponCode: z.string().nullable(),
  extras: z.array(z.object({ name: z.string(), amount: z.number() }).passthrough()).default([]),
  channelPricing: z.record(z.string(), z.unknown()).nullable().optional(),
});
export type Pricing = z.infer<typeof Pricing>;

export const OperationalData = z.object({ guestNotes: z.string().nullable(), invoiceTo: z.string().nullable() });
export type OperationalData = z.infer<typeof OperationalData>;

export const ReservationRecord = z.object({
  resourceId: ResourceId,
  isCurrent: z.boolean(),
  externalId: z.string(),
  unitResourceId: ResourceId,
  organisationId: z.string(),
  userResourceId: z.string().nullable(),
  sourcePms: z.string(),
  sourceConnectionId: z.string().nullable(),
  channelName: ChannelName,
  channelId: z.number().int().nullable(),
  channelReservationId: z.string().nullable(),
  listingName: z.string(),
  lifecycleState: LifecycleState,
  paymentState: PaymentState,
  reservationCreatedAt: z.iso.datetime({ offset: true }),
  cancelledAt: z.iso.datetime({ offset: true }).nullable().optional(),
  arrivalDate: z.iso.date(),
  departureDate: z.iso.date(),
  checkInTime: z.string(),
  checkOutTime: z.string(),
  totalPrice: z.number(),
  totalPaid: z.number(),
  guest: ReservationGuest,
  pricing: Pricing,
  operationalData: OperationalData,
  cancellationPolicy: z.string().nullable(),
});
export type ReservationRecord = z.infer<typeof ReservationRecord>;

export const PersonType = z.enum(["Team", "Employee", "Technician", "Cleaner", "Owner", "Tool", "System"]);
export type PersonType = z.infer<typeof PersonType>;

export const PersonContact = z.object({ type: z.string(), value: z.string() });
export type PersonContact = z.infer<typeof PersonContact>;

export const PersonAttributes = z.object({
  languages: z.array(z.string()).optional(),
  city: z.string().optional(),
  availability: z.string().optional(),
  company: z.string().optional(),
});
export type PersonAttributes = z.infer<typeof PersonAttributes>;

const OBJECT_ID = /^[0-9a-f]{24}$/;
export const PersonRecord = z.object({
  _id: z.string().regex(OBJECT_ID),
  type: PersonType,
  name: z.string(),
  description: z.string().nullable(),
  parent: z.string().regex(OBJECT_ID).nullable(),
  attributes: PersonAttributes,
  contacts: z.array(PersonContact),
  status: z.string(),
});
export type PersonRecord = z.infer<typeof PersonRecord>;

/** The people who sign in to the console and the field app (owners have their own portal). */
export const SIGN_IN_TYPES = ["Employee", "Cleaner", "Technician"] as const satisfies readonly PersonType[];
/** Partners from outside Arbio: signed in, they see only the work given to them. */
export const EXTERNAL_TYPES = ["Cleaner", "Technician"] as const satisfies readonly PersonType[];

export const KnowledgeRevision = z.object({
  revision: z.number().int(),
  title: z.string(),
  summary: z.string().nullable(),
  tags: z.array(z.string()).default([]),
  bodyMarkdown: z.string(),
  createdAt: z.iso.datetime({ offset: true }),
  createdBy: z.string(),
});
export type KnowledgeRevision = z.infer<typeof KnowledgeRevision>;

export const KnowledgeRecord = z.object({
  resourceId: ResourceId,
  status: z.string(),
  aiEligible: z.boolean(),
  latestRevision: KnowledgeRevision,
  links: z.array(KnowledgeLink),
});
export type KnowledgeRecord = z.infer<typeof KnowledgeRecord>;

export const PlanDepartment = z.enum(["housekeeping", "maintenance"]);
export type PlanDepartment = z.infer<typeof PlanDepartment>;

export const PlanJobRecord = z.object({
  jobId: z.number().int(),
  listingExternalId: z.string(),
  unitResourceId: ResourceId,
  reservationResourceId: ResourceId.nullable(),
  name: z.string(),
  department: PlanDepartment,
  status: z.enum(["not_started", "finished"]),
  statusName: z.string(),
  scheduledDate: z.iso.date().nullable(),
  scheduledTime: z.string().nullable(),
  finishedAt: z.iso.datetime({ offset: true }).nullable(),
  assignees: z.array(z.string()),
  notes: z.string().nullable(),
});
export type PlanJobRecord = z.infer<typeof PlanJobRecord>;

export const EmailRecord = z.object({
  id: z.uuid(),
  receivedAt: z.iso.datetime({ offset: true }),
  from: z.object({ name: z.string(), email: z.string() }),
  to: z.array(z.string()),
  cc: z.array(z.string()),
  subject: z.string(),
  body: z.string(),
  attachments: z.array(z.string()),
  read: z.boolean(),
  mailbox: z.string(),
});
export type EmailRecord = z.infer<typeof EmailRecord>;

export const PackMessage = z.object({
  id: z.uuid(),
  conversationId: z.uuid(),
  externalId: z.string().nullable(),
  body: z.string(),
  isIncoming: z.boolean(),
  isSeen: z.boolean(),
  status: z.string(),
  communicationType: z.string(),
  sentViaChannelManager: z.boolean(),
  isAutomation: z.boolean(),
  date: z.iso.datetime({ offset: true }),
  attachments: z.array(z.object({ type: z.string(), description: z.string().nullable() })),
  sentBy: z.string().nullable(),
});
export type PackMessage = z.infer<typeof PackMessage>;

export const PackConversation = z.object({
  id: z.uuid(),
  source: z.string(),
  externalId: z.string().nullable(),
  externalReservationId: z.number().nullable(),
  reservationResourceId: ResourceId,
  listingId: z.number().nullable(),
  type: z.string(),
  recipientEmail: z.string().nullable(),
  recipientName: z.string(),
  hostEmail: z.string().nullable(),
  guestEmail: z.string().nullable(),
  hasUnreadMessages: z.boolean(),
  messageSentOn: z.iso.datetime({ offset: true }).nullable(),
  messageReceivedOn: z.iso.datetime({ offset: true }).nullable(),
  latestActivityAt: z.iso.datetime({ offset: true }).nullable(),
  organisationId: z.string(),
  messages: z.array(PackMessage),
});
export type PackConversation = z.infer<typeof PackConversation>;

export const PackMeta = z.object({ snapshotAt: z.iso.datetime({ offset: true }), timezone: z.string(), organisationId: z.string() });
export type PackMeta = z.infer<typeof PackMeta>;

/** Who sent a message, as the pack names it: the automatic replies, the booking system's messages, or a colleague by name. */
export const AUTO_REPLY = "Auto-reply";
export const AUTOMATIC_MESSAGE = "Arbio (automatic message)";

/** The organisation the pack is a snapshot of: the platform's own manager. */
export const ORGANISATION_ID = "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f";

/**
 * Whose people may join a case's room (and so answer its guest): a team of a manager the room's
 * apartments belong to, or the platform's guest communication, which answers every manager's guests.
 */
export const teamJoinsRooms = (team: { kind: string; managerId: string }, managers: Iterable<string>): boolean =>
  new Set(managers).has(team.managerId) || (team.kind === "guest_communication" && team.managerId === ORGANISATION_ID);
