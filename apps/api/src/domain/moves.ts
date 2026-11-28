import type * as C from "@stayfix/contracts";

const OVER: C.CaseStatus[] = ["resolved", "closed"];

/**
 * One rule for "the case ended by a move" (the guest's stage and the papers): the guest was moved
 * and the case was not reopened after that move. With `until`, as of that event (an index into
 * `events`, oldest first). Closing a resolved case changes nothing.
 */
export function endedByMove(events: C.DomainEvent[], until = events.length - 1): boolean {
  const upTo = events.slice(0, until + 1);
  const move = upTo.findLastIndex((e) => e.type === "reservation.relocated");
  if (move === -1) return false;
  return !upTo.slice(move + 1).some((e) => e.type === "case.status_changed" && OVER.includes(e.from) && !OVER.includes(e.to));
}
