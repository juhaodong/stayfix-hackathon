import { z } from "zod";
import { PersonRef, StatusMark } from "./case-view.js";

/**
 * One apartment's page: `GET /apartments/:code` gives
 * the header, the four facts and Now (`ApartmentView`); each tab reads its own part on demand
 * (`/calendar`, `/teams`, `/details`, `/access`). Staff only. Sentences ("line") are the api's,
 * written from facts by templates; the console only draws them.
 */

/** Something open at the apartment, as a row of Now: a case or a job, its sentence and its mark. */
export const NowItem = z.object({
  kind: z.enum(["case", "job"]),
  /** "BER-KRZ-101 · C-148" for a case, "SF-231 Check the boiler pressure" for a job. */
  title: z.string(),
  line: z.string(),
  status: StatusMark,
  opens: z.object({ caseId: z.string().optional(), jobKey: z.string().optional() }),
});
export type NowItem = z.infer<typeof NowItem>;

/** A guest in Now: who, how many, and their stay in one sentence. */
export const NowGuest = z.object({ person: PersonRef, guests: z.number().int(), line: z.string(), reservationCode: z.string() });
export type NowGuest = z.infer<typeof NowGuest>;

export const ApartmentView = z.object({
  code: z.string(),
  name: z.string(),
  /** "Spacious 2-bedroom in Oranienstraße · Oranienstraße 31, 10999 Berlin, floor 1 · 2 bedrooms, sleeps 4 · Managed by Arbio". */
  lead: z.string(),
  /** The header's mark: "Guest here now", "Free tonight", "Out of use". */
  status: StatusMark,
  /** Where it is: the city (its map) and the building's coordinates. */
  place: z.object({ city: z.string(), buildingId: z.string().optional(), lat: z.number().nullable(), lng: z.number().nullable() }),
  /** The owner and their limit, for what decides above it (an estimate's dialog). */
  owner: z.object({ id: z.string(), name: z.string(), approvalLimitEur: z.number().int() }),
  /** The four facts under the header, each a label and its value. */
  facts: z.object({
    owner: z.string(),
    gettingIn: z.string(),
    wifi: z.string(),
    /** Who is on duty now for this apartment: the avatars and "4 on duty now". */
    onDuty: z.array(PersonRef),
  }),
  now: z.object({
    /** "Fri 27 Nov, 14:20", in the apartment's time. */
    at: z.string(),
    staying: NowGuest.nullable(),
    /** "Open here · 1 case, 3 jobs". */
    openLabel: z.string(),
    open: z.array(NowItem),
    next: NowGuest.nullable(),
    /** "Free tonight after James leaves: Sun 29 and Mon 30 Nov." */
    freeLine: z.string().nullable(),
  }),
}).meta({ audience: "team" });
export type ApartmentView = z.infer<typeof ApartmentView>;

/** A stay on the calendar, drawn by night: the afternoon it starts to the morning it ends. */
export const CalendarStay = z.object({
  reservationCode: z.string(),
  /** "James Haddad · 3 guests"; a week it continues into says only the name. */
  label: z.string(),
  name: z.string(),
  /** First and last local date of its nights (the check-out day is not a night). */
  checkIn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  checkOut: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  state: z.enum(["here", "coming", "left"]),
  /** Local check-in and check-out times, a late check-out or early check-in included ("15:00", "11:00"). */
  inTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  outTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  /** "in Sat 15:00 → out Wed 11:00". */
  when: z.string().optional(),
  /** Its case's group on Cases, when it has one. */
  caseId: z.string().nullable(),
});
export type CalendarStay = z.infer<typeof CalendarStay>;

/** What opens when a calendar item is clicked: its popover's facts and two ways on. */
export const CalendarItemDetail = z.object({
  title: z.string(),
  status: StatusMark,
  when: z.string(),
  who: z.object({ person: PersonRef, team: z.string() }).nullable(),
  case: z.string().nullable(),
  entry: z.string().nullable(),
  actions: z.array(z.object({ label: z.string(), opens: z.object({ caseId: z.string().optional(), jobKey: z.string().optional() }) })),
});
export type CalendarItemDetail = z.infer<typeof CalendarItemDetail>;

/** A visit, a job's due time, a check or planned maintenance, on its local day and time. */
export const CalendarItem = z.object({
  id: z.string(),
  kind: z.enum(["visit", "job", "check", "maintenance"]),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** The month's time ("16:00": the start, or the due time); null: not shown in the month. */
  time: z.string().regex(/^\d{2}:\d{2}$/).nullable(),
  /** Its slot on the week's hours; null: not drawn in the week. */
  slot: z.object({ start: z.string().regex(/^\d{2}:\d{2}$/), end: z.string().regex(/^\d{2}:\d{2}$/) }).nullable(),
  /** The month's short words ("Visit · Tom, boiler") and the week's ("Visit · check the boiler"). */
  label: z.string(),
  weekLabel: z.string(),
  /** The week view's second line: who, and what about it ("Marta Kowalski · due 15:00 · SF-233"). */
  weekLine: z.string().nullable(),
  done: z.boolean(),
  /** It needs the viewer (nobody has taken it): the accent. */
  needsYou: z.boolean(),
  detail: CalendarItemDetail.nullable(),
});
export type CalendarItem = z.infer<typeof CalendarItem>;

