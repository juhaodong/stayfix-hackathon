/**
 * The board's truth. Most urgent first by what the guest is living through, and "you" only
 * when the next move is the viewer's. Pure functions, no database; 09:25 on Friday 27 November, Berlin.
 */
import type * as C from "@stayfix/contracts";
import { describe, expect, it } from "vitest";
import { HANDOVER_STEP } from "../src/domain/case-workflow.service.js";
import { askedOf, cardOf } from "../src/read/case-view/card.js";
import { byUrgency, needsYouOf, nextMoveOf, type NeedsYou } from "../src/read/case-view/needs.js";
import { pulledInOf, urgentDetailOf } from "../src/read/facts/guest.js";
import { ticketHistory } from "../src/read/facts/work.js";
import { type CaseFacts, type TicketFacts, type Viewer } from "../src/read/facts/types.js";
import { candidateNote, sinceWord, statusOf, waitingForText, waitLength } from "../src/read/case-view/sentences.js";

const TZ = "Europe/Berlin";
const NOW = new Date("2026-11-27T08:25:00Z"); // 09:25 in Berlin
/** A local Berlin time today (UTC+1), or `dayOffset` days later. */
const at = (hhmm: string, dayOffset = 0) => {
  const [h, m] = hhmm.split(":").map(Number);
  return new Date(Date.UTC(2026, 10, 27 + dayOffset, h! - 1, m!));
};

function ticket(over: Partial<TicketFacts> = {}): TicketFacts {
  return {
    id: "tkt_1",
    key: "SF-1",
    title: "Fix the boiler",
    description: "",
    team: "property_management",
    teamName: "Maintenance Berlin",
    teamId: "t_maint_berlin",
    assignee: null,
    status: "todo",
    eta: null,
    dueAt: null,
    slaBreachedAt: null,
    createdAt: at("09:00"),
    guestFacing: false,
    playbookStep: null,
    ownerApproval: null,
    ownerName: null,
    ownerLimitEur: null,
    acceptedAt: null,
    acceptedBy: null,
    assignedAt: null,
    assignedBy: null,
    estimateNote: null,
    startedAt: null,
    etaSetAt: null,
    doneAt: null,
    doneBy: null,
    blockedAt: null,
    blockedFrom: null,
    blockReason: null,
    blocks: [],
    openedAt: at("09:00"),
    ...over,
  };
}

const AI = { id: "conv", mode: "agent" as const, assigneeId: null, assigneeName: null, members: [] as C.RoomMember[] };

function facts(over: Partial<CaseFacts> = {}): CaseFacts {
  return {
    id: "case_1",
    origin: "guest",
    playbookId: "no_hot_water",
    title: "No hot water",
    summary: "No hot water",
    status: "escalated",
    createdAt: at("09:00"),
    updatedAt: at("09:00"),
    closedAt: null,
    closedBy: null,
    solvedByFixie: false,
    wholeBuilding: false,
    place: "BER-MIT-101",
    unitId: "u_ber_mit_101",
    unitCode: "BER-MIT-101",
    city: "Berlin",
    timeZone: TZ,
    managerId: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f",
    partnerName: null,
    guest: { name: "Mei Rossi", checkOut: at("11:00", 2), checkIn: at("15:00", -3), guests: 2 },
    conversation: AI,
    opener: null,
    firstGuestMessage: null,
    lastGuestMessage: null,
    unansweredSince: null,
    tickets: [],
    suggestions: [],
    documents: [],
    arrivals: [],
    movedTo: null,
    guestNowIn: null,
    staying: null,
    ...over,
  };
}

const LENA: Viewer = { staffId: "lena", name: "Lena Meyer", team: "guest_communication" };
const JONAS: Viewer = { staffId: "jonas", name: "Jonas Becker" };
const KATRIN: Viewer = { staffId: "katrin", name: "Katrin Huber" };
const MARTA: Viewer = { staffId: "marta", name: "Marta Nowak", team: "cleaning" };

