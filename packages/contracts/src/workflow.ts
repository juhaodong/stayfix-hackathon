import { DoorKind } from "./door.js";
import { DeviceKind } from "./fixie-permissions.js";
import { z } from "zod";
import { GuestChip } from "./conversation.js";
import { GuestGroup, GuestRole } from "./group.js";
import { GuestVisit } from "./visit.js";
import { Case } from "./case.js";
import { BuildingView, Reservation, UnitView } from "./property.js";
import { ChannelName, EquipmentStatus, GuestComposition } from "./world.js";
import { HandoverKind, Ticket } from "./ticket.js";

/** Everything an agent or a person needs to know about a stay, in one read. */
export const ReservationContext = z.object({
  reservation: Reservation,
  unit: UnitView,
  building: BuildingView,
  /** The next arrival in the same apartment after this stay. */
  nextArrival: Reservation.nullable(),
  openTickets: z.array(Ticket),
  /** Local time at the apartment, e.g. "22:10 Thu". */
  localTime: z.string(),
});
export type ReservationContext = z.infer<typeof ReservationContext>;

/** What the agent reports when it thinks a case should go to people. Rules decide. */
export const EscalateCase = z.object({
  caseId: z.string(),
  selfServeFailed: z.boolean().default(false),
  selfServeRounds: z.number().int().min(0).default(0),
  guestRequestedHuman: z.boolean().default(false),
  note: z.string().optional(),
  /**
   * With guestRequestedHuman: why a person is needed, and one short English sentence in the guest's
   * terms for the team ("Mei asks when the technician comes; there is no time yet."). Without it the
   * reason is that the guest asked for a person.
   */
  handover: z.object({ kind: HandoverKind, reason: z.string().optional() }).optional(),
});
export type EscalateCase = z.infer<typeof EscalateCase>;

export const EscalationResult = z.object({
  escalated: z.boolean(),
  /** Which playbook rules held (empty when not escalated). */
  reasons: z.array(z.string()),
  case: Case,
  /** Tickets opened by this call (already-open ones aren't repeated). */
  tickets: z.array(Ticket),
  /** Suggested wording for the guest, from the playbook. */
  guestMessage: z.string().nullable(),
});
export type EscalationResult = z.infer<typeof EscalationResult>;

export const ResolveCase = z.object({
  caseId: z.string(),
  guestConfirmed: z.boolean(),
});
export type ResolveCase = z.infer<typeof ResolveCase>;

/**
 * What the guest-facing agent may know about a stay. No other guests' data, no door code before
 * check-in day, no Wi-Fi password outside the stay, no ticket internals (team, assignee, descriptions), no staff tips.
 */
export const GuestSafeContext = z.object({
  reservation: z.object({
    code: z.string(),
    guestName: z.string(),
    language: z.string(),
    checkIn: z.iso.datetime(),
    checkOut: z.iso.datetime(),
    guests: z.number().int(),
    /** Who is in the party: adults, children, infants, pets. */
    composition: GuestComposition.optional(),
  }),
  unit: z.object({
    code: z.string(),
    name: z.string(),
    city: z.string(),
    /** The apartment's time zone ("Europe/Vienna"): the days the concierge names are its days. */
    timeZone: z.string().optional(),
    floor: z.number().int(),
    address: z.string(),
    /** "Back building, 3rd floor (top), no lift". */
    locationInBuilding: z.string().nullable().optional(),
    /** The password only while the guest stays (check-in passed, check-out to come), else null. */
    wifi: z.object({ ssid: z.string(), password: z.string().nullable(), routerLocation: z.string().nullable().optional(), instructions: z.string().nullable().optional() }),
    access: z.object({ type: z.string(), door: DoorKind.optional(), instructions: z.string(), code: z.string().nullable(), keyboxCode: z.string().nullable().optional() }),
    /** Getting in, gate to apartment door, from every layer of the building. Which code a step needs, never the code. */
    checkInSteps: z.array(z.object({ title: z.string(), text: z.string(), code: z.enum(["door", "keybox", "wifi"]).nullable() })).optional(),
    appliances: z.array(z.object({ kind: z.string(), model: z.string().optional(), location: z.string().optional(), selfHelpSteps: z.array(z.string()), status: EquipmentStatus.optional() })),
    /** What is in the apartment and whether it works: never tell the guest something works when its status says otherwise. */
    equipment: z
      .array(z.object({ name: z.string(), type: z.string(), location: z.string().nullable(), status: EquipmentStatus, statusNote: z.string().nullable(), onRequest: z.boolean(), instructions: z.array(z.string()) }))
      .optional(),
    houseRules: z.array(z.string()),
    checkOutTime: z.string().nullable().optional(),
    parking: z.string().nullable().optional(),
    /** Questions the team answered for guests before. */
    faqs: z.array(z.object({ title: z.string(), text: z.string() })).optional(),
    nearby: z.array(z.object({ title: z.string(), text: z.string() })).optional(),
  }),
  /** Only that someone arrives after this guest, and when. */
  nextArrivalAt: z.iso.datetime().nullable(),
  activeCase: z.lazy(() => GuestCaseView).nullable(),
  localTime: z.string(),
  /**
   * This stay was moved to the apartment in `unit`: from which apartment (its name, as the
   * guest knows it), when, and the problem that caused it (the playbook's title). The latest move.
   * Absent when the stay was never moved. The guest's own stay: no teams, tickets or notes.
   */
  movedFrom: z.object({ apartment: z.string(), at: z.iso.datetime(), because: z.string().nullable() }).nullable().optional(),
  /** Where the guest's words about the present problem start: the conversation's last other problem case ended before this one, or the move. Absent: from the start. */
  wordsSince: z.iso.datetime().nullable().optional(),
  /**
   * When no case is open: the conversation's latest problem and how it ended for the guest,
   * so "no open case" is never read as "nothing was done". Absent when there is an open case or none ever.
   */
  lastCase: z
    .object({
      playbookId: z.string(),
      title: z.string(),
      /** moved: the guest was moved to another apartment (the repair goes on there without them); fixed; closed. */
      outcome: z.enum(["moved", "fixed", "closed"]),
      endedAt: z.iso.datetime().nullable(),
      /** The outcome in one plain sentence. */
      meaning: z.string(),
    })
    .nullable()
    .optional(),
});
export type GuestSafeContext = z.infer<typeof GuestSafeContext>;

