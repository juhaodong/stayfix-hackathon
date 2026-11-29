import { unitWhere, appliancesOfUnit, resolvedOf, accessStepsOf, houseRuleLines } from "../../domain/places.js";
import { firstName } from "../../domain/names.js";
import { EntityManager } from "@mikro-orm/postgresql";
import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type * as C from "@stayfix/contracts";
import { NOBODY_YET, OPEN_TICKET_STATUSES } from "@stayfix/contracts";
import { currentSecret, lastSecretChangeOf, secretKindsOf } from "../../domain/access-codes.js";
import { HANDOVER_STEP } from "../../domain/case-workflow.service.js";
import { loadTeams, shiftAt, type TeamView } from "../../domain/people.js";
import { jobTeamOf, teamFor } from "../../domain/routing.js";
import { staysNow, stayOf } from "../../domain/stays.js";
import { onDutyOf, WORKING } from "../../domain/staff-location.service.js";
import { scopeUnitIds } from "../../domain/tickets.service.js";
import { timeZoneOf } from "../../domain/time.js";
import {
  AccessLogSchema,
  CaseSchema,
  CitySchema,
  DecisionSchema,
  ReservationSchema,
  SmartLockSchema,
  PersonSchema,
  TicketSchema,
  UnitBlockSchema,
  UnitSchema,
  type Reservation,
  type Person,
  type Ticket,
  type Unit,
  type UnitBlock,
} from "../../entities/index.js";
import { cardOf } from "../case-view/card.js";
import { waitingFor } from "../case-view/sentences.js";
import { loadFactsOf, loadViewer } from "../facts/load.js";
import type { CaseFacts, Viewer } from "../facts/types.js";
import * as S from "./sentences.js";

/**
 * The apartments' read model: the list by city (`ApartmentRow`), the city
 * picker (`CityOption`), one apartment's page (`ApartmentView`) and its tabs (calendar, teams, details,
 * access). Loads the facts once and says every sentence from `sentences.ts`. Queries only; the codes are
 * never read here (a Show goes through `ApartmentCommands`, logged).
 */

const UNIT_POPULATE = ["building", "building.cityRef", "owner", "manager"] as const;
type LoadedUnit = Unit;
const DAY = 86_400_000;
const PER_KIND: C.TeamKind[] = ["property_management", "cleaning", "guest_communication"];
const ABOUT: Record<string, string> = {
  property_management: "Repairs, keys, visits and checks before arrival",
  cleaning: "Cleaning between stays",
  guest_communication: "Answers the guest when Fixie hands over",
};

/** An apartment's work: repairs, visits and checks (not the chat's "asked for a person" or guest communication). */
const isApartmentWork = (t: Pick<Ticket, "team" | "playbookStep">) => t.team !== "guest_communication" && t.playbookStep !== HANDOVER_STEP;
const isOpen = (t: Pick<Ticket, "status">) => OPEN_TICKET_STATUSES.includes(t.status);
const firstAndInitial = (name: string) => {
  const [f, ...rest] = name.split(" ");
  return rest.length ? `${f} ${rest.at(-1)![0]}.` : f!;
};
/** "No hot water at BER-KRZ-101" → "no hot water at BER-KRZ-101": only the first letter (a code keeps its case). */
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const postcodeOf = (address: string) => address.match(/\b\d{4,5}\b/)?.[0] ?? "";

@Injectable()
export class ApartmentViewService {
  constructor(
    private readonly em: EntityManager,
  ) {}

  /** What "on duty" reads (F1a's one rule, `onDutyOf`): the teams, who has a job in hand, and the people's hours. */
  private async duty(em: EntityManager, teams: TeamView[], now: Date): Promise<Duty> {
    const [working, staff] = await Promise.all([em.find(TicketSchema, { status: { $in: WORKING } }, { fields: ["assignee"] }), em.find(PersonSchema, {}, { fields: ["id", "shifts"] })]);
    return { teams, working, staff, now };
  }

  private async viewer(em: EntityManager, staffId: string | null, teams: TeamView[]): Promise<Viewer> {
    const name = staffId ? ((await em.findOne(PersonSchema, staffId, { fields: ["name"] }))?.name ?? null) : null;
    return loadViewer(em, { staffId, name }, {}, teams);
  }

  private async unit(em: EntityManager, code: string, manager?: string): Promise<LoadedUnit> {
    const u = await em.findOne(UnitSchema, unitWhere(code), { populate: [...UNIT_POPULATE] });
    if (!u || (manager && u.manager.id !== manager)) throw new NotFoundException(`No apartment ${code}`);
    return u;
  }

