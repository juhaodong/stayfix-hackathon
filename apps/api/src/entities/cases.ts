import { defineEntity, p, type InferEntity } from "@mikro-orm/core";
import type { Actor, PlanDepartment, CaseKind, CaseStatus, DecisionDecider, DecisionKind, DecisionStatus, HandoverKind, Hold, PlaybookProgress, Priority, Severity, SuggestedChange, SuggestionStatus, TeamKind, TicketScope, TicketStatus } from "@stayfix/contracts";
import { PersonSchema } from "./people.js";
import { UnitSchema } from "./places.js";
import { ConversationSchema } from "./rooms.js";
import { ReservationSchema } from "./stays.js";

/** Cases: a guest's problem, its jobs (tickets) and Fixie's suggested changes. */

export const CaseSchema = defineEntity({
  name: "Case",
  tableName: "guest_case",
  properties: {
    id: p.string().primary(),
    /** The case's own short number: "C-142", from `case_key_seq`; a group is named by it with the apartment. */
    key: p.string().unique(),
    conversation: () => p.manyToOne(ConversationSchema),
    /** Null for a problem a team found (origin "team"). */
    reservation: () => p.manyToOne(ReservationSchema).nullable(),
    unit: () => p.manyToOne(UnitSchema),
    /** "guest": a guest reported it in the chat. "team": a team found it (a lift, a leak at cleaning). */
    origin: p.string().$type<"guest" | "team">().default("guest"),
    /** The problem concerns the whole building of `unit`, not the apartment. */
    wholeBuilding: p.boolean().default(false),
    /** A guest's problem, or a paper asked for without one. */
    kind: p.string().$type<CaseKind>().default("problem"),
    /** The playbook the problem follows; null for a document request. */
    playbookId: p.string().nullable(),
    /** The published revision the case followed; null: the playbook in code. */
    playbookRevision: p.integer().nullable(),
    severity: p.string().$type<Severity>(),
    status: p.string().$type<CaseStatus>(),
    summary: p.text(),
    guestStatus: p.text().nullable(),
    /** The status line is to be read as written (safety instructions): never translated. */
    guestStatusAsWritten: p.boolean().default(false),
    /** The guest tried the self-help steps before people took over: only then "Thanks for trying.". */
    guestTried: p.boolean().default(false),
    /** The values filled into the status line, masked when it is translated (see message `filledValues`). */
    guestStatusValues: p.json<string[]>().nullable(),
    /** When the concierge last gave the guest the apartment's steps to try; read by `tryingSteps`. */
    stepsHandedAt: p.datetime().nullable(),
    /** Where the case is in its playbook: the Work tab's "Playbook", written with the events that move it. Team only. */
    playbookTrace: p.json<PlaybookProgress>().nullable(),
    createdAt: p.datetime().onCreate(() => new Date()),
    updatedAt: p.datetime().onCreate(() => new Date()).onUpdate(() => new Date()),
  },
});
export type Case = InferEntity<typeof CaseSchema>;

export const TicketSchema = defineEntity({
  name: "Ticket",
  // One ticket per playbook step per case, even when two escalations race.
  uniques: [
    {
      name: "ticket_case_step_unique",
      expression: "create unique index ticket_case_step_unique on ticket (case_id, playbook_step) where playbook_step is not null",
    },
  ],
  properties: {
    id: p.string().primary(),
    key: p.string().unique(),
    case: () => p.manyToOne(CaseSchema).nullable(),
    title: p.string(),
    description: p.text(),
    team: p.string().$type<TeamKind>(),
    /** Who has it. */
    assignee: () => p.manyToOne(PersonSchema).nullable().eager(),
    scope: p.json<TicketScope>(),
    status: p.string().$type<TicketStatus>(),
    priority: p.string().$type<Priority>(),
    dueAt: p.datetime().nullable(),
    slaBreachedAt: p.datetime().nullable(),
    eta: p.datetime().nullable(),
    /** The `eta` that passed with the work not started, once marked. Equal to `eta` while that time is missed; a new time re-arms it. */
    etaMissedFor: p.datetime().nullable(),
    playbookStep: p.string().nullable(),
    guestFacing: p.boolean().default(false),
    costEstimateEur: p.integer().nullable(),
    /** The latest ask to the owner about this job's cost (the decision holds it; loaded with the ticket). */
    ownerDecision: () => p.manyToOne(DecisionSchema).nullable().eager().strategy("select-in"),
    /** Only on the "asked for a person" ticket: why the guest needs a person. */
    handoverKind: p.string().$type<HandoverKind>().nullable(),
    /** The cleaning and repair plan's number for an entry imported from it. */
    jobId: p.integer().nullable().unique(),
    department: p.string().$type<PlanDepartment>().default("maintenance"),
    /** YYYY-MM-DD, local to the apartment. */
    scheduledDate: p.string().nullable(),
    /** HH:MM, local to the apartment. */
    scheduledTime: p.string().nullable(),
    finishedAt: p.datetime().nullable(),
    /** What the person who did the work wrote. */
    notes: p.text().nullable(),
    /** Who the plan gives it to, by name (a cleaner, a technician company). */
    assignees: p.json<string[]>().default([]),
    reservation: () => p.manyToOne(ReservationSchema).nullable(),
    /** On hold: what it waits for. */
    hold: p.json<Hold>().nullable(),
    /** A sub-job's parent job (an id, so parent and child do not load each other). */
    parentId: p.string().nullable().index(),
    /** While this sub-job is open, its parent is on hold. */
    blocksParent: p.boolean().default(false),
    /** The status it had when put on hold, to go back to when what it waits for is done. */
    heldFrom: p.string().$type<TicketStatus>().nullable(),
    /** The person left with it still open; cleared when the work starts again or ends. */
    visitEndedAt: p.datetime().nullable(),
    createdBy: p.json<Actor>(),
    createdAt: p.datetime().onCreate(() => new Date()),
    updatedAt: p.datetime().onCreate(() => new Date()).onUpdate(() => new Date()),
  },
});
export type Ticket = InferEntity<typeof TicketSchema>;