export const ApartmentCalendar = z.object({
  /** The month view's first Monday and the number of weeks; the week view's Monday. */
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  weeks: z.number().int(),
  weekOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** The local time now, for the week view's line ("14:20"). */
  nowTime: z.string().regex(/^\d{2}:\d{2}$/),
  stays: z.array(CalendarStay),
  blocks: z.array(z.object({ id: z.string(), from: z.string(), to: z.string(), reason: z.string() })),
  items: z.array(CalendarItem),
}).meta({ audience: "team" });
export type ApartmentCalendar = z.infer<typeof ApartmentCalendar>;

/** The teams that look after the apartment, by its manager. */
export const ApartmentTeamsView = z.object({
  /** "Managed by Arbio, Berlin". */
  managedBy: z.string(),
  teams: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      about: z.string(),
      lead: PersonRef.nullable(),
      onDuty: z.object({ person: PersonRef, until: z.string() }).nullable(),
      people: z.array(PersonRef),
      /** What is open here for this team as a mark; null: "Nothing open". */
      open: StatusMark.nullable(),
    }),
  ),
}).meta({ audience: "team" });
export type ApartmentTeamsView = z.infer<typeof ApartmentTeamsView>;

const Fact = z.object({ label: z.string(), value: z.string() });

/** Location, owner, good to know and appliances, on one tab. */
export const ApartmentDetailsView = z.object({
  location: z.object({
    address: z.string(),
    entrance: z.string().nullable(),
    sameBuilding: z.array(z.string()),
    /** "· all Kaiser Immobilien GmbH". */
    sameBuildingLine: z.string().nullable(),
  }),
  goodToKnow: z.array(Fact),
  owner: z.object({
    name: z.string(),
    line: z.string(),
    approvalLimit: z.string(),
    emergencies: z.string().nullable(),
    contact: z.string(),
    contractEnds: z.string().nullable(),
    insurance: z.string().nullable(),
    decisions: z.array(z.object({ title: z.string(), line: z.string(), status: StatusMark })),
  }),
  appliances: z.array(z.object({ name: z.string(), model: z.string().nullable(), where: z.string().nullable(), service: z.string().nullable(), file: z.string().nullable() })),
}).meta({ audience: "team" });
export type ApartmentDetailsView = z.infer<typeof ApartmentDetailsView>;

/** How to get in, the codes as masks (Show reveals one, and is logged), the Wi-Fi, and the log. */
export const ApartmentAccessView = z.object({
  steps: z.array(z.object({ title: z.string(), text: z.string(), code: z.object({ which: z.enum(["door", "keybox", "wifi"]), label: z.string() }).nullable() })),
  facts: z.array(Fact.extend({ more: z.string().nullable().optional() })),
  wifi: z.object({ network: z.string(), router: z.string(), guestLine: z.string() }),
  /** The smart locks on the way in, as they last reported: the same state the guest's Home tab shows. */
  locks: z.array(z.object({ where: z.string(), locked: z.boolean(), open: z.boolean(), batteryLevel: z.number().int().nullable(), online: z.boolean(), updated: z.string().nullable() })),
  changes: z.array(z.object({ text: z.string(), when: z.string() })),
}).meta({ audience: "team" });
export type ApartmentAccessView = z.infer<typeof ApartmentAccessView>;

/** Which secret of an apartment a code row is about. */
export const AccessSecret = z.enum(["door", "keybox", "wifi"]);
export type AccessSecret = z.infer<typeof AccessSecret>;

/**
 * One secret shown to a colleague (`POST /apartments/:code/access/codes/:which/show`): the value, when
 * it was shown and until when the page shows it. Every Show writes an `access_log` row (`kind: "shown"`);
 * the value is returned only here, never in another read model, an event or a log line.
 */
export const ApartmentCodeReveal = z
  .object({ which: AccessSecret, value: z.string(), shownAt: z.iso.datetime(), until: z.iso.datetime() })
  .meta({ audience: "team" });
export type ApartmentCodeReveal = z.infer<typeof ApartmentCodeReveal>;

/** Change a code (`POST /apartments/:code/access/codes`): from now or the next turnover; Fixie may send it to the guest in house (only from now). */
export const ChangeAccessCode = z.object({ which: AccessSecret, code: z.string().min(4), from: z.enum(["now", "next_turnover"]), tellGuest: z.boolean() });
export type ChangeAccessCode = z.infer<typeof ChangeAccessCode>;

/** Block days (`POST /apartments/:code/blocks`): local dates, both included, and why. */
export const CreateUnitBlock = z.object({ from: z.iso.date(), to: z.iso.date(), reason: z.string().trim().min(1).max(200) });
export type CreateUnitBlock = z.infer<typeof CreateUnitBlock>;

/** Edit the steps of getting in (`PATCH /apartments/:code/access`). */
export const PatchApartmentAccess = z.object({ steps: z.array(z.object({ title: z.string().trim().min(1), text: z.string(), code: AccessSecret.nullable() })).min(1).max(8) });
export type PatchApartmentAccess = z.infer<typeof PatchApartmentAccess>;