const suggestion = (over: Partial<C.TicketSuggestion> = {}): C.TicketSuggestion => ({
  id: "sug_1",
  caseId: "case_1",
  ticketId: null,
  change: { kind: "priority", ticketKey: "SF-1", to: "p2" },
  reason: "It is urgent.",
  status: "pending",
  createdBy: { type: "agent", agentId: "dispatcher" },
  createdAt: at("09:10").toISOString(),
  resolvedBy: null,
  resolvedAt: null,
  resultTicketId: null,
  ...over,
});

// The tester's morning (U1-1): five cases at once.
const lockedOut = facts({
  id: "locked",
  playbookId: "locked_out",
  title: "Guest cannot get in",
  place: "BER-KRZ-203",
  guest: { name: "James Schmidt", checkOut: at("11:00", 3), checkIn: at("15:00", -3) },
  tickets: [
    ticket({ id: "letin", key: "SF-10", title: "Let guest into BER-KRZ-203", description: "Guest is outside and cannot get in. Bring a physical key or reset the lock on site.", team: "property_management", teamName: "Local team Berlin", guestFacing: true, urgent: true, dueAt: at("09:55"), openedAt: at("09:25"), createdAt: at("09:25") }),
  ],
  // Fixie suggests raising the job nobody has taken: never ahead of the fact that nobody has.
  suggestions: [suggestion({ ticketId: "letin", change: { kind: "priority", ticketKey: "SF-10", to: "p1" } })],
  urgentDetail: "James wrote: “My phone is at 8%, please hurry”",
});
const askedHoursAgo = facts({
  id: "anna",
  playbookId: "wifi_down",
  title: "Wi-Fi not working",
  place: "VIE-NEU-101",
  timeZone: "Europe/Vienna",
  guest: { name: "Anna Nguyen", checkOut: at("11:00", 3), checkIn: at("15:00", -2) },
  conversation: { ...AI, members: [{ id: "fixie", name: "Fixie" }, { id: "lena", name: "Lena Meyer" }] },
  pulledIn: [{ id: "lena", name: "Lena Meyer", at: at("04:24") }],
  guestMessageTimes: [at("04:24")],
  tickets: [ticket({ id: "h", playbookStep: HANDOVER_STEP, team: "guest_communication", teamName: "Guest communication", openedAt: at("04:24"), createdAt: at("04:24") })],
});
const lateCleaning = facts({
  id: "clean",
  playbookId: "unit_not_clean",
  title: "Apartment not clean on arrival",
  place: "BER-KRZ-101",
  guest: { name: "James Haddad", checkOut: at("11:00", 2), checkIn: at("15:00", -2) },
  tickets: [ticket({ id: "c", team: "cleaning", teamName: "Cleaning Berlin", assignee: "Marta Nowak", status: "acknowledged", guestFacing: true, dueAt: at("08:45") })],
});
const ownerWait = facts({
  id: "mei",
  tickets: [
    ticket({
      id: "w",
      status: "blocked",
      blockedFrom: "acknowledged",
      blockedAt: at("09:15"),
      assignee: "Tom Weber",
      guestFacing: true,
      ownerName: "Helga Weber",
      ownerApproval: { ownerId: "o_weber", amountEur: 980, status: "pending", requestedAt: at("09:15").toISOString(), decidedAt: null, note: null },
    }),
  ],
});
const farOff = facts({
  id: "far",
  origin: "team",
  guest: null,
  title: "Dishwasher leaks",
  place: "BER-MIT-305",
  tickets: [ticket({ id: "d", dueAt: at("12:00", 1) })],
});
const MORNING = [farOff, ownerWait, lateCleaning, askedHoursAgo, lockedOut];

/** The board's three groups for a viewer, each most urgent first, as the board service builds them. */
function board(viewer: Viewer, cases = MORNING) {
  const rows = cases.map((f) => ({ f, ...cardOf(f, viewer, NOW) }));
  const group = (g: string) =>
    rows
      .filter((r) => r.need && r.next?.group === g)
      .map((r) => ({ need: r.need!, id: r.f.id, card: r.card }))
      .sort(byUrgency);
  return { you: group("you"), other: group("other"), none: rows.filter((r) => !r.need || r.next?.group === "none").map((r) => r.f.id) };
}

