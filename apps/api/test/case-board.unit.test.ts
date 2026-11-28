/**
 * The console's derivations and sentences as pure functions: no database. The wording is
 * pinned against the design's sample data (22:50 on Thursday 26 November).
 */
import type * as C from "@stayfix/contracts";
import { describe, expect, it } from "vitest";
import { HANDOVER_STEP } from "../src/domain/case-workflow.service.js";
import { clockTime, localTimeLabel } from "../src/domain/time.js";
import { nowText } from "../src/agents/local-times.js";
import { byUrgency, guestDeciderFor, needFor, inScope, needsYouOf, pendingSuggestions } from "../src/read/case-view/needs.js";
import { calloutsOf, calloutKey, calloutOfNeed, fixCalloutsOf, fixTopOf, stepsOf } from "../src/read/case-view/work.js";
import { cardOf } from "../src/read/case-view/card.js";
import { holdWithTime, repairAfterCheck, closedByMove } from "../src/read/facts/moves.js";
import { guestAffected, unansweredSince } from "../src/read/facts/guest.js";
import { mentionsWarranty, mainTicket, solvedByFixie, stageOf, ticketHistory } from "../src/read/facts/work.js";
import { type CaseFacts, type TicketFacts } from "../src/read/facts/types.js";
import { guestProblem } from "../src/read/case-view/sentences.js";
import { mayDecideForGuest } from "../src/domain/guest-decider.js";
import { asksBeyondYesNo } from "../src/domain/relocation.service.js";
import { moveScoped, withdrawalScope } from "../src/domain/suggestions.service.js";
import { checkDue } from "../src/reactions/follow-up-times.reaction.js";
import { ago, arrivesWhen, blockedHistory, candidateNote, caseLine, chattingLine, clock, doneByWhen, dueWhen, duration, noteSentence, quote, stepDetail, subtitle, topicOf, when, whenShort, yoursLine } from "../src/read/case-view/sentences.js";
import { endSentence } from "../src/domain/text.js";

const TZ = "Europe/Berlin";
/** 22:50 in Berlin. */
const NOW = new Date("2026-11-26T21:50:00Z");
const at = (hhmm: string, dayOffset = 0) => {
  const [h, m] = hhmm.split(":").map(Number);
  return new Date(Date.UTC(2026, 10, 26 + dayOffset, h! - 1, m!)); // Berlin is UTC+1 in November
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
    createdAt: at("22:33"),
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
    openedAt: at("22:33"),
    ...over,
  };
}

function facts(over: Partial<CaseFacts> = {}): CaseFacts {
  return {
    id: "case_1",
    origin: "guest",
    playbookId: "no_hot_water",
    title: "No hot water",
    summary: "No hot water",
    status: "in_progress",
    createdAt: at("22:31"),
    updatedAt: at("22:46"),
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
    guest: { name: "Mei Rossi", checkOut: at("11:00", 1) },
    conversation: { id: "conv_1", mode: "assisted", assigneeId: "lena", assigneeName: "Lena Meyer", members: [{ id: "lena", name: "Lena Meyer" }] },
    opener: null,
    firstGuestMessage: { text: "There is no hot water in the shower. The boiler shows a red light.", at: at("22:31") },
    lastGuestMessage: { text: "There is no hot water in the shower. The boiler shows a red light.", at: at("22:31") },
    unansweredSince: null,
    tickets: [],
    suggestions: [],
    documents: [],
    arrivals: [],
    movedTo: null,
    guestNowIn: null,
    guestCommsPeople: [
      { id: "lena", name: "Lena Meyer" },
      { id: "nora", name: "Nora Klein" },
    ],
    staying: null,
    ...over,
  };
}

const lena = { staffId: "lena", name: "Lena Meyer" };
const suggestion = (over: Partial<C.TicketSuggestion> = {}): C.TicketSuggestion => ({
  id: "sug_1",
  caseId: "case_1",
  ticketId: null,
  change: { kind: "relocate", unitCode: "BER-KRZ-204" },
  reason: "Marta cannot be there before 23:39 and Anna has two small children with her.",
  status: "pending",
  createdBy: { type: "agent", agentId: "dispatcher" },
  createdAt: at("22:40").toISOString(),
  resolvedBy: null,
  resolvedAt: null,
  resultTicketId: null,
  ...over,
});

describe("time, local to the apartment and relative to now", () => {
  it("says times the way the design does", () => {
    expect(clock(at("23:09"), TZ)).toBe("23:09");
    expect(clock(at("09:00", 1), TZ)).toBe("09:00"); // two-digit hours, as the guest app
    expect(when(at("23:09"), NOW, TZ)).toBe("at 23:09");
    expect(when(at("12:00", 1), NOW, TZ)).toBe("tomorrow at 12:00");
    expect(when(at("18:40", -1), NOW, TZ)).toBe("yesterday at 18:40");
    expect(when(at("10:00", 2), NOW, TZ)).toBe("on Saturday at 10:00");
    expect(whenShort(at("09:00", 1), NOW, TZ)).toBe("tomorrow 09:00");
    expect(ago(at("22:14"), NOW)).toBe("36 minutes ago");
    expect(ago(at("19:40"), NOW)).toBe("3 hours ago");
    expect(duration(35 * 60_000)).toBe("35 minutes");
    expect(duration(70 * 60_000)).toBe("1 hour 10 minutes");
    // Vienna and Munich are on the same clock; the zone comes from the city.
    expect(clock(at("22:14"), "Europe/Vienna")).toBe("22:14");
  });

  it("keeps a guest's words short", () => {
    expect(quote("Still not working, and my call starts at 9.")).toBe("“Still not working, and my call starts at 9.”");
    expect(quote("word ".repeat(40)).length).toBeLessThan(95);
  });
});

describe("the main ticket and the stage", () => {
  it("follows the guest-facing ticket, else the oldest open one, never the handover", () => {
    const handover = ticket({ id: "h", playbookStep: HANDOVER_STEP, team: "guest_communication", createdAt: at("22:10") });
    const check = ticket({ id: "check", team: "property_management", createdAt: at("22:20") });
    const fix = ticket({ id: "fix", guestFacing: true, createdAt: at("22:33") });
    expect(mainTicket([handover, check, fix])!.id).toBe("fix");
    expect(mainTicket([handover, check])!.id).toBe("check");
    expect(mainTicket([handover])!.id).toBe("h");
    expect(mainTicket([ticket({ status: "cancelled" })])).toBeUndefined();
  });

  it("maps the ticket's status to the stage", () => {
    expect(stageOf("escalated", undefined)).toBe("reported");
    expect(stageOf("escalated", ticket({ status: "todo" }))).toBe("reported");
    expect(stageOf("in_progress", ticket({ status: "acknowledged" }))).toBe("assigned");
    expect(stageOf("in_progress", ticket({ status: "acknowledged", eta: at("23:09") }))).toBe("in_progress");
    expect(stageOf("in_progress", ticket({ status: "in_progress" }))).toBe("in_progress");
    expect(stageOf("in_progress", ticket({ status: "done" }))).toBe("fixed");
    expect(stageOf("resolved", ticket({ status: "done" }))).toBe("confirmed");
    expect(stageOf("closed", ticket({ status: "in_progress" }))).toBe("confirmed");
  });

  it("keeps the stage a blocked ticket had and marks its step stuck", () => {
    const lift = ticket({ status: "blocked", blockedFrom: "acknowledged", blockedAt: at("19:40"), assignee: "Erik Lange", acceptedAt: at("16:20"), acceptedBy: { name: "Erik Lange" } });
    expect(stageOf("in_progress", lift)).toBe("assigned");
    const f = facts({ origin: "team", guest: null, tickets: [lift], title: "Lift out of order", place: "Linienstraße 112", wholeBuilding: true });
    const steps = stepsOf(f, "assigned", lift, NOW);
    expect(steps.map((s) => s.state)).toEqual(["done", "done", "stuck", "todo", "todo"]);
    expect(steps[2]).toMatchObject({ stage: "in_progress", label: "Blocked", note: "since 19:40", actions: [] });
    expect(steps[1]!.detail).toBe("Maintenance Berlin. Erik Lange accepted it.");
  });
});

describe("why a case needs you", () => {
  const blocked = ticket({ id: "b", status: "blocked", blockedFrom: "acknowledged", blockedAt: at("19:40") });
  const late = ticket({ id: "l", status: "in_progress", dueAt: at("22:44") });

  it("takes the most urgent reason for the guest: a guest waiting, late work, then a hold or a suggestion", () => {
    const handover = ticket({ id: "h", playbookStep: HANDOVER_STEP, team: "guest_communication", openedAt: at("22:14") });
    const all = facts({ tickets: [handover, blocked, late], suggestions: [suggestion()] });
    expect(needsYouOf(all, lena, NOW)).toMatchObject({ reason: "guest_waiting", askedForPerson: true, since: at("22:14") });
    // Late work comes before a hold that is not the owner's answer.
    expect(needsYouOf(facts({ tickets: [blocked, late], suggestions: [suggestion()] }), lena, NOW)?.reason).toBe("late");
    expect(needsYouOf(facts({ tickets: [blocked], suggestions: [suggestion({ change: { kind: "priority", ticketKey: "SF-9", to: "p2" } })] }), lena, NOW)?.reason).toBe("blocked");
    expect(needsYouOf(facts({ tickets: [late], suggestions: [suggestion()] }), lena, NOW)?.reason).toBe("late");
    expect(needsYouOf(facts({ tickets: [ticket({ status: "in_progress" })], suggestions: [suggestion()] }), lena, NOW)?.reason).toBe("decision");
    const doc = { id: "doc_1", caseId: "case_1", unitId: null, kind: "stay_confirmation", status: "needs_ok", audience: "guest", title: "Stay confirmation", line: "Anna asked for it at 21:40.", createdBy: { type: "system" }, createdAt: at("21:40").toISOString(), updatedAt: at("21:40").toISOString(), sentAt: null, signedAt: null, decidedBy: null } as C.DocumentSummary;
    expect(needsYouOf(facts({ documents: [doc] }), lena, NOW)?.reason).toBe("document");
    expect(needsYouOf(facts(), lena, NOW)).toBeNull();
  });

  it("counts a guest as waiting after a few minutes while the AI answers, at once when a person does", () => {
    const ai = { id: "c", mode: "agent" as const, assigneeId: null, assigneeName: null, members: [] };
    expect(needsYouOf(facts({ conversation: ai, unansweredSince: new Date(NOW.getTime() - 60_000) }), lena, NOW)).toBeNull();
    // Lena answers this guest (the default facts): nobody else will, the guest waits from the moment they write.
    expect(needsYouOf(facts({ unansweredSince: new Date(NOW.getTime() - 60_000) }), lena, NOW)).toMatchObject({ reason: "guest_waiting", askedForPerson: false });
    expect(needsYouOf(facts({ unansweredSince: at("22:30") }), lena, NOW)).toMatchObject({ reason: "guest_waiting", askedForPerson: false });
    // A team case has no guest to wait.
    expect(needsYouOf(facts({ origin: "team", guest: null, unansweredSince: at("22:30") }), lena, NOW)).toBeNull();
  });

  it("asks about work nobody has taken: a team's own, or any team's for a viewer without one", () => {
    // Due within four hours: "now"; due tomorrow at noon it is not.
    const dish = facts({ origin: "team", guest: null, tickets: [ticket({ dueAt: at("01:00", 1) })] });
    const group = (v: Parameters<typeof cardOf>[1]) => cardOf(dish, v, NOW).next?.group;
    // A lead or a partner manager (no team): assigning is their job.
    expect(needsYouOf(dish, { staffId: "jonas", name: "Jonas" }, NOW)?.reason).toBe("unassigned");
    expect(group({ staffId: "jonas", name: "Jonas" })).toBe("you");
    expect(group({ ...lena, team: "cleaning" })).toBe("none");
    expect(group({ staffId: "jonas", name: "Jonas", team: "property_management" })).toBe("you");
    // Nobody identified: never.
    expect(needsYouOf(dish, { staffId: null, name: null }, NOW)).toBeNull();
    expect(needsYouOf(dish, { staffId: null, name: null, team: "property_management" }, NOW)).toBeNull();
    expect(needsYouOf(facts({ origin: "team", guest: null, tickets: [ticket({ dueAt: at("12:00", 1) })] }), { staffId: "jonas", name: "Jonas" }, NOW)).toBeNull();
  });

  it("asks about a closed case only for work that is still open", () => {
    expect(needsYouOf(facts({ status: "resolved", tickets: [ticket({ status: "done" })] }), lena, NOW)).toBeNull();
    // The guest confirmed, the lock still needs a look: work reasons only.
    expect(needsYouOf(facts({ status: "resolved", tickets: [blocked] }), lena, NOW)?.reason).toBe("blocked");
    const handover = ticket({ id: "h", playbookStep: HANDOVER_STEP, team: "guest_communication", openedAt: at("22:14") });
    expect(needsYouOf(facts({ status: "resolved", tickets: [handover], unansweredSince: at("22:00") }), lena, NOW)).toBeNull();
    expect(needsYouOf(facts({ status: "resolved", tickets: [ticket({ id: "lock" })], suggestions: [suggestion()] }), lena, NOW)?.reason).toBe("unassigned");
  });

  it("puts the most urgent first without a rank (an older caller): by reason, then the one waiting longest", () => {
    const n = (reason: C.NeedsYouReason, since: string) => ({ need: { reason, since: at(since) } });
    const sorted = [n("blocked", "19:40"), n("guest_waiting", "22:14"), n("guest_waiting", "22:05"), n("unassigned", "18:05")].sort(byUrgency);
    expect(sorted.map((x) => `${x.need.reason} ${clock(x.need.since, TZ)}`)).toEqual(["guest_waiting 22:05", "guest_waiting 22:14", "blocked 19:40", "unassigned 18:05"]);
  });
});

