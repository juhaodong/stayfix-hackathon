import { z } from "zod";

/**
 * Visits: a colleague records the time(s) the technician offered for a job; Fixie asks the guest
 * whether one works and how the technician gets in.
 */

/** A time a visit can take, in the apartment's zone as an instant; `note` says why it stands out ("before check-out"). */
export const VisitSlot = z.object({
  start: z.iso.datetime(),
  end: z.iso.datetime(),
  note: z.string().nullable().optional(),
});
export type VisitSlot = z.infer<typeof VisitSlot>;

/** Whether the person may come in when the guest is out: the guest's answer, asked once. */
export const VisitEntry = z.enum(["guest_in", "key"]);
export type VisitEntry = z.infer<typeof VisitEntry>;

/** A booked visit: the job, who comes, when, how they get in. */
export const Appointment = z.object({
  id: z.string(),
  ticketId: z.string(),
  caseId: z.string(),
  personId: z.string(),
  start: z.iso.datetime(),
  end: z.iso.datetime(),
  entry: VisitEntry.nullable(),
  status: z.enum(["booked", "missed", "cancelled", "done"]),
});
export type Appointment = z.infer<typeof Appointment>;

/**
 * The visit as the guest app shows it, pinned on the chat: when, who by role (and first name when
 * the visitor is a person, not a partner company), what they do, and whether they may use the key.
 * No team, no company, no ticket, nobody else's visits.
 */
export const GuestVisit = z.object({
  start: z.iso.datetime(),
  end: z.iso.datetime(),
  /** Ready to say in the apartment's zone: "Sat 28 Nov, 10:00–11:00". */
  when: z.string(),
  firstName: z.string().nullable(),
  role: z.string(),
  /** What they come for: "swaps the router". */
  what: z.string(),
  entry: VisitEntry.nullable(),
});
export type GuestVisit = z.infer<typeof GuestVisit>;

/**
 * A quick reply Fixie offers under its message: a time to pick, the answer about the key, or
 * "None of these work". The guest app shows them as a column of buttons; one tapped is sent as the
 * guest's message.
 */
export const QuickReply = z.object({
  id: z.string(),
  label: z.string(),
  /** A word beside it ("before check-out"). */
  note: z.string().nullable().optional(),
  kind: z.enum(["slot", "entry", "none"]),
});
export type QuickReply = z.infer<typeof QuickReply>;

/** A visit on a job in the group: when, how long, how the person gets in, where the key is. */
export const JobVisit = z.object({
  start: z.iso.datetime(),
  end: z.iso.datetime(),
  /** "Sat 28 Nov, 10:00–11:00 · 45 min". */
  when: z.string(),
  /** "Anna lets you in · key allowed if she is out". */
  entry: z.string(),
  /** "From the local team's box at Neubaugasse 12", or null when no key is needed. */
  key: z.string().nullable(),
  status: Appointment.shape.status,
  /** The colleague's note on the offer ("weekend surcharge"): team only. */
  note: z.string().nullable().optional(),
});
export type JobVisit = z.infer<typeof JobVisit>;

/** One block of a person's day: a booked visit, a free hour Fixie offers guests, or a break. */
export const DayBlock = z.object({
  start: z.iso.datetime(),
  end: z.iso.datetime(),
  kind: z.enum(["visit", "free", "break"]),
  /** For a visit: "VIE-NEU-101 · Swap the router". */
  title: z.string().nullable(),
  /** Under it: "Anna · key allowed if out", "Free · offered to 2 guests". */
  line: z.string().nullable(),
  /** For a visit: its state as a word. */
  status: z.enum(["booked", "before_arrival", "nobody_in"]).nullable(),
  /** The case the viewer comes from: drawn chosen. */
  current: z.boolean().optional(),
  caseId: z.string().nullable().optional(),
  /** For a visit: its job (`SF-123`). */
  jobKey: z.string().optional(),
});
export type DayBlock = z.infer<typeof DayBlock>;

/**
 * GET /people/:id/day?date=: a person's working day with its visits and free hours. Who may
 * read it, as who may see a technician on the map (`seesTechnician`): the person, their team, its leads,
 * within that team's manager; anyone else gets 404 like a missing person. The guest's first name and how
 * they let the person in are on it; never the guest's contact, surname or door code.
 */
export const PersonDay = z.object({
  person: z.object({ id: z.string(), name: z.string() }),
  team: z.object({ id: z.string(), name: z.string() }),
  /** The day, in the person's zone: "2026-11-28". */
  date: z.string(),
  /** The zone the day is in (the team's city): "Europe/Vienna". Times are drawn in it. */
  timeZone: z.string(),
  /** Their working hours that day: "08:00" to "18:00". */
  from: z.string(),
  to: z.string(),
  /** One sentence: "Works Mon–Sat, 08:00–18:00. 3 visits booked, 3 free hours offered to guests." */
  line: z.string(),
  blocks: z.array(DayBlock),
});
export type PersonDay = z.infer<typeof PersonDay>;

/**
 * POST /jobs/:key/visit: the time(s) the technician offered, recorded by a colleague. With a guest
 * staying then, Fixie asks them which works and how the technician gets in; else the first is booked
 * and the technician uses the key.
 */
export const RecordVisit = z.object({
  /** An ISO time with its zone, or "YYYY-MM-DDTHH:MM" local to the apartment. */
  options: z.array(z.object({ start: z.union([z.iso.datetime({ offset: true }), z.iso.datetime({ local: true })]), end: z.union([z.iso.datetime({ offset: true }), z.iso.datetime({ local: true })]).optional() })).min(1).max(2),
  /** Who comes: a technician company or a colleague of Field Ops. Default: the job's person. */
  personId: z.string().optional(),
  note: z.string().max(200).optional(),
});
export type RecordVisit = z.infer<typeof RecordVisit>;

/** POST /jobs/:key/visit-missed: nobody opened. `entered`: the technician went in with the key the guest allowed. */
export const VisitMissed = z.object({ entered: z.boolean().optional() });
export type VisitMissed = z.infer<typeof VisitMissed>;
