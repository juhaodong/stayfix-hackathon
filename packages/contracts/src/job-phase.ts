import { z } from "zod";
import type { TicketStatus } from "./ticket.js";
import type { PlanDepartment } from "./world.js";

/** What a job on hold waits for: a part on its way, another job, the owner's OK, or something else in words. */
export const HoldKind = z.enum(["part", "job", "owner", "other"]);
export type HoldKind = z.infer<typeof HoldKind>;

export const Hold = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("part"),
    part: z.string().trim().min(1).max(200),
    /** Who ordered it ("Kowalczyk", "us"). */
    orderedBy: z.string().trim().max(200).nullable().default(null),
    /** YYYY-MM-DD, local to the apartment. */
    arrives: z.iso.date().nullable().default(null),
  }),
  /** `ticketId` is filled in by the api from the key. */
  z.object({ kind: z.literal("job"), ticketKey: z.string().min(1), ticketId: z.string().optional() }),
  z.object({ kind: z.literal("owner") }),
  z.object({ kind: z.literal("other"), text: z.string().trim().min(1).max(500) }),
]);
export type Hold = z.infer<typeof Hold>;

export const JobPhase = z.enum(["unassigned", "booked", "accepted", "on_the_way", "on_site", "on_hold", "visit_ended", "done", "cancelled"]);
export type JobPhase = z.infer<typeof JobPhase>;

/** `open` muted, `attention` tint with a dot, `hold` inverse, `done` muted text. */
export const PhaseTone = z.enum(["open", "attention", "hold", "done"]);
export type PhaseTone = z.infer<typeof PhaseTone>;

export const JobPhaseView = z.object({
  phase: JobPhase,
  label: z.string(),
  tone: PhaseTone,
  /** The moment the label names (the time, the arrival, the part's day), when it names one. */
  when: z.string().nullable(),
});
export type JobPhaseView = z.infer<typeof JobPhaseView>;

export interface JobPhaseInput {
  status: TicketStatus;
  assignee: string | null;
  department?: PlanDepartment | null;
  /** ISO: the time the person gave. */
  eta?: string | null;
  /** The plan's day and time, local to the apartment. */
  scheduledDate?: string | null;
  scheduledTime?: string | null;
  /** The person tapped "On my way" for this job and it still holds. */
  onTheWay?: boolean;
  hold?: Hold | null;
  /** The owner's OK on the cost is pending. */
  ownerPending?: boolean;
  /** ISO: the person left with the job still open. */
  visitEndedAt?: string | null;
}

const WEEK_MS = 6 * 24 * 3600_000;

function dayKey(d: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** "11:40" today, "Mon 09:00" within the week, "3 Dec 09:00" after. */
export function phaseTime(iso: string, now: Date, timeZone: string): string {
  const d = new Date(iso);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
  if (dayKey(d, timeZone) === dayKey(now, timeZone)) return time;
  const day = Math.abs(d.getTime() - now.getTime()) < WEEK_MS
    ? new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short" }).format(d)
    : new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short" }).format(d);
  return `${day} ${time}`;
}

/** "Mon" within the week, "3 Dec" after; for a YYYY-MM-DD day. */
export function phaseDay(date: string, now: Date, timeZone: string): string {
  const noon = new Date(`${date}T12:00:00Z`);
  if (date === dayKey(now, timeZone)) return "today";
  return Math.abs(noon.getTime() - now.getTime()) < WEEK_MS
    ? new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short" }).format(noon)
    : new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }).format(noon);
}