describe("the most urgent first, by what the guest lives through", () => {
  it("ranks urgent work nobody has taken over a guest waiting, over late work, over the owner", () => {
    expect(needsYouOf(lockedOut, JONAS, NOW)).toMatchObject({ reason: "unassigned", rank: 0 });
    expect(needsYouOf(askedHoursAgo, JONAS, NOW)).toMatchObject({ reason: "guest_waiting", rank: 2 });
    expect(needsYouOf(lateCleaning, JONAS, NOW)).toMatchObject({ reason: "late", rank: 4 });
    expect(needsYouOf(ownerWait, JONAS, NOW)).toMatchObject({ reason: "blocked", rank: 5 });
    // Due tomorrow, nobody on it: not "now" (U1-12).
    expect(needsYouOf(farOff, JONAS, NOW)).toBeNull();
    expect(board(JONAS).you.map((x) => x.id)).toEqual(["locked", "anna", "clean"]);
  });

  it("never lets a suggestion about a job outrank that nobody has taken it", () => {
    const need = needsYouOf(lockedOut, JONAS, NOW)!;
    expect(need.reason).toBe("unassigned");
    const { card } = cardOf(lockedOut, JONAS, NOW);
    expect(card.line).toBe("Nobody has taken it. Guest is outside and cannot get in. James wrote: “My phone is at 8%, please hurry”");
    expect(card.line).not.toContain("Fixie suggests");
    expect(card.needsYou?.body).toContain("Nobody has taken it. Guest is outside and cannot get in.");
  });

  it("uses the playbook's Urgent, not the kind of case: the same job without it waits behind a guest", () => {
    const plain = facts({ ...lockedOut, id: "plain", tickets: [{ ...lockedOut.tickets[0]!, urgent: false }] });
    expect(needsYouOf(plain, JONAS, NOW)).toMatchObject({ reason: "unassigned", rank: 3 });
    expect(board(JONAS, [plain, askedHoursAgo]).you.map((x) => x.id)).toEqual(["anna", "plain"]);
  });

  it("puts guests who wait longest first, and work becomes 'now' within 4 hours of its due time", () => {
    const n = (rank: number, since: string): { need: NeedsYou } => ({ need: { reason: "guest_waiting", since: at(since), rank } });
    expect([n(2, "09:00"), n(2, "04:24"), n(0, "09:20")].sort(byUrgency).map((x) => x.need.since)).toEqual([at("09:20"), at("04:24"), at("09:00")]);
    const soon = facts({ ...farOff, tickets: [ticket({ id: "d", dueAt: at("13:20") })] });
    const later = facts({ ...farOff, tickets: [ticket({ id: "d", dueAt: at("13:30") })] });
    expect(needsYouOf(soon, JONAS, NOW)?.reason).toBe("unassigned");
    expect(needsYouOf(later, JONAS, NOW)).toBeNull();
  });
});