describe("solved by Fixie, and whose board", () => {
  it("is closed with no person or owner in its events", () => {
    const fixie: C.Actor[] = [{ type: "guest" }, { type: "agent", agentId: "concierge" }, { type: "system" }];
    expect(solvedByFixie("resolved", "guest", fixie)).toBe(true);
    expect(solvedByFixie("in_progress", "guest", fixie)).toBe(false);
    expect(solvedByFixie("resolved", "guest", [...fixie, { type: "staff", staffId: "tom1", name: "Tom" }])).toBe(false);
    expect(solvedByFixie("closed", "guest", [...fixie, { type: "owner", ownerId: "o", name: "K. Brandt" }])).toBe(false);
    // A team found it: never "by Fixie alone", even when only the system closed it.
    expect(solvedByFixie("resolved", "team", [{ type: "system" }])).toBe(false);
  });

  it("scopes by room membership, own work, or the team", () => {
    const f = facts({ tickets: [ticket({ assignee: "Hannes Haas" })] });
    expect(inScope(f, "mine", lena)).toBe(true);
    expect(inScope(f, "mine", { staffId: "jonas", name: "Jonas Becker" })).toBe(false);
    expect(inScope(f, "mine", { staffId: "hannes", name: "Hannes Haas" })).toBe(true);
    expect(inScope(f, "team", { ...lena, team: "property_management" })).toBe(true);
    expect(inScope(f, "team", { ...lena, team: "cleaning" })).toBe(false);
  });
});

describe("sentences, from the design's sample data", () => {
  it("water: in progress with an ETA, a person answering", () => {
    const fix = ticket({ status: "acknowledged", assignee: "Hannes Haas", eta: at("23:09"), guestFacing: true, acceptedAt: at("22:33"), acceptedBy: { name: "Hannes Haas" }, etaSetAt: at("22:39") });
    const { card } = cardOf(facts({ tickets: [fix] }), lena, NOW);
    expect(card).toMatchObject({ stage: "in_progress", line: "Hannes arrives at 23:09. Mei Rossi knows.", needsYou: null, answering: "person" });
    expect(subtitle(facts(), NOW)).toBe("Mei Rossi · BER-MIT-101 · checks out tomorrow 11:00");
    const steps = stepsOf(facts({ tickets: [fix] }), "in_progress", fix, NOW);
    expect(steps[2]).toMatchObject({ state: "now", note: "arrives 23:09", detail: null, actions: ["mark_fixed", "set_eta"] });
    expect(steps[4]!.label).toBe("Confirmed by Mei");
    expect(calloutsOf(facts({ tickets: [fix] }), "in_progress", fix, [], NOW)).toEqual([
      // Lena answers Mei: the concierge does not ask for the confirmation, Lena closes the case.
      { kind: "nothing_needed", body: "Fixie tells Mei when Hannes arrives. Close the case once Mei confirms." },
    ]);
  });

  it("bath: the AI answering", () => {
    const f = facts({ guest: { name: "Anna Rossi", checkOut: at("11:00", 3) }, conversation: { id: "c", mode: "agent", assigneeId: null, members: [] } });
    const clean = ticket({ status: "acknowledged", assignee: "Marta", eta: at("23:39") });
    expect(cardOf({ ...f, tickets: [clean] }, lena, NOW).card.line).toBe("Marta arrives at 23:39. Fixie is talking to Anna Rossi.");
  });

  it("wifi: the guest asked for a person", () => {
    const handover = ticket({ playbookStep: HANDOVER_STEP, team: "guest_communication", openedAt: at("22:14") });
    const f = facts({
      title: "Wi-Fi down",
      place: "VIE-NEU-101",
      timeZone: "Europe/Vienna",
      guest: { name: "Anna Nguyen", checkOut: at("11:00", 1) },
      tickets: [handover],
      lastGuestMessage: { text: "Still not working, and my call starts at 9.", at: at("22:14") },
    });
    const { card } = cardOf(f, lena, NOW);
    expect(card.line).toBe("Anna asked for a person at 22:14, 36 minutes ago.");
    expect(card.needsYou).toMatchObject({
      reason: "guest_waiting",
      headline: "Anna Nguyen asked for a person",
      body: "Wi-Fi down at VIE-NEU-101. Anna wrote at 22:14: “Still not working, and my call starts at 9.”",
    });
  });

  it("lift: blocked until the owner approves", () => {
    const lift = ticket({
      status: "blocked",
      blockedFrom: "acknowledged",
      blockedAt: at("19:40"),
      assignee: "Erik Lange",
      ownerApproval: { ownerId: "o_brandt", status: "pending", amountEur: 640, reason: "Door sensor", requestedAt: at("19:40").toISOString(), decidedAt: null, note: null },
      ownerName: "K. Brandt",
      ownerLimitEur: 300,
    });
    const f = facts({
      origin: "team",
      guest: null,
      title: "Lift out of order",
      place: "Linienstraße 112",
      wholeBuilding: true,
      tickets: [lift],
      arrivals: [
        { checkIn: at("15:00", 1), guests: 2 },
        { checkIn: at("16:00", 1), guests: 1 },
      ],
    });
    const { card } = cardOf(f, lena, NOW);
    // Asked three hours ago, past OWNER_REPLY_MS: a lead (no team) chases the owner.
    expect(card).toMatchObject({ stage: "assigned", answering: "none", line: "K. Brandt has not answered for 3 h." });
    expect(card.needsYou).toMatchObject({
      reason: "blocked",
      headline: "Lift out of order, Linienstraße 112",
      // Two bookings tomorrow, three people.
      body: "K. Brandt has not answered for 3 h. Blocked until the owner approves €640. Asked 3 hours ago. 3 guests arrive there tomorrow.",
    });
    // Before then it waits for the owner, and the row says what is pending.
    const early = cardOf(f, lena, new Date(at("19:50").getTime())).card;
    expect(early).toMatchObject({ line: "The owner has to approve €640 first.", next: "other", waitingFor: { name: "K. Brandt" } });
    expect(subtitle(f, NOW)).toBe("Linienstraße 112 · 3 guests arrive tomorrow");
    expect(calloutsOf(f, "assigned", lift, [], NOW)[0]).toMatchObject({ kind: "owner_approval", ownerName: "K. Brandt", limitEur: 300, approval: { amountEur: 640 } });
  });

  it("dishwasher: nobody has taken it", () => {
    const dish = ticket({ dueAt: at("12:00", 1), description: "Found at check-out cleaning: water under the dishwasher after the cycle." });
    const f = facts({ origin: "team", guest: null, title: "Dishwasher leaks", place: "BER-MIT-205", tickets: [dish], arrivals: [{ checkIn: at("15:00", 2), guests: 2 }] });
    expect(cardOf(f, { staffId: null, name: null }, NOW).card).toMatchObject({ stage: "reported", line: "Nobody has taken it yet. Due tomorrow at 12:00.", needsYou: null });
    // Due tomorrow at noon: not "now" for anyone.
    expect(cardOf(f, lena, NOW).card).toMatchObject({ line: "Nobody has taken it yet. Due tomorrow at 12:00.", needsYou: null });
    const soon = facts({ ...f, tickets: [{ ...dish, dueAt: at("01:00", 1) }] });
    const lead = cardOf(soon, { staffId: "jonas", name: "Jonas", team: "property_management" }, NOW).card;
    expect(lead.needsYou).toMatchObject({ reason: "unassigned", headline: "Dishwasher leaks, BER-MIT-205", body: "Nobody has taken it yet. Due tomorrow at 01:00. BER-MIT-205 is empty until Saturday." });
    expect(subtitle(f, NOW)).toBe("BER-MIT-205 · empty until Saturday");
    const steps = stepsOf(f, "reported", dish, NOW);
    expect(steps[0]).toMatchObject({ state: "now", note: "due tomorrow 12:00", detail: "Maintenance Berlin.", actions: ["assign", "take"] });
    const [callout] = calloutsOf(f, "reported", dish, [{ name: "Tom Weber", note: "No open work right now" }], NOW);
    expect(callout).toMatchObject({ kind: "unassigned", body: "Found at check-out cleaning: water under the dishwasher after the cycle. Due tomorrow at 12:00." });
  });

  it("late: six minutes over", () => {
    const t = ticket({ status: "in_progress", assignee: "Lena Meyer", dueAt: at("22:44") });
    const f = facts({ tickets: [t] });
    expect(cardOf(f, lena, NOW).card.line).toBe("It was due at 22:44, 6 minutes ago.");
    expect(stepsOf(f, "in_progress", t, NOW)[2]).toMatchObject({ state: "stuck", note: "6 minutes over" });
  });

  it("closed: by Fixie alone, or fixed and confirmed", () => {
    const byFixie = facts({ status: "resolved", closedAt: at("14:20"), closedBy: { type: "agent", agentId: "concierge" }, solvedByFixie: true, guest: { name: "Anna Rossi", checkOut: at("11:00", 3) } });
    expect(cardOf(byFixie, lena, NOW).card.line).toBe("Fixie solved it alone with Anna Rossi at 14:20. No team needed.");
    const fuse = facts({ status: "resolved", createdAt: at("18:00"), closedAt: at("18:40"), closedBy: { type: "agent", agentId: "concierge" }, tickets: [ticket({ status: "done", doneAt: at("18:35") })] });
    expect(cardOf(fuse, lena, NOW).card).toMatchObject({ stage: "confirmed", line: "Fixed in 35 minutes. Mei Rossi confirmed at 18:40." });
  });

  it("a suggestion waits for a yes or no", () => {
    const f = facts({ tickets: [ticket({ status: "acknowledged" })], suggestions: [suggestion()] });
    const { card } = cardOf(f, lena, NOW);
    expect(card.needsYou).toMatchObject({ reason: "decision", headline: "No hot water, BER-MIT-101", body: "Fixie suggests moving the guest to BER-KRZ-204." });
    expect(calloutsOf(f, "assigned", f.tickets[0], [], NOW)[0]).toMatchObject({ kind: "suggestion", title: "Fixie suggests moving Mei to BER-KRZ-204" });
  });

  it("guests only chatting", () => {
    expect(topicOf("Could we check out a bit later on Sunday?")).toBe("Late check-out");
    expect(topicOf("Where can we park the car?")).toBe("Where to park");
    expect(topicOf("Is there a good bakery around here somewhere?")).toBe("Is there a good bakery…");
    expect(chattingLine("Omar Haddad", at("22:12"), "Fixie", false, NOW, TZ)).toBe("Omar Haddad asked at 22:12. Fixie answered.");
    expect(chattingLine("Omar Haddad", at("22:12"), "Lena", false, NOW, TZ)).toBe("Omar Haddad asked at 22:12. Lena answered.");
    expect(chattingLine("Omar Haddad", at("22:49"), null, true, NOW, TZ)).toBe("Omar Haddad asked at 22:49. Fixie is answering.");
    expect(chattingLine("Omar Haddad", at("22:12"), null, false, NOW, TZ)).toBe("Omar Haddad asked at 22:12. Nobody has answered.");
  });
});

describe("facts from events", () => {
  const ev = (at: Date, payload: Partial<C.DomainEvent> & { type: C.DomainEvent["type"] }, actor: C.Actor = { type: "system" }) =>
    ({ type: payload.type, at, actor, ticketId: "tkt_1", payload: { id: "e", at: at.toISOString(), actor, ticketId: "tkt_1", caseId: "c", ...payload } as C.DomainEvent });
  const erik: C.Actor = { type: "staff", staffId: "erik", name: "Erik Lange" };

  it("reads acceptance, the block and its reason", () => {
    const h = ticketHistory([
      ev(at("16:10"), { type: "ticket.created" }),
      ev(at("16:20"), { type: "ticket.status_changed", from: "todo", to: "acknowledged" } as never, erik),
      ev(at("19:40"), { type: "ticket.status_changed", from: "acknowledged", to: "blocked" } as never, erik),
      ev(new Date(at("19:40").getTime() + 5), { type: "ticket.comment", text: "Waiting for the owner's OK", internal: true } as never, erik),
    ]);
    expect(h).toMatchObject({ acceptedAt: at("16:20"), acceptedBy: { name: "Erik Lange" }, blockedAt: at("19:40"), blockedFrom: "acknowledged", blockReason: "Waiting for the owner's OK" });
  });

  it("starts over when the ticket is reopened", () => {
    const h = ticketHistory([
      ev(at("20:00"), { type: "ticket.status_changed", from: "todo", to: "done" } as never, erik),
      ev(at("21:00"), { type: "ticket.status_changed", from: "done", to: "todo" } as never),
    ]);
    expect(h).toMatchObject({ doneAt: null, reopenedAt: at("21:00") });
  });

  it("knows when the guest has the last word", () => {
    const m = (role: C.MessageRole, hhmm: string) => ({ role, createdAt: at(hhmm) });
    expect(unansweredSince([m("guest", "22:05"), m("agent", "22:05"), m("guest", "22:14"), m("guest", "22:20")])).toEqual(at("22:14"));
    expect(unansweredSince([m("guest", "22:05"), m("agent", "22:06")])).toBeNull();
  });
});

