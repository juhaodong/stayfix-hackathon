import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable, NotFoundException } from "@nestjs/common";
import * as C from "@stayfix/contracts";
import { CaseSchema, ReservationSchema, PersonSchema, TicketSchema, UnitSchema, type Shift } from "../entities/index.js";
import { loadTeams, MONEY_LEAD_KINDS, type TeamView } from "../domain/people.js";
import { onDutyOf } from "../domain/staff-location.service.js";
import { scopeUnitIds } from "../domain/tickets.service.js";

/** A partner's managers (null: the platform's own), as `AccessService.partnerOf` answers. */
type Partner = readonly string[] | null;

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WORKING: C.TicketStatus[] = ["acknowledged", "in_progress", "blocked"];

const daysOf = (days: number[]): string => {
  const d = [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  const run = d.every((x, i) => i === 0 || (x + 6) % 7 === ((d[i - 1]! + 6) % 7) + 1);
  return run && d.length > 1 ? `${DAYS[d[0]!]}–${DAYS[d[d.length - 1]!]}` : d.map((x) => DAYS[x]).join(", ");
};

/** "Works Mon–Fri, 08:00–18:00; on call Sat–Sun, 08:00–18:00" from a person's shifts (weekdays 0 = Sunday). */
export function hoursLine(shifts: readonly Shift[] | null | undefined): string | null {
  const parts = (shifts ?? []).filter((h) => h.days.length).map((h) => `${h.kind === "on_call" ? "on call" : "works"} ${daysOf(h.days)}, ${h.from}–${h.to}`);
  if (!parts.length) return null;
  const line = parts.join("; ");
  return line[0]!.toUpperCase() + line.slice(1);
}

/** The hours that work on `date`: its shift, else its on-call hours, else the first shift: the day view's working hours. */
export function shiftOn(shifts: readonly Shift[], date: string): Shift | null {
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  const that = shifts.filter((s) => s.days.includes(weekday));
  return that.find((s) => s.kind === "shift") ?? that.find((s) => s.kind === "on_call") ?? shifts.find((s) => s.kind === "shift") ?? null;
}

/** Minutes past midnight in `timeZone`, and the local date, of an instant. */
function local(at: Date, timeZone: string): { date: string; minutes: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: +p.hour! * 60 + +p.minute! };
}
/** The instant of `hh:mm` on `date` in `timeZone`. */
function instant(date: string, minutes: number, timeZone: string): Date {
  const guess = new Date(`${date}T00:00:00Z`);
  guess.setUTCMinutes(minutes);
  // The zone's offset at that moment, applied once (enough for whole-hour zones and their DST days).
  const seen = local(guess, timeZone);
  const drift = (seen.date > date ? 1440 : seen.date < date ? -1440 : 0) + seen.minutes - minutes;
  return new Date(guess.getTime() - drift * 60_000);
}
const hm = (s: string) => +s.slice(0, 2) * 60 + +s.slice(3, 5);

/**
 * People: a colleague, their day, and the caller themselves.
 *
 * Who may read a person: a colleague only (the controller gives everyone else 404); any colleague of the
 * platform, a partner's person only their managers' people. Their day names guests by first name, so it is
 * stricter: the person, their team-mates and their teams' leads, and the leads of any team of the same
 * manager, as a technician on the map (`seesTechnician`); anyone else gets 404, like a missing person,
 * and the profile says `mayReadDay: false`.
 */
@Injectable()
export class PeopleService {
  constructor(private readonly em: EntityManager) {}

  async person(id: string, viewer: string, partner: Partner, now = new Date()): Promise<C.PersonView> {
    const em = this.em.fork();
    const teams = await loadTeams(em);
    const staff = await em.findOne(PersonSchema, { id });
    // The profile is any colleague's (the Teams page links everyone); a partner's person reads only their managers' people.
    if (!staff || (partner && !teamsOf(teams, id).some((t) => partner.includes(t.manager.id)))) throw new NotFoundException(`No person ${id}`);
    const working = await em.find(TicketSchema, { assignee: id, status: { $in: WORKING } }, { fields: ["id", "assignee"] });
    return {
      id: staff.id,
      name: staff.name,
      avatarUrl: staff.avatarUrl ?? null,
      teams: personTeams(teams, id),
      hours: hoursLine(staff.shifts),
      onDuty: onDutyOf(teams, working, id, staff, now),
      mayReadDay: mayReadDay(teams, id, viewer),
    };
  }