describe("'you' is true, per persona", () => {
  it("Lena: the guest she was asked to answer; the late cleaning job is Marta's, the €980 the owner's", () => {
    const b = board(LENA);
    expect(b.you.map((x) => x.id)).toEqual(["anna"]);
    // The urgent job nobody has taken is not hers to take, but never out of sight: first under
    // "Waiting for someone else", with the team and that nobody has it.
    expect(b.other.map((x) => [x.id, x.card.waitingFor?.name, x.card.waitingFor?.nobody ?? false])).toEqual([
      ["locked", "Local team Berlin", true],
      ["clean", "Marta", false],
      ["mei", "Helga Weber", false],
    ]);
    // Not urgent, another team's: stays under "Not waiting for you".
    const plain = facts({ ...lockedOut, id: "plain", tickets: [{ ...lockedOut.tickets[0]!, urgent: false }] });
    expect(cardOf(plain, LENA, NOW).next?.group).toBe("none");
    // The far-off one is not now.
    expect(b.none).toEqual(["far"]);
    expect(statusOf(lockedOut, "reported", needsYouOf(lockedOut, LENA, NOW), nextMoveOf(lockedOut, needsYouOf(lockedOut, LENA, NOW)!, LENA, NOW)).status).toBe("Nobody has taken it");
  });

  it("Jonas (ops lead): untaken work, and the guest Lena has not answered for 20 minutes, with that said", () => {
    const b = board(JONAS);
    expect(b.you.map((x) => x.id)).toEqual(["locked", "anna", "clean"]);
    const anna = b.you.find((x) => x.id === "anna")!.card;
    expect(anna.line).toBe("Lena has not answered for 5 h.");
    expect(anna.word).toBe("Waiting for you");
    expect(b.other.map((x) => x.id)).toEqual(["mei"]);
  });

  it("a lead sees a pulled-in colleague's guest only after 20 minutes; before that it waits for her", () => {
    const fresh = facts({ ...askedHoursAgo, id: "fresh", pulledIn: [{ id: "lena", name: "Lena Meyer", at: at("09:10") }], guestMessageTimes: [at("09:10")], tickets: [ticket({ id: "h", playbookStep: HANDOVER_STEP, team: "guest_communication", openedAt: at("09:10") })] });
    const j = cardOf(fresh, JONAS, NOW);
    expect(j.next).toMatchObject({ group: "other", name: "Lena", overdue: false });
    expect(j.card.waitingFor).toEqual({ name: "Lena", since: at("09:10").toISOString(), text: "Lena, for 15 min" });
    expect(statusOf(fresh, "reported", j.need, j.next).status).toBe("Waiting for Lena");
    expect(cardOf(fresh, LENA, NOW).next?.group).toBe("you");
  });

  it("the person a job is with sees it as theirs; their teammates see who has it", () => {
    expect(cardOf(lateCleaning, MARTA, NOW).next?.group).toBe("you");
    expect(cardOf(lateCleaning, { staffId: "piotr", name: "Piotr Kowal", team: "cleaning" }, NOW).next).toMatchObject({ group: "other", name: "Marta" });
  });

  it("a team takes its own untaken work: the cleaning team sees untaken cleaning, guest communication does not", () => {
    const untakenClean = facts({ ...lateCleaning, id: "uc", tickets: [ticket({ id: "c", team: "cleaning", teamName: "Cleaning Berlin", guestFacing: true, dueAt: at("10:30") })] });
    expect(cardOf(untakenClean, MARTA, NOW).next?.group).toBe("you");
    expect(cardOf(untakenClean, LENA, NOW).next?.group).toBe("none");
    expect(cardOf(untakenClean, JONAS, NOW).next?.group).toBe("you");
  });

  it("Katrin (partner manager) is a lead in her scope: Sofia's wait reaches her after 20 minutes", () => {
    const sofia = facts({ ...askedHoursAgo, id: "sofia", place: "MUC-SCH-204", managerId: "m_isar", pulledIn: [{ id: "lena", name: "Lena Meyer", at: at("08:50") }], guestMessageTimes: [at("08:50")], tickets: [ticket({ id: "h", playbookStep: HANDOVER_STEP, team: "guest_communication", openedAt: at("08:50") })] });
    const k = cardOf(sofia, KATRIN, NOW);
    expect(k.next).toMatchObject({ group: "you", overdue: true });
    expect(k.card.line).toBe("Lena has not answered for 35 min.");
  });

  it("a colleague answering the guest is who the guest waits for", () => {
    const answering = facts({ ...askedHoursAgo, id: "ans", conversation: { id: "c", mode: "assisted", assigneeId: "jonas", assigneeName: "Jonas Becker", members: [{ id: "jonas", name: "Jonas Becker" }] }, tickets: [], unansweredSince: at("09:15") });
    expect(cardOf(answering, JONAS, NOW).next?.group).toBe("you");
    expect(cardOf(answering, LENA, NOW).next).toMatchObject({ group: "other", name: "Jonas" });
  });
});

