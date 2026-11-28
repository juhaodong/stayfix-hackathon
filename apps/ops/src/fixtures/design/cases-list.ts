import type { BoardView, CaseCard } from "@stayfix/contracts";

import type { DesignFixture } from "@/lib/fixture-api";
import { listOfBoard } from "../case-view";

/**
 * Design fixture `design-cases-list`: the Cases list for Lena Meyer (guest
 * communication) at 19:55 Berlin time on 27 November. The same sample data as the other designs: VIE-NEU-101 · C-124 Anna Nguyen, Lena, Fixie. Every time is fixed.
 */
const at = (hhmm: string) => new Date(`2026-11-27T${hhmm}:00+01:00`).toISOString();
const clock = at("19:55");

const card = (c: Partial<CaseCard> & Pick<CaseCard, "caseId" | "title" | "place">): CaseCard => ({
  origin: "guest",
  guestName: null,
  managerId: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f",
  stage: "in_progress",
  line: "",
  needsYou: null,
  answering: "ai",
  closedAt: null,
  solvedByFixie: false,
  updatedAt: at("19:12"),
  ...c,
});
const said = (conversationId: string, who: string, text: string, hhmm: string, unread = 0, teamOnly = false) => ({
  conversationId,
  last: { who, text, at: at(hhmm), teamOnly },
  unreadAt: Array.from({ length: unread }, () => at(hhmm)),
});

const BOARD: BoardView = {
  now: clock,
  needsYou: [
    card({
      caseId: "case_wifi",
      caseKey: "C-124",
      title: "Wi-Fi not working",
      place: "VIE-NEU-101",
      guestName: "Anna Nguyen",
      conversationId: "conv_wifi",
      sinceWord: "waiting 1 h",
      needsYou: { reason: "guest_waiting", since: at("18:55"), headline: "Anna Nguyen asked for a person", body: "Wi-Fi not working at VIE-NEU-101." },
      activity: said("conv_wifi", "Anna", "Still not working, and my call starts at 9.", "19:12"),
    }),
    card({
      caseId: "case_clean",
      caseKey: "C-122",
      title: "Apartment not clean on arrival",
      place: "BER-KRZ-102",
      guestName: "Anna Rossi",
      conversationId: "conv_clean",
      sinceWord: "waiting 54 min",
      needsYou: { reason: "guest_waiting", since: at("19:01"), headline: "Anna Rossi waits for an answer", body: "The apartment was not clean on arrival." },
      activity: said("conv_clean", "Anna", "The bathroom has not been cleaned.", "20:07"),
    }),
    card({
      caseId: "case_lift",
      caseKey: "C-125",
      origin: "team",
      title: "Lift out of order",
      place: "Linienstraße 112",
      sinceWord: "on hold 1 h",
      needsYou: { reason: "blocked", since: at("18:55"), headline: "The lift waits for the owner", body: "On hold until the owner approves €640." },
      activity: said("conv_lift", "Erik", "Waiting for the owner to approve the part.", "19:12", 0, true),
    }),
  ],
  onTrack: [
    card({ caseId: "case_dish", caseKey: "C-126", origin: "team", title: "Dishwasher leaks", place: "BER-MIT-305", line: "Nobody has taken it yet.", activity: said("conv_dish", "Fixie", "Nobody has taken it yet. Due tomorrow 10:00.", "19:12") }),
    card({ caseId: "case_door", caseKey: "C-123", title: "Guest cannot get in", place: "MUC-SCH-102", guestName: "Yuki Sato", conversationId: "conv_door", activity: said("conv_door", "Yuki", "Yes we're in, thank you so much.", "19:12", 6) }),
  ],
  closedToday: [card({ caseId: "case_towels", caseKey: "C-127", title: "No towels", place: "VIE-NEU-203", guestName: "Priya Thakur", closedAt: at("17:02"), activity: said("conv_towels", "Priya", "Found them, thank you!", "19:12") })],
  chatting: [
    { conversationId: "conv_park", guestName: "Sven Nilsson", place: "MUC-SCH-204", topic: "Where to park", line: "", activity: said("conv_park", "Fixie", "There is a public garage at Schellingstraße 40.", "19:12") },
    { conversationId: "conv_pw", guestName: "Nora Schulz", place: "VIE-NEU-102", topic: "Wi-Fi password", line: "", activity: said("conv_pw", "Fixie", "The network is “Stay-VIE-102”, the password is on the router.", "19:12") },
  ],
};

export const design: DesignFixture = {
  clock,
  persona: "lena",
  routes: [{ path: /^\/cases$/, handle: () => listOfBoard(structuredClone(BOARD)) }],
};
