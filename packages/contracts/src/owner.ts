import { z } from "zod";
import { AttachmentRef } from "./conversation.js";
import { Owner } from "./property.js";
import { DocumentBody } from "./document.js";
import { OwnerApproval, Priority, TicketStatus } from "./ticket.js";

/**
 * The owner portal's read model: their apartments, what is waiting for their OK, and the
 * work done. No guest names, contact details or conversations — only what the owner needs.
 */
export const OwnerUnitView = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  address: z.string(),
  city: z.string(),
  /** Occupied tonight, or free; never who. */
  occupied: z.boolean(),
  managedBy: z.string(),
  nextArrival: z.iso.datetime().nullable(),
  openIssues: z.number().int(),
  /**
   * The card's sentence when it needs one: "Free tonight. The guests were moved while the hot
   * water is repaired." (no names, never where to). Null otherwise: the card says "Guests in" / "Free tonight".
   */
  note: z.string().nullable().optional(),
  /** The apartment's time zone ("Europe/Berlin"): the portal writes its days and times in it. */
  timeZone: z.string().optional(),
  /** What is open for this apartment, newest first: the same titles and states as "Recent work". */
  open: z.array(z.object({ key: z.string(), title: z.string(), status: TicketStatus })).optional(),
});
export type OwnerUnitView = z.infer<typeof OwnerUnitView>;

export const OwnerTicketView = z.object({
  id: z.string(),
  key: z.string(),
  title: z.string(),
  description: z.string(),
  unitCode: z.string(),
  status: TicketStatus,
  priority: Priority,
  costEstimateEur: z.number().int().nullable(),
  /** With when a colleague last reminded the owner of it (the cost approval paper's reminder). */
  approval: OwnerApproval.extend({ remindedAt: z.iso.datetime().nullable().optional() }).nullable(),
  /** Photos the guest sent of the problem. */
  photos: z.array(AttachmentRef),
  /**
   * What people on the team wrote for outside the team (comments that are not internal) about the
   * current request, oldest first, redacted. Never team notes or the system's lines.
   */
  notes: z.array(z.object({ at: z.iso.datetime(), by: z.string(), text: z.string() })),
  /** Who asked for the current approval: the person who gave the estimate; only for the owner asked. */
  askedBy: z.string().nullable().optional(),
  /**
   * The viewing owner's earlier decisions on this job, one sentence each in their words: "You
   * declined €640 on Thursday at 18:36: “Too expensive.”".
   */
  earlier: z.array(z.string()).optional(),
  /**
   * The warranty of this job, in one sentence for the approval card: before the claim is sent, "The
   * boiler was serviced on 5 November. We are checking whether the warranty covers this." (from the
   * appliance's record, while a claim draft exists); sent, who was asked to pay; dismissed, nothing
   *.
   */
  warranty: z.string().nullable().optional(),
  /**
   * What the decision is about, in fixed sentences from facts: "Guests are staying there now."
   * or "Nobody is staying there right now.", and "The next guests arrive on Sat 28 Nov at 16:00." when
   * guests arrive within 7 days. Only on a request waiting for this owner.
   */
  situation: z.array(z.string()).optional(),
  /**
   * Who asks, to the owner: the managing company and what the team does, never a person's name
   * ("Arbio maintenance"); only on this owner's request.
   */
  askedByTeam: z.string().nullable().optional(),
  /**
   * After this owner's decision, while the job is open and not on hold: what happens next.
   * "You approved €980. The team goes on with the repair. They expect to go on Sat 28 Nov at 10:00."
   */
  outcome: z.string().nullable().optional(),
  /**
   * The job's short history in the owner's terms, oldest first: reported, taken, asked you,
   * your decision with your note, went on, on hold, done; only this owner's own requests.
   */
  history: z.array(z.object({ at: z.iso.datetime(), when: z.string(), text: z.string() })).optional(),
  /** The papers sent to this owner for the job (cost approval, incident report): open with GET /owners/:id/documents/:docId. */
  papers: z.array(z.object({ id: z.string(), title: z.string(), when: z.string() })).optional(),
  /** A warranty claim sent for this job, as one line of status: "Warranty claim sent to X, no answer yet.". */
  claim: z.string().nullable().optional(),
  /** The apartment's time zone: the portal writes "Asked Fri 27 Nov at 09:45" in it. */
  timeZone: z.string().optional(),
  /**
   * While the job is on hold: why, in one fixed sentence from facts only, never from anyone's free
   * text; it does not say "On hold" again, the row's word does: "You declined €640 on
   * Friday.", "The cost is not approved yet.", "The team expects to go on Sat 28 Nov at 10:00.",
   * "Paused on Friday at 09:18." Null when it is not on hold.
   */
  onHold: z.string().nullable().optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type OwnerTicketView = z.infer<typeof OwnerTicketView>;

export const OwnerOverview = z.object({
  owner: Owner,
  units: z.array(OwnerUnitView),
  awaitingApproval: z.array(OwnerTicketView),
  /** Open work and work finished in the last 30 days. */
  recent: z.array(OwnerTicketView),
});
export type OwnerOverview = z.infer<typeof OwnerOverview>;

/** GET /owners/:id/documents/:docId: a paper sent to this owner, read-only. */
export const OwnerPaper = z.object({ id: z.string(), title: z.string(), body: DocumentBody });
export type OwnerPaper = z.infer<typeof OwnerPaper>;