  /** The open tickets (and, with `since`, those done since) that touch these apartments. */
  private async workOf(em: EntityManager, unitIds: string[], since?: Date): Promise<Ticket[]> {
    const rows = await em.find(TicketSchema, since ? { $or: [{ status: { $in: [...OPEN_TICKET_STATUSES] } }, { updatedAt: { $gte: since } }] } : { status: { $in: [...OPEN_TICKET_STATUSES] } }, {
      populate: ["case"],
      orderBy: { createdAt: "asc" },
    });
    const ids = new Set(unitIds);
    return rows.filter((t) => scopeUnitIds(t.scope).some((u) => ids.has(u)));
  }

  /** The open case a row and the page name: the apartment's own, else its building's. */
  private async openCases(em: EntityManager, units: LoadedUnit[]) {
    const cases = await em.find(CaseSchema, { unit: { $in: units.map((u) => u.id) }, status: { $nin: ["resolved", "closed"] } }, { orderBy: { createdAt: "desc" }, populate: ["unit", "unit.building"] });
    return cases;
  }

  private cardWord(f: CaseFacts, viewer: Viewer, now: Date): { status: C.StatusMark; line: string; waitingFor: string | null } {
    const c = cardOf(f, viewer, now);
    const tone: C.StatusMark["tone"] = c.card.needsYou ? "attention" : c.main?.status === "blocked" ? "hold" : "open";
    // Who it waits for, as the case's row says it: "Waiting for Tom", "Nobody yet".
    const w = c.card.waitingFor;
    const word = w ? (w.nobody ? NOBODY_YET : waitingFor(firstName(w.name))) : c.main?.assignee ? waitingFor(firstName(c.main.assignee)) : c.main && isOpen(c.main) ? NOBODY_YET : "In progress";
    return { status: { word, tone }, line: c.card.line, waitingFor: word };
  }

  // ---- The list ----

  /** The city picker: every city with apartments the viewer may see, by name; the viewer's own city is `mine`. */
  async cities(query: { manager?: string }, staffId: string | null): Promise<C.CityOption[]> {
    const em = this.em.fork();
    const [cities, units, teams] = await Promise.all([
      em.find(CitySchema, {}, { orderBy: { name: "asc" } }),
      em.find(UnitSchema, query.manager ? { manager: query.manager } : {}, { populate: ["building", "manager"] }),
      loadTeams(em),
    ]);
    const own = teams.filter((t) => staffId && t.people.some((p) => p.id === staffId) && t.city).map((t) => t.city!);
    const counted = cities
      .map((c) => {
        const here = units.filter((u) => (u.building.cityRef ? u.building.cityRef.id === c.id : u.building.city === c.name));
        const managers = [...new Map(here.map((u) => [u.manager.id, { id: u.manager.id, name: u.manager.name }])).values()];
        return { city: c.name, apartments: here.length, managers, mine: false };
      })
      .filter((c) => c.apartments > 0);
    // Your city: the first of your teams' cities with apartments you see; else the one with the most.
    const mine = own.find((x) => counted.some((c) => c.city === x)) ?? [...counted].sort((a, b) => b.apartments - a.apartments)[0]?.city;
    return counted.map((c) => ({ ...c, mine: c.city === mine }));
  }

  /** One city's apartments as rows, sorted by address. */
  async rows(query: { city: string; manager?: string }, staffId: string | null, now = new Date()): Promise<C.ApartmentRow[]> {
    const em = this.em.fork();
    const units = await em.find(UnitSchema, { building: { city: query.city }, ...(query.manager ? { manager: query.manager } : {}) }, { populate: [...UNIT_POPULATE] });
    if (!units.length) return [];
    const tz = timeZoneOf(query.city);
    const ids = units.map((u) => u.id);
    const today = S.localDay(now, tz);
    const lastNight = S.addDay(today, 6);
    const [stays, blocks, work, teams, cases] = await Promise.all([
      em.find(ReservationSchema, { unit: { $in: ids }, lifecycleState: { $nin: ["cancelled"] }, checkOutAt: { $gt: now }, checkInAt: { $lt: new Date(now.getTime() + 8 * DAY) } }),
      em.find(UnitBlockSchema, { unit: { $in: ids }, removedAt: null, toDay: { $gte: today }, fromDay: { $lte: lastNight } }),
      this.workOf(em, ids),
      loadTeams(em),
      this.openCases(em, units),
    ]);
    const viewer = await this.viewer(em, staffId, teams);
    const duty = await this.duty(em, teams, now);
    const facts = new Map((await loadFactsOf(em, cases.map((c) => c.id), now)).map((f) => [f.id, f]));
    const ofBuilding = (u: LoadedUnit, c: (typeof cases)[number]) => c.unit.building.id === u.building.id && (c.wholeBuilding || work.some((t) => t.case?.id === c.id && t.scope.kind === "building"));
    const buildingCase = (u: LoadedUnit) => cases.find((c) => ofBuilding(u, c));
    return units
      .map((u) => {
        const own = cases.find((c) => c.unit.id === u.id);
        const c = own ?? buildingCase(u);
        const f = c ? facts.get(c.id) : undefined;
        const word = f ? this.cardWord(f, viewer, now) : null;
        const tonight = stays.find((r) => r.unit.id === u.id && staysNow(r, now));
        const mine = work.filter((t) => isApartmentWork(t) && scopeUnitIds(t.scope).includes(u.id));
        const planned = plannedIn(mine, appliancesOfUnit(u), now, 7, tz);
        const onDuty = onDutyPeople(duty, u);
        return {
          id: u.id,
          code: u.idReference,
          bedrooms: u.bedrooms,
          sleeps: u.maxOccupancy,
          address: { street: streetOf(u), postcode: postcodeOf(u.building.address), district: u.building.district ?? null, floor: u.floor ?? 0 },
          city: u.building.city,
          building: { id: u.building.id, name: u.building.name, lat: u.building.lat ?? null, lng: u.building.lng ?? null },
          owner: { id: u.owner.id, name: u.owner.name, approvalLimitEur: u.owner.approvalLimitEur },
          managedBy: { id: u.manager.id, name: u.manager.name, kind: u.manager.kind, onDuty },
          nights: nightsOf(u, stays, blocks, today),
          maintenance: { count: planned.length, titles: planned },
          openCases: cases.filter((x) => x.unit.id === u.id || ofBuilding(u, x)).map((x) => ({ key: x.key, title: facts.get(x.id)?.title ?? x.summary })),
          openCase:
            c && word
              ? { caseId: c.id, key: c.key, title: f?.title ?? c.summary, wholeBuilding: !own, waitingFor: word.waitingFor, status: word.status }
              : null,
          staying: tonight ? { guest: firstAndInitial(tonight.guest.fullName), until: tonight.checkOutAt.toISOString() } : null,
        } satisfies C.ApartmentRow;
      })
      .sort((a, b) => a.address.street.localeCompare(b.address.street) || a.code.localeCompare(b.code));
  }

