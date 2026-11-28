import type { JobCard, JobsView, MapBuilding, Priority, TeamKind, TechnicianOnMap, TicketStatus } from "@stayfix/contracts";

import type { FixtureRoute } from "@/lib/fixture-api";

/**
 * The Board's design fixtures: the
 * mock's sample data. Jonas Becker (ops lead) on Friday 27 November at 19:55 Berlin time,
 * the same evening as the Cases fixtures. The Board reads `GET /jobs`.
 */
const at = (day: string, hhmm: string) => new Date(`2026-11-${day}T${hhmm}:00+01:00`).toISOString();
export const clock = at("27", "19:55");

const TEAM: Record<string, { id: string; kind: TeamKind }> = {
  "Local team Berlin": { id: "t_local_berlin", kind: "property_management" },
  "Maintenance Berlin": { id: "t_maint_berlin", kind: "property_management" },
  "Guest communication": { id: "t_comms", kind: "guest_communication" },
  "Cleaning Berlin": { id: "t_clean_berlin", kind: "cleaning" },
  "Isar Homes Maintenance": { id: "t_maint_munich", kind: "property_management" },
  "Building services": { id: "t_building_berlin", kind: "property_management" },
};
const PEOPLE: Record<string, string> = {
  lena: "Lena Meyer",
  tom: "Tom Weber",
  hannes: "Hannes Haas",
  jonas: "Jonas Becker",
  marta: "Marta Kowalski",
  erik: "Erik Lange",
  david: "David Thaler",
  katrin: "Katrin Huber",
};
const BUILDINGS: (MapBuilding & { key: string })[] = [
  { key: "mitte", id: "b_lin112", name: "Linienstraße 112", city: "Berlin", address: "Linienstraße 112, 10115 Berlin", lat: 52.5275, lng: 13.3935, area: "Berlin Mitte", apartments: 6 },
  { key: "kreuz", id: "b_ora31", name: "Oranienstraße 31", city: "Berlin", address: "Oranienstraße 31, 10999 Berlin", lat: 52.4998, lng: 13.4215 },
  { key: "muc", id: "b_sch8", name: "Schellingstraße 8", city: "Munich", address: "Schellingstraße 8, 80799 München", lat: 48.1508, lng: 11.5745 },
  { key: "vie", id: "b_neu5", name: "Neubaugasse 5", city: "Vienna", address: "Neubaugasse 5, 1070 Wien", lat: 48.2016, lng: 16.3497 },
];
const building = (key: string) => BUILDINGS.find((b) => b.key === key)!;

type Row = {
  k: string;
  t: string;
  apt: string;
  b: string;
  c: string;
  team: string;
  who: string | null;
  due: string;
  prio?: "Urgent" | "High";
  guestSince?: string;
  s: TicketStatus;
  take?: true;
  mine?: true;
  late?: true;
  hold?: { reason: string; since: string };
  manager?: "isar";
};
const PRIORITY: Record<string, Priority> = { Urgent: "p1", High: "p2" };

