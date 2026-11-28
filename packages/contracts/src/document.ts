import { z } from "zod";
import { Actor } from "./ticket.js";

/**
 * Documents Fixie writes for a case. A document is built from the
 * case's own record by a template, never free-form: the same facts always give the same paper.
 * Nothing leaves the team without a person: only the repair order (to the team) and the case file (a
 * record) are finished by the system, the cost approval mirrors the owner's approval request, and
 * every other paper waits for a person's OK (needs_ok, or draft for an incident report, an apartment
 * change, a compensation) and goes out only when they send it.
 */
export const DocumentKind = z.enum([
  "repair_order", // to the team or technician, when the work is assigned
  "supplier_order", // to a supplier, once the owner has signed the cost approval
  "warranty_claim", // to whoever serviced the same appliance recently
  "case_file", // the full record with photos, when the case closes
  "cost_approval", // to the owner, when a repair is above their limit
  "incident_report", // to the owner or the partner manager, when the case closes
  "insurance_notice", // to the insurer, when the playbook asks for one
  "compensation", // to the guest, when a person decides on a refund
  "building_notice", // to every guest in the building
  "apartment_change", // to the guest, when they are moved
  "stay_confirmation", // to the guest, on request
  "landlord_confirmation", // to the guest for the registration office, on request
]);
export type DocumentKind = z.infer<typeof DocumentKind>;

export const DocumentStatus = z.enum([
  "planned", // will be written when its moment comes (an incident report before the case closes)
  "draft", // written, not ready or sent only when a person wants (an order before the owner signs, an incident report)
  "needs_ok", // waits for a person in the console
  "waiting_lead", // a refund above the manager's limit, asked by a person who is not a lead: waits for a lead's OK
  "waiting_signature", // sent, waits for the other side to sign or accept
  "sent",
  "accepted", // the guest accepted it in the app
  "signed", // the owner signed it
  "declined", // the owner said no (a cost approval); a new estimate writes a new one
  "filed", // kept as a record, sent to nobody
  "dismissed", // a person said it is not needed
]);
export type DocumentStatus = z.infer<typeof DocumentStatus>;

/**
 * How the line of a planned incident report or case file ends while the case is closed for the
 * guest but its work goes on. The api writes it; the console's row then says "When done".
 */
export const WHEN_WORK_DONE = "when the work is done.";

/**
 * How a refund is paid: the manager's terms, policy text the system does not check. One source
 * for the paper ("The card you booked with", "Within 5 working days"), the console's preview and the
 * job that pays it (due after that many working days).
 */
export const REFUND_TERMS = {
  paidTo: (who: string) => (who === "you" ? "The card you booked with" : `the card ${who} booked with`),
  workingDays: 5,
} as const;

export const DocumentAudience = z.enum(["team", "supplier", "owner", "guest", "insurer", "record"]);
export type DocumentAudience = z.infer<typeof DocumentAudience>;

const heading = { heading: z.string().nullable().default(null) };

/** The parts a paper is made of, in reading order. The console and a PDF render the same list. */
export const DocumentSection = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text"), ...heading, paragraphs: z.array(z.string()) }),
  z.object({ kind: z.literal("facts"), ...heading, rows: z.array(z.object({ label: z.string(), value: z.string() })) }),
  /** Amounts in euro cents. The last row is the total. */
  z.object({ kind: z.literal("money"), ...heading, rows: z.array(z.object({ label: z.string(), cents: z.number().int() })) }),
  z.object({ kind: z.literal("times"), ...heading, rows: z.array(z.object({ when: z.string(), text: z.string() })) }),
  z.object({ kind: z.literal("photos"), ...heading, items: z.array(z.object({ attachmentId: z.string().nullable(), caption: z.string() })) }),
  z.object({ kind: z.literal("note"), ...heading, lines: z.array(z.string()) }),
  z.object({ kind: z.literal("signatures"), rows: z.array(z.object({ role: z.string(), name: z.string().nullable(), signedAt: z.iso.datetime().nullable() })) }),
]);
export type DocumentSection = z.infer<typeof DocumentSection>;

export const DocumentBody = z.object({
  /** Who issues it: the manager of the apartment. */
  issuer: z.string(),
  /** "SF-315 · CA-1" */
  number: z.string(),
  title: z.string(),
  dateLine: z.string(),
  to: z.object({ name: z.string(), line: z.string() }),
  about: z.object({ name: z.string(), line: z.string() }),
  sections: z.array(DocumentSection),
  /** How it was made: "Written by Fixie from case SF-315 and the management contract." */
  footer: z.string(),
});
export type DocumentBody = z.infer<typeof DocumentBody>;