  // ---- One apartment ----

  async view(code: string, query: { manager?: string }, staffId: string | null, now = new Date()): Promise<C.ApartmentView> {
    const em = this.em.fork();
    const u = await this.unit(em, code, query.manager);
    const tz = timeZoneOf(u.building.city);
    const [stays, work, teams, cases, blocks] = await Promise.all([
      em.find(ReservationSchema, { unit: u.id, lifecycleState: { $nin: ["cancelled"] } }, { orderBy: { checkInAt: "asc" } }),
      this.workOf(em, [u.id]),
      loadTeams(em),
      this.openCases(em, [u]),
      em.find(UnitBlockSchema, { unit: u.id, removedAt: null }),
    ]);
    const viewer = await this.viewer(em, staffId, teams);
    const facts = new Map((await loadFactsOf(em, cases.map((c) => c.id), now)).map((f) => [f.id, f]));
    const tonight = stays.find((r) => staysNow(r, now)) ?? null;
    const next = stays.find((r) => r.checkInAt > now && r.id !== tonight?.id) ?? null;
    const today = S.localDay(now, tz);
    const blockedToday = blocks.some((b) => b.fromDay <= today && b.toDay >= today);
    const mine = work.filter(isApartmentWork);
    const own = cases.filter((c) => c.unit.id === u.id);
    const caseItems: C.NowItem[] = own.flatMap((c) => {
      const f = facts.get(c.id);
      if (!f) return [];
      const w = this.cardWord(f, viewer, now);
      return [{ kind: "case" as const, title: `${u.idReference} · ${c.key}`, line: `${f.title} · ${w.line}`, status: w.status, opens: { caseId: c.id } }];
    });
    const jobItems: C.NowItem[] = mine.map((t) => ({ kind: "job" as const, title: `${t.key} ${t.title}`, line: jobLine(t, teams, u, now, tz), status: jobMark(t, now), opens: { jobKey: t.key } }));
    const place = resolvedOf(u);
    const router = appliancesOfUnit(u).find((a) => a.kind === "router")?.model;
    const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
    return {
      code: u.idReference,
      name: u.name,
      lead: `${u.name} · ${u.building.address}${u.floor != null ? `, floor ${u.floor}` : ""} · ${n(u.bedrooms, "bedroom", "bedrooms")}, sleeps ${u.maxOccupancy} · Managed by ${u.manager.name}`,
      place: { city: u.building.city, buildingId: u.building.id, lat: u.building.lat ?? null, lng: u.building.lng ?? null },
      owner: { id: u.owner.id, name: u.owner.name, approvalLimitEur: u.owner.approvalLimitEur },
      status: tonight ? { word: "Guest here now", tone: "open" } : blockedToday ? { word: "Out of use", tone: "hold" } : { word: "Free tonight", tone: "done" },
      facts: {
        owner: `${u.owner.name} · OK needed above ${S.euro(u.owner.approvalLimitEur * 100)}`,
        gettingIn: gettingInShort(u),
        wifi: [place.wifi?.ssid, router].filter(Boolean).join(" · "),
        onDuty: onDutyPeople(await this.duty(em, teams, now), u),
      },
      now: {
        at: S.at(now, tz),
        staying: tonight ? { person: { id: tonight.id, name: tonight.guest.fullName }, guests: tonight.guest.composition.numberOfGuests, line: S.stayingLine(stayOf(tonight), tz), reservationCode: tonight.externalId } : null,
        openLabel: `Open here · ${n(caseItems.length, "case", "cases")}, ${n(jobItems.length, "job", "jobs")}`,
        open: [...caseItems, ...jobItems],
        next: next ? { person: { id: next.id, name: next.guest.fullName }, guests: next.guest.composition.numberOfGuests, line: S.nextLine(stayOf(next), tz), reservationCode: next.externalId } : null,
        freeLine: S.freeLine(tonight ? { first: firstName(tonight.guest.fullName), checkOut: tonight.checkOutAt } : null, next?.checkInAt ?? null, now, tz),
      },
    };
  }

