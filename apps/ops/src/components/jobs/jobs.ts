import { phaseDay, TICKET_TRANSITIONS, type JobCard as Job, type JobsQuery, type JobsView, type Priority, type TicketStatus } from "@stayfix/contracts";
import { queryOptions } from "@tanstack/react-query";

import { api, retryWhileUnreachable } from "@/lib/api";

/**
 * The Board page: the jobs as cards in columns by state, or on a map of one city. What is
 * here is pure: which column, which group, what the filters keep, the order in a column, where a job
 * may be dragged, and how a building on the map sums up its jobs.
 */
export const boardJobsQuery = (q: JobsQuery) =>
  queryOptions({
    queryKey: ["jobs", q],
    queryFn: ({ signal }) => api<JobsView>(`/jobs?${new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][])}`, { signal }),
    retry: retryWhileUnreachable,
  });

export type Column = "todo" | "acknowledged" | "in_progress" | "blocked";
/** The board's columns: the job states, in the words the group uses. */
export const COLUMNS: { status: Column; label: string }[] = [
  { status: "todo", label: "To do" },
  { status: "acknowledged", label: "Accepted" },
  { status: "in_progress", label: "In progress" },
  { status: "blocked", label: "On hold" },
];
export const STATE_LABEL: Record<TicketStatus, string> = { todo: "To do", acknowledged: "Accepted", in_progress: "In progress", blocked: "On hold", done: "Done", cancelled: "Cancelled" };
export const PRIORITY_LABEL: Record<Priority, string> = { p1: "Urgent", p2: "High", p3: "Normal", p4: "Low" };
/** A card names its priority only when it matters. */
export const shownPriority = (p: Priority) => (p === "p1" || p === "p2" ? PRIORITY_LABEL[p] : null);

export type GroupBy = "none" | "team" | "case";
export const NOBODY = "__nobody";

export type Filters = { teams: string[]; people: string[]; priorities: Priority[]; managers: string[]; places: string[]; text: string };
export const NO_FILTERS: Filters = { teams: [], people: [], priorities: [], managers: [], places: [], text: "" };
export const filterCount = (f: Filters) => f.teams.length + f.people.length + f.priorities.length + f.managers.length + f.places.length;

export const teamKey = (j: Job) => j.team.id ?? j.team.name;
/** Who has the job: the person, else the assignee's name alone (someone not among the staff). */
export const personName = (j: Pick<Job, "person" | "assignee">): string | null => j.person?.name ?? j.assignee ?? null;
const personKey = (j: Job) => j.person?.id ?? (j.assignee ? `name:${j.assignee}` : NOBODY);

/** What the search box and the filters keep. Within one kind any choice matches; across kinds all must. */
export function applyFilters(jobs: Job[], f: Filters): Job[] {
  const text = f.text.trim().toLowerCase();
  return jobs.filter(
    (j) =>
      (!f.teams.length || f.teams.includes(teamKey(j))) &&
      (!f.people.length || f.people.includes(personKey(j))) &&
      (!f.priorities.length || f.priorities.includes(j.priority)) &&
      (!f.managers.length || (!!j.manager && f.managers.includes(j.manager.id))) &&
      (!f.places.length || f.places.includes(j.place.label)) &&
      (!text || [j.key, j.title, j.place.label, j.case?.key, personName(j), j.team.name].some((s) => s?.toLowerCase().includes(text))),
  );
}

const PRIORITY_RANK: Record<Priority, number> = { p1: 0, p2: 1, p3: 2, p4: 3 };
/** In a column: urgent first, then what is yours to take, late, a guest waiting, priority, the soonest due. */
export function byUrgency(a: Job, b: Job): number {
  const rank = (j: Job) => [j.priority === "p1" ? 0 : 1, j.takeable ? 0 : 1, j.facts.late ? 0 : 1, j.facts.guestWaitingSince ? 0 : 1, PRIORITY_RANK[j.priority]];
  const ra = rank(a);
  const rb = rank(b);
  for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i]! - rb[i]!;
  return (a.dueAt ?? "9").localeCompare(b.dueAt ?? "9") || a.key.localeCompare(b.key, undefined, { numeric: true });
}