export const Document = z.object({
  id: z.string(),
  caseId: z.string().nullable(),
  unitId: z.string().nullable(),
  kind: DocumentKind,
  status: DocumentStatus,
  audience: DocumentAudience,
  /** As listed in the case: "Cost approval, €640". */
  title: z.string(),
  /** One sentence for the list: "Sent to K. Brandt at 19:40. Not signed yet." */
  line: z.string(),
  body: DocumentBody,
  createdBy: Actor,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  sentAt: z.iso.datetime().nullable(),
  /** Signed by the owner, or accepted by the guest. */
  signedAt: z.iso.datetime().nullable(),
  /** The person who gave the OK or dismissed it. */
  decidedBy: Actor.nullable(),
  /** The last time a person reminded the other side to sign. */
  remindedAt: z.iso.datetime().nullable(),
  /** Since when it waits for a person: when it became sendable (an order once the owner signed), not when it was first written. */
  waitingSince: z.iso.datetime().nullable().optional(),
  /** What it is written for: the job's ticket id (a warranty claim), `<ticketId>@<asked at>` (a cost approval). */
  ref: z.string().nullable().optional(),
  /** A refund's amount once a person set it (asked or sent), in cents. */
  amountCents: z.number().int().nullable().optional(),
  /** The decision it holds (a refund above the limit), answered with `POST /decisions/:id/decide`. */
  decisionId: z.string().nullable().optional(),
  /** A refund waiting for a lead: who asked, and the leads it waits for. */
  askedBy: Actor.nullable().optional(),
  waitingFor: z.array(z.object({ id: z.string(), name: z.string() })).nullable().optional(),
  /** The lead's note when they declined: the person who asked reads it. */
  leadNote: z.string().nullable().optional(),
  /** Asked above the limit: the asker's one sentence (why this amount) and the facts the amount rests on, for the lead. */
  askReason: z.string().nullable().optional(),
  askFacts: z.string().nullable().optional(),
  /** A sent paper for the guest that did not reach their chat ("Send it to Mei again"). */
  undelivered: z.boolean().optional(),
  /** A sent refund's job to pay, for "Reopen the job" (set per caller). */
  payJob: z.object({ id: z.string(), status: z.string() }).nullable().optional(),
  /**
   * For the caller: whether they may decide this paper now, and for a refund the manager's
   * limit and its leads. Set by the api per request; a list without a caller has none.
   */
  decide: z
    .object({
      /** The caller may send it as it is (a lead, or a refund at or under the limit), or approve / decline it while it waits for a lead. */
      you: z.boolean(),
      /** A refund above this (cents) goes to a lead first unless the caller is one. The limit is for the booking. */
      limitCents: z.number().int().nullable(),
      /** What this booking already has: refunds sent plus refunds waiting for a lead (cents), not counting this paper. */
      alreadyCents: z.number().int().optional(),
      /** The caller leads this manager's people: their refund goes out at any amount. */
      lead: z.boolean(),
      /** Who would decide it: the manager's leads, by name. */
      leads: z.array(z.string()),
    })
    .optional(),
});
export type Document = z.infer<typeof Document>;

/** A document without its body, for lists. */
export const DocumentSummary = Document.omit({ body: true });
export type DocumentSummary = z.infer<typeof DocumentSummary>;

/**
 * The paper's verbs (POST /documents/:id/send, /dismiss, /remind, /resend): a person gives the OK (it is sent), says it is not needed, or
 * reminds the other side of a document waiting for a signature; `resend` posts a sent paper that did
 * not reach the guest's chat again (nothing else is repeated). Sending a compensation needs the
 * amount the person set.
 */
export const DecideDocument = z.object({
  /** `approve` / `decline`: a lead decides a refund that waits for them; a decline says why (`note`). */
  decision: z.enum(["send", "dismiss", "remind", "approve", "decline", "resend"]),
  /** A compensation's amount: at least €1, at most €1,000. */
  amountCents: z.number().int().min(100).max(100_000).optional(),
  /** A decline's reason, for the person who asked. */
  note: z.string().trim().min(1).max(500).optional(),
  /** Asking a lead (a refund above the limit): why this amount, in one sentence; the lead reads it. */
  reason: z.string().trim().min(1).max(500).optional(),
  /**
   * A refund's send: what the person saw and chose in the preview, sent to the guest or asked of
   * a lead. When the stay's refunds now say otherwise, nothing is written: 409 with `reread`.
   */
  expect: z.enum(["send", "ask_lead"]).optional(),
});
export type DecideDocument = z.infer<typeof DecideDocument>;

/**
 * POST /documents/:id/send (documents as verbs): a person's OK sends it; a compensation needs
 * the amount, and above the limit the one sentence for the lead. `/dismiss`, `/remind` and `/resend`
 * take no body. The service still takes `DecideDocument` inside; a lead's approve or decline is the
 * decision's (`POST /decisions/:id/decide`).
 */
export const SendDocument = DecideDocument.pick({ amountCents: true, reason: true, expect: true });
export type SendDocument = z.infer<typeof SendDocument>;

/** POST /cases/:id/documents: ask Fixie for a document the rules did not write by themselves. */
export const RequestDocument = z.object({ kind: DocumentKind });
export type RequestDocument = z.infer<typeof RequestDocument>;
