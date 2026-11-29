/**
 * Test database helpers. Uses a separate database (`stayfix_test`, or TEST_DB_NAME) on the compose Postgres,
 * built from the real migrations. `pnpm db:up` first.
 */
import { setSecret } from "../src/domain/access-codes.js";
import { MikroORM } from "@mikro-orm/postgresql";
import { EventEmitter2 } from "@nestjs/event-emitter";
import config from "../src/mikro-orm.config.js";
import { env } from "../src/env.js";
import { BuildingSchema, CitySchema, ManagerSchema, OwnerSchema, PropertySchema, ReservationSchema, PersonSchema, UnitSchema } from "../src/entities/index.js";
import { ORGANISATION_ID } from "@stayfix/contracts";
import { CAST } from "../src/seed/cast.js";
import { EventBus, DOMAIN_EVENT, isDeadlock } from "../src/domain/event-bus.js";
import type { DomainEvent } from "@stayfix/contracts";
import { CaseWorkflowService } from "../src/domain/case-workflow.service.js";
import { CaseClosingService } from "../src/domain/case-closing.service.js";
import { CasesService } from "../src/domain/cases.service.js";
import { ConversationsService } from "../src/domain/conversations.service.js";
import { OwnersService } from "../src/domain/owners.service.js";
import { RelocationService } from "../src/domain/relocation.service.js";
import { TicketsService } from "../src/domain/tickets.service.js";
import { createTeam as createRealTeam } from "../src/domain/people.js";
import { TeamMemberSchema } from "../src/entities/index.js";
import type { EntityManager } from "@mikro-orm/postgresql";

// TEST_DB_NAME lets several checkouts run the tests at once, each on its own database.
const testUrl = env.databaseUrl.replace(/\/[^/?]+(\?|$)/, `/${process.env.TEST_DB_NAME ?? "stayfix_test"}$1`);

export async function createTestOrm() {
  const orm = await MikroORM.init({ ...config, clientUrl: testUrl, migrations: { ...config.migrations, path: "src/migrations" } });
  await orm.schema.ensureDatabase({ create: false });
  await orm.schema.drop({ dropMigrationsTable: true });
  await orm.schema.execute(`drop sequence if exists "ticket_key_seq"`);
  await orm.schema.execute(`drop table if exists "document" cascade`);
  await orm.migrator.up();
  return orm;
}

