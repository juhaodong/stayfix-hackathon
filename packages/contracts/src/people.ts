import { z } from "zod";
import { TeamKind } from "./team.js";
import { SIGN_IN_TYPES } from "./world.js";

/**
 * People: a colleague as the console reads them, and the caller
 * themselves. Read models only: who works where comes from `staff` and `team_member`.
 */

/** One of a person's teams, and whether they lead it. */
export const PersonTeam = z.object({ id: z.string(), name: z.string(), kind: TeamKind, managerId: z.string(), lead: z.boolean() });
export type PersonTeam = z.infer<typeof PersonTeam>;

/**
 * `GET /people`: the field app's mock sign-in list, before anyone is signed in: every employee, cleaner
 * and technician, their name, type and their first team's name (a technician company has none).
 */
export const SignInPerson = z.object({ id: z.string(), name: z.string(), type: z.enum(SIGN_IN_TYPES), team: z.string().nullable() });
export type SignInPerson = z.infer<typeof SignInPerson>;

/** GET /people/:id: a colleague: their teams, their hours as one line, whether they are on duty now. */

export const PersonView = z.object({
  id: z.string(),
  name: z.string(),
  avatarUrl: z.string().nullable(),
  teams: z.array(PersonTeam),
  /** "Works Mon–Sat, 08:00–18:00"; null without set hours. */
  hours: z.string().nullable(),
  onDuty: z.boolean(),
  /** The caller may read this person's day (it names guests): the person, their team and its leads, the manager's leads. */
  mayReadDay: z.boolean(),
});
export type PersonView = z.infer<typeof PersonView>;

/** GET /me: the caller as the api knows them (the console's sign-in is a mock; this is who that id is). */
export const Me = z.object({
  id: z.string(),
  name: z.string(),
  teams: z.array(PersonTeam),
  /** The partner managers they work for only; null: the platform's own (they see everything). */
  managers: z.array(z.string()).nullable(),
  /** They lead a team whose leads decide money (a refund above the limit), per manager id. */
  decidesMoneyFor: z.array(z.string()),
  /** Their own location sharing. */
  sharesLocation: z.boolean(),
  onDuty: z.boolean(),
});
export type Me = z.infer<typeof Me>;