describe("pulled in, the banner, the candidates' load", () => {
  it("counts only colleagues pulled in by someone else, still in the room", () => {
    const ev = (memberId: string, joined: boolean, actor: C.Actor, hhmm: string) => ({ at: at(hhmm), actor, payload: { type: "conversation.members_changed", conversationId: "c", memberId, memberName: memberId === "lena" ? "Lena Meyer" : "Jonas Becker", joined, actor, at: at(hhmm).toISOString() } as unknown as C.DomainEvent });
    const concierge: C.Actor = { type: "agent", agentId: "concierge" };
    const members = [{ id: "lena", name: "Lena Meyer" }, { id: "jonas", name: "Jonas Becker" }];
    const events = [ev("lena", true, concierge, "08:29"), ev("jonas", true, { type: "staff", staffId: "jonas", name: "Jonas Becker" }, "08:40")];
    expect(pulledInOf(events, members)).toEqual([{ id: "lena", name: "Lena Meyer", at: at("08:29") }]);
    // Asked, nobody has written yet: the banner's "Lena was asked to answer Anna at 08:29".
    const lenaAsked = { id: "lena", name: "Lena Meyer", at: at("04:24").toISOString() };
    expect(askedOf(askedHoursAgo, NOW)).toEqual({ pulledIn: lenaAsked, askedToAnswer: [lenaAsked] });
    // Once a person answers the room, nobody is "asked" any more.
    expect(askedOf({ ...askedHoursAgo, conversation: { ...askedHoursAgo.conversation, mode: "assisted", assigneeId: "lena", assigneeName: "Lena Meyer" } }, NOW).pulledIn).toBeNull();
  });

  it("says a colleague's real load, and 'No open work right now' only when there is none", () => {
    expect(candidateNote(null, NOW, TZ, { guests: 2, jobs: 1 })).toBe("2 guests waiting, 1 open job");
    expect(candidateNote(null, NOW, TZ, { guests: 1, jobs: 0 })).toBe("1 guest waiting");
    expect(candidateNote(null, NOW, TZ, { guests: 0, jobs: 3 })).toBe("3 open jobs");
    expect(candidateNote({ title: "Re-clean BER-KRZ-102", place: "BER-KRZ-102", eta: at("10:15") }, NOW, TZ, { guests: 0, jobs: 1 })).toBe("On Re-clean BER-KRZ-102 until about 10:15");
    expect(candidateNote(null, NOW, TZ, { guests: 0, jobs: 0 })).toBe("No open work right now");
  });

  it("finds the guest's urgent detail in Fixie's note, else in the guest's own words", () => {
    expect(urgentDetailOf(["Fixie added Lena Meyer: James asked for a person.", "Guest is locked out. Phone is at 8%."], [], "James Schmidt")).toBe("Phone is at 8%.");
    expect(urgentDetailOf([], ["Still not working.", "My phone is at 8%, please hurry"], "James Schmidt")).toBe("James wrote: “My phone is at 8%, please hurry”");
    expect(urgentDetailOf(["Router restarted twice."], ["Still not working."], "Anna Nguyen")).toBeNull();
  });

  it("says every wait as a length, 'just now' under a minute", () => {
    expect(sinceWord("guest_waiting", at("09:13"), NOW)).toBe("waiting 12 min");
    expect(sinceWord("blocked", at("07:25"), NOW)).toBe("on hold 2 h");
    expect(sinceWord("late", new Date(NOW.getTime() - 30_000), NOW)).toBe("just now");
    expect(waitingForText("Lena", false, at("09:13"), NOW)).toBe("Lena, for 12 min");
    expect(waitingForText("Local team Berlin", true, at("09:13"), NOW)).toBe("Local team Berlin, nobody yet");
  });

  it("says long waits as a length", () => {
    expect(waitLength(19 * 60_000)).toBe("19 min");
    expect(waitLength(5 * 3_600_000 + 50 * 60_000)).toBe("5 h");
    expect(waitLength(50 * 3_600_000)).toBe("2 days");
  });
});

