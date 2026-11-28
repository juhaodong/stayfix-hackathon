import { ApartmentAccessView, ApartmentCalendar, ApartmentCodeReveal, ApartmentDetailsView, ApartmentRow, ApartmentTeamsView, ApartmentView, ApiErrorBody, audienceOf, CaseApartment, CaseDocuments, CaseMessage, CaseStay, CaseView, CaseWork, JobCard, listOf, PlaybookProgress, TeamNote, type CaseCard } from "@stayfix/contracts";
import { describe, expect, it } from "vitest";

/**
 * The unified read models' contracts parse the design's own examples (the group panel, the
 * Board, Apartments).
 */
const at = "2026-11-27T18:31:00.000Z";
const card: CaseCard = {
  caseId: "case_124",
  caseKey: "C-124",
  origin: "guest",
  title: "Wi-Fi not working",
  place: "VIE-NEU-101",
  guestName: "Anna Nguyen",
  managerId: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f",
  stage: "assigned",
  line: "Lena answers Anna.",
  needsYou: null,
  answering: "person",
  closedAt: null,
  solvedByFixie: false,
  updatedAt: at,
};
const facts = { late: true, guestWaitingSince: at, onHold: null, waitsForOwner: null, untaken: false };

describe("the case read model's contracts", () => {
  it("CaseView: the group panel's header, members, needs bar, composer and team panel", () => {
    const view = CaseView.parse({
      caseId: "case_124",
      key: "C-124",
      name: "VIE-NEU-101 · C-124",
      title: "Wi-Fi not working",
      origin: "guest",
      place: { unitCode: "VIE-NEU-101", label: "VIE-NEU-101", address: "Neubaugasse 44, 1070 Wien", city: "Vienna", buildingId: "b_vie_neu", lat: 48.2003, lng: 16.3497 },
      managerId: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f",
      conversationId: "conv_1",
      mode: "assisted",
      caseStatus: "in_progress",
      guest: { name: "Anna Nguyen", firstName: "Anna", reservationCode: "BK-48213", checkIn: at, checkOut: at, nowIn: null },
      status: { word: "Waiting for you", tone: "attention" },
      closed: false,
      card,
      members: [
        { id: "guest", name: "Anna Nguyen", role: "guest", side: "guest" },
        { id: "fixie", name: "Fixie", role: "AI assistant", side: "fixie" },
        { id: "lena", name: "Lena Meyer", role: "guest support", side: "team", answering: true },
      ],
      answering: { id: "lena", name: "Lena Meyer" },
      needsYou: { reason: "guest_waiting", since: at, headline: "Anna Nguyen asked for a person", body: "Anna wrote at 19:12: “Still not working, and my call starts at 9.”", action: { kind: "open_work", label: "Open Work" } },
      events: [{ at, kind: "work", text: "Fixie added Lena Meyer" }],
      composer: { defaultAudience: "everyone", sendLabel: "Send to Anna" },
      teamPanel: { papersForYou: 1 },
      addable: [{ person: { id: "jonas", name: "Jonas Becker" }, role: "Ops lead, Arbio" }],
      basedOn: 412,
      room: [{ id: "lena", name: "Lena Meyer" }],
      subtitle: "Wi-Fi not working · Anna Nguyen · here until Monday",
      unitId: "u_vie_101",
      unitCode: "VIE-NEU-101",
      jobTitles: [],
    });
    expect(view.composer.defaultAudience).toBe("everyone");
    // The composer has two audiences only: a team note is never written in the chat.
    expect(() => CaseView.shape.composer.parse({ defaultAudience: "team", sendLabel: "Add team note" })).toThrow();
  });

  it("CaseWork with the playbook's progress; Stay and Apartment tabs", () => {
    const playbook = PlaybookProgress.parse({
      playbookId: "wifi_down",
      revision: 3,
      title: "Wi-Fi not working",
      group: "repair",
      matchedOn: ["Wi-Fi", "router"],
      severity: { default: "medium", current: "critical", raisedBy: "late" },
      recorded: true,
      startedAt: at,
      stages: [
        { kind: "intake", key: "devices", state: "done", at, title: "Questions", detail: "All devices · router lights blinking red · a call at 9 tomorrow" },
        { kind: "self_serve", key: "restart_router", state: "done", at, title: "Self-help", detail: "Router restart (1 round in the playbook; Anna tried twice) · did not help" },
        { kind: "handover", key: "handover", state: "done", at, title: "Handed to a person", detail: "Self-help failed · Anna asked for a person · she said “call”" },
        { kind: "ticket", key: "wifi_comms", state: "now", at, title: "Tickets", detail: "SF-813, late" },
        { kind: "confirm", key: "confirm", state: "todo", at: null, title: "Is it fixed?", detail: "Fixie asks Anna when the job is done." },
      ],
      jobs: [
        { templateId: "wifi_comms", title: "Wi-Fi down at VIE-NEU-101", team: "guest_communication", opened: true, ticketKey: "SF-813", whyNot: null, suggested: false },
        { templateId: "router_check", title: "Check router at VIE-NEU-101", team: "property_management", opened: false, ticketKey: null, whyNot: "only when it happens again within 30 days", suggested: true },
      ],
      tips: ["Check the provider's outage page before sending anyone."],
    });
    expect(CaseWork.parse({ callouts: [], lead: null, lines: [], steps: [], playbook, next: [], main: null, teamNotes: [TeamNote.parse({ id: "msg_9", at, author: { id: "jonas", name: "Jonas Becker", side: "team" }, text: "@Tom can you look at the router tomorrow at 8?" })], history: [{ at, text: "Anna reported it in the chat" }] }).playbook?.jobs).toHaveLength(2);
    expect(
      CaseStay.parse({
        booking: { code: "BK-48213", channel: "bookingcom" },
        checkIn: at,
        checkOut: at,
        arrivedAt: at,
        nights: 4,
        nightNow: 1,
        guests: 1,
        language: "en",
        contact: { email: "anna.n@example.com", phone: null },
        payment: { totalEur: 480, paidEur: 480, openEur: 0, paidAt: at, paidBy: "Booking.com", includes: "4 nights, cleaning included" },
        extras: [{ title: "Late check-out to 13:00", amountEur: 25, status: "agreed", askedAt: at, charge: "on_check_out", chargedAt: null }],
        refunds: [{ documentId: "doc_1", title: "Wi-Fi, one night's share", amountEur: 18, status: { word: "Needs your OK", tone: "attention" }, line: "Written by Fixie at 19:46" }],
        otherCases: [{ caseId: "case_127", key: "C-127", title: "No towels", status: { word: "Closed", tone: "done" }, line: "Fixed by Fixie · Thursday 17:02" }],
      }).payment.openEur,
    ).toBe(0);
    expect(
      CaseApartment.parse({
        code: "VIE-NEU-101",
        name: "Neubaugasse studio",
        address: "Neubaugasse 44, 1070 Wien",
        access: "Key box at the door, code sent on check-in day",
        internet: { provider: "Magenta fibre", router: "next to the TV" },
        sleeps: 2,
        tonight: { guest: "Anna Nguyen", until: at, isThisCase: true },
        nextGuest: { checkIn: at },
        owner: { name: "Markus Wagner", approvalLimitEur: 300, asksWaiting: 0 },
        otherWork: [{ ticketKey: "SF-820", title: "Dripping kitchen tap", team: "Maintenance Vienna", person: "Tom Weber", status: "acknowledged", when: "tomorrow 10:00" }],
        managedBy: { id: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", name: "Arbio", kind: "first_party", city: "Vienna", escalation: { id: "jonas", name: "Jonas Becker", role: "Guest communication lead" } },
        teams: [{ teamId: "t_gc", name: "Guest communication", kind: "guest_communication", lead: { id: "jonas", name: "Jonas Becker" }, onDuty: { id: "lena", name: "Lena Meyer" }, open: 2, late: 0, inGroup: true }],
      }).teams[0]!.inGroup,
    ).toBe(true);
  });

  it("JobCard (BoardJob plus the shared facts) and ApartmentRow (7 nights, no more, no less)", () => {
    const job = JobCard.parse({
      id: "tkt_1",
      key: "SF-813",
      title: "Wi-Fi down at VIE-NEU-101",
      status: "in_progress",
      priority: "p2",
      dueAt: at,
      late: true,
      team: { id: "t_gc", name: "Guest communication", kind: "guest_communication" },
      assignee: "Lena Meyer",
      mine: false,
      takeable: false,
      place: { label: "VIE-NEU-101", buildingId: "b_vie_neu", buildingName: "Neubaugasse 44", city: "Vienna" },
      case: { id: "case_124", key: "C-124", conversationId: "conv_1", title: "Wi-Fi not working" },
      guestWaitingSince: at,
      holdReason: null,
      doneAt: null,
      manager: { id: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", name: "Arbio" },
      person: { id: "lena", name: "Lena Meyer" },
      facts,
    });
    expect(job.facts?.late).toBe(true);
    const night = (date: string, state: "booked" | "free" | "out") => ({ date, state });
    const row = {
      id: "u_ber_krz_101",
      code: "BER-KRZ-101",
      bedrooms: 2,
      sleeps: 4,
      address: { street: "Oranienstraße 31", postcode: "10999", district: "Kreuzberg", floor: 1 },
      city: "Berlin",
      building: { id: "b_ber_kreuz", name: "Oranienstraße 31", lat: 52.4998, lng: 13.4215 },
      owner: { id: "o_kaiser", name: "Kaiser Immobilien GmbH", approvalLimitEur: 800 },
      managedBy: { id: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", name: "Arbio", kind: "first_party", onDuty: [{ id: "sven", name: "Sven Hoffmann" }] },
      nights: ["27", "28", "29", "30"].map((d) => night(`2026-11-${d}`, "booked")).concat([night("2026-12-01", "booked"), night("2026-12-02", "free"), night("2026-12-03", "out")]),
      maintenance: { count: 2, titles: ["Boiler service", "Pre-arrival check"] },
      openCase: { caseId: "case_148", key: "C-148", title: "Shower water only lukewarm", wholeBuilding: false, waitingFor: "Tom", status: { word: "In progress", tone: "open" } },
      staying: { guest: "James H.", until: at },
    };
    expect(listOf(ApartmentRow).parse({ items: [row] }).items[0]!.nights).toHaveLength(7);
    expect(() => ApartmentRow.parse({ ...row, nights: row.nights.slice(0, 6) })).toThrow();
  });

  it("one error body: a code, the sentence people read, and reread when the same request would be refused again", () => {
    const body = ApiErrorBody.parse({ error: { code: "conflict", message: "This stay's refunds changed meanwhile: €100 sent, €0 waiting for a lead. Read it again.", reread: true } });
    expect(body.error.reread).toBe(true);
    expect(() => ApiErrorBody.parse({ message: "flat Nest body" })).toThrow();
  });

  it("by type: the chat's messages have two audiences, a team note is the Work drawer's; every one-case view is marked the team's", () => {
    const message = { id: "msg_1", at, audience: "everyone", author: { side: "guest", id: "guest", name: "Anna Nguyen" }, text: "Still not working.", update: false, textEn: null, attachments: [], sources: [] };
    expect(CaseMessage.parse(message).audience).toBe("everyone");
    expect(CaseMessage.parse({ ...message, audience: "private" }).audience).toBe("private");
    expect(() => CaseMessage.parse({ ...message, audience: "team" })).toThrow();
    for (const schema of [CaseView, CaseWork, CaseDocuments, CaseStay, CaseApartment, CaseMessage, TeamNote, PlaybookProgress]) expect(audienceOf(schema)).toBe("team");
    expect(audienceOf(JobCard)).toBeUndefined();
    // The apartment page: guests' full names, the owner's contract and contact, who is on duty, revealed codes.
    for (const schema of [ApartmentView, ApartmentCalendar, ApartmentTeamsView, ApartmentDetailsView, ApartmentAccessView, ApartmentCodeReveal]) expect(audienceOf(schema)).toBe("team");
  });
});
