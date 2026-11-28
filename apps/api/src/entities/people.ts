import { defineEntity, p, type InferEntity } from "@mikro-orm/core";
import type { TeamKind } from "@stayfix/contracts";
import { ManagerSchema } from "./stays.js";

/** People: colleagues, the teams they are on, and where a technician is. */

/** A colleague: one row per person, whatever team they are on. Their id is what the console sends as `x-staff-id`. */
export const StaffSchema = defineEntity({
  name: "Staff",
  properties: {
    id: p.string().primary(),
    name: p.string(),
    /** A photo; null: the console draws an illustrated face from the first name. */
    avatarUrl: p.string().nullable(),
    /** When they work: weekdays (0 Sunday … 6 Saturday) and the local hours. Null: no set hours. */
    hours: p.json<StaffHours>().nullable(),
    /** They share where they are while on duty (their own choice; off until they turn it on). */
    shareLocation: p.boolean().default(false),
  },
});
export type Staff = InferEntity<typeof StaffSchema>;
/** Working hours: these weekdays (0 = Sunday), from `from` to `to` local time ("24:00" = midnight), in `timeZone`. */
export type StaffHours = { days: number[]; from: string; to: string; timeZone: string };

export const TeamSchema = defineEntity({
  name: "Team",
  properties: {
    id: p.string().primary(),
    kind: p.string().$type<TeamKind>(),
    name: p.string(),
    city: p.string().nullable(),
    manager: () => p.manyToOne(ManagerSchema),
    /** Who is on the team (rows of team_member). */
    members: () => p.oneToMany(TeamMemberSchema).mappedBy("team"),
    about: p.text().nullable(),
    /** Takes its kind's building-wide work in its city before the apartments' team. */
    buildingWide: p.boolean().default(false),
  },
});
/** The team's row as stored. The code reads teams as `Team` (= `TeamView`, with its people): `loadTeams`. */
export type TeamRow = InferEntity<typeof TeamSchema>;
export type { TeamView as Team } from "../domain/people.js";

/** A person on a team: its lead, and who is on duty (guest communication's answers the guest first). */
export const TeamMemberSchema = defineEntity({
  name: "TeamMember",
  properties: {
    team: () => p.manyToOne(TeamSchema).primary(),
    staff: () => p.manyToOne(StaffSchema).primary(),
    role: p.string().$type<"lead" | "member">().default("member"),
    onDuty: p.boolean().default(false),
  },
});
export type TeamMember = InferEntity<typeof TeamMemberSchema>;

/**
 * Where a technician is, for the Board's map: one row per person, only the latest
 * position, no history. Whether they share at all is theirs (`staff.share_location`); a position is
 * kept only while they are on duty and is dropped when they are not. Not a domain event: the event
 * log is kept forever, a position must not be.
 */
export const StaffLocationSchema = defineEntity({
  name: "StaffLocation",
  properties: {
    staff: () => p.oneToOne(StaffSchema).primary(),
    lat: p.double().$type<number>().nullable(),
    lng: p.double().$type<number>().nullable(),
    accuracy: p.double().$type<number>().nullable(),
    at: p.datetime().nullable(),
  },
});
export type StaffLocation = InferEntity<typeof StaffLocationSchema>;
