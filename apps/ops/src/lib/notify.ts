import type { BoardView, CaseCard } from "@stayfix/contracts";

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

const TOPIC_MAX = 48;
const short = (t: string) => (t.length <= TOPIC_MAX ? t : `${t.slice(0, TOPIC_MAX).replace(/[\s,;:.-]+\S*$/, "")}…`);

/**
 * Who and where, then what: "Carlos · Kanalblick Loft — Washing machine out of order". The title says
 * what to do and carries no guest name: it is also the browser notification's title.
 */
function alertOf(card: CaseCard, now: number): Alert | null {
  const need = card.needsYou;
  if (!need) return null;
  const since = Date.parse(need.since);
  const guest = card.guestName ? card.guestName.split(" ")[0] : null;
  const what = `${[guest, card.place].filter(Boolean).join(" · ")} — ${short(card.title)}`;
  const base = { caseId: card.caseId, ...(card.conversationId ? { conversationId: card.conversationId } : {}) };
  if (need.reason === "guest_waiting" && need.handoverKind) return { ...base, key: `handover:${card.caseId}:${need.since}`, title: "Fixie asks for a person", body: what };
  if (need.reason === "unassigned") return { ...base, key: `unassigned:${card.caseId}:${need.since}`, title: "Nobody has taken this yet", body: what };
  if (need.reason === "guest_waiting" && now - since >= GUEST_WAIT_ALERT_MS) {
    const minutes = Math.floor((now - since) / 60_000);
    return { ...base, key: `waiting:${card.caseId}:${need.since}`, title: `A guest is waiting for an answer · ${minutes} min`, body: what };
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
