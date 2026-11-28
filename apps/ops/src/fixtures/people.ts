import type { Me, PersonDay, PersonView } from "@stayfix/contracts";

import { ApiError, ME } from "@/lib/api";
import type { FixtureRoute } from "@/lib/fixture-api";

/**
 * A technician's day as `GET /people/:id/day?date=` answers it: Tom Weber's Saturday, his booked
 * visits, the free hours Fixie offers guests, a break.
 */
const at = (hhmm: string) => new Date(`2026-11-28T${hhmm}:00+01:00`).toISOString();

export const tomSaturday: PersonDay = {
  person: { id: "tom", name: "Tom Weber" },
  team: { id: "maintenance-vienna", name: "Maintenance Vienna" },
  date: "2026-11-28",
  timeZone: "Europe/Vienna",
  from: "08:00",
  to: "18:00",
  line: "Works Mon–Sat, 08:00–18:00. 3 visits booked, 3 free hours offered to guests.",
  blocks: [
    { start: at("08:00"), end: at("10:00"), kind: "visit", title: "VIE-MAR-204", line: "Dripping tap · guest in", status: "booked" },
    { start: at("10:00"), end: at("11:00"), kind: "visit", title: "VIE-NEU-101 · Swap the router", line: "Anna · key allowed if out", status: "booked", current: true, caseId: "case_wifi" },
    { start: at("11:00"), end: at("13:00"), kind: "free", title: null, line: "Free · offered to 2 guests", status: null },
    { start: at("13:00"), end: at("14:00"), kind: "break", title: null, line: "Break", status: null },
    { start: at("14:00"), end: at("15:00"), kind: "visit", title: "VIE-WIE-12 · Heating check", line: null, status: "before_arrival" },
    { start: at("15:00"), end: at("16:00"), kind: "free", title: null, line: "Free", status: null },
    { start: at("16:00"), end: at("18:00"), kind: "visit", title: "VIE-NEU-305", line: "Washing machine · Fixie offered new times", status: "nobody_in" },
  ],
};

// Only Tom's day is in the fixtures; any other person's is not found, as the api answers.
/** GET /me for the persona: Jonas leads guest communication; Katrin leads her partner's team. */
const me = (): Me => ({
  id: ME.id,
  name: ME.name,
  teams:
    ME.id === "jonas"
      ? [{ id: "t_gc", name: "Guest Communication", kind: "guest_communication", managerId: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", lead: true }]
      : ME.id === "katrin"
        ? [{ id: "t_isar", name: "Isar Homes team", kind: "property_management", managerId: "m_isar", lead: true }]
        : ME.team
          ? [{ id: `t_${ME.team}`, name: ME.role, kind: ME.team, managerId: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", lead: false }]
          : [],
  managers: ME.scope ? [ME.scope] : null,
  decidesMoneyFor: ME.id === "jonas" ? ["7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f"] : ME.id === "katrin" ? ["m_isar"] : [],
  sharesLocation: false,
  onDuty: true,
});

/** GET /people/:id: Tom's profile (his day is the viewer's to read); anyone else's is not in the fixtures. */
const tom: PersonView = { id: "tom", name: "Tom Weber", avatarUrl: null, teams: [{ id: "maintenance-vienna", name: "Maintenance Vienna", kind: "property_management", managerId: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", lead: false }], hours: "Works Mon–Sat, 08:00–18:00", onDuty: true, mayReadDay: true };

export const fixtureRoutes: FixtureRoute[] = [
  { path: /^\/me$/, handle: () => me() },
  {
    path: /^\/people\/([^/]+)$/,
    handle: ([, id]) => {
      if (id !== tom.id) throw new ApiError(404, `No person ${id}`);
      return structuredClone(tom);
    },
  },
  {
    path: /^\/people\/([^/]+)\/day$/,
    handle: ([, id]) => {
      if (id !== tomSaturday.person.id) throw new ApiError(404, `No day for ${id}`);
      return structuredClone(tomSaturday);
    },
  },
];
