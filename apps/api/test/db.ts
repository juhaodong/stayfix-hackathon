/**
 * Test database helpers. Uses a separate database (`stayfix_test`, or TEST_DB_NAME) on the compose Postgres,
 * built from the real migrations. `pnpm db:up` first.
 */
import { setSecret } from "../src/domain/access-codes.js";
import { MikroORM } from "@mikro-orm/postgresql";
import { EventEmitter2 } from "@nestjs/event-emitter";
import config from "../src/mikro-orm.config.js";
import { env } from "../src/env.js";
import { BuildingSchema, ManagerSchema, OwnerSchema, ReservationSchema, StaffSchema, UnitSchema } from "../src/entities/index.js";
import { CAST } from "../src/seed/cast.js";
import { EventBus, DOMAIN_EVENT, isDeadlock } from "../src/domain/event-bus.js";
import type { DomainEvent } from "@stayfix/contracts";
import { CaseWorkflowService } from "../src/domain/case-workflow.service.js";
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
  em.create(BuildingSchema, { id: "b1", name: "Test 1", city: "Berlin", address: "Test 1, Berlin", country: "DE" });
  em.create(ManagerSchema, { id: "m_arbio", name: "Arbio", kind: "first_party" });
  // The cast's colleagues (a `staff` row): a private message names its reader's row.
  for (const c of Object.values(CAST)) if (c.type === "staff") em.create(StaffSchema, { id: c.staffId, name: c.name, avatarUrl: null, via: null, hours: null });
  em.create(ManagerSchema, { id: "m_partner", name: "Partner Homes", kind: "third_party" });
  em.create(OwnerSchema, { id: "o1", name: "Helga Test", email: "helga@example.com", language: "de", approvalLimitEur: 300 });
  for (const id of ["u1", "u2"]) {
    em.create(UnitSchema, {
      id,
      code: id.toUpperCase(),
      name: `Unit ${id}`,
      building: "b1",
      owner: "o1",
      manager: "m_arbio",
      city: "Berlin",
      floor: 1,
      bedrooms: 1,
      maxGuests: 2,
      access: { type: "keypad", instructions: "Type the code." },
      wifi: { ssid: "test" },
      appliances: [],
      houseRules: [],
      notes: null,
    });
    // The codes live encrypted in access_code, set long before any test's stay.
    const from = new Date(Date.now() - 400 * 86_400_000);
    await setSecret(em, { unitId: id, which: "door", secret: "123456", by: "seed", from });
    await setSecret(em, { unitId: id, which: "wifi", secret: "test", by: "seed", from });
  }
  const day = 86_400_000;
  em.create(ReservationSchema, {
    id: "r1",
    code: "R-1",
    unit: "u1",
    guest: { name: "Anna Test", email: "anna@example.com", language: "en" },
    checkIn: new Date(Date.now() - day),
    checkOut: new Date(Date.now() + 2 * day),
    guests: 2,
    channel: "direct",
    status: "in_house",
    purpose: "leisure",
  });
  await em.flush();
  // The colleagues the tests give jobs to by name (a job goes only to a colleague of its
  // manager, nobody is created). On a team of Arbio's in no city, so routing never picks it.
  await createRealTeam(em, { manager: "m_arbio", id: CAST_TEAM, kind: "maintenance", name: "Test cast", city: "Nowhere", people: TEST_CAST });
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
  if (ids.length) await em.nativeDelete(TeamMemberSchema, { team: CAST_TEAM, staff: { $in: ids } });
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
  return { ...rec, conversations, cases, tickets, workflow, owners, relocation };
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
