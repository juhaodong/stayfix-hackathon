import { z } from "zod";

/**
 * Visits: a job that needs someone at the door books a time with the guest instead of a technician's
 * ETA. The screens draw these shapes from fixtures; the api does not book visits.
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
 * The visit as the guest app shows it, pinned on the chat: when, who by first name and role, what
 * they do, and whether they may use the key. No team, no ticket, nobody else's visits.
 */
export const GuestVisit = z.object({
  start: z.iso.datetime(),
  end: z.iso.datetime(),
  /** Ready to say in the apartment's zone: "Sat 28 Nov, 10:00–11:00". */
  when: z.string(),
  firstName: z.string(),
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
