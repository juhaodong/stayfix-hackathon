/**
 * The conversations whose concierge turn is running now: a line a reaction posts for the
 * guest (the visit's times) waits until the turn's reply is stored, so the chat reads in order.
 */
export const turnsRunning = new Map<string, number>();

export function turnStarted(conversationId: string): void {
  turnsRunning.set(conversationId, (turnsRunning.get(conversationId) ?? 0) + 1);
}

export function turnEnded(conversationId: string): void {
  const n = (turnsRunning.get(conversationId) ?? 1) - 1;
  if (n > 0) turnsRunning.set(conversationId, n);
  else turnsRunning.delete(conversationId);
}

/** Until no turn runs in this conversation (at most `maxMs`). */
export async function afterTurn(conversationId: string, maxMs = 20_000): Promise<void> {
  const until = Date.now() + maxMs;
  while (turnsRunning.has(conversationId) && Date.now() < until) await new Promise((r) => setTimeout(r, 25));
}