  async signInList(): Promise<C.SignInPerson[]> {
    const em = this.em.fork();
    const [people, teams] = await Promise.all([em.find(PersonSchema, { type: { $in: [...C.SIGN_IN_TYPES] } }, { fields: ["id", "name", "type"], orderBy: { name: "asc" } }), loadTeams(em)]);
    return people.map((p) => ({ id: p.id, name: p.name, type: p.type as C.SignInPerson["type"], team: teamsOf(teams, p.id)[0]?.name ?? null }));
  }

  /**
   * GET /people/:id/day?date=: their working hours and the visits of that day, the hours between them
   * free. The visits come from `jobVisits`.
   */
  async day(id: string, date: string, viewer: string, partner: Partner = null): Promise<C.PersonDay> {
    const em = this.em.fork();
    const teams = await loadTeams(em);
    const staff = await em.findOne(PersonSchema, { id });
    if (!staff || !mayReadDay(teams, id, viewer)) throw new NotFoundException(`No person ${id}`);
    const team = teamsOf(teams, id)[0];
    const shift = shiftOn(staff.shifts, date);
    const timeZone = shift?.timeZone ?? "Europe/Berlin";
    const from = shift?.from ?? "08:00";
    const to = shift && shift.to > shift.from ? shift.to : "18:00";
    const visits = await jobVisits(em, id, date, timeZone, from, partner);
    // The hours between visits, inside the working hours, are free.
    const free: C.DayBlock[] = [];
    let at = hm(from);
    for (const v of visits) {
      const s = local(new Date(v.start), timeZone).minutes;
      if (s - at >= 60) free.push({ start: instant(date, at, timeZone).toISOString(), end: instant(date, s, timeZone).toISOString(), kind: "free", title: null, line: "Free", status: null });
      at = Math.max(at, local(new Date(v.end), timeZone).minutes);
    }
    if (hm(to) - at >= 60) free.push({ start: instant(date, at, timeZone).toISOString(), end: instant(date, hm(to), timeZone).toISOString(), kind: "free", title: null, line: "Free", status: null });
    const blocks = [...visits, ...free].sort((a, b) => a.start.localeCompare(b.start));
    const hours = hoursLine(staff.shifts);
    return {
      person: { id: staff.id, name: staff.name },
      team: { id: team?.id ?? "", name: team?.name ?? "" },
      date,
      timeZone,
      from,
      to,
      line: `${hours ? `${hours}. ` : ""}${visits.length === 1 ? "1 visit" : `${visits.length} visits`} booked.`,
      blocks,
    };
  }

  /** GET /me: the caller, their teams, whom they decide money for, their location sharing. */
  async me(staffId: string, partner: Partner, now = new Date()): Promise<C.Me> {
    const em = this.em.fork();
    const teams = await loadTeams(em);
    const staff = await em.findOne(PersonSchema, { id: staffId });
    if (!staff) throw new NotFoundException(`No person ${staffId}`);
    const working = await em.find(TicketSchema, { assignee: staffId, status: { $in: WORKING } }, { fields: ["id", "assignee"] });
    const mine = teamsOf(teams, staffId);
    return {
      id: staff.id,
      name: staff.name,
      teams: personTeams(teams, staffId),
      managers: partner ? [...partner] : null,
      decidesMoneyFor: [...new Set(mine.filter((t) => t.leadId === staffId && MONEY_LEAD_KINDS.includes(t.kind)).map((t) => t.manager.id))],
      sharesLocation: staff.shareLocation,
      onDuty: onDutyOf(teams, working, staffId, staff, now),
    };
  }
}