export async function resetDb(orm: MikroORM) {
  // A listener of the test before may still be finishing: TRUNCATE (an exclusive lock) and its
  // transaction can deadlock, and Postgres may pick the TRUNCATE. Clearing again is safe.
  for (let attempt = 0; ; attempt++) {
    try {
      await orm.schema.clear({ truncate: true });
      break;
    } catch (err) {
      if (attempt >= 2 || !isDeadlock(err)) throw err;
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  const em = orm.em.fork();
  em.create(ManagerSchema, { id: ORGANISATION_ID, name: "Arbio", kind: "first_party" });
  em.create(ManagerSchema, { id: "m_partner", name: "Partner Homes", kind: "third_party" });
  em.create(CitySchema, { id: "cty-000000000001", pmsId: "1", idReference: "BER", parent: null, nearby: [], operationalInfo: null, name: "Berlin", country: "DE", tz: "Europe/Berlin", lat: 52.52, lng: 13.4, zoom: 12 });
  em.create(PropertySchema, {
    id: "prp-000000000001",
    pmsId: "1.1",
    idReference: "PRP-1",
    parent: "1",
    nearby: [],
    operationalInfo: null,
    city: "cty-000000000001",
    sku: "TEST",
    profile: { name: "Test", headline: null, description: null, address: { country: "DE", city: "Berlin", street: "Test", houseNumber: "1", zipCode: "10115", fullAddress: "Test 1, Berlin" }, smartLockCompatible: false, fees: [] },
    accessInfo: { checkInSteps: [] },
    houseRules: null,
    pointOfContacts: [],
    customFieldValues: {},
  });
  em.create(BuildingSchema, {
    id: "b1",
    pmsId: "1.1.1",
    idReference: "BLD-1",
    parent: "1.1",
    nearby: [],
    operationalInfo: null,
    property: "prp-000000000001",
    name: "Test 1",
    city: "Berlin",
    address: "Test 1, Berlin",
    country: "DE",
    gasEmergencyLine: null,
    lat: null,
    lng: null,
    cityRef: "cty-000000000001",
    entrance: null,
    district: null,
    management: null,
    profile: { wifiDetails: null, address: null, smartLockCompatible: false, photos: [] },
    accessInfo: { checkInSteps: [] },
    otherDetails: null,
  });
  // The cast's colleagues (a `person` row): a private message names its reader's row.
  for (const c of Object.values(CAST)) if (c.type === "staff") em.create(PersonSchema, testPerson(c.staffId, c.name));
  em.create(OwnerSchema, { id: "o1", name: "Helga Test", email: "helga@example.com", language: "de", approvalLimitEur: 300 });
  for (const [i, id] of ["u1", "u2"].entries()) {
    em.create(UnitSchema, testUnit(id, i));
    // The codes live encrypted in access_code, set long before any test's stay.
    const from = new Date(Date.now() - 400 * 86_400_000);
    await setSecret(em, { unitId: id, which: "door", secret: "123456", by: "seed", from });
    await setSecret(em, { unitId: id, which: "wifi", secret: "test", by: "seed", from });
  }
  const day = 86_400_000;
  em.create(ReservationSchema, testReservation({ id: "r1", externalId: "R-1", unit: "u1", guest: "Anna Test", email: "anna@example.com", checkInAt: new Date(Date.now() - day), checkOutAt: new Date(Date.now() + 2 * day), guests: 2 }));
  await em.flush();
  // The colleagues the tests give jobs to by name (a job goes only to a colleague of its
  // manager, nobody is created). On a team of Arbio's in no city, so routing never picks it.
  await createRealTeam(em, { manager: ORGANISATION_ID, id: CAST_TEAM, kind: "central_ops", name: "Test cast", city: "Nowhere", people: TEST_CAST });
  await em.flush();
}

const CAST_TEAM = "t_test_cast";

/**
 * A team for a test (the domain's createTeam): the people it puts on a team leave the test cast first,
 * so nobody is on two teams by the helpers' doing and readers that ask "which team is this person on"
 * read what the test set up. The cast keeps only people no team of the test has.
 */
export async function createTeam(em: EntityManager, t: Parameters<typeof createRealTeam>[1]): Promise<void> {
  const ids = (t.people ?? []).map((p) => p.id);
  if (ids.length) await em.nativeDelete(TeamMemberSchema, { team: CAST_TEAM, person: { $in: ids } });
  await createRealTeam(em, t);
}

/** People the tests name (ids as the console sends them). */
export const TEST_CAST = [
  { id: "lena", name: "Lena Meyer" },
  { id: "jonas", name: "Jonas Becker" },
  { id: "tom", name: "Tom Weber" },
  { id: "tom0", name: "tom" },
  { id: "tom_b", name: "Tom Becker" },
  { id: "erik", name: "Erik Lange" },
  { id: "mia", name: "Mia Fischer" },
  { id: "mia_s", name: "Mia Schulz" },
  { id: "kai", name: "Kai Braun" },
  { id: "debug", name: "Debug Tech" },
  { id: "tom1", name: "Tom" },
  { id: "erik_l", name: "Erik Lund" },
  { id: "someone", name: "Someone Else" },
];

/** A real EventBus plus a list of everything it published. */
export function recordingBus(orm: MikroORM) {
  const emitter = new EventEmitter2();
  const published: DomainEvent[] = [];
  emitter.on(DOMAIN_EVENT, (e: DomainEvent) => published.push(e));
  return { bus: new EventBus(emitter, orm.em), emitter, published };
}

/** All domain services wired by hand (no Nest DI in tests). */
export function services(orm: MikroORM) {
  const rec = recordingBus(orm);
  const conversations = new ConversationsService(orm.em, rec.bus);
  const cases = new CasesService(orm.em, rec.bus);
  const tickets = new TicketsService(orm.em, rec.bus, cases);
  const workflow = new CaseWorkflowService(orm.em, rec.bus, cases, tickets, conversations);
  const owners = new OwnersService(orm.em, rec.bus, tickets);
  const relocation = new RelocationService(orm.em, rec.bus, cases, conversations, tickets, workflow);
  const closing = new CaseClosingService(rec.bus, cases, workflow);
  return { ...rec, conversations, cases, tickets, workflow, owners, relocation, closing };
}

export const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));

