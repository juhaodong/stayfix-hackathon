import { defineEntity, p, type InferEntity } from "@mikro-orm/core";
import type { PersonAttributes, PersonContact, PersonType, TeamKind } from "@stayfix/contracts";
import { ManagerSchema } from "./stays.js";

/** People: everyone in `people.json` by type (teams too), the teams' own settings, owners' terms, and where someone is. */

/**
 * One person of the pack, whatever their type: a colleague, a cleaner, a technician company, an owner,
 * a team, the automatic replies. Their id is the pack's `_id`, which the console and the field app send
 * as `x-staff-id` (Employees, Cleaners, Technicians).
 */
export const PersonSchema = defineEntity({
  name: "Person",
  properties: {
    id: p.string().primary(),
    type: p.string().$type<PersonType>().index(),
    name: p.string(),
    description: p.text().nullable(),
    /** The team (a person of type Team) they belong to. */
    parent: p.string().nullable(),
    attributes: p.json<PersonAttributes>(),
    contacts: p.json<PersonContact[]>(),
    status: p.string(),
    /** What they sign in with: their email from the pack's contacts (or our data). Unique among people who sign in. */
    email: p.string().nullable().unique(),
    /** A photo; null: the console draws an illustrated face from the first name. */
    avatarUrl: p.string().nullable(),
    /** When they work and when they are on call. Empty: no set hours. */
    shifts: p.json<Shift[]>().default([]),
    /** They share where they are while on duty (their own choice; off until they turn it on). */
    shareLocation: p.boolean().default(false),
  },
});
export type Person = InferEntity<typeof PersonSchema>;

/**
 * A stretch of work: these weekdays (0 = Sunday), from `from` to `to` local time in `timeZone`. A range
 * whose `to` is not after its `from` runs over midnight and belongs to the day it starts. `on_call`: reachable
 * by phone for emergencies, not answering messages.
 */
export type Shift = { days: number[]; from: string; to: string; timeZone: string; kind: "shift" | "on_call" };

/** A team's settings: the person of type Team with the same id. */
export const TeamSchema = defineEntity({
  name: "Team",
  properties: {
    id: p.string().primary(),
    kind: p.string().$type<TeamKind>(),
    /** What people call it ("Guest Communication"); the person's `name` is the pack's (`guest_comm_de_at`). */
    name: p.string(),
    city: p.string().nullable(),
    manager: () => p.manyToOne(ManagerSchema),
    members: () => p.oneToMany(TeamMemberSchema).mappedBy("team"),
    about: p.text().nullable(),
  },
});
/** The team's row as stored. The code reads teams as `Team` (= `TeamView`, with its people): `loadTeams`. */
export type TeamRow = InferEntity<typeof TeamSchema>;
export type { TeamView as Team } from "../domain/people.js";

/** A person on a team: its lead, and who is on duty. */
export const TeamMemberSchema = defineEntity({
  name: "TeamMember",
  properties: {
    team: () => p.manyToOne(TeamSchema).primary(),
    person: () => p.manyToOne(PersonSchema).primary(),
    role: p.string().$type<"lead" | "member">().default("member"),
    onDuty: p.boolean().default(false),
  },
});
export type TeamMember = InferEntity<typeof TeamMemberSchema>;

/**
 * Where someone is, for the Board's map: one row per person, only the latest position, no history.
 * Kept only while they share and are on duty. Not a domain event: the event log is kept forever.
 */
export const StaffLocationSchema = defineEntity({
  name: "StaffLocation",
  properties: {
    person: () => p.oneToOne(PersonSchema).primary(),
    lat: p.double().$type<number>().nullable(),
    lng: p.double().$type<number>().nullable(),
    accuracy: p.double().$type<number>().nullable(),
    at: p.datetime().nullable(),
    /** The job they tapped "On my way" for (`ticket.id`), and until when its guest may see this position: fixed at the tap. */
    onTheWayTo: p.string().nullable(),
    onTheWayUntil: p.datetime().nullable(),
  },
});
export type StaffLocation = InferEntity<typeof StaffLocationSchema>;
