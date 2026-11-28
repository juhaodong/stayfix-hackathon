import type { EntityManager } from "@mikro-orm/postgresql";
import { ORGANISATION_ID, type TeamKind, type TeamPerson } from "@stayfix/contracts";
import { PersonSchema, TeamMemberSchema, TeamSchema, type Manager, type Person, type Shift, type TeamRow } from "../entities/index.js";

/**
 * A team as the read side and the rules use it: its row, and its people from `team_member`
 * and `staff` (who is on it, who leads, who is on duty). The same shape the code read from the
 * team's old JSON, so the rules and the contracts do not change.
 */
export type TeamView = Omit<TeamRow, "members" | "manager"> & { manager: Manager; people: TeamPerson[]; leadId: string | null; onDutyId: string | null };

/** The teams (all, or those `where` picks) with their people, ordered as `orderBy` says. */
export async function loadTeams(em: EntityManager, where: Record<string, unknown> = {}, orderBy?: Record<string, "asc" | "desc">): Promise<TeamView[]> {
  const rows = await em.find(TeamSchema, where, { populate: ["manager", "members", "members.person"], ...(orderBy ? { orderBy } : {}) });
  return rows.map(teamView);
}

export function teamView(t: TeamRow): TeamView {
  const members = t.members.isInitialized() ? t.members.getItems() : [];
  const people = members.map((m) => personOf(m.person));
  return {
    id: t.id,
    kind: t.kind,
    name: t.name,
    city: t.city,
    manager: t.manager as Manager,
    about: t.about,
    people,
    leadId: members.find((m) => m.role === "lead")?.person.id ?? null,
    onDutyId: members.find((m) => m.onDuty)?.person.id ?? null,
  } as TeamView;
}

const personOf = (s: Person): TeamPerson => ({ id: s.id, name: s.name });

export type NewTeam = {
  id: string;
  kind: TeamKind;
  name: string;
  city: string | null;
  manager: string;
  about?: string | null;
  people?: (TeamPerson & { type?: Person["type"]; avatarUrl?: string | null; shifts?: Shift[]; shareLocation?: boolean })[] | null;
  leadId?: string | null;
  onDutyId?: string | null;
};

/**
 * Writes a team, its people and their membership: the seed's overlay, the demo and the tests. A person
 * is written once: one already in this unit of work or in the database is reused (on more than one team).
 * A team is a person of type Team too; it is written when it is not there yet.
 */
export async function createTeam(em: EntityManager, t: NewTeam): Promise<void> {
  const find = async (id: string) => em.getUnitOfWork().getById(PersonSchema, id) ?? (await em.findOne(PersonSchema, { id }));
  if (!(await find(t.id)))
    em.create(PersonSchema, { id: t.id, type: "Team", name: t.name, description: t.about ?? null, parent: null, attributes: {}, contacts: [], status: "active", avatarUrl: null, shifts: [] });
  em.create(TeamSchema, { id: t.id, kind: t.kind, name: t.name, city: t.city, manager: t.manager, about: t.about ?? null });
  for (const p of t.people ?? []) {
    if (!(await find(p.id)))
      em.create(PersonSchema, {
        id: p.id,
        type: p.type ?? "Employee",
        name: p.name,
        description: null,
        parent: t.id,
        attributes: {},
        contacts: [],
        status: "active",
        avatarUrl: p.avatarUrl ?? null,
        shifts: p.shifts ?? [],
        shareLocation: p.shareLocation ?? false,
      });
    em.create(TeamMemberSchema, { team: t.id, person: p.id, role: p.id === t.leadId ? "lead" : "member", onDuty: p.id === t.onDutyId });
  }
}

/** A person's name by their staff id, from loaded teams (null: in no team). */
export function staffName(teams: Pick<TeamView, "people">[], staffId: string): string | null {
  for (const t of teams) for (const p of t.people) if (p.id === staffId) return p.name;
  return null;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The shift (or on-call stretch) that holds `now`, in its zone; null when none does. A shift past midnight counts for the day it starts. */
export function shiftAt(shifts: readonly Shift[] | null | undefined, now: Date, kinds: readonly Shift["kind"][] = ["shift", "on_call"]): Shift | null {
  for (const s of shifts ?? []) {
    if (!kinds.includes(s.kind)) continue;
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: s.timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now).map((p) => [p.type, p.value]));
    const day = WEEKDAYS.indexOf(parts.weekday ?? "");
    const hm = `${parts.hour}:${parts.minute}`;
    const overnight = s.to <= s.from;
    if (!overnight && s.days.includes(day) && hm >= s.from && hm < s.to) return s;
    if (overnight && ((s.days.includes(day) && hm >= s.from) || (s.days.includes((day + 6) % 7) && hm < s.to))) return s;
  }
  return null;
}

/** Inside one of their shifts or on-call stretches at `now`. */
export const withinHours = (shifts: readonly Shift[] | null | undefined, now: Date): boolean => shiftAt(shifts, now) !== null;

/**
 * Whose leads decide money above Guest Communication's limit: refunds and cancelling the job that pays one.
 * Guest Experience, and FinOps. Other leads lead their team on the Teams and apartment pages and decide no money.
 */
export const MONEY_LEAD_KINDS: readonly TeamKind[] = ["guest_experience", "finops"];

/** The colleague an actor is (the console's staff id), or null (the system, a guest, an agent). */
export function actorStaffId(actor: { type: string; staffId?: string }): string | null {
  return actor.type === "staff" ? (actor.staffId ?? null) : null;
}

/** The platform's own manager, the pack's `organisationId` (routing falls back to its teams too). */
export const PLATFORM_MANAGER = ORGANISATION_ID;

/**
 * Who a job may be given to: the colleagues on the teams of the actor's manager
 * (a partner's person: their own; anyone else, the system and agents: the job's apartment's manager),
 * and, on a partner's job, the people of the team that owns it. Nobody else, and nobody is created.
 */
export function assignablePool(teams: TeamView[], actorId: string | null, jobManagerId: string | null, owningTeamId: string | null, jobIsPartners: boolean): Map<string, { id: string; name: string }> {
  const theirs = new Set(teams.filter((t) => !!actorId && t.people.some((p) => p.id === actorId)).map((t) => t.manager.id));
  if (!theirs.size && jobManagerId) theirs.add(jobManagerId);
  // Someone on two partners' teams gives a job only within its own manager; Arbio, the platform, stays
  // Arbio's people's own (they may give a partner's job to an Arbio colleague).
  const actorManagers = new Set([...theirs].filter((m) => !jobManagerId || m === jobManagerId || m === PLATFORM_MANAGER));
  const pool = new Map<string, { id: string; name: string }>();
  for (const t of teams) {
    if (actorManagers.has(t.manager.id) || (jobIsPartners && t.id === owningTeamId)) for (const p of t.people) pool.set(p.id, { id: p.id, name: p.name });
  }
  return pool;
}

/**
 * The colleague a free-text name means (agents), within `pool`: the actor themself when it is
 * their own name, else the one with exactly that name, else the only one with that first name. Null
 * when it is nobody there or more than one: the caller refuses ("Who is X? Pick a colleague.").
 */
export function colleagueNamed(pool: Map<string, { id: string; name: string }>, name: string, actorId: string | null, actorName: string | undefined): string | null {
  if (actorId && actorName === name && pool.has(actorId)) return actorId;
  const people = [...pool.values()];
  const exact = people.filter((p) => p.name === name);
  if (exact.length === 1) return exact[0]!.id;
  if (exact.length > 1) return null;
  const first = people.filter((p) => p.name.split(" ")[0] === name);
  return first.length === 1 ? first[0]!.id : null;
}