/**
 * Tomorrow at this hour in the apartment's zone: an arrival that is "tomorrow" at any hour of the
 * day the tests run (Date.now() + 20 h is today before 04:00 Berlin).
 */
export function tomorrowAt(hour: number, timeZone = "Europe/Berlin", now = new Date()): Date {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(now.getTime() + 86_400_000));
  const guess = new Date(`${day}T${String(hour).padStart(2, "0")}:00:00Z`);
  const local = Number(new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(guess));
  return new Date(guess.getTime() - (local - hour) * 3_600_000);
}

/** A person row for a test: a colleague (an Employee) unless `type` says otherwise. */
export const testPerson = (id: string, name: string, type: "Employee" | "Cleaner" | "Technician" | "Owner" = "Employee") => ({
  id,
  type,
  name,
  description: null,
  parent: null,
  attributes: {},
  contacts: [],
  status: "active",
  avatarUrl: null,
  shifts: [],
});

/**
 * A unit row for a test, in the pack's shape: its own layer only, a boiler and a router among its
 * equipment, the steps of getting in. `over` replaces any field.
 */
export function testUnit(id: string, i = 0, over: Record<string, unknown> = {}) {
  return {
    id,
    pmsId: `1.1.1.${i + 1}`,
    idReference: id.toUpperCase(),
    parent: "1.1.1",
    nearby: [],
    operationalInfo: null,
    sku: `TEST_${id}`,
    name: `Unit ${id}`,
    building: "b1",
    owner: "o1",
    manager: ORGANISATION_ID,
    city: "Berlin",
    floor: 1,
    category: null,
    listingType: "entire_home",
    maxOccupancy: 2,
    bedrooms: 1,
    bathrooms: 1,
    balconies: 0,
    avgRating: null,
    minNights: 1,
    maxNights: 90,
    maxChildrenAllowed: 2,
    maxInfantsAllowed: 1,
    maxPetsAllowed: 0,
    profile: {
      name: `Unit ${id}`,
      headline: null,
      description: null,
      unitNumber: String(i + 1),
      unitType: "apartment",
      area: 40,
      floor: 1,
      viewType: null,
      locationInBuilding: null,
      beds: [],
      rooms: [],
      facilities: {},
      technical: {},
      wifiDetails: { ssid: "test", password: null, routerLocation: null, instructions: null },
    },
    accessInfo: {
      checkInSteps: [
        {
          resourceId: `cis-00000000000${i + 1}`,
          order: 1,
          name: "Apartment door",
          description: null,
          accessPoint: "apartment_door",
          accessMethods: [{ resourceId: `acm-00000000000${i + 1}`, type: "pin_code", instructions: "Type the code." }],
          lock: { type: "keypad", classification: "primary", provider: null, externalId: null, smartLockResourceId: null, brand: null, subtype: null, solution: null, defaultCode: null, storageType: null, storageBrand: null, isVisible: true, additionalInfo: null },
          additionalInfo: null,
          images: [],
          videoUrl: null,
        },
      ],
    },
    houseRules: null,
    pointOfContacts: [],
    otherDetails: null,
    equipmentAndAmenities: [],
    links: [],
    customFieldValues: {},
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...over,
  };
}