/** The mock's eleven open jobs, in its order. */
const ROWS: Row[] = [
  { k: "SF-819", t: "Let guest into BER-KRZ-102", apt: "BER-KRZ-102", b: "kreuz", c: "C-127", team: "Local team Berlin", who: null, due: at("27", "20:10"), prio: "Urgent", guestSince: at("27", "19:49"), s: "todo" },
  { k: "SF-822", t: "Pre-arrival check at BER-MIT-101", apt: "BER-MIT-101", b: "mitte", c: "C-121", team: "Maintenance Berlin", who: null, due: at("28", "12:00"), s: "todo", take: true },
  { k: "SF-826", t: "Answer Mei about a refund", apt: "BER-MIT-203", b: "mitte", c: "C-123", team: "Guest communication", who: null, due: at("27", "20:05"), guestSince: at("27", "19:43"), s: "todo" },
  { k: "SF-824", t: "Deep clean BER-KRZ-102", apt: "BER-KRZ-102", b: "kreuz", c: "C-122", team: "Cleaning Berlin", who: null, due: at("27", "21:00"), prio: "High", s: "todo" },
  { k: "SF-817", t: "Dishwasher leaks at BER-MIT-305", apt: "BER-MIT-305", b: "mitte", c: "C-119", team: "Maintenance Berlin", who: "tom", due: at("27", "21:00"), s: "acknowledged" },
  { k: "SF-828", t: "Check heating at MUC-SCH-204", apt: "MUC-SCH-204", b: "muc", c: "C-126", team: "Isar Homes Maintenance", who: "david", due: at("28", "10:00"), s: "acknowledged", manager: "isar" },
  { k: "SF-813", t: "Wi-Fi down at VIE-NEU-101", apt: "VIE-NEU-101", b: "vie", c: "C-124", team: "Guest communication", who: "lena", due: at("27", "19:42"), late: true, prio: "High", guestSince: at("27", "17:55"), s: "in_progress" },
  { k: "SF-815", t: "Replace shower head at BER-MIT-203", apt: "BER-MIT-203", b: "mitte", c: "C-120", team: "Maintenance Berlin", who: "hannes", due: at("27", "20:30"), s: "in_progress" },
  { k: "SF-823", t: "Turnover clean at BER-MIT-101", apt: "BER-MIT-101", b: "mitte", c: "C-121", team: "Cleaning Berlin", who: "marta", due: at("27", "21:30"), s: "in_progress" },
  { k: "SF-635", t: "Lift out of order at Linienstraße 112", apt: "Linienstraße 112", b: "mitte", c: "C-125", team: "Building services", who: "erik", due: at("30", "12:00"), prio: "High", s: "blocked", hold: { reason: "Waiting for the owner to approve €640", since: at("25", "19:55") } },
  { k: "SF-809", t: "Window lock broken at BER-MIT-305", apt: "BER-MIT-305", b: "mitte", c: "C-118", team: "Maintenance Berlin", who: "jonas", mine: true, due: at("29", "18:00"), s: "blocked", hold: { reason: "Part ordered, arrives Monday", since: at("27", "16:20") } },
];

/** The mock's six jobs done today (`DONE`), newest first. */
const DONE: { k: string; t: string; who: string; at: string; apt: string; b: string; team: string }[] = [
  { k: "SF-811", t: "Pre-arrival check at BER-MIT-204", who: "tom", at: at("27", "14:02"), apt: "BER-MIT-204", b: "mitte", team: "Maintenance Berlin" },
  { k: "SF-806", t: "Reset router at VIE-NEU-101", who: "lena", at: at("27", "12:40"), apt: "VIE-NEU-101", b: "vie", team: "Guest communication" },
  { k: "SF-812", t: "Turnover clean at BER-KRZ-102", who: "marta", at: at("27", "11:15"), apt: "BER-KRZ-102", b: "kreuz", team: "Cleaning Berlin" },
  { k: "SF-805", t: "Bring spare keys to MUC-SCH-102", who: "katrin", at: at("27", "10:30"), apt: "MUC-SCH-102", b: "muc", team: "Isar Homes Maintenance" },
  { k: "SF-804", t: "Fix bathroom light at BER-MIT-305", who: "hannes", at: at("27", "09:50"), apt: "BER-MIT-305", b: "mitte", team: "Maintenance Berlin" },
  { k: "SF-803", t: "Answer Paul about late check-out", who: "lena", at: at("27", "08:20"), apt: "VIE-NEU-101", b: "vie", team: "Guest communication" },
];

