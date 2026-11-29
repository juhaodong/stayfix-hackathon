import { PlanDepartment } from "./world.js";
import { z } from "zod";
import { BoardScope } from "./console.js";
import { TeamKind } from "./team.js";
import { Priority, TicketStatus } from "./ticket.js";
import { Hold, JobPhaseView } from "./job-phase.js";

/**
 * The Board page: every job (ticket) as a card in a column by its state, and the same jobs
 * on a map of one city. `GET /jobs` (`JobsView` in case-view.ts), asked like the case
 * board (scope, the viewer's team, a partner's own manager). The viewer is the x-staff-id caller.
 */
export const JobsQuery = z.object({
  scope: BoardScope.default("all"),
  /** The viewer's team, for scope "team". */
  team: TeamKind.optional(),
  /** Only apartments this manager runs (a partner sees only their own). */
  manager: z.string().optional(),
  /** Only jobs in this city (the map shows one city at a time); the buildings are all the viewer's. */
  city: z.string().optional(),
  /** Only repairs (`maintenance`) or only cleanings (`housekeeping`); absent: both. */
  department: PlanDepartment.optional(),
});
export type JobsQuery = z.infer<typeof JobsQuery>;

export const BoardJob = z.object({
  id: z.string(),
  /** SF-123 */
  key: z.string(),
  title: z.string(),
  /** A repair or a cleaning (the cleaning and repair plan's department). */
  department: PlanDepartment.optional(),
  /** The day it is planned for (YYYY-MM-DD) and the time (HH:MM), local to the apartment. */
  scheduledDate: z.string().nullable().optional(),
  scheduledTime: z.string().nullable().optional(),
  status: TicketStatus,
  priority: Priority,
  dueAt: z.iso.datetime().nullable(),
  /** Open, not on hold, and past its due time or SLA. */
  late: z.boolean(),
  /** The team that owns it; `id` null when no team of that kind serves the apartment. */
  team: z.object({ id: z.string().nullable(), name: z.string(), kind: TeamKind }),
  /** The person who has it, by name. */
  assignee: z.string().nullable(),
  /** It is the viewer's own job. */
  mine: z.boolean(),
  /** Nobody has it, it is to do, and it belongs to one of the viewer's teams: "Take it". */
  takeable: z.boolean(),
  place: z.object({
    /** The apartment code, or for a whole building its address. */
    label: z.string(),
    buildingId: z.string().nullable(),
    buildingName: z.string().nullable(),
    city: z.string(),
  }),
  /** The case it is part of (the card opens it). Null for a ticket without a case. */
  case: z
    .object({
      id: z.string(),
      key: z.string(),
      conversationId: z.string(),
      title: z.string(),
      /** How many of the case's jobs are done, of all of them (cancelled ones left out). */
      jobs: z.object({ done: z.number().int(), total: z.number().int() }).optional(),
    })
    .nullable(),
  /** The case's guest wrote and nobody has answered since then. */
  guestWaitingSince: z.iso.datetime().nullable(),
  /** On hold: the reason given (null when none was given). */
  holdReason: z.string().nullable(),
  /** On hold: what it waits for, when one was given. */
  hold: Hold.nullable().optional(),
  /** The phase every surface names the job by (`jobPhase`). */
  phase: JobPhaseView.optional(),
  /** A sub-job's parent; the job's own sub-jobs; what holds it and what it holds. */
  parent: z.object({ id: z.string(), key: z.string(), title: z.string() }).nullable().optional(),
  subJobs: z.array(z.object({ id: z.string(), key: z.string(), title: z.string(), status: TicketStatus, person: z.string().nullable(), blocksParent: z.boolean() })).optional(),
  blockedBy: z.object({ id: z.string(), key: z.string() }).nullable().optional(),
  blocks: z.object({ id: z.string(), key: z.string() }).nullable().optional(),
  doneAt: z.iso.datetime().nullable(),
  /** Who runs the apartment (Arbio, or a partner such as Isar Homes). */
  manager: z.object({ id: z.string(), name: z.string() }).nullable(),
});
export type BoardJob = z.infer<typeof BoardJob>;

/** A building on the map. */
export const MapBuilding = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  address: z.string(),
  lat: z.number(),
  lng: z.number(),
  /** The part of the city ("Berlin Mitte") and how many apartments it has, for the building's list; absent from older servers. */
  area: z.string().optional(),
  apartments: z.number().int().optional(),
});
export type MapBuilding = z.infer<typeof MapBuilding>;

/**
 * A technician on the map: only while they share their location (their own choice, off
 * until they turn it on) and are on duty or have a job, only to their team and its leads, never to
 * guests or owners. Only the latest position is kept.
 */
