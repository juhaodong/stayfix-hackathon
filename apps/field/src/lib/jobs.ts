import type { DomainEvent, JobCard, TicketStatus } from "@stayfix/contracts";

export const STATUS_WORD: Record<TicketStatus, string> = {
  todo: "To do",
  acknowledged: "Accepted",
  in_progress: "In progress",
  blocked: "On hold",
  done: "Done",
  cancelled: "Cancelled",
};

const ORDER: Record<TicketStatus, number> = { in_progress: 0, acknowledged: 1, blocked: 2, todo: 3, done: 4, cancelled: 5 };

const due = (j: Pick<JobCard, "dueAt">) => Date.parse(j.dueAt ?? "") || Number.POSITIVE_INFINITY;

/** Under way first, then accepted, on hold, to do; late or a guest waiting before the rest; then by due time. */
export function byPressing(a: JobCard, b: JobCard): number {
  const calm = (j: JobCard) => (j.facts.late ? 0 : 1) + (j.facts.guestWaitingSince ? 0 : 1);
  return ORDER[a.status] - ORDER[b.status] || calm(a) - calm(b) || due(a) - due(b) || a.key.localeCompare(b.key);
}

const planned = (j: Pick<JobCard, "scheduledDate" | "scheduledTime">) => (j.scheduledDate ? `${j.scheduledDate} ${j.scheduledTime ?? "00:00"}` : "~");

/** By the day and time it is planned for (unplanned last), then the most pressing first. */
export function bySchedule(a: JobCard, b: JobCard): number {
  return planned(a).localeCompare(planned(b)) || byPressing(a, b);
}

export function split(jobs: JobCard[]): { mine: JobCard[]; takeable: JobCard[] } {
  return { mine: jobs.filter((j) => j.mine).sort(bySchedule), takeable: jobs.filter((j) => !j.mine && j.takeable).sort(byPressing) };
}

/** "Sat 28 Nov, 11:00" for a planned job (local to the apartment, as the plan says it). */
export function plannedLine(j: Pick<JobCard, "scheduledDate" | "scheduledTime">): string | null {
  if (!j.scheduledDate) return null;
  const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${j.scheduledDate}T00:00:00Z`));
  return j.scheduledTime ? `${day}, ${j.scheduledTime}` : day;
}

const clock = (iso: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

/** "On hold: part ordered", "You said 14:30", "Due 18:00". */
export function waitLine(j: { status: TicketStatus; eta?: string | null; dueAt: string | null; facts: Pick<JobCard["facts"], "late" | "onHold"> }): string | null {
  if (j.status === "done" || j.status === "cancelled") return null;
  if (j.status === "blocked") return j.facts.onHold?.reason ? `On hold: ${j.facts.onHold.reason}` : "On hold";
  if (j.eta && (j.status === "acknowledged" || j.status === "todo")) return `You said ${clock(j.eta)}`;
  if (j.dueAt) return `${j.facts.late ? "Was due" : "Due"} ${clock(j.dueAt)}`;
  return null;
}

/** The next step of the job as its one filled button. */
export type Next = "take" | "on_my_way" | "start" | "done" | "resume" | null;

/** `onMyWay`: they tapped "On my way" for this job and it still holds, or gave the time themselves (a booked visit's time is not theirs). */
export function nextStep(j: { status: TicketStatus }, mine: boolean, takeable: boolean, onMyWay: boolean): Next {
  if (!mine) return takeable ? "take" : null;
  if (j.status === "todo") return "on_my_way";
  if (j.status === "acknowledged") return onMyWay ? "start" : "on_my_way";
  if (j.status === "in_progress") return "done";
  if (j.status === "blocked") return "resume";
  return null;
}

/** The local date as the api's day query takes it: "2026-11-28". */
export const isoDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** The job's latest time was given by `personId` (their "On my way"), not by a colleague booking a visit. */
export const gaveTimeThemselves = (timeline: readonly DomainEvent[], personId: string): boolean => {
  const last = timeline.filter((e) => e.type === "ticket.eta_set").at(-1);
  return last?.actor.type === "staff" && last.actor.staffId === personId;
};

/** Where a job of mine sits on the list: before today, today (or no day yet), or later. */
export type When = "overdue" | "today" | "later";

/** By its planned day, else its booked visit's day, else its due day; `today` is "YYYY-MM-DD" on the phone. */
export function whenOf(j: Pick<JobCard, "scheduledDate" | "dueAt" | "visit">, today: string): When {
  const at = j.visit?.start ?? j.dueAt;
  const day = j.scheduledDate ?? (at ? isoDate(new Date(at)) : null);
  if (!day || day === today) return "today";
  return day < today ? "overdue" : "later";
}
