/**
 * One message of the guest's thread as the "↓" control sees it. Presence lines ("Lena left
 * the chat") are not items: they never make the control say "New message".
 * - `own`: the guest's message (stored or on its way): never news, sending goes to the end anyway;
 * - `live-reply`: the assistant's reply streaming in;
 * - `reply`: an assistant message as stored (the stored copy of a streamed reply has a new id);
 * - `message`: anything else for the guest (a colleague's message, the move with the door code).
 */
export type ThreadItem = { id: string; kind: "own" | "live-reply" | "reply" | "message" };

/**
 * Whether the thread now holds a message the guest has not had before: decided by ids, never by
 * counting. A stored reply that arrives while a streamed reply was on screen is that reply's copy,
 * whichever came first: its stored copy over the stream, or the `data-agent-stored` id over the chat
 * response (the guest already read it), so it is not news.
 */
export function hasNews(prev: readonly ThreadItem[], next: readonly ThreadItem[]): boolean {
  const before = new Set(prev.map((i) => i.id));
  const replyOnScreen = prev.some((i) => i.kind === "live-reply");
  return next.some((i) => !before.has(i.id) && (i.kind === "message" || i.kind === "live-reply" || (i.kind === "reply" && !replyOnScreen)));
}
