import { teamJoinsRooms, type Team, type TeamKind } from "@stayfix/contracts";

/**
 * The teams whose people an Assign menu lists. A job: its own team (else the first of its kind). A case's
 * guest (`managerId`): every guest communication team the api lets into that case's room.
 */
export function crewsFor(teams: Team[], at: { team: TeamKind | null | undefined; teamId?: string | null; managerId?: string | null }): Team[] {
  const ofKind = teams.filter((t) => t.kind === at.team && t.people?.length);
  const own = ofKind.find((t) => at.teamId && t.id === at.teamId);
  if (own) return [own];
  if (at.managerId) return ofKind.filter((t) => teamJoinsRooms(t, [at.managerId!]));
  return ofKind.slice(0, 1);
}