/**
 * Where the guest is in their case, decided by the api: we're working on it (also work done in
 * the chat, with or without a time), someone is coming, please confirm it's fixed, fixed, or the
 * guest was moved to another apartment (the case is over for them; the repair is not done).
 * The guest app only renders it.
 */
export const GuestStage = z.enum(["working", "visit", "confirm", "fixed", "moved"]);
export type GuestStage = z.infer<typeof GuestStage>;

const Point = z.object({ lat: z.number(), lng: z.number() });

/**
 * The person on their way to the guest: only after they tapped "On my way" for the job the guest waits for,
 * until they start the work, the job is cancelled, done or given to someone else, or the time runs out
 * (`ON_THE_WAY_AFTER_MS`, `ON_THE_WAY_MAX_MS`); only while they share their location and the position is recent.
 * Role, and first name when they are a person rather than a partner company; never a team or company.
 * Not stored anywhere for the guest.
 */
export const GuestOnTheWay = z.object({
  firstName: z.string().nullable(),
  role: GuestRole,
  position: Point,
  /** The apartment's building. */
  destination: Point,
  /** Straight-line metres from `position` to `destination`. */
  distanceM: z.number().nonnegative(),
  /** When their phone reported `position`. */
  at: z.iso.datetime(),
  /** When this ends at the latest, whatever else happens: the guest app hides it then. */
  until: z.iso.datetime(),
});
export type GuestOnTheWay = z.infer<typeof GuestOnTheWay>;

/** The guest's view of a case: status line and the ETA of the visit they wait for. */
export const GuestCaseView = z.object({
  caseId: z.string(),
  playbookId: z.string(),
  status: Case.shape.status,
  stage: GuestStage,
  guestStatus: z.string().nullable(),
  eta: z.iso.datetime().nullable(),
  /** `eta` ready to say ("14:30"), in the apartment's zone; null whenever `eta` is null. */
  etaLocal: z.string().nullable().optional(),
  /** When the case was opened: what the chat said before belongs to an earlier case. */
  openedAt: z.iso.datetime().optional(),
  /**
   * `guestStatus` is the escalation's line (nobody has taken the work, no time on it, nothing
   * blocked), which the concierge has just said in the chat in its own words: the guest app may
   * leave it out. Absent from older servers.
   */
  statusIsEscalation: z.boolean().optional(),
  /**
   * How the work the guest waits for is going, so the headline matches the line: nobody has
   * accepted it yet (`waiting`), someone accepted it or a time holds (`coming`), the work has
   * started (`started`; for work done in the chat, also once it is accepted), it cannot go on
   * (`on_hold`), or the time given has passed with the work not started (`late`). Absent while
   * there is no open work the guest waits for, and from older servers.
   */
  progress: z.enum(["waiting", "coming", "started", "on_hold", "late"]).optional(),
  /**
   * Steps to try alone were given and nobody has the work yet: "That worked" / "Still not
   * working" answer something. False when there are no steps for this problem (a noise complaint).
   */
  tryingSteps: z.boolean().optional(),
  /** The confirm stage's two answers in the question's own terms: yes first, then no. */
  confirmReplies: z.tuple([z.string(), z.string()]).optional(),
  /** The status line is to be read as written (safety instructions): never translated. */
  guestStatusAsWritten: z.boolean().optional(),
  /** The quick replies the api offers now, by id; the guest app shows them in its language. */
  chips: z.array(GuestChip).optional(),
  /** A colleague closed it without the guest's answer to "is it fixed?": the headline says "Closed", never "Fixed". */
  closedUnconfirmed: z.boolean().optional(),
  /** The case as one group, as the guest sees it: who is in it and what happened in the work. */
  group: GuestGroup.optional(),
  /** The visit booked for the work the guest waits for, pinned on the chat. */
  visit: GuestVisit.nullable().optional(),
  /** Where the person coming is right now; null when nobody is on the way to the guest or they do not share. */
  onTheWay: GuestOnTheWay.nullable().optional(),
});
export type GuestCaseView = z.infer<typeof GuestCaseView>;