describe("follow-up work nobody has taken", () => {
  const clean = ticket({ id: "clean", status: "acknowledged", assignee: "Marta", eta: at("23:39"), guestFacing: true });
  const check = (dueAt: Date) => ticket({ id: "check", title: "Quality check on the last clean", team: "property_management", teamName: "Local team Berlin", createdAt: at("22:40"), dueAt });
  const jonas = { staffId: "jonas", name: "Jonas" };

  it("is not urgent while it is due later and the main work is on its way", () => {
    expect(cardOf(facts({ tickets: [clean, check(at("12:00", 2))] }), jonas, NOW).card.needsYou).toBeNull();
    expect(cardOf(facts({ tickets: [clean, check(at("12:00", 2))] }), { ...jonas, team: "property_management" }, NOW).card.needsYou).toBeNull();
  });

  it("counts once it is due within four hours, and names the ticket", () => {
    const f = facts({ tickets: [clean, check(at("00:30", 1))] });
    const { card } = cardOf(f, jonas, NOW);
    expect(card.needsYou).toMatchObject({ reason: "unassigned", headline: "No hot water, BER-MIT-101", body: "“Quality check on the last clean” still needs someone: nobody has taken it yet. Due tomorrow at 00:30. BER-MIT-101 is empty." });
    expect(card.line).toBe("Nobody has taken “Quality check on the last clean” yet. Due tomorrow at 00:30.");
    expect(cardOf(f, { ...jonas, team: "property_management" }, NOW).card.needsYou?.reason).toBe("unassigned");
    expect(cardOf(f, { ...jonas, team: "guest_communication" }, NOW).card.needsYou).toBeNull();
  });

  it("counts the main ticket once it is due within four hours, not while it is days away", () => {
    const far = ticket({ guestFacing: true, dueAt: at("12:00", 3) });
    expect(cardOf(facts({ tickets: [far] }), jonas, NOW).card.needsYou).toBeNull();
    const main = ticket({ guestFacing: true, dueAt: at("23:30") });
    expect(cardOf(facts({ tickets: [main] }), jonas, NOW).card.needsYou).toMatchObject({ reason: "unassigned", headline: "No hot water, BER-MIT-101", body: "Nobody has taken it yet. Due at 23:30. BER-MIT-101 is empty." });
  });
});

describe("a ticket somebody has is assigned", () => {
  it("moves the stage and the checklist when it is assigned, before anyone accepts", () => {
    const t = ticket({ assignee: "Tom Weber", assignedAt: at("22:40") });
    expect(stageOf("escalated", t)).toBe("assigned");
    expect(stageOf("escalated", ticket())).toBe("reported");
    const f = facts({ origin: "team", guest: null, tickets: [t], title: "Dishwasher leaks", place: "BER-MIT-205" });
    const { card } = cardOf(f, { staffId: "jonas", name: "Jonas Becker" }, NOW);
    // Assigned is not accepted.
    expect(card).toMatchObject({ stage: "assigned", line: "Tom has it and has not accepted yet.", needsYou: null });
    const steps = stepsOf(f, "assigned", t, NOW);
    expect(steps.map((s) => s.state)).toEqual(["done", "now", "todo", "todo", "todo"]);
    expect(steps[1]).toMatchObject({ at: at("22:40").toISOString(), detail: "Maintenance Berlin. Tom Weber took it.", actions: ["set_eta", "mark_fixed"] });
  });
});

describe("the last step and a moved guest", () => {
  const closed = (over: Partial<CaseFacts>) => facts({ status: "resolved", closedAt: at("23:02"), tickets: [ticket({ status: "done", doneAt: at("22:58") })], ...over });

  it("says 'Confirmed by' only when the guest confirmed", () => {
    const confirmed = closed({ closedBy: { type: "agent", agentId: "concierge" } });
    expect(stepsOf(confirmed, "confirmed", confirmed.tickets[0], NOW)[4]).toMatchObject({ label: "Confirmed by Mei", detail: "Mei confirmed it is fixed." });
    const byLena = closed({ closedBy: { type: "staff", staffId: "lena", name: "Lena Meyer" } });
    expect(stepsOf(byLena, "confirmed", byLena.tickets[0], NOW)[4]).toMatchObject({ label: "Closed", detail: "Lena Meyer closed the case." });
    // While it is open, the guest still confirms.
    expect(stepsOf(facts(), "reported", undefined, NOW)[4]!.label).toBe("Confirmed by Mei");
  });

  it("says where a moved guest went; the card's place stays the apartment with the problem", () => {
    const moved = closed({
      guest: { name: "Anna Rossi", checkOut: at("11:00", 3) },
      place: "BER-KRZ-102",
      unitCode: "BER-KRZ-102",
      closedBy: { type: "staff", staffId: "lena", name: "Lena Meyer" },
      movedTo: { unitCode: "BER-KRZ-204", at: at("23:02") },
      guestNowIn: "BER-KRZ-204",
      releasedByMove: "tkt_1",
    });
    const { card } = cardOf(moved, lena, NOW);
    expect(card).toMatchObject({ place: "BER-KRZ-102", stage: "confirmed", line: "Moved to BER-KRZ-204 at 23:02." });
    // The move where it happened; the repair done after it: Fixed with who and when.
    const steps = stepsOf(moved, "confirmed", moved.tickets[0], NOW);
    expect(steps.map((s) => [s.label, s.state])).toEqual([
      ["Reported", "done"],
      ["Assigned", "done"],
      ["Moved to BER-KRZ-204", "done"],
      ["In progress", "done"],
      ["Fixed", "done"],
    ]);
    expect(steps[2]).toMatchObject({ kind: "move", at: at("23:02").toISOString(), detail: "Lena moved Anna." });
    expect(steps[4]).toMatchObject({ at: at("22:58").toISOString(), detail: "Maintenance Berlin fixed it at 22:58." });
    expect(subtitle(moved, NOW)).toBe("Anna Rossi · now in BER-KRZ-204, moved from BER-KRZ-102");
  });
});

describe("nothing needed, when the work is the conversation", () => {
  it("does not say a guest-communication colleague arrives", () => {
    const t = ticket({ team: "guest_communication", teamName: "Guest Communication", assignee: "Lena Meyer", assignedAt: at("22:40") });
    expect(calloutsOf(facts({ tickets: [t] }), "assigned", t, [], NOW)).toEqual([{ kind: "nothing_needed", body: "Lena is talking to Mei. Close the case once Mei confirms." }]);
    const ai = facts({ tickets: [t], conversation: { id: "c", mode: "agent", assigneeId: null, assigneeName: null, members: [] } });
    expect(calloutsOf(ai, "assigned", t, [], NOW)[0]).toMatchObject({ body: "Fixie keeps Mei posted while Lena works on it, and asks Mei to confirm once it is fixed." });
  });
});

describe("moves and who gave the work", () => {
  const ev = (hhmm: string, payload: Record<string, unknown>) => ({ at: at(hhmm), payload: { id: "e", at: at(hhmm).toISOString(), actor: { type: "system" }, ...payload } as unknown as C.DomainEvent });
  const relocated = (hhmm: string) => ev(hhmm, { type: "reservation.relocated", reservationId: "r", caseId: "c", conversationId: "v", fromUnitId: "u1", toUnitId: "u2" });
  const status = (hhmm: string, from: C.CaseStatus, to: C.CaseStatus) => ev(hhmm, { type: "case.status_changed", caseId: "c", from, to });

  it("counts a move only when that move closed the case, after the last reopening", () => {
    const move = relocated("23:02");
    const closing = { ...status("23:02", "in_progress", "resolved"), at: new Date(at("23:02").getTime() + 5) };
    expect(closedByMove([move, closing], true)).toBe(move);
    expect(closedByMove([move, closing], false)).toBeNull();
    // Reopened after the move, confirmed later by the guest: not a move any more.
    expect(closedByMove([move, closing, status("23:10", "resolved", "in_progress"), status("23:30", "in_progress", "resolved")], true)).toBeNull();
    // Moved, but closed by someone much later: not the move's closing.
    expect(closedByMove([move, status("23:40", "in_progress", "resolved")], true)).toBeNull();
  });

  it("shows the work as it really is on a case closed by a move", () => {
    const repair = ticket({ status: "todo" });
    const moved = facts({ status: "resolved", closedAt: at("23:02"), closedBy: { type: "staff", staffId: "lena", name: "Lena Meyer" }, tickets: [repair], movedTo: { unitCode: "BER-KRZ-204", at: at("23:02") }, guestNowIn: "BER-KRZ-204", releasedByMove: "tkt_1" });
    const steps = stepsOf(moved, "confirmed", repair, NOW);
    expect(steps.map((s) => [s.label, s.state])).toEqual([
      ["Reported", "now"],
      ["Assigned", "todo"],
      ["Moved to BER-KRZ-204", "done"],
      ["In progress", "todo"],
      ["Fixed", "todo"],
    ]);
    expect(steps[2]).toMatchObject({ kind: "move", detail: "Lena moved Mei." });
  });

  it("says who gave the work when it was not the person themselves", () => {
    const given = ticket({ assignee: "Tom Weber", assignedAt: at("22:40"), assignedBy: "Jonas Becker" });
    expect(stepsOf(facts({ tickets: [given] }), "assigned", given, NOW)[1]!.detail).toBe("Maintenance Berlin. Jonas gave it to Tom.");
    const taken = ticket({ assignee: "Tom Weber", assignedAt: at("22:40"), assignedBy: "Tom Weber" });
    expect(stepsOf(facts({ tickets: [taken] }), "assigned", taken, NOW)[1]!.detail).toBe("Maintenance Berlin. Tom Weber took it.");
  });
});

describe("the most important thing is said once", () => {
  it("lets the step add only what no callout says", () => {
    const lift = ticket({
      status: "blocked",
      blockedFrom: "acknowledged",
      blockedAt: at("19:40"),
      assignee: "Erik Lange",
      estimateNote: "A new door sensor, with fitting",
      ownerApproval: { ownerId: "o", status: "pending", amountEur: 640, reason: "x", requestedAt: at("19:40").toISOString(), decidedAt: null, note: null },
      ownerName: "K. Brandt",
      ownerLimitEur: 300,
    });
    const f = facts({ origin: "team", guest: null, tickets: [lift] });
    expect(stepsOf(f, "assigned", lift, NOW)[2]).toMatchObject({ state: "stuck", label: "Blocked", note: "since 19:40", detail: "A new door sensor, with fitting." });
    // The technician's reason stays the step's sentence, whatever a later estimate's note says; never both.
    const blocked = ticket({ ...lift, blockReason: "Heat exchanger is cracked", estimateNote: "Second quote from Heizung Schmidt" });
    expect(stepsOf(facts({ origin: "team", guest: null, tickets: [blocked] }), "assigned", blocked, NOW)[2]!.detail).toBe("Heat exchanger is cracked.");
    // A note written as a sentence is shown as written: no "Needs", one full stop.
    const boiler = ticket({ ...lift, estimateNote: "gas valve and ignition unit are dead, boiler needs both replaced.." });
    expect(stepsOf(facts({ origin: "team", guest: null, tickets: [boiler] }), "assigned", boiler, NOW)[2]!.detail).toBe("Gas valve and ignition unit are dead, boiler needs both replaced.");
    // Only punctuation: no detail, and no crash.
    for (const note of ["...", " . "]) {
      const dots = ticket({ ...lift, estimateNote: note });
      expect(stepsOf(facts({ origin: "team", guest: null, tickets: [dots] }), "assigned", dots, NOW)[2]!.detail).toBeNull();
    }
    expect(noteSentence("...")).toBeNull();
    expect(noteSentence(" . ")).toBeNull();
    expect(noteSentence("is it under warranty?")).toBe("Is it under warranty?");
    expect(noteSentence("Is it under warranty?")).toBe("Is it under warranty?");
    expect(noteSentence("urgent!")).toBe("Urgent!");
    // Blocked for another reason: the reason, once (no callout has it).
    const parts = ticket({ status: "blocked", blockedFrom: "in_progress", blockedAt: at("19:40"), assignee: "Tom Weber", blockReason: "Waiting for the spare part" });
    expect(stepsOf(facts({ tickets: [parts] }), "in_progress", parts, NOW)[2]!.detail).toBe("Waiting for the spare part.");
    // Late: when it was due, and no "nothing needed" above it.
    const late = ticket({ status: "in_progress", assignee: "Lena Meyer", dueAt: at("22:44") });
    const lf = facts({ tickets: [late] });
    expect(stepsOf(lf, "in_progress", late, NOW)[2]).toMatchObject({ state: "stuck", note: "6 minutes over", detail: "It was due at 22:44." });
    const need = cardOf(lf, lena, NOW).need;
    expect(need?.reason).toBe("late");
    expect(calloutsOf(lf, "in_progress", late, [], NOW, need)).toEqual([]);
    expect(calloutsOf(lf, "in_progress", late, [], NOW, null)[0]!.kind).toBe("nothing_needed");
    // Done steps keep who did what.
    const fix = ticket({ status: "in_progress", assignee: "Hannes Haas", acceptedAt: at("22:33"), acceptedBy: { name: "Hannes Haas" }, eta: at("23:09") });
    const steps = stepsOf(facts({ tickets: [fix] }), "in_progress", fix, NOW);
    expect(steps[1]!.detail).toBe("Maintenance Berlin. Hannes Haas accepted it.");
    expect(steps[2]).toMatchObject({ state: "now", note: "arrives 23:09", detail: null });
  });
});

