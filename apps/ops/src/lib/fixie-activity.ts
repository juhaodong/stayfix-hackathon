import type { FixieActivity, Message } from "@stayfix/contracts";
import { useSyncExternalStore } from "react";

/**
 * What a room shows in Fixie's place while Fixie works on a team-only "@Fixie": the api says
 * on the console's stream that Fixie has the question, that its answer is in the room, or that none
 * will come. Kept outside the components, per conversation, for this tab only: it is a signal, not
 * data (a reload forgets it; the answer itself is a message like any other).
 */
export type FixieLine = {
  /** `answered`: the answer is stored; the line stays until the thread shows it, so nothing blinks. */
  state: "thinking" | "answered" | "failed";
  /** The team-only message that asked. */
  messageId: string;
  /** With `answered`: the message that is the answer (absent from an older api). */
  answerId?: string;
  /** `failed` because 90 seconds passed without a word, not because the api said so. */
  timedOut?: boolean;
  /** When this state began (ms). */
  since: number;
  /** The guest reads the answer too (asked in the group): no team-only lock. */
  group?: boolean;
};

/** With no word from the api for this long, Fixie is taken to have failed. */
export const FIXIE_TIMEOUT_MS = 90_000;
/** How long a stored answer may take to show in the thread before the line goes anyway. */
export const ANSWER_GRACE_MS = 5_000;

export const THINKING = "Fixie is typing…";
export const COULD_NOT_ANSWER = "Fixie could not answer. Ask again.";

/** The line after the api's word. An older question's word never replaces a newer question's line. */
export function afterActivity(prev: FixieLine | undefined, a: Pick<FixieActivity, "state" | "messageId" | "answerId" | "audience">, now: number): FixieLine | undefined {
  if (a.state === "thinking") return { state: "thinking", messageId: a.messageId, since: now, ...(a.audience === "group" ? { group: true } : {}) };
  // "answered" or "failed" for a question that is not the one on screen: nothing changes.
  if (prev && prev.messageId !== a.messageId) return prev;
  return { state: a.state, messageId: a.messageId, ...(a.state === "answered" && a.answerId ? { answerId: a.answerId } : {}), since: now };
}

/** The line as time passes: thinking for 90 seconds without a word is a failure; a stored answer the thread never showed is let go. */
export function afterTime(line: FixieLine | undefined, now: number): FixieLine | undefined {
  if (!line) return undefined;
  if (line.state === "thinking" && now - line.since >= FIXIE_TIMEOUT_MS) return { ...line, state: "failed", timedOut: true, since: now };
  if (line.state === "answered" && now - line.since >= ANSWER_GRACE_MS) return undefined;
  return line;
}

/**
 * What the room shows now, given its thread.
 * - Thinking stays while Fixie works, whatever else Fixie writes in the room meanwhile: a line about
 *   a job, a line about the stay, the answer to an older question are
 *   team-only lines by Fixie too, and none of them is this answer.
 * - Once the api says the answer is stored, the line stays until the thread shows that message (by
 *   its id; an older api names none: then any team-only line by Fixie after the question).
 * - A failure the api reported stays until the room moves on (a message newer than the failure: the
 *   person asked again, or someone else wrote). A failure that is only 90 seconds of silence shows
 *   nothing when Fixie did write a team-only line after the question: the word that it had answered
 *   was missed (the stream dropped), the answer was not.
 */
export function fixieLineText(line: FixieLine | undefined, messages: Pick<Message, "id" | "internal" | "author" | "createdAt">[] | undefined): string | null {
  if (!line) return null;
  const all = messages ?? [];
  const at = all.findIndex((m) => m.id === line.messageId);
  const later = at < 0 ? [] : all.slice(at + 1);
  const fixieWrote = later.some((m) => m.internal && m.author?.id === "fixie");
  if (line.state === "answered") return (line.answerId ? all.some((m) => m.id === line.answerId) : fixieWrote) ? null : THINKING;
  if (line.state === "failed") {
    if (line.timedOut && fixieWrote) return null;
    return later.some((m) => Date.parse(m.createdAt) > line.since) ? null : COULD_NOT_ANSWER;
  }
  return THINKING;
}

const lines = new Map<string, FixieLine>();
const listeners = new Set<() => void>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const notify = () => listeners.forEach((l) => l());

function put(conversationId: string, line: FixieLine | undefined) {
  clearTimeout(timers.get(conversationId));
  timers.delete(conversationId);
  if (!line) lines.delete(conversationId);
  else {
    lines.set(conversationId, line);
    // The next moment time alone changes the line.
    const wait = line.state === "thinking" ? FIXIE_TIMEOUT_MS : line.state === "answered" ? ANSWER_GRACE_MS : null;
    if (wait !== null) timers.set(conversationId, setTimeout(() => put(conversationId, afterTime(lines.get(conversationId), Date.now())), wait + 50));
  }
  notify();
}

/** The console's stream heard the api say what Fixie is doing in a room. */
export function hearFixie(a: FixieActivity) {
  put(a.conversationId, afterActivity(lines.get(a.conversationId), a, Date.now()));
}

export function useFixieLine(conversationId: string): FixieLine | undefined {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => lines.get(conversationId),
  );
}