/** What the concierge hears back after reporting progress. */
export const GuestSafeProgress = z.object({
  escalated: z.boolean(),
  /** Base the reply on this when escalated. */
  guestMessage: z.string().nullable(),
  case: GuestCaseView,
  /** call_colleague: a colleague already had this request before; nothing new was asked. */
  alreadyAsked: z.boolean().optional(),
  /** report_progress: the guest's words may name another problem with no case yet; the model decides. */
  otherProblem: z.object({ playbookId: z.string(), title: z.string(), hint: z.string() }).optional(),
});
export type GuestSafeProgress = z.infer<typeof GuestSafeProgress>;

/** The guest app's entry: which stay, which conversation. Demo: pick by unit or reservation code. */
/**
 * The guest app's entry, the demo's sign-in (like `?owner=` in the owner portal): one reservation by
 * its id. The product has no guest login; a guest may use the app before check-in day.
 */
export const StartGuestSession = z.object({ reservationId: z.string().regex(/^rsv-[0-9a-f]{12}$/) });
export type StartGuestSession = z.infer<typeof StartGuestSession>;

/** A one-time code that opens a guest's stay on another device (the desktop's QR code): no token in the URL. */
export const GuestHandoff = z.object({ code: z.string(), expiresAt: z.iso.datetime() });
export type GuestHandoff = z.infer<typeof GuestHandoff>;
export const RedeemGuestHandoff = z.object({ code: z.string().regex(/^[A-Z2-7]{10}$/) });
export type RedeemGuestHandoff = z.infer<typeof RedeemGuestHandoff>;

/** A prepared situation the guest app offers to try (`GET /guest/situations`): one stay of the data pack. */
export const GuestSituation = z.object({ id: z.string(), title: z.string(), about: z.string(), reservationId: z.string(), guest: z.string(), apartment: z.string(), city: z.string() });
export type GuestSituation = z.infer<typeof GuestSituation>;

/** The demo's "new guest" (`POST /guest/new-stay`): a name to use and a booking channel, else invented. */
export const NewGuestStay = z.object({ name: z.string().trim().min(1).max(60).optional(), channel: ChannelName.optional() });
export type NewGuestStay = z.infer<typeof NewGuestStay>;

/** A local time ("13:30") an extra is possible from or until, or null with the cleaning time that rules it out. */
export const GuestExtraOffer = z.object({ at: z.string().nullable(), cleaningAt: z.string().nullable() });
export type GuestExtraOffer = z.infer<typeof GuestExtraOffer>;

/** The booking as the guest's reservation page shows it. Times are local to the apartment. */
export const GuestBooking = z.object({
  channel: ChannelName,
  arrivalDate: z.string(),
  departureDate: z.string(),
  checkInTime: z.string(),
  checkOutTime: z.string(),
  nights: z.number().int(),
  total: z.object({ amount: z.number(), currency: z.string() }),
  extras: z.array(z.object({ name: z.string(), amount: z.number(), currency: z.string() })),
  /** Checked against the cleaning plan and the stays before and after; null once it no longer applies. */
  earlyCheckIn: GuestExtraOffer.nullable(),
  lateCheckOut: GuestExtraOffer.nullable(),
});
export type GuestBooking = z.infer<typeof GuestBooking>;

export const GuestSession = z.object({
  conversationId: z.string(),
  reservationId: z.string(),
  stay: GuestSafeContext,
  booking: GuestBooking.optional(),
  /** Signed for this conversation; the guest app's routes for it need it. Renewed by asking for the session again. */
  token: z.string(),
  tokenExpiresAt: z.iso.datetime(),
  /** The same, valid two minutes, for URLs (`?gt=`: the guest stream, a plan card's photo, the call socket). */
  urlToken: z.string(),
  /** The conversation's language: the guest's, else their profile's. Absent from older servers. */
  language: z.string().optional(),
});
export type GuestSession = z.infer<typeof GuestSession>;

/** The guest's apartment door lock, as it last reported (`GET /devices/conversations/:id/home`); never a code. */
export const GuestLock = z.object({
  name: z.string(),
  locked: z.boolean(),
  open: z.boolean(),
  batteryLevel: z.number().int().nullable(),
  online: z.boolean(),
  updatedAt: z.iso.datetime().nullable(),
});
export type GuestLock = z.infer<typeof GuestLock>;

/** The guest app's Home tab: what their apartment has (its own smart lock, its devices), or a key box. */
export const GuestHome = z.object({
  lock: GuestLock.nullable(),
  /** The apartment has a smart lock, shown only during the stay. */
  lockLater: z.boolean(),
  /** `state`: the last one set ("open", "on", "21"), null before anyone set it. */
  devices: z.array(z.object({ id: z.string(), kind: DeviceKind, name: z.string(), state: z.string().nullable() })),
  keybox: z.boolean(),
});
export type GuestHome = z.infer<typeof GuestHome>;