  /** Five weeks by night from the Monday a week ago, and this week by the hour. */
  async calendar(code: string, query: { manager?: string }, now = new Date()): Promise<C.ApartmentCalendar> {
    const em = this.em.fork();
    const u = await this.unit(em, code, query.manager);
    const tz = timeZoneOf(u.building.city);
    const today = S.localDay(now, tz);
    const dow = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7;
    const weekOf = S.addDay(today, -dow);
    const from = S.addDay(weekOf, -7);
    const to = S.addDay(from, 35);
    const fromAt = new Date(`${from}T00:00:00Z`);
    const toAt = new Date(`${to}T00:00:00Z`);
    const [stays, blocks, work, teams, cases] = await Promise.all([
      em.find(ReservationSchema, { unit: u.id, lifecycleState: { $nin: ["cancelled"] }, checkOutAt: { $gt: fromAt }, checkInAt: { $lt: toAt } }, { orderBy: { checkInAt: "asc" } }),
      em.find(UnitBlockSchema, { unit: u.id, removedAt: null, toDay: { $gte: from }, fromDay: { $lt: to } }),
      this.workOf(em, [u.id], fromAt),
      loadTeams(em),
      em.find(CaseSchema, { unit: u.id }, { fields: ["id", "key", "summary", "reservation", "status"] }),
    ]);
    const items: C.CalendarItem[] = [];
    for (const t of work.filter(isApartmentWork)) {
      const done = t.status === "done";
      const when = t.eta ?? t.dueAt ?? (done ? t.updatedAt : null);
      if (!when || S.localDay(when, tz) < from || S.localDay(when, tz) >= to) continue;
      const visit = !!t.eta && !done;
      const kind: C.CalendarItem["kind"] = visit ? "visit" : /check/i.test(t.playbookStep ?? t.title) ? "check" : "job";
      const team = jobTeamOf(teams, t, u.building.city, u.manager.id);
      const who = t.assignee ? { id: t.assignee.id, name: t.assignee.name } : null;
      const c = cases.find((x) => x.id === t.case?.id);
      const start = S.clock(when, tz);
      const endAt = new Date(when.getTime() + (visit ? 60 : -60) * 60_000);
      const slot = visit ? { start, end: S.clock(endAt, tz) } : { start: S.clock(endAt, tz), end: start };
      items.push({
        id: t.id,
        kind,
        day: S.localDay(when, tz),
        time: start,
        slot: slot.start < slot.end ? slot : null,
        label: visit ? `Visit · ${who ? firstName(who.name) : "nobody yet"}, ${lowerFirst(t.title)}` : done ? t.title : `${t.title}${t.dueAt ? " due" : ""}`,
        weekLabel: visit ? `Visit · ${lowerFirst(t.title)}` : t.title,
        weekLine: [who?.name ?? `${team?.name ?? "Nobody"}, nobody yet`, done ? "done" : t.dueAt ? `due ${S.clock(t.dueAt, tz)}` : null, t.key].filter(Boolean).join(" · "),
        done,
        needsYou: !done && t.status === "todo" && !t.assignee,
        detail: {
          title: visit ? `Visit · ${lowerFirst(t.title)}` : t.title,
          status: jobMark(t, now),
          when: visit ? `${S.weekdayDayMonth(when, tz)}, ${start}–${S.clock(endAt, tz)}` : `${S.weekdayDayMonth(when, tz)}, ${t.dueAt ? `due ${start}` : start}`,
          who: who ? { person: who, team: team?.name ?? "" } : null,
          case: c ? `${c.key} · ${c.summary}` : null,
          entry: null,
          actions: [{ label: `Open ${t.key} on the Board`, opens: { jobKey: t.key } }, ...(c ? [{ label: "Open the group", opens: { caseId: c.id } }] : [])],
        },
      });
    }
    // Planned service from the appliances (no table: last service plus its interval).
    for (const a of appliancesOfUnit(u)) {
      const next = nextService(a);
      if (!next) continue;
      const day = S.localDay(next, tz);
      if (day < from || day >= to) continue;
      items.push({ id: `svc_${a.kind}`, kind: "maintenance", day, time: "09:00", slot: { start: "09:00", end: "11:00" }, label: `${S.APPLIANCE_WORD[a.kind] ?? a.kind} service`, weekLabel: `${S.APPLIANCE_WORD[a.kind] ?? a.kind} service`, weekLine: a.servicedBy ?? null, done: false, needsYou: false, detail: null });
    }
    const nightOf = (d: Date) => S.localDay(d, tz);
    return {
      from,
      weeks: 5,
      weekOf,
      today,
      nowTime: S.clock(now, tz),
      stays: stays.map((r) => ({
        reservationCode: r.externalId,
        name: r.guest.fullName,
        label: `${r.guest.fullName} · ${r.guest.composition.numberOfGuests} ${r.guest.composition.numberOfGuests === 1 ? "guest" : "guests"}`,
        checkIn: nightOf(r.checkInAt),
        checkOut: nightOf(r.checkOutAt),
        inTime: S.clock(r.checkInAt, tz),
        outTime: S.clock(r.checkOutAt, tz),
        when: S.stayWhen(r.checkInAt, r.checkOutAt, tz),
        state: staysNow(r, now) ? "here" : r.checkOutAt <= now ? "left" : "coming",
        caseId: cases.find((c) => c.reservation?.id === r.id && c.status !== "resolved" && c.status !== "closed")?.id ?? null,
      })),
      blocks: blocks.map((b) => ({ id: b.id, from: b.fromDay, to: b.toDay, reason: b.reason })),
      items: items.sort((a, b) => a.day.localeCompare(b.day) || (a.time ?? "").localeCompare(b.time ?? "")),
    };
  }