describe("the guest says it is not fixed", () => {
  // Tom marked the boiler done at 09:06; Mei answered "No, still not working" and it came back at 09:10.
  const notFixed = facts({
    id: "nf",
    tickets: [ticket({ id: "boiler", status: "todo", assignee: "Tom Weber", guestFacing: true, dueAt: at("11:50"), openedAt: at("09:10"), notFixed: { at: at("09:10"), doneAt: at("09:06"), doneBy: "Tom Weber" } })],
  });

  it("comes right after urgent work nobody has taken, before a guest waiting", () => {
    expect(needsYouOf(notFixed, JONAS, NOW)).toMatchObject({ reason: "not_fixed", rank: 1, since: at("09:10") });
    expect(board(JONAS, [askedHoursAgo, notFixed, lockedOut]).you.map((x) => x.id)).toEqual(["locked", "nf", "anna"]);
  });

  it("says who marked it done and when", () => {
    const { card } = cardOf(notFixed, JONAS, NOW);
    expect(card.line).toBe("Mei says it is not fixed. Tom marked it done at 09:06.");
    expect(card.needsYou).toMatchObject({ reason: "not_fixed", headline: "No hot water, BER-MIT-101", body: "Mei says it is not fixed. Tom marked it done at 09:06." });
  });

  it("needs the worker, the worker's team and the ops lead; for others it waits for the worker", () => {
    expect(cardOf(notFixed, JONAS, NOW).next?.group).toBe("you");
    expect(cardOf(notFixed, { staffId: "tom", name: "Tom Weber", team: "property_management" }, NOW).next?.group).toBe("you");
    expect(cardOf(notFixed, { staffId: "hannes", name: "Hannes Haas", team: "property_management" }, NOW).next?.group).toBe("you");
    const lena = cardOf(notFixed, LENA, NOW);
    expect(lena.next).toMatchObject({ group: "other", name: "Tom" });
    expect(lena.card.waitingFor).toEqual({ name: "Tom", since: at("09:10").toISOString(), text: "Tom, for 15 min" });
    // Always a length, also under an hour (the board shows no clock).
    expect(cardOf(notFixed, JONAS, NOW).card.sinceWord).toBe("waiting 15 min");
    expect(statusOf(notFixed, "assigned", lena.need, lena.next).status).toBe("Waiting for Tom");
  });
});

describe("'not fixed' from the job's events", () => {
  const tom: C.Actor = { type: "staff", staffId: "tom", name: "Tom Weber" };
  const concierge: C.Actor = { type: "agent", agentId: "concierge" };
  const ev = (hhmm: string, actor: C.Actor, payload: Record<string, unknown>) =>
    ({ type: payload.type, at: at(hhmm), actor, ticketId: "boiler", payload: { ...payload, actor, ticketId: "boiler", at: at(hhmm).toISOString() } }) as unknown as Parameters<typeof ticketHistory>[0][number];
  const done = ev("09:46", tom, { type: "ticket.status_changed", from: "in_progress", to: "done" });
  const reopen = ev("09:50", concierge, { type: "ticket.status_changed", from: "done", to: "todo" });
  const note = ev("09:50", concierge, { type: "ticket.comment", text: "Reopened: guest says it's still not working (self-serve failed)", internal: true });

  it("remembers who marked it done and when, until the job moves again", () => {
    expect(ticketHistory([done, reopen, note]).notFixed).toEqual({ at: at("09:50"), doneAt: at("09:46"), doneBy: "Tom Weber" });
    expect(ticketHistory([done, reopen, note, ev("09:55", tom, { type: "ticket.status_changed", from: "todo", to: "acknowledged" })]).notFixed).toBeNull();
    expect(ticketHistory([done, reopen, note, ev("09:55", tom, { type: "ticket.eta_set", eta: at("10:30").toISOString() })]).notFixed).toBeNull();
    // Reopened by a person for another reason: not the guest saying it.
    const byHand = ev("09:50", { type: "staff", staffId: "jonas", name: "Jonas Becker" }, { type: "ticket.status_changed", from: "done", to: "todo" });
    expect(ticketHistory([done, byHand]).notFixed).toBeNull();
  });

  it("reads the event's cause, and never counts the hand-over job", () => {
    const withCause = ev("09:50", concierge, { type: "ticket.status_changed", from: "done", to: "todo", cause: "guest_not_fixed" });
    expect(ticketHistory([done, withCause]).notFixed).toEqual({ at: at("09:50"), doneAt: at("09:46"), doneBy: "Tom Weber" });
    // The hand-over ("asked for a person") job is about the chat, never "not fixed".
    expect(ticketHistory([done, reopen, note], HANDOVER_STEP).notFixed).toBeNull();
    expect(ticketHistory([done, withCause], HANDOVER_STEP).notFixed).toBeNull();
  });
});