/** A reservation row for a test, in the pack's shape. */
export function testReservation(r: { id: string; externalId?: string; unit: string; guest: string; email?: string; phone?: string; language?: string; checkInAt: Date; checkOutAt: Date; guests?: number; state?: string; channel?: string; purpose?: "leisure" | "business" }) {
  const [firstName = r.guest, ...rest] = r.guest.split(" ");
  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  const hm = (d: Date) => d.toISOString().slice(11, 16);
  return {
    id: r.id,
    externalId: r.externalId ?? r.id.toUpperCase(),
    unit: r.unit,
    organisationId: ORGANISATION_ID,
    userResourceId: null,
    sourcePms: "channel_manager",
    sourceConnectionId: null,
    channelName: (r.channel ?? "direct") as "direct",
    channelId: null,
    channelReservationId: null,
    listingName: r.unit,
    lifecycleState: (r.state ?? "during_stay") as "during_stay",
    paymentState: "paid" as const,
    reservationCreatedAt: new Date(r.checkInAt.getTime() - 30 * 86_400_000),
    cancelledAt: null,
    arrivalDate: ymd(r.checkInAt),
    departureDate: ymd(r.checkOutAt),
    checkInTime: hm(r.checkInAt),
    checkOutTime: hm(r.checkOutAt),
    checkInAt: r.checkInAt,
    checkOutAt: r.checkOutAt,
    totalPrice: 0,
    totalPaid: 0,
    guest: {
      firstName,
      lastName: rest.join(" "),
      fullName: r.guest,
      email: r.email ?? null,
      phone: r.phone ?? null,
      country: null,
      city: null,
      composition: { numberOfGuests: r.guests ?? 2, adults: r.guests ?? 2, children: 0, infants: 0, pets: 0 },
      trip: { purposeOfTravel: r.purpose ?? "leisure" },
      preferredLanguage: r.language ?? "en",
    },
    pricing: { accommodation: 0, nightlyRate: 0, taxAmount: 0, cleaningFee: 0, securityDepositFee: 0, currency: "EUR", couponCode: null, extras: [] },
    operationalData: { guestNotes: null, invoiceTo: null },
    cancellationPolicy: null,
  };
}

const APPLIANCE_NAME: Record<string, string> = {
  boiler: "Boiler",
  heating: "Heating",
  ac: "Air conditioning",
  oven: "Oven",
  washing_machine: "Washing machine",
  dishwasher: "Dishwasher",
  router: "Router",
  smart_lock: "Smart lock",
  tv: "TV",
  water_main: "Water main",
};

/** Appliances as the tests write them, as the pack's equipment of a unit (what `appliancesOf` reads back). */
export function equipmentOf(
  appliances: { kind: string; model?: string | null; location?: string | null; locations?: Record<string, string>; selfHelpSteps?: string[]; lastServicedAt?: string | null; servicedBy?: string | null; serviceEveryMonths?: number; status?: string }[],
) {
  return appliances.map((a, i) => ({
    resourceId: `ame-${String(i).padStart(12, "0")}`,
    type: "equipment" as const,
    name: APPLIANCE_NAME[a.kind] ?? a.kind,
    description: null,
    instructions: (a.selfHelpSteps ?? []).map((name) => ({ name, description: null })),
    location: a.location ?? null,
    brand: null,
    model: a.model ?? null,
    status: (a.status ?? "operational") as "operational",
    statusNote: null,
    availabilityType: "fixed",
    isOnDemand: false,
    notes: null,
    fields: { ...(a.locations ? { locations: a.locations } : {}), ...(a.lastServicedAt ? { lastServicedAt: a.lastServicedAt } : {}), ...(a.servicedBy ? { servicedBy: a.servicedBy } : {}), ...(a.serviceEveryMonths ? { serviceEveryMonths: a.serviceEveryMonths } : {}) },
    suppressed: false,
  }));
}

type LegacyStay = {
  id: string;
  code?: string;
  unit: string;
  guest: { name: string; email?: string; phone?: string; language?: string };
  checkIn: Date;
  checkOut: Date;
  guests?: number;
  channel?: string;
  status?: string;
  purpose?: "leisure" | "business";
};
const STATE: Record<string, string> = { upcoming: "confirmed", in_house: "during_stay", checked_out: "completed", cancelled: "cancelled" };
const CHANNEL: Record<string, string> = { airbnb: "airbnbOfficial", booking: "bookingcom", direct: "direct", expedia: "expedia" };

/** A stay as the tests wrote it before the pack (`code`, `checkIn`, `status: "in_house"`), as a reservation row. */
export const legacyReservation = (r: LegacyStay) =>
  testReservation({
    id: r.id,
    externalId: r.code,
    unit: r.unit,
    guest: r.guest.name,
    email: r.guest.email,
    phone: r.guest.phone,
    language: r.guest.language,
    checkInAt: r.checkIn,
    checkOutAt: r.checkOut,
    guests: r.guests,
    state: STATE[r.status ?? "in_house"] ?? r.status,
    channel: CHANNEL[r.channel ?? "direct"] ?? r.channel,
    purpose: r.purpose,
  });