  /** The teams that look after it, by its manager: who leads, who is on duty, what is open here for each. */
  async teams(code: string, query: { manager?: string }, now = new Date()): Promise<C.ApartmentTeamsView> {
    const em = this.em.fork();
    const u = await this.unit(em, code, query.manager);
    const [teams, work] = await Promise.all([loadTeams(em), this.workOf(em, [u.id])]);
    const tz = timeZoneOf(u.building.city);
    const picked = [...PER_KIND.map((k) => teamFor(teams, k, u.building.city, u.manager.id)), teamFor(teams, "property_management", u.building.city, u.manager.id, "building")].filter(
      (t, i, all): t is TeamView => !!t && all.findIndex((x) => x?.id === t.id) === i,
    );
    const duty = await this.duty(em, teams, now);
    return {
      managedBy: `Managed by ${u.manager.name}, ${u.building.city}`,
      teams: picked.map((t) => {
        const onDuty = onDutyIn(t, duty);
        const hours = onDuty ? duty.staff.find((s) => s.id === onDuty.id)?.shifts : null;
        const onAJob = !!onDuty && duty.working.some((j) => j.assignee?.id === onDuty.id);
        const lead = t.leadId ? t.people.find((p) => p.id === t.leadId) : undefined;
        const open = work.filter((j) => isOpen(j) && jobTeamOf(teams, j, u.building.city, u.manager.id)?.id === t.id && j.playbookStep !== HANDOVER_STEP);
        const untaken = open.filter((j) => j.status === "todo" && !j.assignee).length;
        const visitsToday = open.filter((j) => j.eta && S.localDay(j.eta, tz) === S.localDay(now, tz)).length;
        return {
          id: t.id,
          name: t.name,
          about: t.about ?? ABOUT[t.kind] ?? "",
          lead: lead ? { id: lead.id, name: lead.name } : null,
          onDuty: onDuty ? { person: { id: onDuty.id, name: onDuty.name }, until: withinHoursTo(hours, now) ?? (onAJob ? "on a job" : "on duty") } : null,
          people: t.people.map((p) => ({ id: p.id, name: p.name })),
          open: untaken
            ? { word: `${untaken} to pick up`, tone: "attention" as const }
            : visitsToday
              ? { word: `${visitsToday} ${visitsToday === 1 ? "visit" : "visits"} today`, tone: "open" as const }
              : open.length
                ? { word: `${open.length} open`, tone: "open" as const }
                : null,
        };
      }),
    };
  }