/**
 * Somebody must say yes or no before something goes on: the owner on a repair above their
 * limit, a colleague on a refund. The job keeps its own status; this holds the ask and its answer.
 */
export const DecisionSchema = defineEntity({
  name: "Decision",
  properties: {
    id: p.string().primary(),
    kind: p.string().$type<DecisionKind>(),
    case: () => p.manyToOne(CaseSchema).nullable(),
    /** The job (owner_cost); a plain id, so the ticket and its decision do not load each other in a loop. */
    ticketId: p.string().nullable().index(),
    /** The reservation the money is for (refund): the stay's total is locked and read by it. */
    reservationId: p.string().nullable().index(),
    title: p.string(),
    decider: p.string().$type<DecisionDecider>(),
    deciderId: p.string().nullable(),
    waitingFor: p.json<{ id: string; name: string }[]>().default([]),
    askedBy: p.json<Actor>(),
    askedAt: p.datetime(),
    limitCents: p.integer().nullable(),
    amountCents: p.integer(),
    currency: p.string().$type<"EUR">().default("EUR"),
    /** A refund: the stay's other refunds, given or waiting, when it was asked. */
    alreadyCents: p.integer().nullable(),
    reason: p.text(),
    facts: p.text().nullable(),
    dueAt: p.datetime().nullable(),
    status: p.string().$type<DecisionStatus>().index(),
    outcome: p.string().$type<"approved" | "declined">().nullable(),
    note: p.text().nullable(),
    decidedBy: p.json<Actor>().nullable(),
    decidedAt: p.datetime().nullable(),
    remindedAt: p.datetime().nullable(),
  },
});
export type Decision = InferEntity<typeof DecisionSchema>;

/** A ticket change the dispatcher agent proposed; a person accepts or dismisses it. */
export const SuggestionSchema = defineEntity({
  name: "Suggestion",
  tableName: "ticket_suggestion",
  properties: {
    id: p.string().primary(),
    case: () => p.manyToOne(CaseSchema),
    ticket: () => p.manyToOne(TicketSchema).nullable(),
    change: p.json<SuggestedChange>(),
    reason: p.text(),
    status: p.string().$type<SuggestionStatus>().index(),
    createdBy: p.json<Actor>(),
    createdAt: p.datetime().onCreate(() => new Date()),
    resolvedBy: p.json<Actor>().nullable(),
    resolvedAt: p.datetime().nullable(),
    resultTicket: () => p.manyToOne(TicketSchema).nullable(),
  },
});
export type Suggestion = InferEntity<typeof SuggestionSchema>;

export type AppointmentStatus = "offered" | "booked" | "missed" | "cancelled" | "done";
export type VisitOption = { start: string; end: string };

/**
 * A job's visit: one row per job, the read model of its `appointment.*` events. Only VisitsService
 * writes it. `options` are the times the technician offered while the guest has not picked one.
 */
export const AppointmentSchema = defineEntity({
  name: "Appointment",
  properties: {
    id: p.string().primary(),
    ticket: () => p.oneToOne(TicketSchema).owner().unique(),
    case: () => p.manyToOne(CaseSchema).nullable(),
    /** Who comes: a technician company or a colleague; null when the job has nobody yet. */
    person: () => p.manyToOne(PersonSchema).nullable(),
    start: p.datetime().nullable(),
    end: p.datetime().nullable(),
    options: p.json<VisitOption[]>().nullable(),
    /** How they get in: the guest lets them in, or the key; null until the guest said. */
    entry: p.string().$type<"guest_in" | "key">().nullable(),
    entryAsked: p.boolean().default(false),
    /** Nobody stays then: the technician uses the key, no guest is asked. */
    nobodyStays: p.boolean().default(false),
    status: p.string().$type<AppointmentStatus>().index(),
    /** The colleague's note on the offer ("weekend surcharge"): team only. */
    note: p.string().nullable(),
    remindedAt: p.datetime().nullable(),
    createdAt: p.datetime().onCreate(() => new Date()),
    updatedAt: p.datetime().onCreate(() => new Date()).onUpdate(() => new Date()),
  },
});
export type Appointment = InferEntity<typeof AppointmentSchema>;