describe("each viewer sees a case by the first reason that is theirs", () => {
  const handover = (hhmm: string) => ticket({ id: "h", key: "SF-H", playbookStep: HANDOVER_STEP, team: "guest_communication", teamName: "Guest communication", openedAt: at(hhmm), createdAt: at(hhmm) });

  it("(A) locked out and asked for a person: Lena was called, so it is hers; Jonas sees the untaken job", () => {
    const f = facts({ ...lockedOut, id: "a", suggestions: [], conversation: { ...AI, members: [{ id: "lena", name: "Lena Meyer" }] }, pulledIn: [{ id: "lena", name: "Lena Meyer", at: at("09:25") }], guestMessageTimes: [at("09:25")], tickets: [...lockedOut.tickets, handover("09:25")] });
    const lena = cardOf(f, LENA, NOW);
    expect(lena.next?.group).toBe("you");
    expect(lena.need?.reason).toBe("guest_waiting");
    expect(lena.card.needsYou).toMatchObject({ reason: "guest_waiting", headline: "James Schmidt asked for a person" });
    expect(statusOf(f, "reported", lena.need, lena.next).status).toBe("Waiting for you");
    // The banner's facts do not depend on which reason the case is shown by.
    expect(askedOf(f, NOW).askedToAnswer?.map((x) => x.id)).toEqual(["lena"]);
    const jonas = cardOf(f, JONAS, NOW);
    expect(jonas).toMatchObject({ need: { reason: "unassigned", rank: 0 }, next: { group: "you" } });
  });

  it("(B) a guest waits for Lena and the maintenance job is untaken: the maintenance person sees their own job", () => {
    const f = facts({ ...askedHoursAgo, id: "b", tickets: [...askedHoursAgo.tickets, ticket({ id: "fix", guestFacing: true, dueAt: at("11:00") })] });
    const tom: Viewer = { staffId: "tom", name: "Tom Weber", team: "property_management" };
    expect(cardOf(f, tom, NOW)).toMatchObject({ need: { reason: "unassigned", rank: 3 }, next: { group: "you" } });
    expect(cardOf(f, LENA, NOW)).toMatchObject({ need: { reason: "guest_waiting" }, next: { group: "you" } });
  });

  it("(C) not fixed (Tom) and asked for a person (Lena pulled in): Lena reads it as hers, not 'Waiting for Tom'", () => {
    const f = facts({
      ...askedHoursAgo,
      id: "c",
      tickets: [...askedHoursAgo.tickets, ticket({ id: "boiler", assignee: "Tom Weber", guestFacing: true, dueAt: at("11:50"), notFixed: { at: at("09:20"), doneAt: at("09:00"), doneBy: "Tom Weber" } })],
    });
    const lena = cardOf(f, LENA, NOW);
    expect(lena.need?.reason).toBe("guest_waiting");
    expect(statusOf(f, "assigned", lena.need, lena.next).status).toBe("Waiting for you");
    expect(cardOf(f, { staffId: "tom", name: "Tom Weber", team: "property_management" }, NOW).need?.reason).toBe("not_fixed");
  });

  it("a viewer who is not among the deciders reads 'a yes or no', 'an OK'", () => {
    const f = facts({ id: "d", tickets: [ticket({ id: "fix", assignee: "Tom Weber", status: "in_progress" })], suggestions: [suggestion({ ticketId: "fix", change: { kind: "status", ticketKey: "SF-1", to: "done" } })] });
    expect(cardOf(f, JONAS, NOW).card.line).toMatch(/It waits for your yes or no\.$/);
    expect(cardOf(f, MARTA, NOW).card.line).toMatch(/It waits for a yes or no\.$/);
  });

  it("orders equal ranks and times by the case's id", () => {
    const n = { reason: "guest_waiting" as const, since: at("09:00"), rank: 2 };
    expect([{ need: n, id: "b" }, { need: n, id: "a" }].sort(byUrgency).map((x) => x.id)).toEqual(["a", "b"]);
  });

  it("matches a lead by team, not by kind; a viewer without a team leads only their own manager", () => {
    const munich = facts({ ...lateCleaning, id: "m", managerId: "m_isar", partnerName: "Isar Homes GmbH", tickets: [{ ...lateCleaning.tickets[0]!, teamId: "t_isar_clean", assignee: "Anja Roth" }] });
    const berlinLead: Viewer = { staffId: "marta", name: "Marta Nowak", team: "cleaning", teamIds: ["t_clean_berlin"], leadTeamIds: ["t_clean_berlin"] };
    expect(cardOf(munich, berlinLead, NOW).next?.group).toBe("other");
    const isarLead: Viewer = { staffId: "anja", name: "Anja Roth", team: "cleaning", teamIds: ["t_isar_clean"], leadTeamIds: ["t_isar_clean"] };
    expect(cardOf(facts({ ...munich, tickets: [{ ...munich.tickets[0]!, assignee: "Piotr" }] }), isarLead, NOW).next?.group).toBe("you");
    // Jonas works for Arbio: Isar Homes' untaken work waits for Isar Homes, not for him.
    const untaken = facts({ ...munich, tickets: [{ ...munich.tickets[0]!, assignee: null, status: "todo", dueAt: at("10:30") }] });
    const jonas = cardOf(untaken, { ...JONAS, org: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f" }, NOW);
    expect(jonas.next).toMatchObject({ group: "other", name: "Isar Homes GmbH" });
    expect(jonas.card.waitingFor?.text).toBe("Isar Homes GmbH, nobody yet");
    expect(cardOf(untaken, { ...KATRIN, org: "m_isar" }, NOW).next?.group).toBe("you");
  });

  it("the owner's silence comes back after 15 minutes, to the lead and the deciders; a hold past its time to its team", () => {
    const late = facts({ ...ownerWait, id: "o", tickets: [{ ...ownerWait.tickets[0]!, ownerApproval: { ...ownerWait.tickets[0]!.ownerApproval!, requestedAt: at("09:05").toISOString() } }] });
    expect(cardOf(late, JONAS, NOW)).toMatchObject({ next: { group: "you", overdue: true }, card: { line: "Helga has not answered for 20 min." } });
    expect(cardOf(late, LENA, NOW).next?.group).toBe("you");
    expect(cardOf(ownerWait, JONAS, NOW).next).toMatchObject({ group: "other", name: "Helga Weber" });
    const hold = (eta: string) => facts({ id: "hold", tickets: [ticket({ id: "p", status: "blocked", blockedFrom: "acknowledged", blockedAt: at("08:00"), assignee: "Tom Weber", eta: at(eta), blockReason: "Part arrives at 09:00" })] });
    const hannes: Viewer = { staffId: "hannes", name: "Hannes Haas", team: "property_management" };
    expect(cardOf(hold("09:00"), hannes, NOW).next?.group).toBe("you");
    expect(cardOf(hold("11:00"), hannes, NOW).next).toMatchObject({ group: "other", name: "Tom" });
  });

  it("is Urgent only while the job is still at the highest priority", () => {
    const lowered = facts({ ...lockedOut, id: "low", suggestions: [], tickets: [{ ...lockedOut.tickets[0]!, urgent: false, priority: "p3" }] });
    expect(needsYouOf(lowered, JONAS, NOW)).toMatchObject({ reason: "unassigned", rank: 3 });
    expect(cardOf(lowered, JONAS, NOW).card.line).not.toContain("Guest is outside");
  });

  it("everyone asked is asked; after 20 minutes it is the whole guest communication team's", () => {
    const two = facts({ ...askedHoursAgo, id: "two", pulledIn: [{ id: "lena", name: "Lena Meyer", at: at("04:24") }, { id: "tom", name: "Tom Brandt", at: at("04:30") }] });
    expect(cardOf(two, LENA, NOW).next).toMatchObject({ group: "you", overdue: false });
    expect(cardOf(two, { staffId: "tom", name: "Tom Brandt", team: "guest_communication" }, NOW).next?.group).toBe("you");
    const mia = cardOf(two, { staffId: "mia", name: "Mia Fischer", team: "guest_communication" }, NOW);
    expect(mia).toMatchObject({ next: { group: "you", overdue: true }, card: { line: "Lena and Tom have not answered for 5 h." } });
    // Before 20 minutes, a teammate who was not asked sees who was.
    const fresh = facts({ ...two, guestMessageTimes: [at("09:15")], tickets: [handover("09:15")] });
    expect(cardOf(fresh, { staffId: "mia", name: "Mia Fischer", team: "guest_communication" }, NOW).next).toMatchObject({ group: "other", name: "Lena and Tom" });
  });
});