const ARBIO = { id: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", name: "Arbio" };
const ISAR = { id: "m_isar", name: "Isar Homes" };

function card(r: Row): JobCard {
  const b = building(r.b);
  const team = TEAM[r.team]!;
  return {
    id: `tkt_${r.k.slice(3)}`,
    key: r.k,
    title: r.t,
    status: r.s,
    priority: r.prio ? PRIORITY[r.prio]! : "p3",
    dueAt: r.due,
    late: !!r.late,
    team: { id: team.id, name: r.team, kind: team.kind },
    assignee: r.who ? PEOPLE[r.who]! : null,
    person: r.who ? { id: r.who, name: PEOPLE[r.who]! } : null,
    mine: !!r.mine,
    takeable: !!r.take,
    place: { label: r.apt, buildingId: b.id, buildingName: b.name, city: b.city },
    // SF-813's case is the group panel's sample case (case-wifi.ts): `design-B3` opens it beside the Board.
    case: r.k === "SF-813" ? { id: "case_wifi", key: r.c, conversationId: "conv_wifi", title: "Wi-Fi not working" } : { id: `case_${r.c.slice(2)}`, key: r.c, conversationId: `conv_${r.c.slice(2)}`, title: r.t },
    guestWaitingSince: r.guestSince ?? null,
    holdReason: r.hold?.reason ?? null,
    doneAt: null,
    manager: r.manager === "isar" ? ISAR : ARBIO,
    facts: {
      late: !!r.late,
      lateSince: r.late ? r.due : null,
      guestWaitingSince: r.guestSince ?? null,
      onHold: r.hold ? { since: r.hold.since, reason: r.hold.reason } : null,
      waitsForOwner: r.k === "SF-635" ? { since: r.hold!.since, amountEur: 640 } : null,
      untaken: !r.who,
    },
  };
}

function doneCard(d: (typeof DONE)[number]): JobCard {
  const b = building(d.b);
  const team = TEAM[d.team]!;
  return {
    ...card({ k: d.k, t: d.t, apt: d.apt, b: d.b, c: "C-100", team: d.team, who: d.who, due: d.at, s: "done" }),
    team: { id: team.id, name: d.team, kind: team.kind },
    place: { label: d.apt, buildingId: b.id, buildingName: b.name, city: b.city },
    case: null,
    doneAt: d.at,
    facts: { late: false, lateSince: null, guestWaitingSince: null, onHold: null, waitsForOwner: null, untaken: false },
  };
}

/** Technicians who share their location: two at Linienstraße 112, Tom on the way there, Erik idle. */
const TECHNICIANS: TechnicianOnMap[] = [
  { staffId: "hannes", name: "Hannes Haas", teamName: "Maintenance Berlin", lat: 52.5276, lng: 13.3936, at: at("27", "19:52"), job: { key: "SF-815", title: "Replace shower head at BER-MIT-203", status: "in_progress", buildingId: "b_lin112", eta: null }, atBuildingId: "b_lin112" },
  { staffId: "marta", name: "Marta Kowalski", teamName: "Cleaning Berlin", lat: 52.5274, lng: 13.3934, at: at("27", "19:50"), job: { key: "SF-823", title: "Turnover clean at BER-MIT-101", status: "in_progress", buildingId: "b_lin112", eta: null }, atBuildingId: "b_lin112" },
  { staffId: "tom", name: "Tom Weber", teamName: "Maintenance Berlin", lat: 52.4995, lng: 13.372, at: at("27", "19:53"), job: { key: "SF-817", title: "Dishwasher leaks at BER-MIT-305", status: "acknowledged", buildingId: "b_lin112", eta: at("27", "20:20") }, atBuildingId: null },
  { staffId: "erik", name: "Erik Lange", teamName: "Building services", lat: 52.509, lng: 13.448, at: at("27", "19:43"), job: null, atBuildingId: null },
];

export const JOBS: JobsView = {
  now: clock,
  jobs: ROWS.map(card),
  doneToday: DONE.map(doneCard),
  buildings: BUILDINGS.map(({ key: _key, ...b }) => b),
  technicians: TECHNICIANS,
};

/** `GET /jobs`: `?city=` keeps that city's cards. */
const answer = (_m: RegExpMatchArray, req: { url: URL }) => {
  const city = req.url.searchParams.get("city");
  return city ? { ...JOBS, jobs: JOBS.jobs.filter((j) => j.place.city === city), doneToday: JOBS.doneToday.filter((j) => j.place.city === city) } : JOBS;
};
export const boardRoutes: FixtureRoute[] = [
  { path: /^\/jobs$/, handle: answer },
];