export const TechnicianOnMap = z.object({
  staffId: z.string(),
  name: z.string(),
  teamName: z.string(),
  lat: z.number(),
  lng: z.number(),
  /** When the phone last said where it is. */
  at: z.iso.datetime(),
  /** The job they are on (in progress) or heading to (accepted). */
  job: z.object({ key: z.string(), title: z.string(), status: TicketStatus, buildingId: z.string().nullable(), eta: z.iso.datetime().nullable() }).nullable(),
  /** They are at this building (within about 150 m). */
  atBuildingId: z.string().nullable(),
});
export type TechnicianOnMap = z.infer<typeof TechnicianOnMap>;

/** A technician turns sharing their location on or off (their own choice; off until they turn it on). */
export const SetLocationSharing = z.object({ on: z.boolean() });
export type SetLocationSharing = z.infer<typeof SetLocationSharing>;

/** The phone says where it is (about once a minute while sharing). */
export const ReportLocation = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy: z.number().nonnegative().optional() });
export type ReportLocation = z.infer<typeof ReportLocation>;

/** A colleague's phone reports its position this often while sharing and on duty. */
export const LOCATION_REPORT_MS = 60_000;
/** ...and this often while on the way to a guest who sees them. */
export const LOCATION_REPORT_ON_THE_WAY_MS = 15_000;
/** A position older than this is not shown to the guest. */
export const ON_THE_WAY_FRESH_MS = 10 * 60_000;
/** After "On my way" the guest sees the person coming until they start the work, at most this long after the time they gave... */
export const ON_THE_WAY_AFTER_MS = 60 * 60_000;
/** ...and never longer than this after the tap. */
export const ON_THE_WAY_MAX_MS = 3 * 60 * 60_000;

/** What the console knows about the signed-in person's location sharing. */
export const MyLocation = z.object({
  sharing: z.boolean(),
  /** On duty or has a job: a position is kept only then. */
  onDuty: z.boolean(),
  /** When the last position was kept. */
  at: z.iso.datetime().nullable(),
  /** On the way to a guest who sees where they are: the phone reports more often. */
  onTheWay: z.boolean().optional(),
  /** The job they tapped "On my way" for, while that still holds (`ticket.id`). */
  onTheWayTo: z.string().nullable().optional(),
});
export type MyLocation = z.infer<typeof MyLocation>;

/** What a cleaner, a technician or Field Ops can report from the apartment (`POST /jobs/:key/report`). */
export const FieldProblem = z.enum(["guests_still_inside", "not_ready_on_time", "damage", "missing_or_broken", "smoke_detector", "other"]);
export type FieldProblem = z.infer<typeof FieldProblem>;

export const FIELD_PROBLEM_LABEL: Record<FieldProblem, string> = {
  guests_still_inside: "Previous guests still inside",
  not_ready_on_time: "Not ready in time for the next guests",
  damage: "Damage",
  missing_or_broken: "Something missing or broken",
  smoke_detector: "Smoke detector beeping, no spare battery",
  other: "Something else",
};

/** Problems that reach the guest in the flat or arriving today: Guest Communication is asked to tell them. */
export const GUEST_AFFECTING_PROBLEMS: readonly FieldProblem[] = ["guests_still_inside", "not_ready_on_time"];

/**
 * A report from the apartment. It lands in the job's case group as a team note; a job without a case
 * gets a team case at the apartment, for that city's Property Management. `blocks`: the work cannot go
 * on, so the job goes on hold with this reason. `photo` is a data URL (an image up to 5 MB).
 */
export const FieldReport = z
  .object({
    problem: FieldProblem,
    text: z.string().trim().max(2000).default(""),
    photo: z.string().startsWith("data:image/").optional(),
    blocks: z.boolean().default(false),
  })
  .refine((r) => r.problem !== "other" || r.text.length > 0, { message: "Say what is wrong", path: ["text"] });
export type FieldReport = z.infer<typeof FieldReport>;

/** The answer to a report: the case it went into (the job's own, or the team case opened for it). */
export const FieldReportResult = z.object({ caseId: z.string(), opened: z.boolean(), onHold: z.boolean() });
export type FieldReportResult = z.infer<typeof FieldReportResult>;

/** `GET /jobs/:key/place`: what the person doing a job needs of its apartment: where it is and how to get in. */
export const JobPlace = z.object({
  unitId: z.string(),
  unitCode: z.string(),
  name: z.string(),
  address: z.string(),
  entrance: z.string().nullable(),
  whereInBuilding: z.string().nullable(),
  point: z.object({ lat: z.number(), lng: z.number() }).nullable(),
  steps: z.array(z.object({ title: z.string(), text: z.string(), code: z.object({ which: z.enum(["door", "keybox", "wifi"]), label: z.string() }).nullable() })),
});
export type JobPlace = z.infer<typeof JobPlace>;
