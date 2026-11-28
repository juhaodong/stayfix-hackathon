import type { Message } from "@stayfix/contracts";

/**
 * The lines of a group's chat timeline. A guest's group shows what everyone in it
 * reads, and the viewer's own private exchanges with Fixie (the api sends only the viewer's own). The
 * team's lines (`audience: "team"`: notes, Fixie's summaries, the jobs' lines) live in the Work drawer and never
 * appear here. A room without a guest is the team's own group: every line in it is the team's, and stays.
 */
export function chatLines<M extends Pick<Message, "audience">>(messages: readonly M[], guestRoom: boolean): M[] {
  return guestRoom ? messages.filter((m) => m.audience !== "team") : [...messages];
}
