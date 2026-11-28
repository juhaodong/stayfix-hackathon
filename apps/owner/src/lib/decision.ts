import type { OwnerOverview } from "@stayfix/contracts";

import { eur } from "../components/words";

/** The owner's decision words. */
export const DID_NOT_GO_THROUGH = "That did not go through.";
export const COULD_NOT_CONFIRM = "We could not confirm your decision. Try again.";
export const REQUEST_CHANGED = "This request changed while we were trying. Nothing was decided.";

/** The request a card is about: one ticket, asked of one owner at one time. */
export type Request = { ticketId: string; ownerId: string; requestedAt: string };

/**
 * After a decision with no definite answer (no answer, a timeout, a 5xx), what the overview shows
 * about this very request:
 * - `decided`: this owner's decision on this request, as the card's result ("You approved €850.");
 * - `changed`: the request is not the one the card shows any more (asked again, withdrawn, gone);
 * - `unsure`: still waiting, or the overview could not be read: the card keeps "We could not confirm
 *   your decision. Try again." and stays until a later overview shows one of the two.
 * Never from what was sent: only from what the overview shows.
 */
export function judge(r: Request, overview: OwnerOverview | null | undefined): { decided: string } | { changed: string } | { unsure: string } {
  if (!overview) return { unsure: COULD_NOT_CONFIRM };
  const t = [...overview.awaitingApproval, ...overview.recent].find((x) => x.id === r.ticketId);
  const a = t?.approval;
  if (!a || a.ownerId !== r.ownerId || a.requestedAt !== r.requestedAt) return { changed: REQUEST_CHANGED };
  if (a.status === "approved") return { decided: `You approved ${eur(a.amountEur)}.` };
  if (a.status === "declined") return { decided: `You declined ${eur(a.amountEur)}.` };
  return { unsure: COULD_NOT_CONFIRM };
}