type LegacyUnit = {
  id: string;
  code?: string;
  name?: string;
  building?: string;
  owner?: string;
  manager?: string;
  city?: string;
  floor?: number;
  bedrooms?: number;
  maxGuests?: number;
  access?: { type?: string; instructions?: string; steps?: { title: string; text: string; code: "door" | "keybox" | "wifi" | null }[] };
  wifi?: { ssid: string };
  appliances?: Parameters<typeof equipmentOf>[0];
  houseRules?: string[];
  notes?: string | null;
};

let legacyCount = 10;
/** An apartment as the tests wrote it before the pack (`code`, `appliances`, `access`), as a unit row. */
export function legacyUnit(u: LegacyUnit) {
  const steps = u.access?.steps ?? [{ title: "Getting in", text: u.access?.instructions ?? "Type the code.", code: "door" as const }];
  const base = testUnit(u.id, legacyCount++);
  return {
    ...base,
    idReference: u.code ?? base.idReference,
    name: u.name ?? u.code ?? base.name,
    building: u.building ?? base.building,
    owner: u.owner ?? base.owner,
    manager: u.manager ?? base.manager,
    city: u.city ?? base.city,
    floor: u.floor ?? base.floor,
    bedrooms: u.bedrooms ?? base.bedrooms,
    maxOccupancy: u.maxGuests ?? base.maxOccupancy,
    profile: { ...base.profile, name: u.name ?? u.code ?? base.name, floor: u.floor ?? base.floor, wifiDetails: { ssid: u.wifi?.ssid ?? "test", password: null, routerLocation: null, instructions: null } },
    accessInfo: {
      checkInSteps: steps.map((s, i) => ({
        ...base.accessInfo.checkInSteps[0]!,
        resourceId: `cis-${String(legacyCount * 10 + i).padStart(12, "0")}`,
        order: i + 1,
        name: s.title,
        accessMethods: [{ resourceId: `acm-${String(legacyCount * 10 + i).padStart(12, "0")}`, type: s.code === "keybox" ? ("key_box" as const) : s.code === "door" ? ("pin_code" as const) : ("open_door" as const), instructions: s.text }],
      })),
    },
    houseRules: u.houseRules?.length ? { checkOutInstructions: u.houseRules.map((name) => ({ name, description: null })), fireSafetyInstructions: [], firstAidInstructions: [] } : null,
    operationalInfo: u.notes ? { notes: u.notes, faqs: [] } : null,
    equipmentAndAmenities: equipmentOf(u.appliances ?? []),
  };
}

let buildingCount = 10;
/** A building as the tests wrote it before the pack (name, city, address, country), as a building row under the test property. */
export function legacyBuilding(b: { id: string; name: string; city: string; address: string; country: string; gasEmergencyLine?: string | null; serviceCompanies?: unknown }) {
  return {
    id: b.id,
    pmsId: `1.1.${buildingCount++}`,
    idReference: b.id.toUpperCase(),
    parent: "1.1",
    nearby: [],
    operationalInfo: null,
    property: "prp-000000000001",
    name: b.name,
    city: b.city,
    address: b.address,
    country: b.country,
    gasEmergencyLine: b.gasEmergencyLine ?? null,
    lat: null,
    lng: null,
    cityRef: "cty-000000000001",
    entrance: null,
    district: null,
    management: null,
    profile: { wifiDetails: null, address: null, smartLockCompatible: false, photos: [] },
    accessInfo: { checkInSteps: [] },
    otherDetails: null,
  };
}

/** Sets a stay's party size (the guest's composition), as a booking change would. */
export async function setParty(orm: MikroORM, reservationId: string, n: number): Promise<void> {
  const em = orm.em.fork();
  const r = await em.findOneOrFail(ReservationSchema, reservationId);
  r.guest = { ...r.guest, composition: { numberOfGuests: n, adults: n, children: 0, infants: 0, pets: 0 } };
  await em.flush();
}

/** Gives the test building `b1` a building management (Hausverwaltung) by name. */
export async function withManagement(orm: MikroORM, name: string): Promise<void> {
  const c = orm.em.getConnection();
  await c.execute(`insert into "building_management" ("id", "name", "contact_name", "email", "phone", "emergency_line") values ('bmg-000000000001', ?, null, null, null, null) on conflict ("id") do update set "name" = excluded."name"`, [name]);
  await c.execute(`update "building" set "management_id" = 'bmg-000000000001' where "id" = 'b1'`);
}
