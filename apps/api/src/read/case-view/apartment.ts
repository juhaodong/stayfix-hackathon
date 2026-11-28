/** The Apartment tab (`CaseApartment`): the place, who is there, the owner, the teams. Never a code. Team only. */
import type * as C from "@stayfix/contracts";

import { ROLE_WORD } from "./group.js";

type Unit = { code: string; name: string; maxGuests: number; access: { type: string; instructions: string }; appliances: { kind: string; model?: string }[]; building: { address: string } };
type Team = { id: string; name: string; kind: C.TeamKind; leadId: string | null; onDutyId: string | null; people: { id: string; name: string; avatarUrl?: string | null }[] };
type Work = { key: string; title: string; teamName: string; assignee: string | null; status: C.TicketStatus; when: string | null; teamId: string | null; late: boolean };

const ACCESS: Record<string, string> = { keypad: "Keypad at the door, code sent on check-in day", keybox: "Key box at the door, code sent on check-in day", smart_lock: "Smart lock, code sent on check-in day", reception: "Keys at the reception" };
const person = (p: { id: string; name: string; avatarUrl?: string | null } | undefined) => (p ? { id: p.id, name: p.name, ...(p.avatarUrl ? { avatarUrl: p.avatarUrl } : {}) } : null);

/** `GET /cases/:id/apartment`. `caseTicketIds`: the case's own jobs (they are not "other work here"). */
export function caseApartmentOf(input: {
  unit: Unit;
  tonight: { guest: string; until: Date; isThisCase: boolean } | null;
  nextGuest: { checkIn: Date } | null;
  owner: { name: string; approvalLimitEur: number; asksWaiting: number };
  otherWork: Work[];
  caseWork: Work[];
  manager: { id: string; name: string; kind: "first_party" | "third_party"; city: string };
  teams: Team[];
  members: string[];
  schedule: C.ScheduleDay[];
}): C.CaseApartment {
  const { unit } = input;
  const router = unit.appliances.find((a) => a.kind === "router");
  const caseTeams = new Set(input.caseWork.map((w) => w.teamId).filter(Boolean));
  const teams = input.teams.filter((t) => caseTeams.has(t.id) || t.kind === "guest_communication");
  const leadTeam = teams.find((t) => t.leadId) ?? input.teams.find((t) => t.leadId);
  const lead = leadTeam ? leadTeam.people.find((p) => p.id === leadTeam.leadId) : undefined;
  return {
    code: unit.code,
    name: unit.name,
    address: unit.building.address,
    access: ACCESS[unit.access.type] ?? unit.access.instructions,
    internet: { provider: null, router: router ? (router.model ? `${router.model}` : "router") : null },
    sleeps: unit.maxGuests,
    tonight: input.tonight ? { guest: input.tonight.guest, until: input.tonight.until.toISOString(), isThisCase: input.tonight.isThisCase } : null,
    nextGuest: input.nextGuest ? { checkIn: input.nextGuest.checkIn.toISOString() } : null,
    owner: input.owner,
    otherWork: input.otherWork.map((w) => ({ ticketKey: w.key, title: w.title, team: w.teamName, person: w.assignee, status: w.status, when: w.when })),
    schedule: input.schedule,
    managedBy: {
      ...input.manager,
      escalation: lead && leadTeam ? { ...person(lead)!, role: `${leadTeam.name} lead` } : null,
    },
    teams: teams.map((t) => {
      const onDuty = t.people.find((p) => p.id === t.onDutyId);
      const work = input.caseWork.filter((w) => w.teamId === t.id).concat(input.otherWork.filter((w) => w.teamId === t.id));
      return {
        teamId: t.id,
        name: t.name,
        kind: t.kind,
        lead: person(t.people.find((p) => p.id === t.leadId)),
        onDuty: person(onDuty),
        open: work.length,
        late: work.filter((w) => w.late).length,
        inGroup: !!onDuty && input.members.includes(onDuty.id),
      };
    }),
  };
}

/** A role word for the people menu's "Add someone": "Guest support, Arbio", a lead by their team. */
export const addableRole = (t: Pick<Team, "name" | "kind" | "leadId">, staffId: string, managerName: string) => (t.leadId === staffId ? `${t.name} lead` : `${ROLE_WORD[t.kind].charAt(0).toUpperCase()}${ROLE_WORD[t.kind].slice(1)}, ${managerName}`);