  /** Where it is, good to know, the owner and their decisions here, the appliances. */
  async details(code: string, query: { manager?: string }, now = new Date()): Promise<C.ApartmentDetailsView> {
    const em = this.em.fork();
    const u = await this.unit(em, code, query.manager);
    const tz = timeZoneOf(u.building.city);
    const place = resolvedOf(u);
    const neighbours = await em.find(UnitSchema, { building: u.building.id }, { populate: ["owner"], orderBy: { idReference: "asc" } });
    const tickets = await em.find(TicketSchema, {}, { fields: ["id", "title", "scope"] });
    const here = tickets.filter((t) => scopeUnitIds(t.scope).includes(u.id));
    const decisions = here.length ? await em.find(DecisionSchema, { kind: "owner_cost", status: "decided", ticketId: { $in: here.map((t) => t.id) } }, { orderBy: { decidedAt: "desc" }, limit: 5 }) : [];
    const others = neighbours.filter((x) => x.id !== u.id);
    const sameOwner = neighbours.every((x) => x.owner.id === u.owner.id);
    return {
      location: {
        address: [u.building.address, u.building.district].filter(Boolean).join(" · "),
        entrance: u.building.entrance ?? null,
        sameBuilding: others.map((x) => x.idReference),
        sameBuildingLine: others.length && sameOwner ? `· all ${u.owner.name}` : null,
      },
      goodToKnow: [
        { label: "Size", value: `${u.bedrooms} ${u.bedrooms === 1 ? "bedroom" : "bedrooms"}, sleeps ${u.maxOccupancy}` },
        ...(u.floor != null ? [{ label: "Floor", value: u.floor === 0 ? "Ground floor" : `${S.ordinal(u.floor)} floor` }] : []),
        ...(place.profile.locationInBuilding ? [{ label: "Where in the building", value: place.profile.locationInBuilding }] : []),
        { label: "Check-in · out", value: `From 15:00 · by ${place.houseRules.checkOutTime ?? "11:00"}` },
        ...(houseRuleLines(place).length ? [{ label: "House rules", value: houseRuleLines(place).join(" · ") }] : []),
        ...(place.parking?.instructions ? [{ label: "Parking", value: place.parking.instructions }] : []),
        ...place.notes.map((n) => ({ label: `Notes (${n.layer})`, value: n.notes })),
      ],
      owner: {
        name: u.owner.name,
        line: `Owns ${neighbours.filter((x) => x.owner.id === u.owner.id).length === 1 ? "this apartment" : `${neighbours.filter((x) => x.owner.id === u.owner.id).length} apartments at ${u.building.name}`} · ${S.languageWord(u.owner.language)}`,
        approvalLimit: `${S.euro(u.owner.approvalLimitEur * 100)}. Repairs above it wait for their OK in the owner portal.`,
        emergencies: u.owner.emergencyRule ?? null,
        contact: u.owner.email,
        contractEnds: u.owner.contractEndsOn ? `ends ${S.dayMonth(new Date(`${u.owner.contractEndsOn}T12:00:00Z`), "UTC")} ${u.owner.contractEndsOn.slice(0, 4)}` : null,
        insurance: [u.owner.insurer, u.owner.policyNumber].filter(Boolean).join(" · ") || null,
        decisions: decisions.map((d) => ({
          title: here.find((t) => t.id === d.ticketId)?.title ?? d.reason,
          line: [S.euro(d.amountCents), d.decidedAt ? S.dayMonth(d.decidedAt, tz) : null, d.note ? `“${d.note}”` : null].filter(Boolean).join(" · "),
          status: d.outcome === "approved" ? { word: "Approved", tone: "done" as const } : { word: "Declined", tone: "open" as const },
        })),
      },
      appliances: appliancesOfUnit(u)
        .filter((a) => a.kind !== "water_main" || a.location)
        .map((a) => {
          const next = nextService(a);
          return {
            name: a.status !== "operational" ? `${a.name} (${a.status.replace(/_/g, " ")})` : (S.APPLIANCE_WORD[a.kind] ?? a.name),
            model: a.model && a.kind !== "smart_lock" ? a.model : a.kind === "smart_lock" ? (S.LOCK_WORD[a.model ?? ""] ?? a.model ?? null) : null,
            where: a.location ?? null,
            service: next && next > now ? `Service due ${S.dayMonth(next, tz)}` : a.lastServicedAt ? `Serviced ${S.dayMonth(new Date(a.lastServicedAt), tz)}` : null,
            file: null,
          };
        }),
    };
  }

