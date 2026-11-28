import type { Message } from "@stayfix/contracts";

/** How far apart an older update (no `cause`) and its team line may be written. */
const SAME_EVENT_MS = 5_000;

const teamLine = (m: Message) => m.internal && m.role === "agent" && m.author?.id === "fixie";

/**
 * One line per event for the team. A job's event is written twice: Fixie's update
 * to the guest (`kind: "update"`) and Fixie's team-only line about it. Both carry the id of what caused
 * them (`cause`: the first event of the click, which may make several, assigned and accepted); an update
 * is shown under the team line of the same cause, in order when one click wrote several of each.
 *
 * An update without a `cause` goes with the nearest team line within a few
 * seconds only when that line quotes the title of a job of this case (“No hot water at U1”), never with
 * a line that quotes anything else (Fixie's notes quote guests). Without the case's jobs (a guest who is
 * only chatting) it is never paired. An update with no partner shows on its own. What the guest sees and
 * what is stored do not change.
 */
export function pairUpdates(messages: Message[], jobTitles: readonly string[] = []): { told: Map<string, Message>; hidden: Set<string> } {
  const told = new Map<string, Message>();
  const hidden = new Set<string>();
  const linesOf = new Map<string, Message[]>();
  for (const m of messages) if (m.cause && teamLine(m)) linesOf.set(m.cause, [...(linesOf.get(m.cause) ?? []), m]);
  const jobs = new Set(jobTitles);
  const quotesJob = (m: Message) => [...m.text.matchAll(/“([^”]+)”/g)].some((q) => jobs.has(q[1]!));
  const oldLines = jobs.size ? messages.filter((m) => !m.cause && teamLine(m) && quotesJob(m)) : [];
  for (const u of messages) {
    if (u.internal || u.kind !== "update") continue;
    let line: Message | undefined;
    if (u.cause) line = linesOf.get(u.cause)?.find((t) => !told.has(t.id));
    else {
      const at = Date.parse(u.createdAt);
      line = oldLines
        .filter((t) => !told.has(t.id) && Math.abs(Date.parse(t.createdAt) - at) <= SAME_EVENT_MS)
        .sort((a, b) => Math.abs(Date.parse(a.createdAt) - at) - Math.abs(Date.parse(b.createdAt) - at))[0];
    }
    if (!line) continue;
    told.set(line.id, u);
    hidden.add(u.id);
  }
  return { told, hidden };
}