describe("the callout acts on the ticket that needs someone", () => {
  it("targets an untaken follow-up due soon, not the main ticket", () => {
    const clean = ticket({ id: "clean", status: "acknowledged", assignee: "Marta", eta: at("23:39"), guestFacing: true });
    const check = ticket({ id: "check", title: "Quality check", team: "property_management", teamName: "Local team Berlin", createdAt: at("22:40"), dueAt: at("00:30", 1) });
    const f = facts({ tickets: [clean, check] });
    const { need, stage, main } = cardOf(f, { staffId: "jonas", name: "Jonas" }, NOW);
    expect(calloutsOf(f, stage, main, [], NOW, need)).toMatchObject([{ kind: "unassigned", ticketId: "check" }]);
  });
});

describe("what the board says about the guest and the work", () => {
  it("dates a guest's ask by their message", () => {
    const handover = ticket({ id: "h", playbookStep: HANDOVER_STEP, team: "guest_communication", openedAt: at("22:15") });
    const f = facts({ tickets: [handover], guestMessageTimes: [at("22:05"), at("22:14")] });
    expect(needsYouOf(f, lena, NOW)?.since).toEqual(at("22:14"));
    expect(cardOf(f, lena, NOW).card.line).toBe("Mei asked for a person at 22:14, 36 minutes ago.");
  });

  it("puts the people in house before the next arrival on a blocked guest case", () => {
    const fix = ticket({ status: "blocked", blockedFrom: "acknowledged", blockedAt: at("21:00"), blockReason: "Part on order" });
    const f = facts({ guest: { name: "Mei Rossi", checkOut: at("11:00", 1), guests: 6 }, tickets: [fix], arrivals: [{ checkIn: at("16:00", 1), guests: 2 }] });
    expect(cardOf(f, lena, NOW).card.needsYou!.body).toBe("Blocked since 21:00. Part on order. Mei Rossi and 5 others are staying there tonight. The next guests arrive tomorrow at 16:00.");
  });

  it("says the owner's no from the approval, not the old block reason", () => {
    const lift = ticket({
      status: "blocked",
      blockedFrom: "acknowledged",
      blockedAt: at("19:40"),
      blockReason: "Waiting for Helga Weber's OK: €640 is above their €300 limit.",
      ownerApproval: { ownerId: "o", status: "declined", amountEur: 640, reason: "x", requestedAt: at("19:40").toISOString(), decidedAt: at("20:15").toISOString(), note: "Too expensive. Please get a second quote first." },
    });
    const f = facts({ origin: "team", guest: null, tickets: [lift] });
    const { card } = cardOf(f, lena, NOW);
    expect(card.line).toBe("The owner declined €640: “Too expensive. Please get a second quote first.”");
    expect(card.needsYou!.body).toBe("The owner declined €640: “Too expensive. Please get a second quote first.”");
  });

  it("names a busy colleague's place once", () => {
    expect(candidateNote({ title: "Lift out of order at Linienstraße 112", place: "Linienstraße 112", eta: null }, NOW, TZ)).toBe("On Lift out of order at Linienstraße 112");
    expect(candidateNote({ title: "Fix the boiler", place: "BER-MIT-101", eta: null }, NOW, TZ)).toBe("On Fix the boiler at BER-MIT-101");
  });

  it("tells the viewer the work is theirs, with no 'nothing needed'", () => {
    const mine = ticket({ team: "guest_communication", teamName: "Guest Communication", assignee: "Lena Meyer", assignedAt: at("22:40"), dueAt: at("23:10") });
    const f = facts({ tickets: [mine] });
    const { card, need, stage, main } = cardOf(f, lena, NOW);
    expect(card.line).toBe("You have it. Due at 23:10.");
    expect(calloutsOf(f, stage, main, [], NOW, need, lena)).toEqual([]);
    expect(stepsOf(f, stage, main, NOW, lena)[1]).toMatchObject({ state: "now", detail: "Guest Communication. You have it. Due at 23:10.", actions: ["set_eta", "mark_fixed"] });
    // Someone else looking sees whose it is.
    expect(cardOf(f, { staffId: "jonas", name: "Jonas Becker" }, NOW).card.line).toBe("Lena has it and has not accepted yet.");
  });

  it("says 'done by', never 'be there', for work done in the chat", () => {
    const tz = TZ;
    const chat = ticket({ team: "guest_communication", teamName: "Guest Communication", status: "in_progress", assignee: "Lena Meyer", acceptedAt: at("22:40"), eta: at("23:30") });
    expect(yoursLine(facts({ tickets: [chat] }), chat, NOW)).toBe("You have it. You expect to be done by 23:30.");
    expect(stepDetail(facts({ tickets: [chat] }), "in_progress", chat, false, NOW)).toBe(`Lena expects to be done by ${clock(chat.eta!, tz)}.`);
    // Tomorrow says so, like the viewer's own line.
    const late = { ...chat, eta: at("09:00", 1) };
    expect(stepDetail(facts({ tickets: [late] }), "in_progress", late, false, NOW)).toBe(`Lena expects to be done by tomorrow ${clock(late.eta!, tz)}.`);
    expect(yoursLine(facts({ tickets: [late] }), late, NOW)).toBe(`You have it. You expect to be done by tomorrow ${clock(late.eta!, tz)}.`);
    const visit = ticket({ status: "in_progress", assignee: "Tom Weber", acceptedAt: at("22:40"), eta: at("23:30") });
    expect(yoursLine(facts({ tickets: [visit] }), visit, NOW)).toBe("You have it. You expect to be there at 23:30.");
    expect(stepDetail(facts({ tickets: [visit] }), "in_progress", visit, false, NOW)).toMatch(/is on the way\.$/);
  });
});

describe("what the board says to the viewer", () => {
  it("6. does not tell the viewer they have finished work", () => {
    const done = ticket({ team: "guest_communication", teamName: "Guest Communication", status: "done", assignee: "Lena Meyer", doneAt: at("22:45"), doneBy: "Lena Meyer", dueAt: at("23:10") });
    const f = facts({ tickets: [done] });
    const steps = stepsOf(f, "fixed", done, NOW, lena);
    expect(steps[3]).toMatchObject({ state: "now", detail: "Lena Meyer marked it fixed." });
    expect(cardOf(f, lena, NOW).card.line).not.toMatch(/You have it/);
  });

  it("7. says the owner's no only while it is what the block is about", () => {
    const declined = { ownerId: "o", status: "declined" as const, amountEur: 640, reason: "x", requestedAt: at("19:40").toISOString(), decidedAt: at("20:15").toISOString(), note: "Too expensive." };
    const now = ticket({ status: "blocked", blockedFrom: "acknowledged", blockedAt: at("19:40"), ownerApproval: declined });
    expect(cardOf(facts({ origin: "team", guest: null, tickets: [now] }), lena, NOW).card.line).toBe("The owner declined €640: “Too expensive.”");
    // Unblocked, later blocked again for a part: the part is the reason, and the old "no" is no callout.
    const later = ticket({ status: "blocked", blockedFrom: "in_progress", blockedAt: at("21:30"), blockReason: "Part arrives Friday", ownerApproval: declined });
    const f = facts({ origin: "team", guest: null, tickets: [later] });
    expect(cardOf(f, lena, NOW).card.line).toBe("Blocked since 21:30. Part arrives Friday.");
    expect(calloutsOf(f, "in_progress", later, [], NOW, cardOf(f, lena, NOW).need)).toEqual([]);
  });

  it("9. speaks of people staying there only for a stay that is in house now", () => {
    const late = ticket({ status: "in_progress", dueAt: at("22:00") });
    const f = facts({ guest: { name: "Mei Rossi", checkIn: at("15:00", 1), checkOut: at("11:00", 4), guests: 2 }, tickets: [late] });
    expect(cardOf(f, lena, NOW).card.needsYou!.body).not.toMatch(/staying there/);
  });
});

describe("clock times and stays that are over", () => {
  it("writes every clock time with two-digit hours", () => {
    expect(clockTime(new Date("2026-11-26T23:16:00Z"), TZ)).toBe("00:16");
    expect(clockTime(new Date("2026-11-27T08:05:00Z"), TZ)).toBe("09:05");
    expect(clockTime(new Date("2026-11-26T22:09:00Z"), TZ)).toBe("23:09");
    expect(localTimeLabel(new Date("2026-11-26T22:24:00Z"), TZ)).toBe("Thursday 23:24");
    expect(nowText("Berlin", new Date("2026-11-26T22:24:00Z"))).toBe("Thursday 26 November, 23:24");
  });
  it("says a past stay ended, not that the guest checks out today", () => {
    expect(subtitle(facts({ guest: { name: "Mei Rossi", checkOut: at("11:00", -12) }, status: "resolved", closedAt: at("10:00", -13) }), NOW)).toBe("Mei Rossi · BER-MIT-101 · checked out on 14 November");
    expect(subtitle(facts({ guest: { name: "Mei Rossi", checkOut: at("11:00", -1) } }), NOW)).toBe("Mei Rossi · BER-MIT-101 · checked out yesterday");
    expect(subtitle(facts({ guest: { name: "Mei Rossi", checkOut: at("09:00") } }), NOW)).toBe("Mei Rossi · BER-MIT-101 · checked out today at 09:00");
  });
  it("orders pending suggestions: a move first, then what touches the guest, then newest first", () => {
    const fix = ticket({ id: "tkt_fix", guestFacing: true });
    const other = ticket({ id: "tkt_other", guestFacing: false });
    const s = (id: string, createdAt: string, change: C.SuggestedChange, ticketId: string | null = null) => suggestion({ id, createdAt, change, ticketId });
    const list = pendingSuggestions({
      tickets: [fix, other],
      guestNowIn: null,
      movedTo: null,
      suggestions: [
        s("old_other", "2026-11-26T21:00:00Z", { kind: "widen", ticketKey: "SF-2", to: "building" }, "tkt_other"),
        s("new_other", "2026-11-26T21:10:00Z", { kind: "create", title: "Prepare the next guests", description: "", team: "guest_communication", priority: "p2", scope: "unit" }),
        s("fix", "2026-11-26T21:05:00Z", { kind: "widen", ticketKey: "SF-1", to: "unit" }, "tkt_fix"),
        s("move", "2026-11-26T20:00:00Z", { kind: "relocate", unitCode: "BER-KRZ-204" }),
        // A priority change is no suggestion any more: one written before is never listed.
        s("raise", "2026-11-26T21:20:00Z", { kind: "priority", ticketKey: "SF-1", to: "p1" }, "tkt_fix"),
      ],
    });
    expect(list.map((x) => x.id)).toEqual(["move", "fix", "new_other", "old_other"]);
  });
});

describe("a time that has passed is not said as coming", () => {
  const visit = (eta: Date) => ticket({ status: "acknowledged", assignee: "Hannes Haas", eta, guestFacing: true, acceptedAt: at("22:33"), acceptedBy: { name: "Hannes Haas" }, etaSetAt: at("22:39") });
  const line = (eta: Date) => cardOf(facts({ tickets: [visit(eta)] }), lena, NOW).card.line;
  const note = (eta: Date) => stepsOf(facts({ tickets: [visit(eta)] }), "in_progress", visit(eta), NOW)[2]!.note;
  it("in the future today and tomorrow: arrives", () => {
    expect(line(at("23:09"))).toBe("Hannes arrives at 23:09. Mei Rossi knows.");
    expect(line(at("00:16", 1))).toBe("Hannes arrives tomorrow at 00:16. Mei Rossi knows.");
    expect(note(at("23:09"))).toBe("arrives 23:09");
    expect(note(at("00:16", 1))).toBe("arrives tomorrow 00:16");
  });
  it("passed today and yesterday: was expected, never 'arrives yesterday'", () => {
    expect(line(at("21:30"))).toBe("Hannes was expected at 21:30. Mei Rossi knows.");
    expect(line(at("23:26", -1))).toBe("Hannes was expected yesterday at 23:26. Mei Rossi knows.");
    expect(note(at("21:30"))).toBe("expected 21:30");
    expect(note(at("23:26", -1))).toBe("expected yesterday 23:26");
    expect(line(at("23:26", -1))).not.toMatch(/arrives yesterday/);
  });
  it("a due time that passed says it was due, or how long it is over", () => {
    expect(dueWhen(at("23:30"), NOW, TZ)).toBe(" Due at 23:30.");
    expect(dueWhen(at("23:30", -1), NOW, TZ)).toBe(" It was due yesterday at 23:30.");
    expect(doneByWhen("Lena", at("21:30"), NOW, TZ)).toBe("Lena expected to be done by 21:30");
    expect(doneByWhen("Lena", at("00:30", 1), NOW, TZ)).toBe("Lena expects to be done by tomorrow 00:30");
    expect(arrivesWhen("Marta", at("23:26", -1), NOW, TZ)).toBe("Marta was expected yesterday at 23:26");
  });
});