  /** Getting in step by step, who gets the codes, the Wi-Fi, and the log; never a code. */
  async access(code: string, query: { manager?: string }, now = new Date()): Promise<C.ApartmentAccessView> {
    const em = this.em.fork();
    const u = await this.unit(em, code, query.manager);
    const tz = timeZoneOf(u.building.city);
    const [log, lastChange, teams, has] = await Promise.all([
      em.find(AccessLogSchema, { unit: u.id }, { orderBy: { at: "desc" }, limit: 20, populate: ["staff"] }),
      lastSecretChangeOf(em, u.id),
      loadTeams(em),
      secretKindsOf(em, u.id),
    ]);
    const place = resolvedOf(u);
    const steps: C.ApartmentAccessView["steps"] = accessStepsOf(place).map((s) => ({
      title: s.title,
      text: s.text,
      code: s.code ? { which: s.code, label: S.SECRET_LABEL[s.code] } : null,
    }));
    const sentRows = log.filter((l) => l.kind === "sent" && l.which === "door");
    const sentStays = sentRows.length ? await em.find(ReservationSchema, { id: { $in: sentRows.map((l) => l.reservationId!).filter(Boolean) } }) : [];
    const sent = sentRows[0] ? sentStays.find((r) => r.id === sentRows[0]!.reservationId) : undefined;
    const next = await em.findOne(ReservationSchema, { unit: u.id, checkInAt: { $gt: now }, lifecycleState: { $nin: ["cancelled"] } }, { orderBy: { checkInAt: "asc" } });
    const local = teamFor(teams, "property_management", u.building.city, u.manager.id);
    const duty = local ? onDutyIn(local, await this.duty(em, teams, now))?.name : undefined;
    const locks = place.checkInSteps.map((s) => s.lock);
    const lockWords = [...new Set(locks.filter((l) => l.classification === "primary").map((l) => l.brand ?? S.LOCK_WORD[l.type] ?? l.type))];
    const router = appliancesOfUnit(u).find((a) => a.kind === "router");
    const smart = place.checkInSteps.flatMap((s) => (s.lock.smartLockResourceId ? [{ where: s.name, id: s.lock.smartLockResourceId }] : []));
    const devices = smart.length ? await em.find(SmartLockSchema, { id: { $in: smart.map((l) => l.id) } }) : [];
    return {
      steps,
      facts: [
        { label: "Lock", value: [...lockWords, has.has("keybox") ? "keybox" : null].filter(Boolean).join(", then ") },
        { label: "Who gets the code", value: S.WHO_GETS_THE_CODE },
        {
          label: "Sent",
          value: sent && sentRows[0] ? `${sent.guest.fullName} · ${S.at(sentRows[0].at, tz)}` : "Not sent to a stay yet",
          more: next ? `· ${next.guest.fullName} gets it on ${S.weekdayDayMonth(next.checkInAt, tz)}, 08:00` : null,
        },
        { label: "Last changed", value: lastChange ? `${S.at(lastChange, tz)}` : "Not changed since it was set up", more: null },
        { label: "If it fails", value: `Playbook Locked out: Fixie walks the guest through it, then ${local?.name ?? "the local team"} goes there.${duty ? ` On duty: ${duty}.` : ""}` },
      ],
      locks: smart.flatMap(({ where, id }) => {
        const l = devices.find((d) => d.id === id);
        return l ? [{ where, locked: l.lockState !== "unlocked", open: l.doorState === "open", batteryLevel: l.batteryLevel ?? null, online: l.status !== "offline", updated: l.lastSeenAt ? S.at(l.lastSeenAt, tz) : null }] : [];
      }),
      wifi: { network: place.wifi?.ssid ?? "", router: [router?.model, router?.location ? router.location.toLowerCase() : null].filter(Boolean).join(", "), guestLine: "· Fixie may tell guests in the stay" },
      changes: log
        .filter((l) => l.kind !== "sent")
        .slice(0, 5)
        .map((l) => ({ text: changeText(l), when: `· ${S.localDay(l.at, tz) === S.localDay(now, tz) ? `today, ${S.clock(l.at, tz)}` : S.at(l.at, tz)}` })),
    };
  }
}

// ---- Pure helpers ----

/** The next 7 nights from tonight: booked (a stay sleeps there), out of use (a block), or free. */
export function nightsOf(u: Pick<Unit, "id">, stays: Pick<Reservation, "unit" | "checkInAt" | "checkOutAt" | "guest">[], blocks: Pick<UnitBlock, "unit" | "fromDay" | "toDay" | "reason">[], today: string): C.NightState[] {
  return Array.from({ length: 7 }, (_, i) => {
    const date = S.addDay(today, i);
    const noon = new Date(`${date}T20:00:00Z`);
    const block = blocks.find((b) => b.unit.id === u.id && b.fromDay <= date && b.toDay >= date);
    if (block) return { date, state: "out" as const, ...(block.reason ? { reason: block.reason } : {}) };
    const stay = stays.find((r) => r.unit.id === u.id && r.checkInAt <= noon && r.checkOutAt > noon);
    if (stay) return { date, state: "booked" as const, guest: firstAndInitial(stay.guest.fullName) };
    return { date, state: "free" as const };
  });
}

/** The next service from an appliance's last one and its interval, or null. */
export function nextService(a: Pick<C.Appliance, "lastServicedAt" | "serviceEveryMonths">): Date | null {
  if (!a.lastServicedAt || !a.serviceEveryMonths) return null;
  const d = new Date(a.lastServicedAt);
  d.setUTCMonth(d.getUTCMonth() + a.serviceEveryMonths);
  return d;
}