const AT_WORK: Record<TicketStatus, number> = { in_progress: 0, acknowledged: 1, todo: 2, blocked: 3, done: 4, cancelled: 5 };
/**
 * A building's list on the map: what needs someone first (urgent, to
 * take, late, a guest waiting), then what is being done there now, then the rest; the soonest due.
 */
export function inBuildingOrder(a: Job, b: Job): number {
  const rank = (j: Job) => [j.priority === "p1" ? 0 : 1, j.takeable ? 0 : 1, j.facts.late ? 0 : 1, j.facts.guestWaitingSince ? 0 : 1, AT_WORK[j.status], PRIORITY_RANK[j.priority]];
  const ra = rank(a);
  const rb = rank(b);
  for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i]! - rb[i]!;
  return (a.dueAt ?? "9").localeCompare(b.dueAt ?? "9") || a.key.localeCompare(b.key, undefined, { numeric: true });
}

export type JobGroup = { key: string; name: string; jobs: Job[]; toPickUp: number; late: number; guestsWaiting: number; urgentNobody: number };

/** Display "Group by": none (one group), each team, or each case ("VIE-NEU-101 · C-124"). Groups with what needs a move first: late, to pick up, a guest waiting, urgent with nobody. */
export function groupsOf(jobs: Job[], by: GroupBy): JobGroup[] {
  const keyOf = (j: Job): [string, string] =>
    by === "team" ? [teamKey(j), j.team.name] : by === "case" ? (j.case ? [j.case.id, `${j.place.label} · ${j.case.key}`] : [`p:${j.place.label}`, `Planned · ${j.place.label}`]) : ["all", "All jobs"];
  const map = new Map<string, JobGroup>();
  for (const j of jobs) {
    const [key, name] = keyOf(j);
    const g = map.get(key) ?? { key, name, jobs: [], toPickUp: 0, late: 0, guestsWaiting: 0, urgentNobody: 0 };
    g.jobs.push(j);
    if (j.takeable) g.toPickUp++;
    if (j.facts.late) g.late++;
    // An urgent job nobody has is said once, as that (its guest waits too, "1 urgent, nobody yet").
    if (j.priority === "p1" && !personName(j)) g.urgentNobody++;
    else if (j.facts.guestWaitingSince) g.guestsWaiting++;
    map.set(key, g);
  }
  return [...map.values()].sort((a, b) => b.late - a.late || b.toPickUp - a.toPickUp || b.guestsWaiting - a.guestsWaiting || b.urgentNobody - a.urgentNobody || a.name.localeCompare(b.name));
}

/** Where a card may be dragged: only your own job, along the moves the api allows (Done included). */
export function moveTargets(j: Pick<Job, "mine" | "status">): TicketStatus[] {
  if (!j.mine) return [];
  return TICKET_TRANSITIONS[j.status].filter((s) => s !== "cancelled" && s !== j.status);
}

/** Rows of the side panel: each person, team or priority with how many jobs, the most first; nobody, then you, first among people. */
export function countsBy(jobs: Job[], kind: "people" | "teams" | "priorities"): { value: string; label: string; count: number; you?: boolean }[] {
  const map = new Map<string, { value: string; label: string; count: number; you?: boolean }>();
  for (const j of jobs) {
    const [value, label] = kind === "people" ? [personKey(j), j.mine ? "You" : (personName(j) ?? "Nobody yet")] : kind === "teams" ? [teamKey(j), j.team.name] : [j.priority, PRIORITY_LABEL[j.priority]];
    const row = map.get(value) ?? { value, label, count: 0, ...(kind === "people" && j.mine ? { you: true } : {}) };
    row.count++;
    map.set(value, row);
  }
  const rows = [...map.values()];
  if (kind === "priorities") return rows.sort((a, b) => PRIORITY_RANK[a.value as Priority] - PRIORITY_RANK[b.value as Priority]);
  const first = (r: { value: string; you?: boolean }) => (r.value === NOBODY ? 0 : r.you ? 1 : 2);
  return rows.sort((a, b) => first(a) - first(b) || b.count - a.count || a.label.localeCompare(b.label));
}

