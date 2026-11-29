import { z } from "zod";
import { TeamKind } from "./team.js";
import { TicketStatus } from "./ticket.js";
import { Hold, JobPhaseView } from "./job-phase.js";
import { PlanDepartment } from "./world.js";
import { JobVisit } from "./visit.js";

/**
 * One group per case: everyone concerned is in it and sees what is said there, except a
 * team note. These are read models only, derived by the api from the case, its jobs and its room.
 */

/**
 * Who is in the group and why: the guest, Fixie, the colleagues in the room (who answer), the
 * people who have a job of the case. The owner is never a member: their answer is an event. `role` is one plain word or two
 * ("guest", "AI assistant", "guest support", "technician", "cleaner", "local team", "owner").
 */
export const GroupMember = z.object({
  id: z.string(),
  /** Staff read full names; the guest's projection carries first names only. */
  name: z.string(),
  role: z.string(),
  side: z.enum(["guest", "fixie", "team", "owner"]),
  /** A profile photo, when the person has one; else the console shows their initials. A guest's only to the team. */
  avatarUrl: z.string().optional(),
  /** This member answers the guest now. */
  answering: z.boolean().optional(),
});
export type GroupMember = z.infer<typeof GroupMember>;

/**
 * What happened in the case's work, as one compact line in the group's timeline ("Tom accepted the
 * job", "Fixed"). `kind`:
 * - `work`: a job moved (accepted, a time, started, on hold, done, reopened);
 * - `owner`: the owner was asked or decided;
 * - `decision`: a decision arose that is still open (`calloutKey` names the console's callout).
 */
export const GroupEvent = z.object({
  at: z.iso.datetime(),
  kind: z.enum(["work", "owner", "decision"]),
  text: z.string(),
  calloutKey: z.string().optional(),
  /** A job's phase changed: drawn as the job's update line (team only). */
  job: z.object({ ticketId: z.string(), key: z.string(), title: z.string(), department: PlanDepartment.optional(), phase: JobPhaseView }).optional(),
});
export type GroupEvent = z.infer<typeof GroupEvent>;

/** The group on the console's case panel: its members and its work's events. */
export const CaseGroup = z.object({
  members: z.array(GroupMember),
  events: z.array(GroupEvent),
  /**
   * The case's jobs as the people who do them act on them in the group (accept, a time, on
   * hold with a reason, done), the hand-over and cancelled ones left out.
   */
  jobs: z
    .array(
      z.object({
        ticketId: z.string(),
        ticketKey: z.string(),
        title: z.string(),
        /** The job's kind of team: guest communication's work is answering, not a job in the group's sense. */
        team: TeamKind.optional(),
        status: TicketStatus,
        assignee: z.string().nullable(),
        eta: z.iso.datetime().nullable(),
        blockReason: z.string().nullable(),
        /** The visit booked for it: the group's job card shows it. */
        visit: JobVisit.nullable().optional(),
        description: z.string().optional(),
        department: PlanDepartment.optional(),
        priority: z.enum(["p1", "p2", "p3", "p4"]).optional(),
        assigneeId: z.string().nullable().optional(),
        /** Who has it is an outside company or cleaner. */
        external: z.boolean().optional(),
        guestFacing: z.boolean().optional(),
        hold: Hold.nullable().optional(),
        /** On hold: the status it had before, where "Back on" returns it. */
        heldFrom: TicketStatus.nullable().optional(),
        phase: JobPhaseView.optional(),
        parentId: z.string().nullable().optional(),
        blocksParent: z.boolean().optional(),
      }),
    )
    .optional(),
});
export type CaseGroup = z.infer<typeof CaseGroup>;

/**
 * A group's row in the console's list: the last message with its sender, and the times of the
 * latest messages others wrote after the viewer's own last one (the console counts the unread
 * against what the viewer has opened).
 */
export const GroupActivity = z.object({
  conversationId: z.string(),
  last: z.object({ who: z.string(), text: z.string(), at: z.iso.datetime(), teamOnly: z.boolean() }).nullable(),
  /** Newest first, at most 20. */
  unreadAt: z.array(z.iso.datetime()),
});
export type GroupActivity = z.infer<typeof GroupActivity>;

/** A member's role as the guest app names it in the guest's language. */
export const GuestRole = z.enum(["guest", "assistant", "support", "technician", "cleaner", "local_team", "owner"]);
export type GuestRole = z.infer<typeof GuestRole>;

/**
 * The group as the guest sees it: members by first name and role, and what happened in the work
 * the guest waits for, as facts the guest app says in the guest's language (no amounts, no teams,
 * no notes, no part names). `who` is a first name, or null for "the technician".
 */
export const GuestGroup = z.object({
  /** The group's name for the guest: the building's street address and the case's number, "Linienstraße 112 · C-142". */
  name: z.string().optional(),
  members: z.array(z.object({ name: z.string(), role: GuestRole, side: z.enum(["guest", "fixie", "team", "owner"]) })),
  events: z.array(
    z.object({
      at: z.iso.datetime(),
      kind: z.enum(["accepted", "arrives", "started", "on_hold", "resumed", "done", "confirmed"]),
      who: z.string().nullable(),
      role: GuestRole,
      /** "17:22", in the apartment's time: when they arrive. */
      time: z.string().optional(),
      /** What the work is on hold for, when it still is: a part, or an approval. */
      waitsFor: z.enum(["part", "approval"]).optional(),
      /** YYYY-MM-DD, local to the apartment: the day the part arrives. */
      until: z.iso.date().optional(),
    }),
  ),
});
export type GuestGroup = z.infer<typeof GuestGroup>;
