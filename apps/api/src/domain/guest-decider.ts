/**
 * Who decides what happens with a guest who lives with a job on hold: one rule for the board,
 * which names the person, and the api, which accepts exactly that person. Pure.
 *
 * The decider is a person of guest communication for the apartment's manager: the room's assignee
 * when they are one of them and the decision is about the room's own guest, else the colleague on
 * duty. A colleague of another team who answered the guest once is the room's assignee but not the
 * decider; after a move the next guests are not the room's guest, so the colleague on duty decides.
 * With nobody on duty the team decides: any of its people.
 */
export interface GuestDeciderInput {
  /** The room's assignee (null while the AI answers alone). */
  assignee: { id: string; name: string } | null;
  /** The decision is about the room's own guest, staying in the apartment (not the next guests after a move). */
  roomGuest: boolean;
  /** Guest communication for the apartment's manager: its people and who is on duty. */
  team: { people: { id: string; name: string }[]; onDutyId: string | null } | null;
}

export type GuestDecider = { kind: "person"; id: string; name: string } | { kind: "team" };

export function guestDeciderOf(i: GuestDeciderInput): GuestDecider {
  const people = i.team?.people ?? [];
  const assignee = i.roomGuest && i.assignee ? people.find((p) => p.id === i.assignee!.id) : undefined;
  if (assignee) return { kind: "person", id: assignee.id, name: assignee.name };
  const onDuty = i.team?.onDutyId ? people.find((p) => p.id === i.team!.onDutyId) : undefined;
  return onDuty ? { kind: "person", id: onDuty.id, name: onDuty.name } : { kind: "team" };
}

/** The api's side of the same rule: exactly the person the board names, or any of the team's people when it names the team. */
export function mayDecideForGuest(i: GuestDeciderInput, staffId: string): boolean {
  const d = guestDeciderOf(i);
  return d.kind === "person" ? d.id === staffId : (i.team?.people ?? []).some((p) => p.id === staffId);
}
