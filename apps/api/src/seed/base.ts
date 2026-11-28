/**
 * Base data from data/*.json: wipes every table, loads buildings, units, reservations, teams.
 * Dates are shifted so the data's anchor day is today — the demo always has guests in house.
 */
import { seedApartmentFiles } from "./files.js";
import { readFileSync } from "node:fs";
import type { MikroORM } from "@mikro-orm/postgresql";
import { Building, City, codeFree, CreatePlanMarker, FloorShapes, findRooms, Manager, Owner, Reservation, Team, Unit } from "@stayfix/contracts";
import { playbooks } from "@stayfix/playbook";
import { z } from "zod";
import { setSecret } from "../domain/access-codes.js";
import { markerVisibility } from "../domain/floor-plans.service.js";
import { createTeam } from "../domain/people.js";
import { NIGHT_PRICE_EUR } from "../documents/kinds.js";
import { BuildingSchema, CitySchema, FloorPlanSchema, ManagerSchema, OwnerSchema, PlanMarkerSchema, ReservationChargeSchema, ReservationSchema, UnitBlockSchema, UnitSchema } from "../entities/index.js";

/** Days an apartment cannot be used, as the data writes them (local dates, moved with the anchor). */
const Block = z.object({ id: z.string(), unitId: z.string(), fromDay: z.iso.date(), toDay: z.iso.date(), reason: z.string(), by: z.string() });

/** A floor plan as the data writes it: an apartment's or a building's floor, with its markers. */
const SeedFloor = z.object({
  id: z.string(),
  unitId: z.string().nullable(),
  buildingId: z.string().nullable(),
  name: z.string(),
  order: z.number().int(),
  by: z.string(),
  shapes: FloorShapes,
  markers: z.array(CreatePlanMarker.extend({ id: z.string() })),
});

const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`../../../../data/${name}.json`, import.meta.url), "utf8"));

/**
 * `restartKeys`: start ticket keys at SF-100 again (CLI seed). The live reset keeps counting, so
 * an old link can never point at a new ticket with a reused key.
 */
