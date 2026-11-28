/**
 * Whether a message answers the guest: a colleague's message to the guest, or Fixie's own
 * reply. Never a rule line (Fixie's update about the work, "Are you inside now?" posted by a rule),
 * never a team note, never a notice, never a colleague's update (the move's message, a fact that
 * answers nobody). One exception, exact: Fixie's reply to a tapped answer
 * (`answersMessageId`) answers that guest message, and only it. The board (`unansweredSince`,
 * `waitingGuests`), the room facts and the recent chats read "nobody has answered" from here.
 */
/** A message without `audience` (a reader that did not select it) counts as said to everyone. */
type Said = { id?: string; role: string; audience?: string | null; kind?: string | null; ruleLine?: boolean | null; answersMessageId?: string | null; createdAt: Date };

export const answersGuest = (m: Pick<Said, "role" | "audience" | "kind" | "ruleLine">): boolean =>
  (m.audience ?? "everyone") === "everyone" && ((m.role === "staff" && m.kind !== "update") || (m.role === "agent" && m.kind !== "update" && !m.ruleLine));

/**
 * The first of the guest's messages nobody has answered since, in a conversation's visible messages
 * in order: an answer (`answersGuest`) answers everything before it; Fixie's reply to a tapped
 * answer answers that message and the ones before it, not a message the guest wrote after it.
 */
export function firstUnanswered<T extends Said>(visible: readonly T[]): T | null {
  const waiting: T[] = [];
  for (const m of visible) {
    if ((m.audience ?? "everyone") !== "everyone") continue;
    if (m.role === "guest") waiting.push(m);
    else if (answersGuest(m)) waiting.length = 0;
    else if (m.answersMessageId) {
      const i = waiting.findIndex((g) => g.id === m.answersMessageId);
      if (i >= 0) waiting.splice(0, i + 1);
    }
  }
  return waiting[0] ?? null;
}

/**
 * The same, for SQL over `message` (alias `msg`): rows that are the guest's or answer the guest
 * (`answersGuest`). A guest row answered by its own reply (`answers_message_id`, with every guest row
 * before it) is left out by `ANSWERED_BY_REPLY_SQL`.
 */
export const GUEST_OR_ANSWER_SQL = `msg.audience = 'everyone' and (msg.role = 'guest' or (msg.role = 'staff' and msg.kind is distinct from 'update') or (msg.role = 'agent' and msg.kind is distinct from 'update' and msg.rule_line = false))`;
/** A guest row `m` answered by a reply to it or to a later guest message (`firstUnanswered`'s exception). */
export const ANSWERED_BY_REPLY_SQL = `exists (select 1 from message r join message g on g.id = r.answers_message_id where r.conversation_id = m.conversation_id and g.created_at >= m.created_at)`;