describe("blocked stretches and free text", () => {
  const ev = (at: Date, payload: Partial<C.DomainEvent> & { type: C.DomainEvent["type"] }, actor: C.Actor = { type: "system" }) =>
    ({ type: payload.type, at, actor, ticketId: "tkt_1", payload: { id: "e", at: at.toISOString(), actor, ticketId: "tkt_1", caseId: "c", ...payload } as C.DomainEvent });
  const debug: C.Actor = { type: "staff", staffId: "debug", name: "Debug Tech" };
  const plus = (d: Date, ms: number) => new Date(d.getTime() + ms);

  it("keeps the stretches a job was blocked, with their reasons", () => {
    const h = ticketHistory([
      ev(at("22:30"), { type: "ticket.status_changed", from: "todo", to: "acknowledged" } as never, debug),
      ev(at("22:35"), { type: "ticket.status_changed", from: "acknowledged", to: "blocked" } as never, debug),
      ev(plus(at("22:35"), 3), { type: "ticket.comment", text: "Heat exchanger is cracked, needs a new one", internal: true } as never, debug),
      ev(at("22:40"), { type: "ticket.status_changed", from: "blocked", to: "in_progress" } as never, debug),
      ev(at("22:42"), { type: "ticket.status_changed", from: "in_progress", to: "blocked" } as never, debug),
      ev(plus(at("22:42"), 3), { type: "ticket.comment", text: "The part only arrives Saturday at 10:00.", internal: true } as never, debug),
      ev(at("22:48"), { type: "ticket.status_changed", from: "blocked", to: "done" } as never, debug),
    ]);
    expect(h.blocks).toEqual([
      { from: at("22:35"), to: at("22:40"), reason: "Heat exchanger is cracked, needs a new one" },
      { from: at("22:42"), to: at("22:48"), reason: "The part only arrives Saturday at 10:00." },
    ]);
    expect(h).toMatchObject({ blockedAt: null, blockReason: null });
  });

  it("says a finished job's steps in the past, with the time it was blocked", () => {
    const once = [{ from: at("22:35"), to: at("22:40"), reason: "Heat exchanger is cracked, needs a new one" }];
    const repair = ticket({ guestFacing: true, status: "done", assignee: "Debug Tech", acceptedAt: at("22:30"), acceptedBy: { name: "Debug Tech" }, startedAt: at("22:40"), doneAt: at("22:48"), doneBy: "Debug Tech", blocks: once });
    const f = facts({ tickets: [repair] });
    const steps = stepsOf(f, stageOf(f.status, repair), repair, NOW);
    expect(steps.map((x) => [x.label, x.state])).toEqual([["Reported", "done"], ["Assigned", "done"], ["In progress", "done"], ["Fixed", "now"], ["Confirmed by Mei", "todo"]]);
    expect(steps[2]!.detail).toBe("Debug worked on it. Blocked 22:35 to 22:40: Heat exchanger is cracked, needs a new one.");
    // No present tense above a finished step, also with an arrival time that was set.
    const withEta = { ...repair, eta: at("22:45"), etaSetAt: at("22:41"), blocks: [] };
    expect(stepsOf(facts({ tickets: [withEta] }), "fixed", withEta, NOW)[2]!.detail).toBe("Debug worked on it. Mei was told at 22:41.");
    for (const x of steps.filter((s) => s.state === "done")) expect(x.detail ?? "").not.toMatch(/ is on the way| is working on it| has it/);
    // Twice: both, in order. More: how many, and the last one.
    const twice = [...once, { from: at("22:42"), to: at("22:48"), reason: "The part only arrives Saturday at 10:00." }];
    expect(blockedHistory({ blocks: twice }, NOW, TZ)).toBe("Blocked 22:35 to 22:40: Heat exchanger is cracked, needs a new one. Blocked again 22:42 to 22:48: The part only arrives Saturday at 10:00.");
    expect(blockedHistory({ blocks: [...twice, { from: at("22:49"), to: at("22:50"), reason: null }] }, NOW, TZ)).toBe("Blocked 3 times, the last 22:49 to 22:50.");
    expect(blockedHistory({ blocks: [{ from: at("23:50", -1), to: at("00:10"), reason: "Waiting for the key" }] }, NOW, TZ)).toBe("Blocked yesterday 23:50 to 00:10: Waiting for the key.");
    expect(blockedHistory({ blocks: [] }, NOW, TZ)).toBe("");
  });

  it("says the block on the step that is now once the job is going again, and not while it is blocked", () => {
    const blocks = [{ from: at("22:35"), to: at("22:40"), reason: "Part on order" }];
    const going = ticket({ guestFacing: true, status: "in_progress", assignee: "Debug Tech", acceptedAt: at("22:30"), startedAt: at("22:40"), blocks });
    const steps = stepsOf(facts({ tickets: [going] }), "in_progress", going, NOW);
    expect(steps[2]).toMatchObject({ state: "now", detail: "Debug is working on it. Blocked 22:35 to 22:40: Part on order." });
    const again = { ...going, status: "blocked" as const, blockedAt: at("22:45"), blockedFrom: "in_progress" as const, blockReason: "Second part missing" };
    expect(stepsOf(facts({ tickets: [again] }), "in_progress", again, NOW)[2]).toMatchObject({ label: "Blocked", detail: "Second part missing." });
  });

  it("keeps the block on a repair done after the guest was moved", () => {
    const repair = ticket({ guestFacing: true, status: "done", assignee: "Debug Tech", acceptedAt: at("22:30"), acceptedBy: { name: "Debug Tech" }, startedAt: at("22:44"), doneAt: at("22:49"), doneBy: "Debug Tech", blocks: [{ from: at("22:37"), to: at("22:44"), reason: "Heat exchanger is cracked, needs a new one" }] });
    const moved = facts({ status: "resolved", closedAt: at("22:43"), closedBy: { type: "staff", staffId: "lena", name: "Lena Meyer" }, tickets: [repair], movedTo: { unitCode: "BER-KRZ-204", at: at("22:43") }, guestNowIn: "BER-KRZ-204", releasedByMove: "tkt_1" });
    const steps = stepsOf(moved, "confirmed", repair, NOW);
    expect(steps.map((x) => x.label)).toEqual(["Reported", "Assigned", "Moved to BER-KRZ-204", "In progress", "Fixed"]);
    expect(steps[3]!.detail).toBe("Debug worked on it. Blocked 22:37 to 22:44: Heat exchanger is cracked, needs a new one.");
  });

  it("names who moved on an apartment's page, and keeps the board's wording (A2)", () => {
    const repair = ticket({ guestFacing: true, status: "blocked", blockedAt: at("22:37"), blockedFrom: "acknowledged", assignee: "Debug Tech" });
    const moved = facts({ status: "resolved", closedAt: at("22:43"), closedBy: { type: "staff", staffId: "lena", name: "Lena Meyer" }, tickets: [repair], movedTo: { unitCode: "BER-KRZ-204", at: at("22:43") }, guestNowIn: "BER-KRZ-204", releasedByMove: "tkt_1" });
    const { card, stage, need, main } = cardOf(moved, lena, NOW);
    // on the board the row is about the apartment now (the apartment's page still names who moved).
    expect(card.line).toBe("BER-MIT-101: no hot water. On hold.");
    expect(caseLine(moved, stage, need, main, NOW, { forPlace: true })).toBe("Mei moved to BER-KRZ-204 at 22:43. Still open: “Fix the boiler”, it is blocked.");
  });

  it("ends free text with its own mark", () => {
    expect(endSentence("Still too much. Can the technician try a repair instead?")).toBe("Still too much. Can the technician try a repair instead?");
    expect(endSentence("Stop!")).toBe("Stop!");
    expect(endSentence("Needs a part")).toBe("Needs a part.");
    expect(endSentence("Needs a part.. ")).toBe("Needs a part.");
    expect(endSentence("Not sure yet...")).toBe("Not sure yet…");
    expect(endSentence("Not sure yet…")).toBe("Not sure yet…");
    expect(endSentence("Really?.")).toBe("Really?");
    expect(endSentence("  ")).toBe("");
    expect(endSentence("...")).toBe("");
    // Past a closing quote or bracket; an ellipsis is kept.
    expect(endSentence('"too expensive."')).toBe('"too expensive."');
    expect(endSentence("“too expensive.”")).toBe("“too expensive.”");
    expect(endSentence("(urgent.)")).toBe("(urgent.)");
    expect(endSentence("[see photo?]")).toBe("[see photo?]");
    expect(endSentence("it’s ‘fine’")).toBe("it’s ‘fine’.");
    expect(endSentence('"too expensive"')).toBe('"too expensive".');
    expect(endSentence("ok….")).toBe("ok…");
    expect(endSentence("ok.…")).toBe("ok…");
    expect(noteSentence("can you call me?")).toBe("Can you call me?");
    expect(noteSentence("waiting…")).toBe("Waiting…");
  });

  it("does not say a job nobody started was worked on", () => {
    const dropped = ticket({ guestFacing: true, status: "cancelled" });
    const f = facts({ status: "closed", closedAt: at("22:45"), tickets: [dropped] });
    expect(stepDetail(f, "in_progress", dropped, false, NOW)).toBe("It was called off before anyone started.");
    const taken = { ...dropped, assignee: "Debug Tech", acceptedAt: at("22:35") };
    expect(stepDetail(f, "in_progress", taken, false, NOW)).toBe("Debug worked on it.");
  });

  it("keeps an estimate's note as the reason of the block it made, and starts over on a reopen", () => {
    const sys: C.Actor = { type: "system" };
    const h = ticketHistory([
      ev(at("22:30"), { type: "ticket.status_changed", from: "todo", to: "acknowledged" } as never, debug),
      ev(at("22:35"), { type: "ticket.cost_estimated", amountEur: 900, note: "A new heat exchanger, with fitting" } as never, debug),
      ev(plus(at("22:35"), 2), { type: "ticket.status_changed", from: "acknowledged", to: "blocked" } as never, sys),
      ev(at("22:40"), { type: "ticket.status_changed", from: "blocked", to: "acknowledged" } as never, sys),
    ]);
    expect(h.blocks).toEqual([{ from: plus(at("22:35"), 2), to: at("22:40"), reason: "A new heat exchanger, with fitting" }]);
    // An older estimate is not the reason of a later block that gave none.
    const later = ticketHistory([
      ev(at("22:10"), { type: "ticket.cost_estimated", amountEur: 100, note: "Old note" } as never, debug),
      ev(at("22:35"), { type: "ticket.status_changed", from: "acknowledged", to: "blocked" } as never, sys),
      ev(at("22:40"), { type: "ticket.status_changed", from: "blocked", to: "acknowledged" } as never, sys),
    ]);
    expect(later.blocks[0]!.reason).toBeNull();
    // Reopened after it was done: the last round's blocks are gone.
    const reopened = ticketHistory([
      ev(at("22:35"), { type: "ticket.status_changed", from: "acknowledged", to: "blocked" } as never, debug),
      ev(at("22:40"), { type: "ticket.status_changed", from: "blocked", to: "done" } as never, debug),
      ev(at("22:45"), { type: "ticket.status_changed", from: "done", to: "todo" } as never, sys),
    ]);
    expect(reopened.blocks).toEqual([]);
    // Back to "to do" from a block (an owner's OK on work nobody holds) is no reopen: the block stays.
    const back = ticketHistory([
      ev(at("22:35"), { type: "ticket.status_changed", from: "todo", to: "blocked" } as never, sys),
      ev(at("22:40"), { type: "ticket.status_changed", from: "blocked", to: "todo" } as never, sys),
    ]);
    expect(back.blocks).toHaveLength(1);
  });
});