export async function seedBase(orm: MikroORM, { restartKeys = true }: { restartKeys?: boolean } = {}) {
  const meta = z.object({ anchor: z.string() }).parse(read("meta"));
  const startOfToday = new Date();
  startOfToday.setUTCHours(0, 0, 0, 0);
  const shift = startOfToday.getTime() - Date.parse(meta.anchor);
  const shifted = (iso: string) => new Date(Date.parse(iso) + shift);

  const cities = z.array(City).parse(read("cities"));
  const buildings = z.array(Building).parse(read("buildings"));
  const blocks = z.array(Block).parse(read("blocks"));
  // A local date moves by whole days: the anchor and today are both midnights (UTC).
  const shiftedDay = (ymd: string) => new Date(Date.parse(`${ymd}T00:00:00.000Z`) + shift).toISOString().slice(0, 10);
  const owners = z.array(Owner).parse(read("owners"));
  const managers = z.array(Manager).parse(read("managers"));
  const units = z.array(Unit).parse(read("units"));
  const reservations = z.array(Reservation).parse(read("reservations"));
  const teams = z.array(Team).parse(read("teams"));
  const floors = z.array(SeedFloor).parse(read("floor_plans"));

  // Every building says its country, and every danger playbook knows that country's emergency numbers
  //: checked before anything is cleared, so bad data never leaves an empty database.
  const problems = [...buildingCountryProblems(buildings), ...buildingCityProblems(buildings, cities), ...floorPlanProblems(floors, units)];
  if (problems.length) throw new Error(`Seed data: ${problems.join("; ")}`);
  // The translations of fixed sentences (rules' lines, no guest's words) outlive a reset: the next
  // demo finds them ready instead of waiting on the model.
  // A table not there yet (a fresh database) holds nothing to keep; a table that is there and cannot be read
  // stops the reset: the cache is never cleared by accident.
  const [{ t: hasCache }] = (await orm.em.getConnection().execute(`select to_regclass('translation') as t`)) as { t: string | null }[];
  const kept = (hasCache ? await orm.em.getConnection().execute(`select id, lang, source, text, refused, manual, context, created_at from "translation"`) : []) as {
    id: string;
    lang: string;
    source: string;
    text: string;
    refused: boolean;
    manual: boolean;
    context: string | null;
    created_at: Date;
  }[];
  await orm.schema.clear({ truncate: true });
  // A refusal is kept too: it is not asked again after a reset; so is a hand translation, with its time
  // (the newest hand translation of a sentence is the one carried over to a new cache version).
  for (const t of kept)
    await orm.em
      .getConnection()
      .execute(`insert into "translation" ("id", "lang", "source", "text", "refused", "manual", "context", "created_at") values (?, ?, ?, ?, ?, ?, ?, ?) on conflict do nothing`, [t.id, t.lang, t.source, t.text, !!t.refused, !!t.manual, t.context, t.created_at]);
  if (restartKeys) await orm.em.getConnection().execute(`alter sequence if exists "ticket_key_seq" restart with 100`);
  if (restartKeys) await orm.em.getConnection().execute(`alter sequence if exists "case_key_seq" restart with 100`);
  const em = orm.em.fork();
  for (const c of cities) em.create(CitySchema, c);
  for (const { serviceCompanies, country, gasEmergencyLine, cityId, entrance, district, ...b } of buildings)
    em.create(BuildingSchema, { ...b, serviceCompanies: serviceCompanies ?? null, country: country!, gasEmergencyLine: gasEmergencyLine ?? null, cityRef: cityId!, entrance: entrance ?? null, district: district ?? null });
  for (const o of owners) em.create(OwnerSchema, { ...o, emergencyRule: o.emergencyRule ?? null, contractEndsOn: o.contractEndsOn ?? null, whoPays: o.whoPays ?? null, insurer: o.insurer ?? null, policyNumber: o.policyNumber ?? null });
  for (const m of managers) em.create(ManagerSchema, m);
  for (const { buildingId, ownerId, managerId, notes, appliances, access, wifi, ...u } of units) {
    // Service dates move with the rest, so "serviced three weeks ago" stays true.
    const serviced = appliances.map((a) => (a.lastServicedAt ? { ...a, lastServicedAt: shifted(a.lastServicedAt).toISOString() } : a));
    // The codes leave the json for `access_code`, encrypted: the columns keep how to get in and the network's name.
    const { code, keyboxCode, ...howToGetIn } = access;
    em.create(UnitSchema, { ...u, access: howToGetIn, wifi: { ssid: wifi.ssid }, appliances: serviced, building: buildingId, owner: ownerId, manager: managerId, notes: notes ?? null });
    const from = new Date(startOfToday.getTime() - 400 * 86_400_000);
    if (code) await setSecret(em, { unitId: u.id, which: "door", secret: code, by: "seed", from });
    if (keyboxCode) await setSecret(em, { unitId: u.id, which: "keybox", secret: keyboxCode, by: "seed", from });
    await setSecret(em, { unitId: u.id, which: "wifi", secret: wifi.password, by: "seed", from });
  }
  for (const b of blocks)
    em.create(UnitBlockSchema, { id: b.id, unit: b.unitId, fromDay: shiftedDay(b.fromDay), toDay: shiftedDay(b.toDay), reason: b.reason, by: b.by, createdAt: new Date(), removedAt: null });
  // What each stay costs: seeded, there is no price on file. The stay at the list price for the
  // apartment's size, paid at booking; every third stay also has the early check-in extra.
  const bedroomsOf = new Map(units.map((u) => [u.id, u.bedrooms]));
  for (const [i, { unitId, checkIn, checkOut, ...r }] of reservations.entries()) {
    em.create(ReservationSchema, { ...r, unit: unitId, checkIn: shifted(checkIn), checkOut: shifted(checkOut) });
    const nights = Math.max(1, Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / 86_400_000));
    const bedrooms = bedroomsOf.get(unitId) ?? 2;
    const night = NIGHT_PRICE_EUR[bedrooms] ?? NIGHT_PRICE_EUR[3]! + (bedrooms - 3) * 60;
    const paid = r.status === "cancelled" ? "cancelled" : "paid";
    em.create(ReservationChargeSchema, { id: `chg_${r.id}_stay`, reservation: r.id, kind: "stay", title: `${nights} ${nights === 1 ? "night" : "nights"}`, amountCents: nights * night * 100, status: paid, documentId: null, at: shifted(checkIn) });
    if (i % 3 === 0) em.create(ReservationChargeSchema, { id: `chg_${r.id}_early`, reservation: r.id, kind: "extra", title: "Early check-in", amountCents: 3000, status: paid, documentId: null, at: shifted(checkIn) });
  }
  // Floor plans: the rooms' outlines and areas are worked out from the walls, as on every save.
  for (const f of floors) {
    em.create(FloorPlanSchema, { id: f.id, unit: f.unitId, building: f.buildingId, name: f.name, order: f.order, shapes: { ...f.shapes, rooms: findRooms(f.shapes).rooms }, underlay: null, updatedBy: f.by, updatedAt: startOfToday });
    // Through the same rule as a real write: spare keys and keyboxes are team only.
    for (const { visibility, ...m } of f.markers)
      em.create(PlanMarkerSchema, { ...m, floor: f.id, photoId: null, visibility: markerVisibility(m.kind, visibility), createdAt: startOfToday, updatedAt: startOfToday });
  }
    // Teams and their people: each colleague once in `staff`, on teams through `team_member`.
  for (const { managerId, people, leadId, onDutyId, about, buildingWide, ...t } of teams)
    await createTeam(em, { id: t.id, kind: t.kind, name: t.name, city: t.city, manager: managerId, people: people ?? null, leadId: leadId ?? null, onDutyId: onDutyId ?? null, about: about ?? null, buildingWide: buildingWide ?? false });
  await em.flush();
  // The apartments' files: after the codes, so they are taken out of the chunks.
  await seedApartmentFiles(em, startOfToday);
  return { cities: cities.length, buildings: buildings.length, units: units.length, reservations: reservations.length, teams: teams.length };
}

