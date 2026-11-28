import { z } from "zod";

/** Who does the work. Guest comms is the human team that takes over from the agent. */
export const TeamKind = z.enum(["guest_comms", "cleaning", "maintenance", "local_ops"]);
export type TeamKind = z.infer<typeof TeamKind>;

export const Team = z.object({
  id: z.string(),
  kind: TeamKind,
  name: z.string(),
  /** null = all cities */
  city: z.string().nullable(),
  /** The manager the team works for; tickets go to the teams of the apartment's manager. */
  managerId: z.string().default("m_arbio"),
  /** The people on the team, by staff id. */
  people: z.array(z.lazy(() => TeamPerson)).optional(),
  /** Who leads the team (one of `people`). */
  leadId: z.string().nullable().optional(),
  /** Who is on duty for guest communication now (one of `people`). */
  onDutyId: z.string().nullable().optional(),
  /** What the team looks after, one short sentence: "Lifts, hallways, shared heating." */
  about: z.string().nullable().optional(),
  /** Takes the building-wide work of its kind in its city (a lift, a hallway), before the team for apartments. */
  buildingWide: z.boolean().optional(),
  /** GET /teams: one sentence about its people, built by the api: "Jonas Becker leads. Erik Haas, Tom Weber." */
  line: z.string().optional(),
  /** GET /teams: its open work, counted like the board of cases. */
  work: z.lazy(() => TeamWork).optional(),
  /** GET /teams: the one word to show, the most urgent non-zero count: "1 guest waiting", "1 blocked", "Nothing open". */
  word: z.string().optional(),
  /** How the word is drawn: "alert" (red: a guest waiting, blocked, late), "strong" (bold: to pick up), "quiet". */
  tone: z.enum(["quiet", "strong", "alert"]).optional(),
});
export type Team = z.infer<typeof Team>;

export const TeamPerson = z.object({ id: z.string(), name: z.string() });
export type TeamPerson = z.infer<typeof TeamPerson>;

/** A team's open work. A ticket can be both in progress and late; the word takes the most urgent. */
export const TeamWork = z.object({
  /** Guests waiting for a person (guest communication teams only). */
  guestsWaiting: z.number().int(),
  /** Open, to do, nobody has taken it. */
  toPickUp: z.number().int(),
  /** Somebody has it (assigned, accepted or started), not blocked. */
  inProgress: z.number().int(),
  blocked: z.number().int(),
  /** Past the time it was due, not blocked. */
  late: z.number().int(),
});
export type TeamWork = z.infer<typeof TeamWork>;