describe("the Fix tab's decision that matters first", () => {
  const jonas = { staffId: "jonas", name: "Jonas Becker" };
  const lenaGc = { staffId: "lena", name: "Lena Meyer", team: "guest_communication" as const };
  const fix = (over: Partial<TicketFacts> = {}) => ticket({ id: "tkt_fix", key: "SF-1", title: "No hot water at BER-MIT-101", guestFacing: true, ...over });
  const approval = (over: Partial<C.OwnerApproval>): C.OwnerApproval => ({ ownerId: "o_weber", status: "pending", amountEur: 980, reason: "Heat exchanger", requestedAt: at("22:49").toISOString(), decidedAt: null, note: null, ...over });
  const owned = (a: C.OwnerApproval, over: Partial<TicketFacts> = {}) =>
    fix({ status: "blocked", assignee: "Tom Weber", blockedAt: at("22:45"), blockedFrom: "acknowledged", ownerApproval: a, ownerName: "Helga Weber", ownerLimitEur: 300, ...over });
  const move = suggestion({ id: "sug_move", change: { kind: "relocate", unitCode: "BER-KRZ-204" }, reason: "The repair waits for the owner. BER-KRZ-204 is free for the rest of the stay." });
  const widen = suggestion({ id: "sug_widen", ticketId: "tkt_fix", change: { kind: "widen", ticketKey: "SF-1", to: "unit" }, reason: "The next guests arrive tomorrow." });
  const raise = suggestion({ id: "sug_raise", ticketId: "tkt_fix", change: { kind: "priority", ticketKey: "SF-1", to: "p2" }, reason: "The guest is outside." });
  const paper = (over: Partial<C.DocumentSummary>) =>
    ({ id: "doc_claim", caseId: "case_1", unitId: null, kind: "warranty_claim", status: "needs_ok", audience: "supplier", title: "Warranty claim to Heizungsservice Krüger", line: "Asks …", createdBy: { type: "system" }, createdAt: at("22:40").toISOString(), updatedAt: at("22:40").toISOString(), sentAt: null, signedAt: null, decidedBy: null, remindedAt: null, ref: "tkt_fix", ...over }) as C.DocumentSummary;
  const claimPaper = paper({});
  const callouts = (f: CaseFacts, viewer: { staffId: string; name: string; team?: C.TeamKind } = jonas) => fixCalloutsOf(f, viewer, NOW, []);
  const order = (cs: C.FixCallout[]) => cs.map((c) => (c.kind === "suggestion" ? c.suggestion.id : c.kind === "owner_approval" ? `owner_${c.approval.status}${c.quiet ? "_quiet" : ""}` : c.kind));
  const reopened = (over: Partial<TicketFacts> = {}) =>
    fix({
      assignee: "Tom Weber",
      notFixed: { at: at("22:41"), doneAt: at("22:40"), doneBy: "Tom Weber" },
      lastReopen: { doneAt: at("22:40"), doneBy: "Tom Weber", at: at("22:41"), byGuest: true },
      guestAnswer: { text: "No, still not working" },
      openedAt: at("22:41"),
      ...over,
    });

  it("(a) “Who takes …?” names its job and comes before every suggestion; a priority change is never one", () => {
    const cs = callouts(facts({ tickets: [fix()], suggestions: [raise, widen, move] }));
    expect(order(cs)).toEqual(["unassigned", "sug_move", "sug_widen"]);
    expect(cs[0]).toMatchObject({ kind: "unassigned", title: "Who takes “No hot water at BER-MIT-101”?", ticketKey: "SF-1" });
  });

  it("(a) a second job nobody has taken gets its own line: “Nobody has taken “…” either”", () => {
    const lock = ticket({ id: "tkt_lock", key: "SF-2", title: "Let guest in", team: "property_management", teamName: "Local team Berlin", guestFacing: true, createdAt: at("22:30") });
    const later = ticket({ id: "tkt_later", key: "SF-3", title: "Check before the next arrival", dueAt: at("14:00", 2) });
    const f = facts({ tickets: [fix(), lock, later] });
    const cs = callouts(f);
    expect(order(cs)).toEqual(["unassigned", "unassigned"]);
    expect(fixTopOf(cs, f, false)).toEqual({
      lead: "unassigned:tkt_fix",
      lines: [
        { kind: "callout", key: "unassigned:tkt_fix", label: "Who takes “No hot water at BER-MIT-101”?" },
        { kind: "callout", key: "unassigned:tkt_lock", label: "Nobody has taken “Let guest in” either" },
      ],
    });
  });

  it("(b) the guest says it is not fixed: first names, the assignee is asked, the mention reaches only this ticket", () => {
    const f = facts({ tickets: [reopened({ assignee: "Anna Kurz" })], suggestions: [move] });
    const cs = callouts(f);
    expect(order(cs)).toEqual(["not_fixed", "sug_move"]);
    expect(cs[0]).toMatchObject({
      kind: "not_fixed",
      title: "Mei says it is not fixed",
      body: "Tom marked it done at 22:40. Mei answered: “No, still not working”.",
      worker: "Anna",
      mention: "Anna",
      asked: false,
      question: "@Anna Mei says “No hot water at BER-MIT-101” still does not work after it was marked done at 22:40. Can you look at it again?",
    });
    // One line of history on the checklist.
    const { stage, main } = cardOf(f, jonas, NOW);
    expect(stepsOf(f, stage, main, NOW, jonas).map((s) => s.detail).join(" ")).toContain("Marked done 22:40, reopened by the guest 22:41.");
    // Once the job moves on (a new time), the callout goes.
    expect(order(callouts(facts({ tickets: [reopened({ eta: at("23:20"), notFixed: null })] })))).not.toContain("not_fixed");
    // Nobody has it after the reopening: "Who takes …?" first, and the guest's answer is still listed.
    expect(order(callouts(facts({ tickets: [reopened({ assignee: null })] })))).toEqual(["unassigned", "not_fixed"]);
    // Asked already for this job after this reopening (the api reads the room's team notes).
    const asked = callouts(facts({ tickets: [reopened()], teamNotes: [{ text: "@Tom Mei says “No hot water at BER-MIT-101” still does not work after it was marked done at 22:40. Can you look at it again?", at: at("22:42") }] }));
    expect(asked[0]).toMatchObject({ kind: "not_fixed", asked: true });
    // Another note that only mentions Tom is not the question.
    expect(callouts(facts({ tickets: [reopened()], teamNotes: [{ text: "@Tom thanks", at: at("22:42") }] }))[0]).toMatchObject({ asked: false });
  });

  it("(b) a mention that cannot reach only this ticket: the team kind when it is unique, else none", () => {
    // Nobody has it now, Tom marked it done: Tom is not a name that means this ticket's people; "property_management" is, and only here.
    const lone = reopened({ assignee: null, status: "todo" });
    const f1 = facts({ tickets: [{ ...lone, assignee: "Tom Weber" }] });
    expect(callouts(f1)[0]).toMatchObject({ mention: "Tom" });
    const other = ticket({ id: "tkt_2", key: "SF-2", title: "Fix the tap", status: "acknowledged", assignee: "Tom Weber" });
    // Tom has another open job in the case: his name would mean both jobs; the team too.
    const f2 = facts({ tickets: [reopened(), other] });
    expect(callouts(f2).find((c) => c.kind === "not_fixed")).toMatchObject({ mention: null, question: "Mei says “No hot water at BER-MIT-101” still does not work after it was marked done at 22:40. Can you look at it again?" });
  });

  it("(b) a hand-over the concierge reopened is not “not fixed”; neither is a job that is not guest work", () => {
    const handover = ticket({ id: "tkt_h", key: "SF-9", title: "Guest asked for a person", team: "guest_communication", playbookStep: HANDOVER_STEP, guestFacing: false, assignee: null, lastReopen: { doneAt: at("22:40"), doneBy: "Lena Meyer", at: at("22:41"), byGuest: true } });
    const chat = ticket({ id: "tkt_c", key: "SF-8", title: "Check the internet", team: "guest_communication", guestFacing: true, assignee: "Lena Meyer", lastReopen: { doneAt: at("22:40"), doneBy: "Lena Meyer", at: at("22:41"), byGuest: true } });
    const cs = callouts(facts({ tickets: [fix({ assignee: "Tom Weber", status: "acknowledged" }), handover, chat] }));
    expect(order(cs)).not.toContain("not_fixed");
    expect(JSON.stringify(cs)).not.toContain("Ask Lena");
  });

  it("(c) for guest communication: the guest's problem as the title, what Fixie suggests and while what as the sentence", () => {
    const waiting = owned(approval({}));
    const f = facts({ tickets: [waiting], suggestions: [widen, move] });
    expect(callouts(f, lenaGc)[0]).toMatchObject({ title: "Mei has no hot water tonight", body: "Fixie suggests a move to BER-KRZ-204 while the repair waits for the owner to approve €980." });
    const asJonas = callouts(f);
    expect(asJonas[0]).toMatchObject({ title: "Fixie suggests moving Mei to BER-KRZ-204", body: "The repair waits for the owner.", forGuest: true });
    expect(asJonas.find((c) => c.kind === "suggestion" && c.suggestion.id === "sug_widen")).toMatchObject({ forGuest: false });
    // In the morning it is "today"; a problem without a playbook phrase names the guest after it.
    expect(guestProblem({ playbookId: "no_hot_water", title: "No hot water", guest: { name: "Mei Rossi", checkOut: NOW }, timeZone: TZ }, at("09:00"))).toBe("Mei has no hot water today");
    expect(guestProblem({ playbookId: "early_checkin", title: "Early check-in or late check-out", guest: { name: "Mei Rossi", checkOut: NOW }, timeZone: TZ }, NOW)).toBe("Early check-in or late check-out for Mei");
  });

  it("(d) and (e): the owner's no after what touches the guest; waiting is a state for 15 minutes after the ask or the last reminder", () => {
    expect(order(callouts(facts({ tickets: [owned(approval({}))], suggestions: [move] })))).toEqual(["sug_move", "owner_pending_quiet"]);
    const quiet = callouts(facts({ tickets: [owned(approval({}))] }));
    expect(order(quiet)).toEqual(["owner_pending_quiet"]);
    expect(quiet[0]).toMatchObject({ remindAt: new Date(at("22:49").getTime() + 15 * 60_000).toISOString() });
    const old = owned(approval({ requestedAt: at("22:20").toISOString() }));
    expect(order(callouts(facts({ tickets: [old] })))).toEqual(["owner_pending"]);
    // After 15 minutes the owner's silence is the lead's to chase: the board ranks it before the move, and so does the tab.
    expect(order(callouts(facts({ tickets: [old], suggestions: [move] })))).toEqual(["owner_pending", "sug_move"]);
    // Reminded 5 minutes ago: a state again until 15 minutes after the reminder.
    const reminded = paper({ id: "doc_ca", kind: "cost_approval", status: "waiting_signature", title: "Cost approval, €980", remindedAt: at("22:45").toISOString(), ref: `tkt_fix@${at("22:20").toISOString()}` });
    const after = callouts(facts({ tickets: [old], documents: [reminded] }));
    expect(order(after)).toEqual(["owner_pending_quiet"]);
    expect(after[0]).toMatchObject({ remindAt: new Date(at("23:00").getTime()).toISOString() });
    const declined = owned(approval({ status: "declined", decidedAt: at("22:48").toISOString(), note: "Too much." }));
    // The owner's no is the deciders' (the ops lead): first for Jonas, as on his board; the move first for guest communication.
    expect(order(callouts(facts({ tickets: [declined], suggestions: [widen, move] })))).toEqual(["owner_declined", "sug_move", "sug_widen"]);
  });

  it("(d) the owner mentions the warranty and this job's claim is ready: one-sentence title, the newest unsent claim of the same job", () => {
    const declined = owned(approval({ status: "declined", decidedAt: at("22:48").toISOString(), note: "Is this not under warranty?" }));
    const withClaim = callouts(facts({ tickets: [declined], documents: [claimPaper, paper({ id: "doc_newer", createdAt: at("22:44").toISOString() })] }));
    expect(withClaim[0]).toMatchObject({ kind: "owner_approval", claim: { documentId: "doc_newer", supplier: "Heizungsservice Krüger" }, title: "Helga Weber mentions the warranty", body: "A claim to Heizungsservice Krüger is ready to read and send.", mayEstimate: true });
    expect(callouts(facts({ tickets: [declined], documents: [claimPaper] }), lenaGc)[0]).toMatchObject({ mayEstimate: false });
    // A claim for another job, a sent one, or none: no claim.
    expect(callouts(facts({ tickets: [declined], documents: [paper({ ref: "tkt_lock" })] }))[0]).toMatchObject({ claim: null });
    expect(callouts(facts({ tickets: [declined], documents: [paper({ status: "sent" })] }))[0]).toMatchObject({ claim: null });
    // A company is named in full.
    expect(callouts(facts({ tickets: [{ ...declined, ownerName: "Kaiser Immobilien GmbH" }], documents: [claimPaper] }))[0]).toMatchObject({ title: "Kaiser Immobilien GmbH mentions the warranty" });
    // A statement counts too, and an approval that mentions it needs a move.
    const approved = owned(approval({ status: "approved", decidedAt: at("22:48").toISOString(), note: "OK, not under warranty anyway." }), { status: "acknowledged", blockedAt: null });
    expect(order(callouts(facts({ tickets: [approved], documents: [claimPaper] })))).toEqual(["owner_approved"]);
  });

  it("the warranty words: whole words, German too, never the verb", () => {
    for (const yes of ["Is this not under warranty?", "Gilt da nicht die Gewährleistung?", "Ist das keine Garantie?", "Isn't it still under guarantee?", "not under warranty anyway"]) expect(mentionsWarranty(yes)).toBe(true);
    for (const no of ["That is unwarranted.", "I can't guarantee I'll pay that.", "Too expensive.", null]) expect(mentionsWarranty(no)).toBe(false);
  });

  it("the whole order (a)–(f), and the lines: suggestions that do not touch the guest share one, papers last", () => {
    const untaken = fix();
    const reopen = ticket({ id: "tkt_lock", key: "SF-2", title: "Inspect lock", guestFacing: true, createdAt: at("22:30"), team: "property_management", teamName: "Local team Berlin", assignee: "Debug Tech", notFixed: { at: at("22:41"), doneAt: at("22:40"), doneBy: "Debug Tech" }, lastReopen: { doneAt: at("22:40"), doneBy: "Debug Tech", at: at("22:41"), byGuest: true }, guestAnswer: { text: "Still broken" } });
    const declined = ticket({ id: "tkt_ex", key: "SF-3", title: "Heat exchanger", status: "blocked", assignee: "Tom Weber", blockedAt: at("22:45"), ownerApproval: approval({ status: "declined", decidedAt: at("22:48").toISOString() }), ownerName: "Helga Weber", ownerLimitEur: 300 });
    const pending = ticket({ id: "tkt_pump", key: "SF-4", title: "Pump", status: "blocked", assignee: "Tom Weber", blockedAt: at("22:45"), ownerApproval: approval({ requestedAt: at("22:00").toISOString() }), ownerName: "Helga Weber", ownerLimitEur: 300 });
    const widen2 = suggestion({ id: "sug_w2", ticketId: "tkt_ex", change: { kind: "widen", ticketKey: "SF-3", to: "building" }, reason: "x" });
    const stay = paper({ id: "doc_stay", kind: "stay_confirmation", title: "Stay confirmation", ref: null });
    const f = facts({ tickets: [untaken, reopen, declined, pending], suggestions: [widen, move, raise, widen2], documents: [stay] });
    const cs = callouts(f);
    // The board's order: "not fixed" (rank 1) before a job nobody has taken that is not Urgent (rank 3).
    expect(order(cs)).toEqual(["not_fixed", "unassigned", "owner_declined", "owner_pending_quiet", "sug_move", "sug_widen", "sug_w2"]);
    const top = fixTopOf(cs, f, false);
    expect(top.lead).toBe("not_fixed:tkt_lock");
    expect(top.lines.map((l) => l.kind + ("label" in l ? `:${l.label}` : "keys" in l ? `:${l.keys.length}` : ""))).toEqual([
      "callout:Mei says it is not fixed",
      "callout:Who takes “No hot water at BER-MIT-101”?",
      "callout:The owner declined",
      "owner_status",
      "callout:Fixie suggests moving Mei to BER-KRZ-204",
      "suggestions:2",
      "paper:Stay confirmation waits for your OK",
    ]);
  });

  it("the board's row and the Fix tab's first callout agree, for Lena, Jonas and Katrin, across the scenario cases", () => {
    const katrin = { staffId: "katrin", name: "Katrin Huber" };
    const lock = ticket({ id: "tkt_lock", key: "SF-2", title: "Let guest in", team: "property_management", teamName: "Local team Berlin", guestFacing: true, urgent: true });
    const later = ticket({ id: "tkt_later", key: "SF-3", title: "Inspect lock", dueAt: at("14:00", 3) });
    const old = owned(approval({ requestedAt: at("22:20").toISOString() }));
    const declined = owned(approval({ status: "declined", decidedAt: at("22:48").toISOString(), note: "Is this not under warranty?" }));
    const stay = paper({ id: "doc_stay", kind: "stay_confirmation", title: "Stay confirmation", ref: null });
    const cases: [string, CaseFacts][] = [
      ["locked out, nobody has the job, a new job suggested", facts({ playbookId: "locked_out", tickets: [lock, later], suggestions: [suggestion({ id: "sug_k", change: { kind: "create", title: "Call a locksmith", description: "", team: "property_management", priority: "p1", scope: "reservation" } })] })],
      ["done, then the guest says it is not fixed", facts({ tickets: [reopened()] })],
      ["not fixed and an urgent job nobody has taken", facts({ tickets: [reopened(), lock] })],
      ["the owner asked a minute ago, a move suggested", facts({ tickets: [owned(approval({}))], suggestions: [move] })],
      ["the owner silent for 30 minutes, a move suggested", facts({ tickets: [old], suggestions: [move] })],
      ["the owner declined about the warranty, a claim ready, a move", facts({ tickets: [declined], suggestions: [move, widen], documents: [claimPaper] })],
      ["a later job nobody has taken under a finished case", facts({ status: "resolved", closedAt: at("22:30"), closedBy: { type: "guest" }, tickets: [fix({ status: "done", assignee: "David Thaler", doneAt: at("22:20") }), later] })],
      ["only a paper waits", facts({ tickets: [fix({ assignee: "Tom Weber", status: "acknowledged" })], documents: [stay] })],
    ];
    let compared = 0;
    for (const [name, f] of cases)
      for (const v of [lenaGc, jonas, katrin]) {
        const { card, need } = cardOf(f, v, NOW);
        const cs = fixCalloutsOf(f, v, NOW, []);
        if (!card.needsYou || !need) continue;
        const key = calloutOfNeed(need);
        if (need.reason === "document") {
          expect(fixTopOf(cs, f, false, need), `${name} as ${v.name}`).toMatchObject({ lead: null, lines: [{ kind: "paper" }] });
          compared++;
        } else if (key && cs.some((c) => calloutKey(c) === key)) {
          expect(calloutKey(cs[0]!), `${name} as ${v.name}: the row says ${need.reason}`).toBe(key);
          compared++;
        }
      }
    expect(compared).toBeGreaterThanOrEqual(12);
  });
});