/** What is wrong with the buildings' countries: one without a country, or one a danger playbook has no emergency numbers for. */
export function buildingCountryProblems(list: readonly { id: string; country?: string | null }[]): string[] {
  const out: string[] = [];
  for (const b of list) {
    if (!b.country) {
      out.push(`building ${b.id} has no country`);
      continue;
    }
    for (const p of playbooks) if (p.danger && !p.danger.emergency[b.country]) out.push(`building ${b.id}: ${p.id} has no emergency numbers for ${b.country}`);
  }
  return out;
}

/** Every building names a city the data has: its picker, time zone and map. */
export function buildingCityProblems(list: readonly { id: string; city: string; cityId?: string | null }[], cities: readonly { id: string; name: string }[]): string[] {
  return list.flatMap((b) => {
    const c = cities.find((x) => x.id === b.cityId);
    if (!c) return [`building ${b.id} has no city`];
    return c.name === b.city ? [] : [`building ${b.id} says ${b.city} but its city is ${c.name}`];
  });
}

/**
 * What is wrong with the seed's floor plans, checked like a real write: a team-only kind marked
 * everyone, or a text on the plan with a code (4–8 digits, or one of its apartments' codes).
 */
export function floorPlanProblems(
  floors: readonly { id: string; unitId: string | null; buildingId: string | null; shapes: { rooms: { name: string }[]; furniture: { name: string }[]; openings: { name?: string }[] }; markers: { id: string; kind: string; name: string; note: string; aliases: string[]; visibility?: string }[] }[],
  units: readonly { id: string; buildingId: string; access: { code?: string | null; keyboxCode?: string | null }; wifi: { password: string } }[],
): string[] {
  const out: string[] = [];
  for (const f of floors) {
    const codes = units.filter((u) => u.id === f.unitId || u.buildingId === f.buildingId).flatMap((u) => [u.access.code, u.access.keyboxCode, u.wifi.password].filter((c): c is string => !!c));
    const texts = [...f.shapes.rooms.map((r) => r.name), ...f.shapes.furniture.map((x) => x.name), ...f.shapes.openings.flatMap((o) => (o.name ? [o.name] : []))];
    for (const t of texts) if (!codeFree(t, codes)) out.push(`floor ${f.id}: "${t}" carries a code`);
    for (const m of f.markers) {
      if ((m.kind === "spare_key" || m.kind === "keybox") && m.visibility === "everyone") out.push(`marker ${m.id}: a ${m.kind} is team only`);
      for (const t of [m.name, m.note, ...m.aliases]) if (!codeFree(t, codes)) out.push(`marker ${m.id}: "${t}" carries a code`);
    }
  }
  return out;
}
