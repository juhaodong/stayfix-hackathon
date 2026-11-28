import type { BoardQuery, BoardView, CaseCard, TeamKind } from "@stayfix/contracts";

/**
 * The design's sample board: it is 22:50 on Thursday
 * 26 November. Anna waits for a person, the lift is blocked on the owner, hot water is in progress.
 */

/** "22:31" today (or `day` days later), in the apartments' time zone (CET in November). */
/** The fixtures' one clock: 26 November 2026, Berlin time; `day` counts from there (any number of days). */
export const at = (hhmm: string, day = 0) => new Date(Date.parse(`2026-11-26T${hhmm.padStart(5, "0")}:00+01:00`) + day * 86_400_000).toISOString();
export const NOW = at("22:50");

const card = (c: Partial<CaseCard> & Pick<CaseCard, "caseId" | "title" | "place" | "stage" | "line">): CaseCard => ({
  origin: "guest",
  guestName: null,
  managerId: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f",
  needsYou: null,
  answering: "ai",
  closedAt: null,
  solvedByFixie: false,
  updatedAt: NOW,
  ...c,
});

export const CARDS = {
  wifi: card({
    caseId: "case_wifi",
    title: "Wi-Fi down",
    place: "VIE-NEU-101",
    guestName: "Anna Nguyen",
    stage: "in_progress",
    line: "Anna asked for a person at 22:14, 36 minutes ago.",
    answering: "person",
    needsYou: {
      reason: "guest_waiting",
      since: at("22:14"),
      headline: "Anna Nguyen asked for a person",
      body: "The Wi-Fi is down at VIE-NEU-101 and she has a work call at 9 tomorrow.",
    },
  }),
  lift: card({
    caseId: "case_lift",
    origin: "team",
    title: "Lift out of order",
    place: "Lindenstraße 112",
    stage: "assigned",
    line: "The owner has to approve €640 first.",
    answering: "none",
    needsYou: {
      reason: "blocked",
      since: at("19:40"),
      headline: "The lift waits for the owner",
      body: "Blocked until the owner approves €640. Asked 3 hours ago. 2 guests arrive there tomorrow.",
    },
  }),
  water: card({
    caseId: "case_water",
    title: "No hot water",
    place: "BER-MIT-101",
    guestName: "Mei Rossi",
    stage: "in_progress",
    line: "Hannes arrives at 23:09. Mei Rossi knows.",
    answering: "person",
  }),
  bath: card({
    caseId: "case_bath",
    title: "Bathroom not clean",
    place: "BER-KRZ-102",
    guestName: "Anna Rossi",
    stage: "in_progress",
    line: "Marta arrives at 23:39. Fixie is talking to Anna Rossi.",
  }),
  keypad: card({
    caseId: "case_keypad",
    title: "Keypad rejects code",
    place: "MUC-SCH-102",
    guestName: "Yuki Schmidt",
    managerId: "m_isar",
    stage: "fixed",
    line: "Fixed at 21:50. Waiting for Yuki Schmidt to confirm.",
  }),
  dish: card({
    caseId: "case_dish",
    origin: "team",
    title: "Dishwasher leaks",
    place: "BER-MIT-205",
    stage: "reported",
    line: "Nobody has taken it yet. Due tomorrow at 12:00.",
    answering: "none",
  }),
  heat: card({
    caseId: "case_heat",
    title: "Radiator makes noise",
    place: "MUC-SCH-305",
    guestName: "Lukas Bauer",
    managerId: "m_isar",
    stage: "assigned",
    line: "David comes tomorrow at 10:00. Fixie told the guest.",
  }),
  fuse: card({
    caseId: "case_fuse",
    title: "Blown fuse",
    place: "BER-MIT-101",
    guestName: "Mei Rossi",
    stage: "confirmed",
    line: "Fixed in 35 minutes. Mei Rossi confirmed at 18:40.",
    closedAt: at("18:40"),
  }),
  towels: card({
    caseId: "case_towels",
    title: "No towels",
    place: "VIE-NEU-203",
    guestName: "Omar Haddad",
    stage: "confirmed",
    line: "Fixie solved it alone: showed Omar Haddad the linen cupboard. Confirmed at 16:05.",
    closedAt: at("16:05"),
    solvedByFixie: true,
  }),
  keycard: card({
    caseId: "case_keycard",
    title: "Key card not working",
    place: "BER-KRZ-102",
    guestName: "Anna Rossi",
    stage: "confirmed",
    line: "Fixie solved it alone with Anna Rossi at 14:20. No team needed.",
    closedAt: at("14:20"),
    solvedByFixie: true,
  }),
} satisfies Record<string, CaseCard>;

/** Which teams work on each case, and who is in its room: enough to answer "Mine" and "My team". */
const TEAMS: Record<string, TeamKind[]> = {
  case_wifi: ["guest_communication"],
  case_lift: ["property_management"],
  case_water: ["property_management", "guest_communication", "property_management"],
  case_bath: ["cleaning", "property_management"],
  case_keypad: ["property_management"],
  case_dish: ["property_management"],
  case_heat: ["property_management"],
};
const PEOPLE: Record<string, string[]> = { case_wifi: ["lena"], case_lift: ["lena"], case_water: ["lena"] };

const CHATTING: BoardView["chatting"] = [
  { conversationId: "conv_checkout", guestName: "Omar Haddad", place: "VIE-NEU-203", topic: "Late check-out", line: "Omar Haddad asked at 22:12. Fixie offered 12:00 for €20." },
  { conversationId: "conv_parking", guestName: "Lukas Bauer", place: "MUC-SCH-204", topic: "Where to park", line: "Lukas Bauer asked at 21:40. Fixie sent the garage address." },
];

/** Nothing needs anyone: the same cases, later in the evening (the design's "calm" board). */
const CALM: Partial<Record<keyof typeof CARDS, Partial<CaseCard>>> = {
  wifi: { needsYou: null, line: "The provider reset the line at 22:55. Fixie is checking with Anna Nguyen." },
  lift: { needsYou: null, stage: "in_progress", line: "The owner approved €640. Erik fits the sensor tomorrow at 9:00." },
};

export function fixtureBoard(q: BoardQuery, viewerId: string, scenario: "default" | "calm" | "empty"): BoardView {
  if (scenario === "empty") return { now: NOW, needsYou: [], onTrack: [], closedToday: [], chatting: [] };
  const managerOf = (place: string) => (place.startsWith("MUC-") ? "m_isar" : "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f");
  const cards = Object.entries(CARDS).map(([k, c]) => (scenario === "calm" ? { ...c, ...CALM[k as keyof typeof CARDS] } : c));
  const shown = cards.filter(
    (c) =>
      (!q.manager || c.managerId === q.manager) &&
      (q.scope !== "mine" || !!c.needsYou || (PEOPLE[c.caseId] ?? []).includes(viewerId)) &&
      (q.scope !== "team" || !q.team || (TEAMS[c.caseId] ?? []).includes(q.team)),
  );
  const open = shown.filter((c) => !c.closedAt);
  return {
    now: NOW,
    needsYou: open.filter((c) => c.needsYou),
    onTrack: open.filter((c) => !c.needsYou),
    closedToday: shown.filter((c) => c.closedAt),
    chatting: CHATTING.filter((c) => !q.manager || managerOf(c.place) === q.manager),
  };
}