/** Maintenance planned in the next `days`: open jobs with a time then, and appliances' services due. */
export function plannedIn(work: Pick<Ticket, "title" | "eta" | "dueAt" | "status">[], appliances: C.Appliance[], now: Date, days: number, tz: string): string[] {
  const until = now.getTime() + days * DAY;
  const out: string[] = [];
  for (const t of work) {
    const at = t.eta ?? t.dueAt;
    if (!at || at.getTime() > until || !isOpen(t)) continue;
    out.push(`${t.title} ${S.weekdayDay(at, tz)}`);
  }
  for (const a of appliances) {
    const next = nextService(a);
    if (next && next.getTime() >= now.getTime() && next.getTime() <= until) out.push(`${S.APPLIANCE_WORD[a.kind] ?? a.kind} service ${S.weekdayDay(next, tz)}`);
  }
  return out;
}

type Duty = { teams: TeamView[]; working: Pick<Ticket, "assignee">[]; staff: { id: string; shifts: Person["shifts"] }[]; now: Date };

/** A team's person on duty now (`onDutyOf`): its person on duty first, else the first of its people who is. */
function onDutyIn(t: TeamView, d: Duty): { id: string; name: string } | undefined {
  const on = (id: string) => onDutyOf(d.teams, d.working, id, d.staff.find((s) => s.id === id) ?? null, d.now);
  const ordered = [...t.people].sort((a, b) => Number(b.id === t.onDutyId) - Number(a.id === t.onDutyId));
  return ordered.find((p) => on(p.id));
}

/** "until 22:00" when they are inside their hours. */
function withinHoursTo(shifts: Person["shifts"] | null | undefined, now: Date): string | null {
  const s = shiftAt(shifts, now);
  return s ? `until ${s.to}` : null;
}

/** Who is on duty now for this apartment: each of its teams' person on duty, once. */
function onDutyPeople(d: Duty, u: Pick<Unit, "manager" | "building">): C.PersonRef[] {
  const out = new Map<string, C.PersonRef>();
  for (const k of PER_KIND) {
    const t = teamFor(d.teams, k, u.building.city, u.manager.id);
    const p = t ? onDutyIn(t, d) : undefined;
    if (p) out.set(p.id, { id: p.id, name: p.name });
  }
  return [...out.values()];
}

/** "Courtyard gate, Back building door, Apartment door": the steps of getting in, by name. */
function gettingInShort(u: Unit): string {
  return resolvedOf(u).checkInSteps.filter((s) => s.lock.classification === "primary").map((s) => s.name).join(", ");
}

/** "Lindenhofer Straße 38": the street and number of the apartment's address. */
function streetOf(u: Unit): string {
  const a = resolvedOf(u).address;
  return a ? `${a.street} ${a.houseNumber}` : u.building.name;
}

/** A job's sentence in Now: who and when. */
function jobLine(t: Ticket, teams: TeamView[], u: Pick<Unit, "manager" | "building">, now: Date, tz: string): string {
  const who = t.assignee?.name ?? jobTeamOf(teams, t, u.building.city, u.manager.id)?.name ?? "Nobody";
  const today = S.localDay(now, tz);
  if (t.eta && t.status !== "done") return `${who} · visit ${S.localDay(t.eta, tz) === today ? "today" : S.weekdayDayMonth(t.eta, tz)} ${S.clock(t.eta, tz)}–${S.clock(new Date(t.eta.getTime() + 3_600_000), tz)}`;
  if (t.status === "blocked") return `${who} · on hold`;
  if (t.dueAt) return `${who} · due ${S.weekdayDayMonth(t.dueAt, tz)}, ${S.clock(t.dueAt, tz)}`;
  return who;
}

/** A job's mark: nobody has taken it (it needs someone), on hold, or its state. */
function jobMark(t: Pick<Ticket, "status" | "assignee">, _now: Date): C.StatusMark {
  if (t.status === "todo" && !t.assignee) return { word: NOBODY_YET, tone: "attention" };
  if (t.status === "blocked") return { word: "On hold", tone: "hold" };
  if (t.status === "done") return { word: "Done", tone: "done" };
  return { word: t.status === "todo" ? "To do" : t.status === "acknowledged" ? "Accepted" : "In progress", tone: "open" };
}

/** A log row as the Changes list says it. */
function changeText(l: { kind: string; which: string; detail?: string | null; staff?: { name: string } | null }): string {
  const who = l.staff?.name;
  const what = l.which === "steps" ? "Steps" : (S.SECRET_LABEL[l.which as "door"] ?? l.which).replace(/^Door code$/, "Street door code");
  if (l.kind === "shown") return `${what} shown${who ? ` to ${who}` : ""}`;
  if (l.kind === "changed") return `${what} changed${who ? ` by ${who}` : ""}`;
  if (l.kind === "steps_edited") return `Steps edited${who ? ` by ${who}` : ""}`;
  return l.detail ?? what;
}
