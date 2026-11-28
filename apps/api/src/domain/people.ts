import type { EntityManager } from "@mikro-orm/postgresql";
import type { TeamKind, TeamPerson } from "@stayfix/contracts";
import { StaffSchema, TeamMemberSchema, TeamSchema, type Manager, type Staff, type StaffHours, type TeamRow } from "../entities/index.js";

/**
 * A team as the read side and the rules use it: its row, and its people from `team_member`
 * and `staff` (who is on it, who leads, who is on duty). The same shape the code read from the
 * team's old JSON, so the rules and the contracts do not change.
 */
export type TeamView = Omit<TeamRow, "members" | "manager"> & { manager: Manager; people: TeamPerson[]; leadId: string | null; onDutyId: string | null };

/** The teams (all, or those `where` picks) with their people, ordered as `orderBy` says. */
export async function loadTeams(em: EntityManager, where: Record<string, unknown> = {}, orderBy?: Record<string, "asc" | "desc">): Promise<TeamView[]> {
  const rows = await em.find(TeamSchema, where, { populate: ["manager", "members", "members.staff"], ...(orderBy ? { orderBy } : {}) });
  return rows.map(teamView);
}

export function teamView(t: TeamRow): TeamView {
  const members = t.members.isInitialized() ? t.members.getItems() : [];
  const people = members.map((m) => personOf(m.staff));
  return {
    id: t.id,
    kind: t.kind,
    name: t.name,
    city: t.city,
    manager: t.manager as Manager,
    about: t.about,
    buildingWide: t.buildingWide,
    people,
    leadId: members.find((m) => m.role === "lead")?.staff.id ?? null,
    onDutyId: members.find((m) => m.onDuty)?.staff.id ?? null,
  } as TeamView;
}

const personOf = (s: Staff): TeamPerson => ({ id: s.id, name: s.name });

export type NewTeam = {
  id: string;
  kind: TeamKind;
  name: string;
  city: string | null;
  manager: string;
  about?: string | null;
  buildingWide?: boolean;
  people?: (TeamPerson & { avatarUrl?: string | null; hours?: StaffHours | null; shareLocation?: boolean })[] | null;
  leadId?: string | null;
  onDutyId?: string | null;
};

/**
 * Writes a team, its people and their membership: the seed, the demo and the tests. A colleague is
 * written once: one already in this unit of work or in the database is reused (on more than one team).
 * The team and its members are written at the next flush; new colleagues at once.
 */
export async function createTeam(em: EntityManager, t: NewTeam): Promise<void> {
  em.create(TeamSchema, { id: t.id, kind: t.kind, name: t.name, city: t.city, manager: t.manager, about: t.about ?? null, buildingWide: t.buildingWide ?? false });
  for (const p of t.people ?? []) {
    const known = em.getUnitOfWork().getById(StaffSchema, p.id) ?? (await em.findOne(StaffSchema, { id: p.id }));
    if (!known)
      em.create(StaffSchema, { id: p.id, name: p.name, avatarUrl: p.avatarUrl ?? null, hours: p.hours ?? null, shareLocation: p.shareLocation ?? false });
    em.create(TeamMemberSchema, { team: t.id, staff: p.id, role: p.id === t.leadId ? "lead" : "member", onDuty: p.id === t.onDutyId });
  }
}

/** A person's name by their staff id, from loaded teams (null: in no team). */
export function staffName(teams: Pick<TeamView, "people">[], staffId: string): string | null {
  for (const t of teams) for (const p of t.people) if (p.id === staffId) return p.name;
  return null;
}

/** Inside their working hours at `now` (in their zone). */
export function withinHours(hours: StaffHours | null | undefined, now: Date): boolean {
  if (!hours) return false;
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: hours.timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now).map((p) => [p.type, p.value]));
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday ?? "");
  const hm = `${parts.hour}:${parts.minute}`;
  return hours.days.includes(day) && hm >= hours.from && hm < hours.to;
}

/**
 * Whose leads decide money: refunds above the limit and cancelling the job that pays one.
 * Guest communication and maintenance (the ops lead: Jonas for Arbio, Katrin for Isar Homes). A local
 * team's or a cleaning team's lead leads their team on the Teams and apartment pages, and decides no money.
 */
export const MONEY_LEAD_KINDS: readonly TeamKind[] = ["guest_comms", "maintenance"];

/** The colleague an actor is (the console's staff id), or null (the system, a guest, an agent). */
export function actorStaffId(actor: { type: string; staffId?: string }): string | null {
  return actor.type === "staff" ? (actor.staffId ?? null) : null;
}

/** The platform's own manager (routing falls back to its teams too). */
export const PLATFORM_MANAGER = "m_arbio";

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