describe("after the guest is moved", () => {
  const jonas = { staffId: "jonas", name: "Jonas Becker" };
  const lenaGc = { staffId: "lena", name: "Lena Meyer", team: "guest_communication" as const };
  const tom = { staffId: "tom", name: "Tom Weber", team: "property_management" as const };
  const approval = (over: Partial<C.OwnerApproval>): C.OwnerApproval => ({ ownerId: "o_weber", status: "pending", amountEur: 980, reason: "Heat exchanger", requestedAt: at("22:20").toISOString(), decidedAt: null, note: null, ...over });
  // On hold since 22:30, the time given at 22:35 (during the hold).
  const repair = (over: Partial<TicketFacts> = {}) =>
    ticket({ id: "tkt_fix", key: "SF-1", title: "No hot water at BER-MIT-101", status: "blocked", assignee: "Tom Weber", blockedAt: at("22:30"), blockedFrom: "acknowledged", etaSetAt: at("22:35"), guestFacing: true, blockReason: "New heat exchanger arrives Saturday.", ...over });
  const arrivals = [{ checkIn: at("16:00", 1), guests: 2 }];
  const movedOut = { status: "resolved" as const, closedAt: at("22:20"), movedTo: { unitCode: "BER-KRZ-204", at: at("22:20") }, guestNowIn: "BER-KRZ-204", releasedByMove: "tkt_fix" };

  it("the guest's message asks beyond yes or no; when in doubt it does", () => {
    for (const q of ["yes please, we'll move. can we get there around 1pm?", "ok, at 13:00?", "Yes. Could you bring towels", "ja gerne, gegen 13 Uhr", "Wann können wir rein", "that would be great, and the kids?"]) expect(asksBeyondYesNo(q), q).toBe(true);
    for (const a of ["Yes please, thank you!", "ok", "yes", "Ja gerne.", "Perfect, thanks", "OK 👍", "OK 👍🏻", "🙏🏼", "Ok, will do", "Thanks 🇩🇪", "Ja bitte, das wäre super"]) expect(asksBeyondYesNo(a), a).toBe(false);
    for (const q of ["Où est la clé", "D'accord, où ?", "Will you be there at 1?"]) expect(asksBeyondYesNo(q), q).toBe(true);
  });

  it("a move withdraws the move and on-site work for the guest's stay, by kind and target; not by words", () => {
    expect(withdrawalScope({ type: "reservation.relocated", caseId: "case_1", actor: { type: "staff", staffId: "lena", name: "Lena Meyer" } } as C.DomainEvent)).toMatchObject({ caseId: "case_1", moveOnly: true });
    const create = (title: string, team: C.TeamKind, scope: "reservation" | "unit") => ({ kind: "create" as const, title, description: "", team, priority: "p2" as const, scope });
    expect(moveScoped({ kind: "relocate", unitCode: "X" })).toBe(true);
    expect(moveScoped(create("Bring Mei a fan heater", "property_management", "reservation"))).toBe(true);
    expect(moveScoped(create("Prepare BER-KRZ-204 and hand over keys around 13:00", "property_management", "reservation"))).toBe(true);
    for (const ch of [create("Ask the owner for a second quote", "property_management", "unit"), create("Plan for the next guests", "guest_communication", "unit"), create("Offer Mei a refund", "guest_communication", "reservation"), create("Check with Mei whether…", "guest_communication", "reservation")])
      expect(moveScoped(ch), ch.title).toBe(false);
  });

  it("a hold with a time waits for nobody only when nobody lives with it and the job is not urgent; the edges of the 4-hour window", () => {
    const empty = facts({ ...movedOut, arrivals });
    expect(holdWithTime(empty, repair({ eta: at("10:00", 1) }), NOW)).toBe("waits");
    expect(holdWithTime(empty, repair({ eta: at("12:00", 1) }), NOW)).toBe("waits"); // exactly 4 h before
    expect(holdWithTime(empty, repair({ eta: at("12:01", 1) }), NOW)).toBe("too_close");
    expect(holdWithTime(empty, repair({ eta: at("17:00", 1) }), NOW)).toBe("too_close"); // after the arrival
    expect(holdWithTime(facts({ ...movedOut, arrivals: [] }), repair({ eta: at("10:00", 1) }), NOW)).toBe("waits"); // no next arrival
    // The next guests have arrived (they stay there now): someone lives with it, when the problem stays with the apartment.
    expect(holdWithTime(facts({ ...movedOut, arrivals: [], placeGuest: { name: "Ben Next", checkOut: at("11:00", 4) } }), repair({ eta: at("10:00", 1) }), NOW)).toBe("lives");
    // A problem of the stay (locked out, a lost key) does not carry over to the next guests.
    expect(holdWithTime(facts({ ...movedOut, playbookId: "locked_out", title: "Guest cannot get in", arrivals: [], placeGuest: { name: "Ben Next", checkOut: at("11:00", 4) } }), repair({ eta: at("10:00", 1) }), NOW)).toBe("waits");
    // Urgent work, or the case's guest in the apartment: someone's, as any hold.
    expect(holdWithTime(empty, repair({ eta: at("10:00", 1), urgent: true }), NOW)).toBe("lives");
    expect(holdWithTime(facts({ arrivals }), repair({ eta: at("10:00", 1) }), NOW)).toBe("lives");
    // A time promised before the hold is no time of the hold; nor is a hold for the owner.
    expect(holdWithTime(empty, repair({ eta: at("10:00", 1), etaSetAt: at("22:00") }), NOW)).toBeNull();
    expect(holdWithTime(empty, repair({ eta: at("10:00", 1), ownerApproval: approval({}) }), NOW)).toBeNull();
    // Waits: no need at all; too close: the person with the job and the lead chase it.
    expect(needFor(facts({ ...movedOut, arrivals, tickets: [repair({ eta: at("10:00", 1) })] }), jonas, NOW)).toBeNull();
    expect(needFor(facts({ ...movedOut, arrivals, tickets: [repair({ eta: at("13:00", 1) })] }), jonas, NOW)?.need.reason).toBe("blocked");
  });

  it("a guest in house on hold until tomorrow: one person of guest communication decides, everyone else reads who decides, until it is left as it is", () => {
    // On hold since 22:30, the time given at 22:45; it is 22:50.
    const f = facts({ arrivals, tickets: [repair({ eta: at("10:00", 1), etaSetAt: at("22:45") })] });
    // Lena answers Mei (the facts' room) and is of guest communication: she decides, with the three actions.
    const lena = cardOf(f, lenaGc, NOW);
    expect(lena.next?.group).toBe("you");
    expect(lena.card.needsYou?.body).toBe("Mei has no hot water tonight. On hold until tomorrow 10:00, 6 h before the next guests: “New heat exchanger arrives Saturday.”");
    const top = fixCalloutsOf(f, lenaGc, NOW, [])[0]!;
    expect(top).toMatchObject({ kind: "hold_with_guest", title: "Mei has no hot water tonight", guestName: "Mei Rossi", canMove: true, leaveLabel: "Leave it until tomorrow 10:00" });
    // Everyone else, the lead included, reads one line: who decides, under "Waiting for someone else".
    const jon = cardOf(f, jonas, NOW);
    expect(jon.next).toMatchObject({ group: "other", name: "Lena" });
    expect(jon.card.needsYou?.body).toBe("Waits for Lena to decide: move, refund or leave it.");
    expect(jon.card.waitingFor).toMatchObject({ name: "Lena", since: at("22:45").toISOString() });
    expect(fixCalloutsOf(f, jonas, NOW, []).some((c) => c.kind === "hold_with_guest")).toBe(false);
    // The technician's own job is his, row and Fix top; his team reads who decides for the guest.
    const tomCard = cardOf(f, tom, NOW);
    expect(tomCard.next).toMatchObject({ group: "you", name: "Tom" });
    expect(tomCard.card.needsYou?.reason).toBe("blocked");
    expect(fixCalloutsOf(f, tom, NOW, []).some((c) => c.kind === "hold_with_guest")).toBe(false);
    expect(cardOf(f, { staffId: "hannes", name: "Hannes Haas", team: "property_management" }, NOW).card.needsYou?.body).toBe("Waits for Lena to decide: move, refund or leave it.");
    // Nobody answers Mei: guest communication on duty decides.
    const agentRoom = facts({ ...f, conversation: { id: "conv_1", mode: "agent", assigneeId: null, assigneeName: null, members: [] }, guestCommsOnDuty: { id: "nora", name: "Nora Klein" } });
    expect(cardOf(agentRoom, jonas, NOW).card.needsYou?.body).toBe("Waits for Nora to decide: move, refund or leave it.");
    // Nobody on duty either: the team, said as the team.
    const nobody = facts({ ...agentRoom, guestCommsOnDuty: null });
    expect(cardOf(nobody, jonas, NOW).card.needsYou?.body).toBe("Waits for guest communication to decide: move, refund or leave it.");
    // Left as it is for this time: it waits for Tom again; a new time asks again.
    const left = facts({ ...f, holdsAccepted: [{ ticketId: "tkt_fix", eta: at("10:00", 1), at: at("22:45") }] });
    expect(cardOf(left, lenaGc, NOW).next?.group).not.toBe("you");
    expect(cardOf({ ...left, tickets: [repair({ eta: at("11:00", 1), etaSetAt: at("22:48") })] }, lenaGc, NOW).next?.group).toBe("you");
    // A refund drafted since the hold is not a decision: it stays Lena's and says so; sent, it is decided.
    const refund = { id: "doc_r", caseId: "case_1", unitId: null, kind: "compensation", status: "draft", audience: "guest", title: "Refund for Mei", line: "…", createdBy: { type: "system" }, createdAt: at("22:40").toISOString(), updatedAt: at("22:40").toISOString(), sentAt: null, signedAt: null, decidedBy: null } as C.DocumentSummary;
    const drafted = cardOf(facts({ ...f, documents: [refund] }), lenaGc, NOW);
    expect(drafted.next?.group).toBe("you");
    expect(drafted.card.word).toBe("Refund drafted, not sent");
    expect(cardOf(facts({ ...f, documents: [{ ...refund, status: "sent" }] }), lenaGc, NOW).next?.group).not.toBe("you");
    // Asked of a lead (above the limit): Lena did her part; the hold's decision is no longer hers.
    const asked = { ...refund, status: "waiting_lead", waitingFor: [{ id: "jonas", name: "Jonas Becker" }] } as C.DocumentSummary;
    expect(cardOf(facts({ ...f, documents: [asked] }), lenaGc, NOW).card.needsYou?.reason).not.toBe("blocked");
    expect(fixCalloutsOf(facts({ ...f, documents: [asked] }), lenaGc, NOW, []).some((c) => c.kind === "hold_with_guest")).toBe(false);
    // A draft older than the hold says nothing about it.
    expect(cardOf(facts({ ...f, documents: [{ ...refund, createdAt: at("22:10").toISOString() }] }), lenaGc, NOW).card.word).toBe("On hold");
  });

  it("the decider is the person the api accepts: a colleague of another team who answered once does not decide", () => {
    const hold = repair({ eta: at("10:00", 1), etaSetAt: at("22:45") });
    // Jonas answered Mei once: he is the room's assignee, but not of guest communication. Nora (on duty) decides.
    const f = facts({ arrivals, tickets: [hold], conversation: { id: "conv_1", mode: "assisted", assigneeId: "jonas", assigneeName: "Jonas Becker", members: [{ id: "jonas", name: "Jonas Becker" }] }, guestCommsOnDuty: { id: "nora", name: "Nora Klein" } });
    expect(guestDeciderFor(f, NOW)).toEqual({ kind: "person", id: "nora", name: "Nora Klein" });
    expect(fixCalloutsOf(f, jonas, NOW, []).some((c) => c.kind === "hold_with_guest")).toBe(false);
    expect(fixCalloutsOf(f, { staffId: "nora", name: "Nora Klein", team: "guest_communication" }, NOW, []).some((c) => c.kind === "hold_with_guest")).toBe(true);
    expect(mayDecideForGuest({ assignee: { id: "jonas", name: "Jonas Becker" }, roomGuest: true, team: { people: [{ id: "lena", name: "Lena Meyer" }, { id: "nora", name: "Nora Klein" }], onDutyId: "nora" } }, "jonas")).toBe(false);
    expect(mayDecideForGuest({ assignee: { id: "jonas", name: "Jonas Becker" }, roomGuest: true, team: { people: [{ id: "lena", name: "Lena Meyer" }, { id: "nora", name: "Nora Klein" }], onDutyId: "nora" } }, "nora")).toBe(true);
    // After a move the next guests are not the room's guest: the colleague on duty, not Lena who holds Mei's room.
    const moved = facts({ ...movedOut, arrivals: [], placeGuest: { name: "Ben Next", checkOut: at("11:00", 4) }, tickets: [hold], guestCommsOnDuty: { id: "nora", name: "Nora Klein" } });
    expect(guestDeciderFor(moved, NOW)).toEqual({ kind: "person", id: "nora", name: "Nora Klein" });
    expect(cardOf(moved, jonas, NOW).card.needsYou?.body).toBe("Waits for Nora to decide: move, refund or leave it.");
  });

  it("a decision that lasts is the lead's after the shared 15 minutes; it never hides a guest waiting for an answer", () => {
    // The time was given at 22:30: Lena has not decided for 20 minutes.
    const f = facts({ arrivals, tickets: [repair({ eta: at("10:00", 1), etaSetAt: at("22:30") })] });
    const jon = cardOf(f, jonas, NOW);
    expect(jon.next).toMatchObject({ group: "you", overdue: true });
    expect(jon.card.line).toBe("Lena has not decided for 20 min.");
    expect(jon.card.needsYou?.body).toBe("Lena has not decided for 20 min. Waits for Lena to decide: move, refund or leave it.");
    expect(fixCalloutsOf(f, jonas, NOW, []).some((c) => c.kind === "hold_with_guest")).toBe(false);
    // Mei also waits for Lena's answer: that comes first for everyone else (only the plain hold of the job is replaced).
    const waiting = facts({ arrivals, unansweredSince: at("22:30"), tickets: [repair({ eta: at("10:00", 1), etaSetAt: at("22:45") })] });
    expect(cardOf(waiting, { staffId: "erik", name: "Erik Maintenance", team: "property_management" }, NOW).card.needsYou?.reason).toBe("guest_waiting");
  });

  it("who is staying is a matter of time: a guest who left early or cancelled is not in the apartment, whatever the dates say", () => {
    const blocked = ticket({ status: "blocked", blockedAt: at("22:30"), blockReason: "No part.", assignee: "Tom Weber", guestFacing: true });
    const inHouse = facts({ guest: { name: "Mei Rossi", checkIn: at("15:00", -1), checkOut: at("11:00", 1), guests: 2, status: "confirmed" }, tickets: [blocked] });
    expect(guestAffected(inHouse, null, NOW)).toBe(true);
    expect(JSON.stringify(cardOf(inHouse, jonas, NOW).card)).toContain("Mei Rossi and 1 other are staying there tonight.");
    for (const status of ["completed", "cancelled"] as const) {
      const gone = facts({ ...inHouse, guest: { ...inHouse.guest!, status } });
      expect(guestAffected(gone, null, NOW), status).toBe(false);
      expect(JSON.stringify(cardOf(gone, jonas, NOW).card), status).not.toContain("staying there");
    }
  });

  it("the repair expected after the check before the next guests is the lead's to know", () => {
    // Next guests tomorrow 16:00; the check is due 14:00 (it cannot go past arrival minus 2 h); the repair is expected 15:00.
    const fix = ticket({ id: "tkt_fix", key: "SF-1", title: "No hot water", status: "in_progress", assignee: "Tom Weber", eta: at("15:00", 1), etaSetAt: at("22:40"), guestFacing: true, playbookStep: "fix_boiler", team: "property_management" });
    const check = ticket({ id: "tkt_check", key: "SF-2", title: "Check hot water before next arrival", status: "todo", dueAt: at("14:00", 1), playbookStep: "precheck_next_arrival", team: "property_management", teamName: "Local team Berlin" });
    const f = facts({ arrivals, tickets: [fix, check] });
    expect(repairAfterCheck(f, NOW)).toMatchObject({ check: { id: "tkt_check" }, repair: { id: "tkt_fix" } });
    const jon = cardOf(f, jonas, NOW);
    expect(jon.card.needsYou).toMatchObject({ reason: "check_before_repair", body: "“No hot water” is expected tomorrow at 15:00, after the check before the next guests (tomorrow 14:00). They arrive tomorrow at 16:00." });
    // Not guest communication's, not the technician's.
    expect(needFor(f, lenaGc, NOW)?.next.group).toBe("none");
    expect(needFor(f, tom, NOW)?.next.group).not.toBe("you");
    // A repair expected before the check: nothing to say.
    expect(repairAfterCheck(facts({ arrivals, tickets: [{ ...fix, eta: at("12:00", 1) }, check] }), NOW)).toBeNull();
  });

  it("after a move, the row says the owner by name and the hold as written", () => {
    const declined = repair({ status: "blocked", eta: null, etaSetAt: null, blockReason: null, ownerApproval: approval({ status: "declined", decidedAt: at("22:45").toISOString(), note: "Get a second quote." }), ownerName: "Helga Weber", ownerLimitEur: 300 });
    const f = facts({ ...movedOut, arrivals, tickets: [declined] });
    const { card } = cardOf(f, jonas, NOW);
    expect(card.needsYou).toMatchObject({ headline: "BER-MIT-101: no hot water, next guests tomorrow 16:00", body: "Helga Weber declined €980: “Get a second quote.”" });
    expect(card.word).toBe("Declined");
    const timed = facts({ ...movedOut, arrivals: [{ checkIn: at("16:00", 4), guests: 2 }], tickets: [repair({ eta: at("10:00", 1) })] });
    expect(cardOf(timed, jonas, NOW).card.line).toBe("BER-MIT-101: no hot water, next guests Monday 16:00. On hold until tomorrow 10:00: “New heat exchanger arrives Saturday.”");
  });

  it("guest communication sees the guest's callout before the owner's answer; everyone else the owner's answer first", () => {
    const declined = repair({ eta: null, etaSetAt: null, ownerApproval: approval({ status: "declined", decidedAt: at("22:45").toISOString(), note: "Too much." }), ownerName: "Helga Weber", ownerLimitEur: 300 });
    const move = suggestion({ id: "sug_move", change: { kind: "relocate", unitCode: "BER-KRZ-204" } });
    const f = facts({ tickets: [declined], suggestions: [move] });
    expect(needFor(f, lenaGc, NOW)?.need.reason).toBe("decision");
    expect(calloutKey(fixCalloutsOf(f, lenaGc, NOW, [])[0]!)).toBe("sug_move");
    expect(needFor(f, jonas, NOW)?.need.reason).toBe("blocked");
    expect(calloutKey(fixCalloutsOf(f, jonas, NOW, [])[0]!)).toBe("owner_approval:tkt_fix");
    const refund = suggestion({ id: "sug_refund", createdAt: at("22:41").toISOString(), change: { kind: "create", title: "Offer Mei a refund", description: "", team: "guest_communication", priority: "p3", scope: "reservation" } });
    const titles = fixCalloutsOf(facts({ tickets: [declined], suggestions: [move, refund] }), lenaGc, NOW, []).flatMap((c) => (c.kind === "suggestion" ? [c.title] : []));
    expect(titles).toEqual(["Mei has no hot water tonight", "Fixie suggests a new job: Offer Mei a refund"]);
  });

  it("the check's due time moves only when it must (the dispatcher's rule, pure)", () => {
    const arrival = at("16:00", 2);
    const due = (ruleDue: Date | null, repairEta: Date | null, personDue: Date | null = null) => checkDue({ ruleDue, repairEta, arrival, bufferMinutes: 120, personDue })?.toISOString() ?? null;
    // Due in 24 h, the repair tonight 20:00: the check is due after it already, it does not slide.
    expect(due(at("22:50", 1), at("20:00"))).toBe(at("22:50", 1).toISOString());
    // The repair after the check's due time: half an hour after the repair.
    expect(due(at("22:50", 1), at("23:00", 1))).toBe(at("23:30", 1).toISOString());
    // Never past the arrival minus the buffer.
    expect(due(at("22:50", 1), at("15:00", 2))).toBe(at("14:00", 2).toISOString());
    // No repair time (cleared): what the rule alone gives.
    expect(due(at("22:50", 1), null)).toBe(at("22:50", 1).toISOString());
    // A time a person set is never moved later, unless it falls before the repair.
    expect(due(at("22:50", 1), at("09:00", 1), at("10:00", 1))).toBe(at("10:00", 1).toISOString());
    expect(due(at("22:50", 1), at("12:00", 1), at("10:00", 1))).toBe(at("12:30", 1).toISOString());
  });

});
