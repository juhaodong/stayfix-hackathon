import { z } from "zod";
import { CaseStatus } from "./case.js";
import { CaseStage } from "./console.js";
import { DocumentSummary } from "./document.js";
import { ReservationStatus } from "./property.js";
import { JobView } from "./case-view.js";

/** One apartment for the ops console's Apartments module and the ops assistant. Staff only. */
export const ApartmentSummary = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  city: z.string(),
  address: z.string(),
  buildingName: z.string(),
  floor: z.number().int(),
  bedrooms: z.number().int(),
  maxGuests: z.number().int(),
  owner: z.object({ id: z.string(), name: z.string(), approvalLimitEur: z.number().int() }),
  manager: z.object({ id: z.string(), name: z.string(), kind: z.enum(["first_party", "third_party"]) }),
  /** Who is in tonight (staff may see the name), or null when it's free. */
  tonight: z.object({ guestName: z.string(), reservationCode: z.string(), checkOut: z.iso.datetime(), guests: z.number().int() }).nullable(),
  nextArrival: z
    .object({
      reservationCode: z.string(),
      checkIn: z.iso.datetime(),
      guests: z.number().int(),
      /**
       * The apartment's own open work will not be done when they arrive: blocked, already late, or due
       * (or expected) after their check-in. Building-wide work and work for the stay in house do not count.
       */
      beforeWorkDone: z.boolean().optional(),
    })
    .nullable(),
  openTickets: z.number().int(),
  openCase: z
    .object({
      id: z.string(),
      summary: z.string(),
      status: CaseStatus,
      conversationId: z.string(),
      /** The problem's short title, as the case card says it: "Lift out of order". */
      title: z.string().optional(),
      stage: CaseStage.optional(),
      /** Late or blocked work, or a person waited on (a guest, a decision, a document); null when on track. */
      attention: z.enum(["late", "blocked", "waiting"]).nullable().optional(),
      /** The case card's line: "Erik arrives at 23:09. Mei Rossi knows." */
      line: z.string().optional(),
      /** The case is about the whole building, not this apartment. */
      wholeBuilding: z.boolean().optional(),
    })
    .nullable(),
  /**
   * Work still open here when the apartment has no open case of its own: the guest was moved
   * and the case closed, the repair and the check before the next arrival go on. Null or absent when
   * nothing is open or `openCase` says it.
   */
  openWork: z
    .object({
      /** repair: the job a case was about is still open; follow_up: only follow-up work is left (quiet). */
      kind: z.enum(["repair", "follow_up"]),
      /** The case's name ("No hot water"), or "Follow-up work". */
      title: z.string(),
      /** The row's word: the title, and ", blocked" when that job is ("No hot water, blocked"). */
      word: z.string(),
      /** Open jobs of that case (the apartment's page lists every job). */
      jobs: z.number().int(),
      blocked: z.boolean(),
      /** As `openCase.attention`: the tone the case's card would have; null for follow-up work. */
      attention: z.enum(["late", "blocked", "waiting"]).nullable(),
      /** The case the main job belongs to (closed), to open it; null for work without a case. */
      caseId: z.string().nullable(),
      /** The case card's line ("Moved to BER-KRZ-204 at 01:20. Still open: …"), else who has the job. */
      line: z.string(),
    })
    .nullable()
    .optional(),
});
export type ApartmentSummary = z.infer<typeof ApartmentSummary>;

export const ApartmentDetail = ApartmentSummary.extend({
  access: z.object({ type: z.string(), instructions: z.string() }),
  /** With the last service on file and who did it (what a warranty claim is based on). */
  appliances: z.array(z.object({ kind: z.string(), model: z.string().optional(), status: z.string().optional(), lastServicedAt: z.iso.datetime().optional(), servicedBy: z.string().optional() })),
  stays: z.array(
    z.object({ reservationCode: z.string(), guestName: z.string(), checkIn: z.iso.datetime(), checkOut: z.iso.datetime(), guests: z.number().int(), status: ReservationStatus, channel: z.string() }),
  ),
  /** Open tickets and the last 30 days. `line`: the job's sentence on the apartment's page; older servers leave it out. */
  tickets: z.array(JobView.extend({ line: z.string().optional() })),
  /** What the management contract says; the rules decide by these. */
  terms: z
    .object({
      ownerName: z.string(),
      approvalLimitEur: z.number().int(),
      emergencyRule: z.string().nullable(),
      contractEndsOn: z.iso.date().nullable(),
      whoPays: z.string().nullable(),
      insurer: z.string().nullable(),
      policyNumber: z.string().nullable(),
    })
    .optional(),
  /** Documents Fixie wrote about this apartment, newest first. */
  documents: z.array(DocumentSummary).optional(),
});
export type ApartmentDetail = z.infer<typeof ApartmentDetail>;

/**
 * A city in the console's city picker: `GET /apartments/cities`, only the cities with
 * apartments the viewer may see, each with how many. A partner's person sees their own manager's only.
 */
export const CitySummary = z.object({
  id: z.string(),
  name: z.string(),
  country: z.string(),
  tz: z.string(),
  lat: z.number(),
  lng: z.number(),
  zoom: z.number(),
  /** The apartments in it that the viewer may see. */
  apartments: z.number().int(),
  /** Who runs them, by name ("Arbio", "Isar Homes GmbH"). */
  managers: z.array(z.string()),
});
export type CitySummary = z.infer<typeof CitySummary>;

/** Which secret of an apartment: the street door, the apartment's keybox or door, the Wi-Fi. */
export const AccessSecretKind = z.enum(["door", "keybox", "wifi"]);
export type AccessSecretKind = z.infer<typeof AccessSecretKind>;

/** What an access log row records. Never the code itself. */
export const AccessLogKind = z.enum(["sent", "changed", "steps_edited", "shown"]);
export type AccessLogKind = z.infer<typeof AccessLogKind>;
