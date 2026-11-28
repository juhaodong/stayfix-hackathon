/** The facts' shapes (`read/facts.ts`): what is true about a case and its jobs, loaded once by `loadFacts`. */
import type * as C from "@stayfix/contracts";
import { type RefundMark } from "../../domain/refund-ask.js";
import {
type DomainEventRow
} from "../../entities/index.js";

/**
 * The console's read models: the board of cases and
 * one case's panel. Queries only. Everything derived (stage, why a case needs the viewer, every
 * sentence) is computed here from facts, by the pure functions below and `case-view/sentences.ts`.
 */

import { GuestQuote } from "./guest.js";

/** What the case panel lists, and what the "document" reason looks at. */
export interface CaseDocuments {
  forCases(caseIds: string[]): Promise<C.DocumentSummary[]>;
  /** Cases with a paper waiting for a person's OK, open or closed: they stay in "needs you" until it is decided. */
  waitingCaseIds(): Promise<string[]>;
}

export type PhaseStep = { at: Date; job: Omit<C.JobPhaseInput, "department" | "scheduledDate" | "scheduledTime" | "ownerPending"> };

/** One ticket of a case, with what its events say about it. */
export interface TicketFacts {
  id: string;
  key: string;
  title: string;
  description: string;
  team: C.TeamKind;
  teamName: string;
  /** The team that owns it (teamFor), for its people. */
  teamId: string | null;
  assignee: string | null;
  /** Who has it, by staff id: "mine" is decided by it. Absent in hand-written facts. */
  assigneeId?: string | null;
  status: C.TicketStatus;
  eta: Date | null;
  dueAt: Date | null;
  slaBreachedAt: Date | null;
  createdAt: Date;
  guestFacing: boolean;
  playbookStep: string | null;
  /** The "asked for a person" ticket's reason; absent on other tickets. */
  handoverKind?: C.HandoverKind | null;
  ownerApproval: C.OwnerApproval | null;
  /** The latest cost estimate, in euro (null: none yet). */
  costEstimateEur?: number | null;
  ownerName: string | null;
  ownerLimitEur: number | null;
  /** When it was accepted (acknowledged) and by whom; reset when it is reopened. */
  acceptedAt: Date | null;
  acceptedBy: { name: string } | null;
  assignedAt: Date | null;
  /** The person who made the current assignment. */
  assignedBy: string | null;
  /** What the latest cost estimate said the work needs ("A new door sensor, with fitting"). */
  estimateNote: string | null;
  startedAt: Date | null;
  etaSetAt: Date | null;
  doneAt: Date | null;
  doneBy: string | null;
  /** Set while it is blocked: since when, from which status, and the reason given. */
  blockedAt: Date | null;
  blockedFrom: C.TicketStatus | null;
  blockReason: string | null;
  /** The stretches it was blocked that are over, oldest first, with the reason given. */
  blocks: { from: Date; to: Date; reason: string | null; approved?: { amountEur: number; at: Date; asked: boolean } }[];
  /** When it was opened or last reopened (to do). */
  openedAt: Date;
  /**
   * The playbook marks this work Urgent (its template's priority is the highest): a guest who
   * cannot use the apartment at all or is unsafe. From the playbook, never the ticket's
   * current priority (an SLA miss raises that).
   */
  urgent?: boolean;
  /** Its priority now. */
  priority?: C.Priority;
  /**
   * It was marked done, then the guest said it is not fixed and it came back: when it came
   * back, and who marked it done when. Cleared once the job moves again (accepted, a time, done).
   */
  notFixed?: { at: Date; doneAt: Date | null; doneBy: string | null } | null;
  /**
   * The last time it was brought back after it was done, kept after it moves on (one line of
   * history on the checklist): who marked it done and when, when, and whether the guest said it.
   */
  lastReopen?: { doneAt: Date; doneBy: string | null; at: Date; byGuest: boolean } | null;
  /** What the guest wrote that reopened it: their message at or just before the reopening. */
  /** The plan's department and day, and what it waits for on hold. */
  department?: C.PlanDepartment;
  parentId?: string | null;
  blocksParent?: boolean;
  /** Who has it is an outside company or cleaner (not one of our people). */
  assigneeExternal?: boolean;
  scheduledDate?: string | null;
  scheduledTime?: string | null;
  hold?: C.Hold | null;
  visitEndedAt?: Date | null;
  /** The job as it stood after each event that can change its phase, oldest first. */
  phaseLog?: PhaseStep[];
  /** What the guest answered, in English, marked when translated. */
  guestAnswer?: { text: string; original?: string; from?: string } | null;
}