/** The plan's local day and time as an instant, near enough for a label. */
export function scheduledIso(date: string, time: string | null | undefined, timeZone: string): string {
  const guess = new Date(`${date}T${time ?? "12:00"}:00Z`);
  const local = new Date(guess.toLocaleString("en-US", { timeZone }));
  const utc = new Date(guess.toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(guess.getTime() - (local.getTime() - utc.getTime())).toISOString();
}

/** A job nobody has taken yet. */
export const NOBODY_YET = "Nobody yet";

/** "Part arrives Mon": the day a held job's part is due. */
export function partArrivesLine(arrives: string, now: Date, timeZone: string): string {
  return `Part arrives ${phaseDay(arrives, now, timeZone)}`;
}

/** The words a hold gives in a sentence ("part Mon", "Blocked by SF-207"). */
export function holdLabel(hold: Hold | null | undefined, now: Date, timeZone: string): string {
  switch (hold?.kind) {
    case "part":
      return hold.arrives ? `On hold · part ${phaseDay(hold.arrives, now, timeZone)}` : "On hold · part ordered";
    case "job":
      return `Blocked by ${hold.ticketKey}`;
    case "owner":
      return "Waiting for the owner's OK";
    default:
      return "On hold";
  }
}

/** A hold as one plain sentence, for the timeline's comment and older readers of the reason. */
export function holdText(hold: Hold): string {
  switch (hold.kind) {
    case "part": {
      const by = hold.orderedBy ? ` by ${hold.orderedBy}` : "";
      const day = hold.arrives ? new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${hold.arrives}T12:00:00Z`)) : null;
      const when = day ? `, arrives ${day}` : "";
      return `Part ordered${by}: ${hold.part}${when}.`;
    }
    case "job":
      return `Waits for ${hold.ticketKey}.`;
    case "owner":
      return "Waits for the owner's OK.";
    case "other":
      return hold.text;
  }
}

/**
 * The one phase every surface names a job by (chat lines, Work, the top bar, the Board):
 * booked → accepted with its time → on the way → on site → on hold for a reason → done, plus
 * "visit ended" while the person left with the job still open.
 */
export function jobPhase(job: JobPhaseInput, now: Date, timeZone: string): JobPhaseView {
  const at = (iso: string) => phaseTime(iso, now, timeZone);
  const planned = job.eta ?? (job.scheduledDate ? scheduledIso(job.scheduledDate, job.scheduledTime, timeZone) : null);
  switch (job.status) {
    case "done":
      return { phase: "done", label: job.department === "maintenance" ? "✓ Fixed" : "✓ Done", tone: "done", when: null };
    case "cancelled":
      return { phase: "cancelled", label: "Cancelled", tone: "done", when: null };
    case "in_progress":
      return { phase: "on_site", label: "On site", tone: "attention", when: null };
    case "blocked": {
      const hold = job.hold ?? (job.ownerPending ? { kind: "owner" as const } : null);
      const when = hold?.kind === "part" && hold.arrives ? scheduledIso(hold.arrives, "09:00", timeZone) : null;
      return { phase: "on_hold", label: holdLabel(hold, now, timeZone), tone: "hold", when };
    }
    default:
      break;
  }
  if (!job.assignee) return { phase: "unassigned", label: NOBODY_YET, tone: "open", when: null };
  if (job.visitEndedAt) {
    const back = job.eta && Date.parse(job.eta) > Date.parse(job.visitEndedAt) ? job.eta : null;
    return { phase: "visit_ended", label: back ? `Visit ended · back ${at(back)}` : "Visit ended", tone: "open", when: back };
  }
  if (job.status === "acknowledged" && job.onTheWay) {
    return { phase: "on_the_way", label: job.eta ? `On the way · ${at(job.eta)}` : "On the way", tone: "attention", when: job.eta ?? null };
  }
  if (job.status === "acknowledged") {
    return { phase: "accepted", label: planned ? `Accepted · ${at(planned)}` : "Accepted", tone: "open", when: planned };
  }
  return { phase: "booked", label: job.eta ? `Booked · ${at(job.eta)}` : "Booked", tone: "open", when: planned };
}

/** One thing a case waits for: "Haustechnik Kowalczyk to accept", "Part arrives Mon", "Your OK · refund €90". */
export const WaitingFor = z.object({
  who: z.string(),
  label: z.string(),
  /** It waits for the viewer. */
  you: z.boolean(),
  ticketKey: z.string().optional(),
});
export type WaitingFor = z.infer<typeof WaitingFor>;
