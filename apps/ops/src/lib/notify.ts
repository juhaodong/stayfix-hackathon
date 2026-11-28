import type { BoardView, CaseCard } from "@stayfix/contracts";

import { groupName } from "./format";

/** A guest who wrote and has had no answer for this long is worth an alert. */
export const GUEST_WAIT_ALERT_MS = 5 * 60_000;

export type Alert = {
  /** One alert per case, reason and the moment it began: the same need never alerts twice. */
  key: string;
  caseId: string;
  /** Set on a guest's chat that has no case: it opens the chat. */
  conversationId?: string;
  title: string;
  body: string;
};

function alertOf(card: CaseCard, now: number): Alert | null {
  const need = card.needsYou;
  if (!need) return null;
  const since = Date.parse(need.since);
  const where = groupName(card.place, card.caseKey);
  const base = { caseId: card.caseId, ...(card.conversationId ? { conversationId: card.conversationId } : {}) };
  if (need.reason === "guest_waiting" && need.handoverKind)
    return { ...base, key: `handover:${card.caseId}:${need.since}`, title: `Fixie needs a person · ${where}`, body: need.headline };
  if (need.reason === "unassigned") return { ...base, key: `unassigned:${card.caseId}:${need.since}`, title: `A job needs someone · ${where}`, body: need.headline };
  if (need.reason === "guest_waiting" && now - since >= GUEST_WAIT_ALERT_MS) {
    const minutes = Math.floor((now - since) / 60_000);
    return { ...base, key: `waiting:${card.caseId}:${need.since}`, title: `Guest waiting ${minutes} min · ${where}`, body: need.headline };
  }
  return null;
}

/** What on the board is worth an alert now: only what waits for the viewer. */
export function alertsOf(board: BoardView): Alert[] {
  const now = Date.parse(board.now);
  return board.needsYou
    .filter((c) => (c.next ?? "you") === "you")
    .map((c) => alertOf(c, now))
    .filter((a): a is Alert => a !== null);
}