/** Everything the derivations and sentences read about one case. */
export interface CaseFacts {
  id: string;
  /** The case's short number: "C-142". */
  key: string;
  origin: "guest" | "team";
  kind: C.CaseKind;
  playbookId: string | null;
  /** Short, the problem only: the playbook's title, or the summary for "other". */
  title: string;
  summary: string;
  status: C.CaseStatus;
  createdAt: Date;
  updatedAt: Date;
  closedAt: Date | null;
  closedBy: C.Actor | null;
  solvedByFixie: boolean;
  wholeBuilding: boolean;
  place: string;
  /** The case's own apartment (for a whole-building case too). */
  unitId: string;
  unitCode: string;
  city: string;
  timeZone: string;
  managerId: string;
  /** The partner manager's name (third party), shown where the stay would be. */
  partnerName: string | null;
  /** The case's guest, and how many people are in the party. */
  /** `status`: the reservation's (a cancelled or checked-out stay is not staying). */
  guest: { name: string; checkOut: Date; guests?: number; checkIn?: Date; status?: C.ReservationStatus } | null;
  conversation: { id: string; mode: C.ConversationMode; assigneeId: string | null; assigneeName: string | null; members: C.RoomMember[] };
  /** Who opened a team case. */
  opener: string | null;
  firstGuestMessage: { text: string; at: Date } | null;
  /** The guest's last words as colleagues read them. */
  lastGuestMessage: GuestQuote | null;
  /** When the guest wrote, oldest first (the time a guest asked is the time of their message). */
  guestMessageTimes?: Date[];
  /** The guest wrote and nobody has answered since (the first unanswered message). */
  unansweredSince: Date | null;
  /** "Close without the guest's answer" may be offered (`closeWithoutAnswerAllowed`). */
  closeWithoutAnswer?: boolean;
  /** What the guest wrote after Fixie asked "is it fixed?": the question, and their words as colleagues read them. */
  afterQuestion?: { question: string; at?: Date; words: GuestQuote } | null;
  tickets: TicketFacts[];
  suggestions: C.TicketSuggestion[];
  documents: C.DocumentSummary[];
  /** Next check-ins at the place (the apartment, or every apartment of the building), soonest first. */
  arrivals: { checkIn: Date; guests: number }[];
  /** The guest was moved for this case: where to and when. `place` stays the apartment with the problem. */
  movedTo: { unitCode: string; at: Date } | null;
  /** Where the case's guest is now, when that is not the case's apartment (they were moved). */
  guestNowIn: string | null;
  /**
   * The job the guest was waiting for when the move released it (the repair): the fix follows it
   * after the move until it is done or cancelled. Set only while `movedTo` is.
   */
  releasedByMove?: string | null;
  /** This case is the conversation's latest: only that one hears what the guest writes now. */
  latestInConversation?: boolean;
  /**
   * The guest asked for money and nobody has decided yet: since the first ask after the last
   * "No refund". A refund sent after it settles it too (read from `documents`).
   */
  refundMarks?: RefundMark[];
  /** Who is on duty in guest communication for this apartment's manager (decides for a guest who lives with a hold). */
  guestCommsOnDuty?: { id: string; name: string } | null;
  /** The people of that guest communication team (only one of them decides for a guest). */
  guestCommsPeople?: { id: string; name: string }[];
  /** Guests staying at the place now other than the case's guest (the next ones, once arrived after a move). */
  placeGuest?: { name: string; checkOut: Date } | null;
  /** Holds a colleague chose to leave as they are, for that stated time (`case.hold_accepted`). */
  holdsAccepted?: { ticketId: string; eta: Date; at: Date }[];
  /** Team-only lines colleagues wrote in the room after a job was reopened by the guest (was the worker asked?). */
  teamNotes?: { text: string; at: Date }[];
  /** Who is in the apartment now: the case's guest, or for a team case the guest in house. Null for a whole building. */
  staying: { name: string; checkOut: Date } | null;
  /**
   * Colleagues someone else pulled into the room (Fixie when the guest asked for a person, or a
   * colleague), still in it, oldest first, with when. People who joined by
   * themselves are not here: joining to look is not being asked.
   */
  pulledIn?: { id: string; name: string; at: Date }[];
  /**
   * What makes it worse for the guest, in their own words or Fixie's team note ("My phone is at
   * 8%"), when one says it: the row of urgent work nobody has taken says it.
   */
  urgentDetail?: string | null;
  /** The guest communication team that answers this apartment's guests (teamFor), by id. */
  guestCommsTeamId?: string | null;
}

export interface Viewer {
  staffId: string | null;
  name: string | null;
  team?: C.TeamKind;
  /** The team kinds this person leads, when the teams themselves are not known (a pure caller). */
  leads?: C.TeamKind[];
  /** The teams this person is on and leads, by id (a lead of Berlin's local team is not Munich's). */
  teamIds?: string[];
  leadTeamIds?: string[];
  /**
   * The manager this person works for (Katrin: Isar Homes; the platform's own people: Arbio). A viewer
   * without a team leads only that manager's work; a partner's work that needs someone waits for that
   * partner. Unset: every manager's.
   */
  org?: string;
}

export type EventLike = Pick<DomainEventRow, "type" | "at" | "actor" | "ticketId" | "payload">;
