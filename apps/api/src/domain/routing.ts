/** Which team does a piece of work. Pure: the callers load the teams. */
import { ORGANISATION_ID } from "@stayfix/contracts";
import { getPlaybook } from "@stayfix/playbook";

/**
 * Guest-communication work is done in the chat: nobody visits, whoever has it, so no line may
 * promise a visit. One place for the copilot and the room.
 */
export const doneInChat = (t: { team: string }) => t.team === "guest_communication";

/**
 * Whether a ticket's work is about the building from the start, for routing (teamFor): its case is a
 * whole-building case, or its playbook template is building-scoped. A ticket widened to the
 * building later keeps the team it had.
 */
export function routedScope(
  t: { playbookStep?: string | null; scope: { kind: string } },
  c?: { wholeBuilding?: boolean | null; playbookId?: string | null } | null,
): "building" | undefined {
  if (c?.wholeBuilding) return "building";
  const template = c && t.playbookStep ? getPlaybook(c.playbookId)?.tickets.find((x) => x.id === t.playbookStep) : undefined;
  return template?.scope === "building" ? "building" : undefined;
}

/**
 * Who does the work: the apartment's manager's team of that kind in the city, else their team for all
 * cities; a partner without such a team falls back to the platform's team. Work about the building goes
 * to the same team: the building's management is outside Arbio, and Property Management contacts them.
 */
export function teamFor<T extends { kind: string; city?: string | null; manager: { id: string } }>(
  teams: T[],
  kind: string,
  city: string,
  managerId: string | null,
  _scope?: "reservation" | "unit" | "building",
): T | null {
  const ofKind = teams.filter((x) => x.kind === kind);
  const of = (m: string | null) => ofKind.find((x) => x.city === city && x.manager.id === m) ?? ofKind.find((x) => !x.city && x.manager.id === m);
  return of(managerId) ?? of(ORGANISATION_ID) ?? ofKind.find((x) => x.city === city || !x.city) ?? null;
}

const KINDS = ["guest_communication", "property_management", "guest_experience", "central_ops", "finops", "cleaning"] as const;

/**
 * Whether a team works for this manager's apartments: teamFor picks it for one of
 * them, for unit or building work. Arbio's guest communication stands in for a partner without one.
 */
export function servesManager<T extends { id: string; kind: string; city?: string | null; manager: { id: string }}>(
  team: Pick<T, "id">,
  teams: T[],
  units: { city: string; manager: { id: string } }[],
  managerId: string,
): boolean {
  return units.some(
    (u) => u.manager.id === managerId && (["unit", "building"] as const).some((scope) => KINDS.some((k) => teamFor(teams, k, u.city, u.manager.id, scope === "building" ? "building" : undefined)?.id === team.id)),
  );
}

/**
 * The team a job belongs to, as the apartment pages say it (the case's Apartment tab, the apartment's
 * calendar, teams and Now): the one routing gives it (its kind, the apartment's city and manager, else
 * Arbio's; building-wide for building work, `routedScope`). Never the manager's first team of that kind,
 * which named a Berlin job after the Vienna team.
 */
export function jobTeamOf<T extends { kind: string; city?: string | null; manager: { id: string }}>(
  teams: T[],
  job: { team: string; playbookStep?: string | null; scope: { kind: string }; case?: { wholeBuilding?: boolean | null; playbookId?: string | null } | null },
  city: string,
  managerId: string,
): T | null {
  return teamFor(teams, job.team, city, managerId, routedScope(job, job.case));
}