/**
 * A person's visits on a day are their open jobs on that local date, an hour each: scheduled on it
 * (`scheduledDate`, at `scheduledTime` or the start of their hours), else with a time (`eta`) on it.
 * Blocked jobs read "Nobody in". A partner's person sees only the jobs whose every apartment is their managers'.
 * Only `PeopleService.day` calls it.
 */
const VISIT_MINUTES = 60;
async function jobVisits(em: EntityManager, id: string, date: string, timeZone: string, dayStart: string, partner: Partner): Promise<C.DayBlock[]> {
  const open = await em.find(TicketSchema, { assignee: id, status: { $nin: ["done", "cancelled"] }, $or: [{ scheduledDate: date }, { eta: { $ne: null } }] });
  const startOf = (t: (typeof open)[number]): Date | null =>
    t.scheduledDate ? (t.scheduledDate === date ? instant(date, hm(t.scheduledTime ?? dayStart), timeZone) : null) : t.eta && local(t.eta, timeZone).date === date ? t.eta : null;
  const dated = open.flatMap((t) => ((at) => (at ? [{ t, at }] : []))(startOf(t))).sort((a, b) => a.at.getTime() - b.at.getTime());
  const units = new Map((await em.find(UnitSchema, { id: { $in: [...new Set(dated.flatMap(({ t }) => scopeUnitIds(t.scope)))] } }, { fields: ["id", "idReference", "profile", "manager"] })).map((u) => [u.id, u]));
  const theirs = (id: string) => ((u) => !!u && !!partner?.includes(u.manager.id))(units.get(id));
  const jobs = partner ? dated.filter(({ t }) => scopeUnitIds(t.scope).length > 0 && scopeUnitIds(t.scope).every(theirs)) : dated;
  const cases = jobs.flatMap(({ t }) => (t.case ? [t.case.id] : []));
  const guests = new Map((await em.find(CaseSchema, { id: { $in: cases } }, { fields: ["id", "reservation"] })).flatMap((c) => (c.reservation ? [[c.id, c.reservation.id] as const] : [])));
  const stays = new Map((await em.find(ReservationSchema, { id: { $in: [...guests.values()] } }, { fields: ["id", "guest"] })).map((r) => [r.id, r.guest.fullName.split(" ")[0] ?? null]));
  return jobs.map(({ t, at }) => {
    const blocked = t.status === "blocked";
    const unit = units.get(scopeUnitIds(t.scope)[0] ?? "");
    const guest = t.case ? stays.get(guests.get(t.case.id) ?? "") : null;
    return {
      start: at.toISOString(),
      end: new Date(at.getTime() + VISIT_MINUTES * 60_000).toISOString(),
      kind: "visit",
      title: [unit?.profile?.name ?? unit?.idReference, t.title].filter(Boolean).join(" · "),
      line: guest ? `${guest}${blocked ? " · on hold" : ""}` : blocked ? "On hold" : null,
      status: blocked ? "nobody_in" : "booked",
      caseId: t.case?.id ?? null,
      jobKey: t.key,
    };
  });
}

const teamsOf = (teams: TeamView[], id: string) => teams.filter((t) => t.people.some((p) => p.id === id) || t.leadId === id);
const personTeams = (teams: TeamView[], id: string): C.PersonTeam[] => teamsOf(teams, id).map((t) => ({ id: t.id, name: t.name, kind: t.kind, managerId: t.manager.id, lead: t.leadId === id }));

/** The person, a team-mate or one of their teams' leads, or a lead of any team of a manager they work for. */
export function mayReadDay(teams: TeamView[], personId: string, viewer: string): boolean {
  if (viewer === personId) return true;
  const theirs = teamsOf(teams, personId);
  if (theirs.some((t) => t.leadId === viewer || t.people.some((p) => p.id === viewer))) return true;
  const managers = new Set(theirs.map((t) => t.manager.id));
  return teams.some((t) => t.leadId === viewer && managers.has(t.manager.id));
}
