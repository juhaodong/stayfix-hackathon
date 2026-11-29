import type { Message } from "@stayfix/contracts";

/** A message the stream has not carried this long after it was written means the stream is stale. */
export const STALE_AFTER_MS = 10_000;

/**
 * The stream missed messages: a fresh read of the conversation has one the page never got, written a
 * while ago. Never on the first read (nothing is on the page yet).
 */
export function streamMissed(read: readonly Pick<Message, "id" | "createdAt">[], onPage: ReadonlyMap<string, unknown>, now: number): boolean {
  if (!onPage.size) return false;
  return read.some((m) => !onPage.has(m.id) && Date.parse(m.createdAt) < now - STALE_AFTER_MS);
}
