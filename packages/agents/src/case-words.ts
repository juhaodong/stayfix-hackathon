import type { Said } from "./intake.js";

/**
 * What the guest said about the present problem, for a published skip: every guest message
 * since the problem began (`wordsSince`: when the conversation's last other case ended, from the api)
 * and never before a move. Not "since our last message": the guest's F28 before our question counts
 * after it too, and an F28 in a case closed days ago does not count now.
 */
export function guestWordsForCase(stay: { wordsSince?: string | null; movedFrom?: { at: string } | null }, history: readonly Said[]): string {
  const from = [stay.wordsSince ?? "", stay.movedFrom?.at ?? ""].sort().at(-1)!;
  return history
    .filter((m) => m.role === "guest" && !m.internal && (!from || !m.createdAt || m.createdAt > from))
    .map((m) => m.text)
    .join("\n");
}
