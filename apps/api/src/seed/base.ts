/**
 * Base data from the data pack (`data/*.json`) and our additions (`data/stayfix/`): wipes every table,
 * then loads the places by layer, locks, people and teams, reservations, the conversations' history,
 * knowledge, the cleaning and repair plan and the mailbox. Every time moves by whole weeks so the
 * snapshot is in the current week.
 */
import { createHash } from "node:crypto";
import type { MikroORM } from "@mikro-orm/postgresql";
import { SIGN_IN_TYPES, codeFree, CreatePlanMarker, FloorShapes, findRooms, AUTO_REPLY, AUTOMATIC_MESSAGE, type CheckInStep, type PersonRecord } from "@stayfix/contracts";
import { playbooks } from "@stayfix/playbook";
import { z } from "zod";
import { setLockCode, setSecret } from "../domain/access-codes.js";
import { markerVisibility } from "../domain/floor-plans.service.js";
import { localInstant } from "../domain/stays.js";
import {
  BuildingManagementSchema,
  BuildingSchema,
  CitySchema,
  ConversationMemberSchema,
  ConversationSchema,
  EmailSchema,
  FloorPlanSchema,
  KnowledgeEntrySchema,
  KnowledgeRevisionSchema,
  ManagerSchema,
  MessageSchema,
  OwnerSchema,
  PersonSchema,
  PlanMarkerSchema,
  PropertySchema,
  ReservationChargeSchema,
  ReservationSchema,
  SmartLockSchema,
  TeamMemberSchema,
  TeamSchema,
  TicketSchema,
  UnitSchema,
} from "../entities/index.js";
import { seedApartmentFiles } from "./files.js";
import { maskSecrets } from "../domain/mask.js";
import { readPack, readStayfix, shiftDay, weeksShift, withoutCodes, ZONE_OF_COUNTRY, type Pack } from "./pack.js";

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

const hex12 = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 12);
const SYSTEM_PERSON = "b92f9abdeb47273ecc57ecc9";
/** People who sign in: to the console and the field app, and owners to their portal. */
const SIGNS_IN = [...SIGN_IN_TYPES, "Owner"] as const;

/**
 * `restartKeys`: start job and case keys at 100 again (CLI seed). The live reset keeps counting, so an
 * old link can never point at a new job with a reused key.
 */