/** The map's cities: where the viewer's own work is first (their move, then their jobs), then where most jobs are, then where something is late or a guest waits. */
export function citiesOf(view: Pick<JobsView, "jobs" | "buildings">): string[] {
  const cities = [...new Set(view.buildings.map((b) => b.city))];
  const score = (c: string) => {
    const here = view.jobs.filter((j) => j.place.city === c);
    return [here.filter((j) => j.takeable || j.mine).length, here.length, here.filter((j) => j.facts.late || j.facts.guestWaitingSince).length];
  };
  return cities.sort((a, b) => {
    const [sa, sb] = [score(a), score(b)];
    return sb[0]! - sa[0]! || sb[1]! - sa[1]! || sb[2]! - sa[2]! || a.localeCompare(b);
  });
}

/** A building's marker: how many jobs, and the one thing that matters most there, in words. */
export function buildingSummary(jobs: Job[]): { count: number; urgent: boolean; fact: string | null; forYou: number } {
  const untakenUrgent = jobs.filter((j) => j.priority === "p1" && !personName(j)).length;
  const late = jobs.filter((j) => j.facts.late).length;
  const forYou = jobs.filter((j) => j.takeable).length;
  const waiting = jobs.filter((j) => j.facts.guestWaitingSince).length;
  const hold = jobs.filter((j) => j.status === "blocked").length;
  const fact = untakenUrgent ? `${untakenUrgent} urgent, nobody yet` : late ? `${late} late` : waiting ? `${waiting} ${waiting === 1 ? "guest" : "guests"} waiting` : hold ? `${hold} on hold` : null;
  return { count: jobs.length, urgent: untakenUrgent > 0 || late > 0, fact, forYou };
}

/** "20:05" today, "Sat 12:00" another day (the viewer's clock). */
export function dueLabel(iso: string, now: Date): string {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === now.toDateString() ? time : `${d.toLocaleDateString("en-GB", { weekday: "short" })} ${time}`;
}

/** "12 min", "2 h": how long a guest has waited, or since a phone last said where it is. */
export function since(iso: string, now: Date): string {
  const min = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60_000));
  return min < 60 ? `${min} min` : `${Math.round(min / 60)} h`;
}

/**
 * Why a job is on hold, as its card says it: the reason given (or that none was), and how long once
 * it is a day or more ("Waiting for the owner to approve €640 · 2 d").
 */
export function holdLine(j: Pick<Job, "facts">, now: Date): string {
  const reason = j.facts.onHold?.reason ?? "On hold, no reason given";
  const since = j.facts.onHold?.since;
  const days = since ? Math.floor((now.getTime() - new Date(since).getTime()) / 86_400_000) : 0;
  return days >= 1 ? `${reason} · ${days} d` : reason;
}

/** The chip on a job that cannot move: what holds it ("Blocked by SF-207", "Waits for: part, arrives Mon"); null when nothing does. */
export function holdChip(j: Pick<Job, "status" | "hold" | "holdReason" | "blockedBy">, now: Date, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone): string | null {
  if (j.blockedBy) return `Blocked by ${j.blockedBy.key}`;
  if (j.status !== "blocked") return null;
  const h = j.hold;
  switch (h?.kind) {
    case "part":
      return `Waits for: ${h.part}${h.arrives ? `, arrives ${phaseDay(h.arrives, now, timeZone)}` : ""}`;
    case "job":
      return `Blocked by ${h.ticketKey}`;
    case "owner":
      return "Waits for: the owner's OK";
    case "other":
      return `Waits for: ${h.text}`;
    default:
      return j.holdReason ? `On hold: ${j.holdReason}` : "On hold";
  }
}