export async function seedBase(orm: MikroORM, { restartKeys = true, now = new Date() }: { restartKeys?: boolean; now?: Date } = {}) {
  const pack = readPack();
  const shift = weeksShift(pack.meta.snapshotAt, now);
  // Whole weeks on the local wall clock: a check-in at 15:00 stays at 15:00 across a change of summer time.
  const at = (iso: string) => {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat("en-CA", { timeZone: pack.meta.timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
        .formatToParts(new Date(iso))
        .map((x) => [x.type, x.value]),
    );
    return localInstant(shiftDay(`${p.year}-${p.month}-${p.day}`, shift), `${p.hour}:${p.minute}:${p.second}`, pack.meta.timezone);
  };
  const atOrNull = (iso: string | null | undefined) => (iso ? at(iso) : null);
  const day = (ymd: string) => shiftDay(ymd, shift);
  const floors = z.array(SeedFloor).parse(readStayfix("floor_plans.json"));

  const problems = [...packProblems(pack), ...floorPlanProblems(floors, unitCodesOf(pack))];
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
  const o = pack.overlay;
  const seededAt = new Date(now.getTime() - 400 * 86_400_000);

  // The organisation: the platform's own manager.
  em.create(ManagerSchema, { id: pack.meta.organisationId, name: o.organisation.name, kind: "first_party", refundLimitEur: o.organisation.refundLimitEur, onDutyPhone: o.organisation.onDutyPhone });

  // Places, from the top layer down. A city's centre is the middle of its properties.
  const propertiesOf = (pms: string) => pack.properties.filter((p) => p.parent === pms);
  for (const c of pack.cities) {
    const geo = propertiesOf(c.pmsId).flatMap((p) => (p.profile.address.geoLocation ? [p.profile.address.geoLocation] : []));
    const mid = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
    em.create(CitySchema, {
      id: c.resourceId,
      pmsId: c.pmsId,
      idReference: c.idReference,
      parent: null,
      nearby: c.nearby,
      operationalInfo: c.operationalInfo,
      name: c.city,
      country: c.country,
      tz: ZONE_OF_COUNTRY[c.country]!,
      lat: mid(geo.map((g) => g.lat)),
      lng: mid(geo.map((g) => g.lng)),
      zoom: 13,
    });
  }
  const cityOf = (pms: string) => pack.cities.find((c) => c.pmsId === pms)!;
  const managementOf = new Map<string, string>();
  for (const p of pack.properties) {
    em.create(PropertySchema, {
      id: p.resourceId,
      pmsId: p.pmsId,
      idReference: p.idReference,
      parent: p.parent,
      nearby: p.nearby,
      operationalInfo: p.operationalInfo,
      city: cityOf(p.parent).resourceId,
      sku: p.sku,
      profile: p.profile,
      accessInfo: { ...p.accessInfo, checkInSteps: withoutCodes(p.accessInfo.checkInSteps) },
      houseRules: p.houseRules,
      pointOfContacts: p.pointOfContacts,
      customFieldValues: p.customFieldValues,
    });
    const hv = p.pointOfContacts.find((x) => x.type === "property_manager_external");
    if (hv) {
      const id = `bmg-${hex12(p.resourceId)}`;
      const company = hv.firstName ? null : hv.lastName;
      em.create(BuildingManagementSchema, { id, name: company ?? `${hv.lastName} building management`, contactName: hv.firstName ? `${hv.firstName} ${hv.lastName}` : null, email: hv.email, phone: hv.phone, emergencyLine: null });
      managementOf.set(p.pmsId, id);
    }
  }
  const propertyOf = (pms: string) => pack.properties.find((p) => p.pmsId === pms)!;
  for (const b of pack.buildings) {
    const p = propertyOf(b.parent);
    const c = cityOf(p.parent);
    const extra = o.buildings[b.resourceId];
    em.create(BuildingSchema, {
      id: b.resourceId,
      pmsId: b.pmsId,
      idReference: b.idReference,
      parent: b.parent,
      nearby: b.nearby,
      operationalInfo: b.operationalInfo,
      property: p.resourceId,
      name: extra?.name ?? p.profile.name,
      city: c.city,
      address: p.profile.address.fullAddress,
      country: c.country,
      gasEmergencyLine: null,
      lat: p.profile.address.geoLocation?.lat ?? null,
      lng: p.profile.address.geoLocation?.lng ?? null,
      cityRef: c.resourceId,
      entrance: extra?.entrance ?? null,
      district: extra?.district ?? null,
      management: managementOf.get(p.pmsId) ?? null,
      profile: b.profile,
      accessInfo: { ...b.accessInfo, checkInSteps: withoutCodes(b.accessInfo.checkInSteps) },
      otherDetails: b.otherDetails,
    });
  }

  // People: everyone in the pack, with the shifts our data adds. Owners get their terms; teams their settings.
  for (const x of pack.people) {
    const extra = o.emails[x._id];
    const contacts = extra && !x.contacts.some((c) => c.type === "email") ? [...x.contacts, { type: "email", value: extra }] : x.contacts;
    em.create(PersonSchema, {
      id: x._id,
      type: x.type,
      name: x.name,
      description: x.description,
      parent: x.parent,
      attributes: x.attributes,
      contacts,
      status: x.status,
      email: (SIGNS_IN as readonly string[]).includes(x.type) ? (contacts.find((c) => c.type === "email")?.value ?? null) : null,
      avatarUrl: null,
      shifts: o.shifts[x._id] ?? [],
      shareLocation: !!o.positions[x._id],
    });
  }
  const emailOf = (x: PersonRecord) => x.contacts.find((c) => c.type === "email")?.value ?? "";
  for (const x of pack.people.filter((p) => p.type === "Owner")) {
    const terms = o.owners[x._id];
    em.create(OwnerSchema, {
      id: x._id,
      name: x.name,
      email: emailOf(x),
      language: x.attributes.languages?.[0] ?? "de",
      approvalLimitEur: terms?.approvalLimitEur ?? 300,
      emergencyRule: terms?.emergencyRule ?? null,
      contractEndsOn: terms?.contractEndsOn ?? null,
      whoPays: terms?.whoPays ?? null,
      insurer: terms?.insurer ?? null,
      policyNumber: terms?.policyNumber ?? null,
    });
  }
  for (const [id, t] of Object.entries(o.teams)) {
    em.create(TeamSchema, { id, kind: t.kind, name: t.name, city: t.city, manager: pack.meta.organisationId, about: t.about });
    const members = new Set([...pack.people.filter((p) => p.parent === id).map((p) => p._id), ...t.members]);
    for (const m of members) em.create(TeamMemberSchema, { team: id, person: m, role: m === t.leadId ? "lead" : "member", onDuty: m === t.onDutyId });
  }

  // Apartments: the unit's own layer, its owner by the contact on it or on its property.
  const ownerByEmail = new Map(pack.people.filter((p) => p.type === "Owner").map((p) => [emailOf(p), p._id]));
  const buildingOf = (pms: string) => pack.buildings.find((b) => b.pmsId === pms)!;
  const layersOf = (u: (typeof pack.units)[number]) => {
    const b = buildingOf(u.parent);
    const p = propertyOf(b.parent);
    return { b, p, c: cityOf(p.parent) };
  };
  for (const u of pack.units) {
    const { b, p, c } = layersOf(u);
    const ownerEmail = [...u.pointOfContacts, ...p.pointOfContacts].find((x) => x.type === "owner")?.email ?? "";
    const { wifiDetails, ...profile } = u.profile;
    em.create(UnitSchema, {
      id: u.resourceId,
      pmsId: u.pmsId,
      idReference: u.idReference,
      parent: u.parent,
      nearby: u.nearby,
      operationalInfo: u.operationalInfo,
      sku: u.sku,
      name: u.profile.name,
      building: b.resourceId,
      owner: ownerByEmail.get(ownerEmail)!,
      manager: pack.meta.organisationId,
      city: c.city,
      floor: u.profile.floor,
      category: u.category,
      listingType: u.listingType,
      maxOccupancy: u.maxOccupancy,
      bedrooms: u.bedrooms,
      bathrooms: u.bathrooms,
      balconies: u.balconies,
      avgRating: u.avgRating,
      minNights: u.minNights,
      maxNights: u.maxNights,
      maxChildrenAllowed: u.maxChildrenAllowed,
      maxInfantsAllowed: u.maxInfantsAllowed,
      maxPetsAllowed: u.maxPetsAllowed,
      profile: { ...profile, wifiDetails: wifiDetails ? { ...wifiDetails, password: null } : null },
      accessInfo: { ...u.accessInfo, checkInSteps: withoutCodes(u.accessInfo.checkInSteps) },
      houseRules: u.houseRules,
      pointOfContacts: u.pointOfContacts,
      otherDetails: u.otherDetails,
      equipmentAndAmenities: u.equipmentAndAmenities,
      links: u.links,
      customFieldValues: u.customFieldValues,
      createdAt: at(u.createdAt),
      updatedAt: at(u.updatedAt),
    });
    // The codes leave the layers for `access_code`, encrypted: a keypad's own code, the keybox, the Wi-Fi.
    const steps: CheckInStep[] = [...p.accessInfo.checkInSteps, ...b.accessInfo.checkInSteps, ...u.accessInfo.checkInSteps];
    const keypad = steps.find((s) => s.lock.defaultCode && s.lock.type === "keypad")?.lock.defaultCode;
    if (keypad) await setSecret(em, { unitId: u.resourceId, which: "door", secret: keypad, by: "seed", from: seededAt });
    const keybox = o.unitCodes[u.resourceId]?.keybox;
    if (keybox) await setSecret(em, { unitId: u.resourceId, which: "keybox", secret: keybox, by: "seed", from: seededAt });
    if (wifiDetails?.password) await setSecret(em, { unitId: u.resourceId, which: "wifi", secret: wifiDetails.password, by: "seed", from: seededAt });
  }

  // Locks and every reservation's codes on them.
  for (const { resourceId, ...d } of pack.locks.devices) em.create(SmartLockSchema, { ...d, id: resourceId, lastSeenAt: atOrNull(d.lastSeenAt) });
  for (const a of pack.locks.accessCodes)
    setLockCode(em, { id: a.resourceId, lockId: a.smartLockResourceId, reservationId: a.reservationResourceId, code: a.code, validFrom: at(a.validFrom), validUntil: at(a.validUntil), status: a.status });

  // Reservations, with what each stay costs from its pricing.
  const zoneOfUnit = new Map(pack.units.map((u) => [u.resourceId, ZONE_OF_COUNTRY[layersOf(u).c.country]!]));
  for (const { resourceId, unitResourceId, cancelledAt, reservationCreatedAt, arrivalDate, departureDate, ...r } of pack.reservations) {
    const tz = zoneOfUnit.get(unitResourceId)!;
    const arrival = day(arrivalDate);
    const departure = day(departureDate);
    em.create(ReservationSchema, {
      ...r,
      id: resourceId,
      unit: unitResourceId,
      reservationCreatedAt: at(reservationCreatedAt),
      cancelledAt: atOrNull(cancelledAt),
      arrivalDate: arrival,
      departureDate: departure,
      checkInAt: localInstant(arrival, r.checkInTime, tz),
      checkOutAt: localInstant(departure, r.checkOutTime, tz),
    });
    const status = r.lifecycleState === "cancelled" ? "cancelled" : r.paymentState === "paid" || r.paymentState === "partially_refunded" ? "paid" : "pending";
    const nights = Math.max(1, Math.round((Date.parse(departureDate) - Date.parse(arrivalDate)) / 86_400_000));
    const when = localInstant(arrival, r.checkInTime, tz);
    const charge = (key: string, kind: "stay" | "extra", title: string, eur: number) =>
      eur > 0 && em.create(ReservationChargeSchema, { id: `chg-${hex12(`${resourceId}:${key}`)}`, reservation: resourceId, kind, title, amountCents: Math.round(eur * 100), status, documentId: null, at: when });
    charge("stay", "stay", `${nights} ${nights === 1 ? "night" : "nights"}`, r.pricing.accommodation);
    charge("cleaning", "extra", "Cleaning fee", r.pricing.cleaningFee);
    for (const [i, x] of r.pricing.extras.entries()) charge(`extra${i}`, "extra", x.name, x.amount);
  }

  // The conversations' history, codes masked: messages are read by Fixie, the copilot and learning.
  const known = [
    ...pack.locks.accessCodes.map((a) => a.code),
    ...pack.units.flatMap((u) => [u.profile.wifiDetails?.password ?? ""]),
    ...[...pack.units, ...pack.buildings, ...pack.properties].flatMap((l) => l.accessInfo.checkInSteps.flatMap((s) => (s.lock.defaultCode ? [s.lock.defaultCode] : []))),
    ...Object.values(o.unitCodes).flatMap((c) => (c.keybox ? [c.keybox] : [])),
  ];
  const colleagues = new Map(pack.people.filter((p) => p.type === "Employee").map((p) => [p.name, p._id]));
  const toolId = pack.people.find((p) => p.type === "Tool")?._id ?? SYSTEM_PERSON;
  for (const c of pack.conversations) {
    const messages = [...c.messages].sort((a, b) => a.date.localeCompare(b.date));
    const conv = em.create(ConversationSchema, {
      id: c.id,
      reservation: c.reservationResourceId,
      channel: "app_chat",
      mode: "agent",
      language: null,
      externalId: c.externalId,
      externalReservationId: c.externalReservationId === null ? null : String(c.externalReservationId),
      source: c.source,
      channelType: c.type,
      createdAt: at(messages[0]?.date ?? c.messageReceivedOn ?? pack.meta.snapshotAt),
    });
    em.create(ConversationMemberSchema, { id: `cmb-${hex12(`${c.id}:guest`)}`, conversation: conv.id, kind: "guest", staff: null, agentId: null, role: null, answering: false, joinedAt: conv.createdAt, leftAt: null });
    for (const m of messages) {
      const colleague = m.sentBy && !m.isAutomation ? colleagues.get(m.sentBy) : undefined;
      const role = m.isIncoming ? "guest" : m.isAutomation ? "agent" : "staff";
      const author = m.isIncoming
        ? null
        : m.sentBy === AUTO_REPLY
          ? { id: toolId, name: AUTO_REPLY }
          : m.sentBy === AUTOMATIC_MESSAGE || m.isAutomation
            ? { id: SYSTEM_PERSON, name: m.sentBy ?? AUTOMATIC_MESSAGE }
            : { id: colleague ?? SYSTEM_PERSON, name: m.sentBy ?? "Arbio" };
      em.create(MessageSchema, {
        id: m.id,
        conversation: conv.id,
        role,
        text: maskSecrets(m.body, known),
        audience: "everyone",
        author,
        sentBy: m.sentBy,
        isAutomation: m.isAutomation,
        externalId: m.externalId,
        communicationType: m.communicationType,
        isIncoming: m.isIncoming,
        sentViaChannelManager: m.sentViaChannelManager,
        attachmentNotes: m.attachments.length ? m.attachments : null,
        createdAt: at(m.date),
      });
    }
  }

  // Knowledge: each entry with its latest revision (the pack's only one).
  for (const k of pack.knowledge) {
    em.create(KnowledgeEntrySchema, { id: k.resourceId, status: k.status, aiEligible: k.aiEligible, links: k.links, placeIds: k.links.map((l) => l.resourceId), latestRevision: k.latestRevision.revision });
    const r = k.latestRevision;
    em.create(KnowledgeRevisionSchema, {
      id: `knr-${hex12(`${k.resourceId}:${r.revision}`)}`,
      entry: k.resourceId,
      revision: r.revision,
      title: r.title,
      summary: r.summary,
      tags: r.tags,
      bodyMarkdown: maskSecrets(r.bodyMarkdown, known),
      createdAt: at(r.createdAt),
      createdBy: pack.people.some((p) => p._id === r.createdBy) ? r.createdBy : null,
    });
  }

  // The shared mailbox.
  for (const e of pack.emails)
    em.create(EmailSchema, { id: e.id, receivedAt: at(e.receivedAt), fromName: e.from.name, fromEmail: e.from.email, to: e.to, cc: e.cc, subject: e.subject, body: e.body, attachments: e.attachments, read: e.read, mailbox: e.mailbox });

  // The cleaning and repair plan: each entry a job of the team that does that kind of work in the city.
  await em.flush();
  const byName = new Map(pack.people.map((p) => [p.name, p._id]));
  for (const j of pack.jobs) {
    const u = pack.units.find((x) => x.resourceId === j.unitResourceId)!;
    const { c } = layersOf(u);
    const tz = ZONE_OF_COUNTRY[c.country]!;
    const [{ n }] = await em.getConnection().execute<{ n: string }[]>("select nextval('ticket_key_seq') as n");
    const scheduledDate = j.scheduledDate ? day(j.scheduledDate) : null;
    const due = scheduledDate ? localInstant(scheduledDate, j.scheduledTime ?? "12:00", tz) : null;
    const done = j.status === "finished";
    em.create(TicketSchema, {
      id: `job-${hex12(String(j.jobId))}`,
      key: `SF-${n}`,
      case: null,
      title: j.name,
      description: j.notes ?? j.name,
      team: j.department === "housekeeping" ? "cleaning" : "property_management",
      assignee: j.assignees.map((a) => byName.get(a)).find(Boolean) ?? null,
      scope: j.reservationResourceId ? { kind: "reservation", reservationId: j.reservationResourceId, unitId: j.unitResourceId } : { kind: "unit", unitId: j.unitResourceId },
      status: done ? "done" : "todo",
      priority: j.department === "housekeeping" ? "p3" : "p2",
      dueAt: due,
      slaBreachedAt: null,
      eta: null,
      etaMissedFor: null,
      playbookStep: null,
      guestFacing: false,
      costEstimateEur: null,
      ownerDecision: null,
      handoverKind: null,
      jobId: j.jobId,
      department: j.department,
      scheduledDate,
      scheduledTime: j.scheduledTime,
      finishedAt: atOrNull(j.finishedAt),
      notes: j.notes,
      assignees: j.assignees,
      reservation: j.reservationResourceId,
      createdBy: { type: "system" },
      createdAt: due && due < now ? due : new Date(now.getTime() - 86_400_000),
      updatedAt: atOrNull(j.finishedAt) ?? new Date(now.getTime() - 86_400_000),
    });
  }

  // Floor plans: the rooms' outlines and areas are worked out from the walls, as on every save.
  const planAt = new Date(now.getTime() - 14 * 86_400_000);
  for (const f of floors) {
    em.create(FloorPlanSchema, { id: f.id, unit: f.unitId, building: f.buildingId, name: f.name, order: f.order, shapes: { ...f.shapes, rooms: findRooms(f.shapes).rooms }, underlay: null, updatedBy: f.by, updatedAt: planAt });
    for (const { visibility, ...m } of f.markers)
      em.create(PlanMarkerSchema, { ...m, floor: f.id, photoId: null, visibility: markerVisibility(m.kind, visibility), createdAt: planAt, updatedAt: planAt });
  }
  await em.flush();
  // The apartments' files: after the codes, so they are taken out of the chunks.
  await seedApartmentFiles(em, now);
  return { cities: pack.cities.length, properties: pack.properties.length, buildings: pack.buildings.length, units: pack.units.length, reservations: pack.reservations.length, people: pack.people.length, jobs: pack.jobs.length };
}

/** What is wrong with the pack for us: a country without emergency numbers, an apartment without an owner, a team our data does not know. */
export function packProblems(pack: Pack): string[] {
  const out: string[] = [];
  for (const c of pack.cities) if (!ZONE_OF_COUNTRY[c.country]) out.push(`city ${c.resourceId}: no time zone for ${c.country}`);
  out.push(...buildingCountryProblems(pack.buildings.map((b) => ({ id: b.resourceId, country: pack.cities.find((c) => c.pmsId === b.parent.split(".")[0])?.country ?? null }))));
  const owners = new Set(pack.people.filter((p) => p.type === "Owner").flatMap((p) => p.contacts.filter((c) => c.type === "email").map((c) => c.value)));
  for (const u of pack.units) {
    const b = pack.buildings.find((x) => x.pmsId === u.parent);
    const p = b && pack.properties.find((x) => x.pmsId === b.parent);
    if (!b || !p) {
      out.push(`unit ${u.resourceId} has no building or property`);
      continue;
    }
    const email = [...u.pointOfContacts, ...p.pointOfContacts].find((x) => x.type === "owner")?.email;
    if (!email || !owners.has(email)) out.push(`unit ${u.resourceId} has no owner among the people`);
  }
  for (const t of pack.people.filter((p) => p.type === "Team")) if (!pack.overlay.teams[t._id]) out.push(`team ${t._id} (${t.name}) has no kind in data/stayfix/overlay.json`);
  // Everyone who signs in (and the owners, in their portal) has an email of their own.
  const emails = new Map<string, string>();
  for (const x of pack.people.filter((p) => (SIGNS_IN as readonly string[]).includes(p.type))) {
    const email = x.contacts.find((c) => c.type === "email")?.value ?? pack.overlay.emails[x._id];
    if (!email) out.push(`${x.type} ${x._id} (${x.name}) has no email`);
    else if (emails.has(email)) out.push(`${x.name} and ${emails.get(email)} share the email ${email}`);
    else emails.set(email, x.name);
  }
  return out;
}

/** Every code an apartment has in the pack: its guests' lock codes, a keypad's code, the keybox, the Wi-Fi password. */
export function unitCodesOf(pack: Pack): { id: string; buildingId: string; codes: string[] }[] {
  return pack.units.map((u) => {
    const b = pack.buildings.find((x) => x.pmsId === u.parent)!;
    const p = pack.properties.find((x) => x.pmsId === b?.parent);
    const stays = new Set(pack.reservations.filter((r) => r.unitResourceId === u.resourceId).map((r) => r.resourceId));
    const steps = [...(p?.accessInfo.checkInSteps ?? []), ...(b?.accessInfo.checkInSteps ?? []), ...u.accessInfo.checkInSteps];
    return {
      id: u.resourceId,
      buildingId: b?.resourceId ?? "",
      codes: [
        ...pack.locks.accessCodes.filter((a) => stays.has(a.reservationResourceId)).map((a) => a.code),
        ...steps.flatMap((s) => (s.lock.defaultCode ? [s.lock.defaultCode] : [])),
        ...(pack.overlay.unitCodes[u.resourceId]?.keybox ? [pack.overlay.unitCodes[u.resourceId]!.keybox!] : []),
        ...(u.profile.wifiDetails?.password ? [u.profile.wifiDetails.password] : []),
      ],
    };
  });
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

/**
 * What is wrong with the seed's floor plans, checked like a real write: a team-only kind marked
 * everyone, or a text on the plan with a code (4–8 digits, or one of its apartments' codes).
 */
export function floorPlanProblems(
  floors: readonly { id: string; unitId: string | null; buildingId: string | null; shapes: { rooms: { name: string }[]; furniture: { name: string }[]; openings: { name?: string }[] }; markers: { id: string; kind: string; name: string; note: string; aliases: string[]; visibility?: string }[] }[],
  units: readonly { id: string; buildingId: string; codes: string[] }[],
): string[] {
  const out: string[] = [];
  for (const f of floors) {
    const codes = units.filter((u) => u.id === f.unitId || u.buildingId === f.buildingId).flatMap((u) => u.codes);
    const texts = [...f.shapes.rooms.map((r) => r.name), ...f.shapes.furniture.map((x) => x.name), ...f.shapes.openings.flatMap((o) => (o.name ? [o.name] : []))];
    for (const t of texts) if (!codeFree(t, codes)) out.push(`floor ${f.id}: "${t}" carries a code`);
    for (const m of f.markers) {
      if ((m.kind === "spare_key" || m.kind === "keybox") && m.visibility === "everyone") out.push(`marker ${m.id}: a ${m.kind} is team only`);
      for (const t of [m.name, m.note, ...m.aliases]) if (!codeFree(t, codes)) out.push(`marker ${m.id}: "${t}" carries a code`);
    }
  }
  return out;
}
