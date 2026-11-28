import type { CaseApartment, CaseCard, CaseDocuments, CaseMessage, CaseStay, CaseView, CaseWork, Document, DocumentSummary, FixCallout, TeamNote } from "@stayfix/contracts";

import type { FixtureRoute } from "@/lib/fixture-api";

/**
 * The group design's case: VIE-NEU-101 · C-124, Anna Nguyen's
 * Wi-Fi on Thursday 27 November 2025 (the design's weekdays), as Lena Meyer (guest communication) reads it. The design shows the
 * case at two moments, and so do the fixtures:
 * - `design-G1` and `design-G2` (the panel) at 19:45, before Fixie wrote the refund: no paper for anyone yet;
 * - the `design-G3-*` cards a little later: the refund waits for an OK.
 * Every sentence is the design's own. Not a screen: each `G*.ts` beside it picks its moment.
 */
const at = (hhmm: string, day = "2025-11-27") => new Date(`${day}T${hhmm}:00+01:00`).toISOString();
export const CLOCK = at("19:55");

const CASE_ID = "case_wifi";
const CONV = "conv_wifi";
const anna = { side: "guest" as const, id: "guest", name: "Anna Nguyen" };
const fixie = { side: "fixie" as const, id: "fixie", name: "Fixie" };
const lena = { side: "team" as const, id: "lena", name: "Lena Meyer" };

const card: CaseCard = {
  caseId: CASE_ID,
  caseKey: "C-124",
  origin: "guest",
  title: "Wi-Fi not working",
  place: "VIE-NEU-101",
  guestName: "Anna Nguyen",
  managerId: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f",
  stage: "in_progress",
  line: "",
  needsYou: { reason: "guest_waiting", since: at("19:12"), headline: "Anna Nguyen asked for a person", body: "Anna wrote at 19:12: “Still not working, and my call starts at 9.”" },
  answering: "ai",
  closedAt: null,
  solvedByFixie: false,
  updatedAt: at("19:12"),
  conversationId: CONV,
};

const suggestion: Extract<FixCallout, { kind: "suggestion" }> = {
  kind: "suggestion",
  title: "Fixie suggests a new job: Check router at VIE-NEU-101",
  body: "The guest restarted the router twice with no luck and has a work call at 9 tomorrow, but no one is booked to check the router on site, only guest communication.",
  suggestion: {
    id: "sug_router",
    caseId: CASE_ID,
    ticketId: null,
    change: { kind: "create", title: "Check router at VIE-NEU-101", description: "", team: "property_management", priority: "p2", scope: "unit" },
    reason: "Suggested by Fixie · Maintenance Vienna · nobody yet",
    status: "pending",
    createdBy: { type: "agent", agentId: "dispatcher" },
    createdAt: at("19:40"),
    resolvedBy: null,
    resolvedAt: null,
    resultTicketId: null,
  },
};

export const VIEW: CaseView = {
  caseId: CASE_ID,
  key: "C-124",
  name: "VIE-NEU-101 · C-124",
  title: "Wi-Fi not working",
  origin: "guest",
  place: { unitCode: "VIE-NEU-101", label: "VIE-NEU-101", address: "Neubaugasse 7, 1070 Vienna", city: "Vienna", buildingId: "b_vie_neu" },
  managerId: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f",
  conversationId: CONV,
  mode: "agent",
  caseStatus: "in_progress",
  guest: { name: "Anna Nguyen", firstName: "Anna", reservationCode: "BK-48213", checkIn: at("15:00"), checkOut: at("11:00", "2025-12-01"), nowIn: null },
  status: { word: "Waiting for you", tone: "attention" },
  closed: false,
  card,
  members: [
    { id: "guest", name: "Anna Nguyen", role: "guest", side: "guest" },
    { id: "fixie", name: "Fixie", role: "AI assistant", side: "fixie", answering: true },
    { id: "lena", name: "Lena Meyer", role: "guest support", side: "team" },
  ],
  room: [{ id: "lena", name: "Lena Meyer" }],
  subtitle: "Wi-Fi not working · Anna Nguyen · here until Monday",
  unitId: "u_vie_101",
  unitCode: "VIE-NEU-101",
  jobTitles: ["Wi-Fi down at VIE-NEU-101"],
  answering: null,
  needsYou: {
    reason: "guest_waiting",
    since: at("19:12"),
    headline: "Anna Nguyen asked for a person",
    body: "Anna wrote at 19:12: “Still not working, and my call starts at 9.”",
    action: { kind: "open_work", label: "Open Work" },
  },
  // As the api writes them: the open decision stands in the timeline where it arose (its callout's key).
  events: [{ at: at("19:40"), kind: "decision", text: "Fixie suggests a new job: Check router at VIE-NEU-101", calloutKey: "sug_router" }],
  askedToAnswer: [{ id: "lena", name: "Lena Meyer", at: at("19:12") }],
  guestWaiting: true,
  composer: { defaultAudience: "everyone", sendLabel: "Send to Anna", mentions: [{ id: "tom", name: "Tom Weber" }] },
  teamPanel: { papersForYou: 0 },
  addable: [
    { person: { id: "jonas", name: "Jonas Becker" }, role: "Ops lead, Arbio" },
    { person: { id: "tom", name: "Tom Weber" }, role: "Technician, Maintenance Vienna" },
  ],
  basedOn: 41,
};

const said = (id: string, hhmm: string, author: CaseMessage["author"], text: string, audience: CaseMessage["audience"] = "everyone"): CaseMessage => ({
  id,
  at: at(hhmm),
  audience,
  author,
  text,
  update: false,
  textEn: null,
  attachments: [],
  sources: [],
});

export const MESSAGES: CaseMessage[] = [
  said("m1", "18:31", anna, "Hi, the Wi-Fi in the apartment is not working."),
  said("m2", "18:32", fixie, "Sorry about that. Could you unplug the white router next to the TV for 30 seconds and plug it back in?"),
  said("m3", "19:12", anna, "Still not working, and my call starts at 9."),
];
/** Lena asked Fixie privately, and Fixie answered her alone. */
export const PRIVATE: CaseMessage[] = [
  said("p1", "19:44", lena, "Does the provider replace the router for free?", "private"),
  said("p2", "19:44", fixie, "Yes. The router was swapped in March and is under the provider’s warranty; ticket SF-813 has the contract.", "private"),
];

/** Lena's reply as Fixie drafted it for her (in the box). */
export const DRAFT = "Hi Anna, I'm Lena, a real person, and I've taken over your chat. Thanks for restarting the router twice. I know you have a call at 9 tomorrow, so I'm looking into getting the Wi-Fi back, and into a backup option for your call. I'll write to you here again shortly.";

const note = (id: string, hhmm: string, who: "fixie" | "jonas", text: string): TeamNote => ({
  id,
  at: at(hhmm),
  author: who === "fixie" ? { id: "fixie", name: "Fixie", side: "fixie" } : { id: "jonas", name: "Jonas Becker", side: "team" },
  text,
});

const unassigned = (later: boolean): Extract<FixCallout, { kind: "unassigned" }> => ({
  kind: "unassigned",
  ticketId: "tkt_813",
  ticketKey: "SF-813",
  title: "Who takes “Wi-Fi down at VIE-NEU-101”?",
  body: later
    ? "Router restart didn't help. Check the provider status page and send the guest a hotspot option. It was due at 19:42. Ticket SF-813."
    : "Router restart didn't help. Check the provider status page and send the guest a hotspot option. Ticket SF-813.",
  candidates: later
    ? [
        { name: "Lena Meyer", note: "1 guest waiting" },
        { name: "Jonas Becker", note: "Guest communication · 2 open" },
      ]
    : [{ name: "Lena Meyer", note: "1 guest waiting" }],
});

const steps: CaseWork["steps"] = [
  { stage: "reported", state: "stuck", label: "Reported", at: at("18:31"), note: "1 hour over", detail: "It was due at 19:42.", ticketId: "tkt_813", ticketKey: "SF-813", actions: [] },
  { stage: "assigned", state: "todo", label: "Assigned", at: null, note: null, detail: null, ticketId: "tkt_813", ticketKey: "SF-813", actions: [] },
  { stage: "in_progress", state: "todo", label: "In progress", at: null, note: null, detail: null, ticketId: "tkt_813", ticketKey: "SF-813", actions: [] },
  { stage: "fixed", state: "todo", label: "Fixed", at: null, note: null, detail: null, ticketId: "tkt_813", ticketKey: "SF-813", actions: [] },
  { stage: "confirmed", state: "todo", label: "Confirmed by Anna", at: null, note: null, detail: null, ticketId: "tkt_813", ticketKey: "SF-813", actions: [] },
];

const work = (later: boolean): CaseWork => ({
  callouts: [unassigned(later), suggestion],
  // As the api's `fixTopOf` writes them: the lead is the first callout's key, every callout a line.
  lead: "unassigned:tkt_813",
  lines: [
    { kind: "callout", key: "unassigned:tkt_813", label: "Who takes “Wi-Fi down at VIE-NEU-101”?" },
    { kind: "suggestions", keys: ["sug_router"] },
  ],
  steps,
  playbook: {
    playbookId: "wifi_down",
    revision: 3,
    title: "Wi-Fi not working",
    group: "Amenities",
    matchedOn: ["Wi-Fi", "router"],
    severity: { default: "medium", current: "critical", raisedBy: "late" },
    recorded: true,
    startedAt: at("18:31"),
    stages: [
      { kind: "intake", key: "devices", state: "done", at: at("18:33"), title: "Questions", detail: "All devices · router lights blinking red · a call at 9 tomorrow" },
      { kind: "self_serve", key: "restart_router", state: "done", at: at("19:05"), title: "Self-help", detail: "Router restart (1 round in the playbook; Anna tried twice) · did not help" },
      { kind: "handover", key: "handover", state: "done", at: at("19:12"), title: "Handed to a person", detail: "Self-help failed · Anna asked for a person · she said “call”" },
      { kind: "ticket", key: "tickets", state: "now", at: at("18:40"), title: "Tickets", detail: "" },
      { kind: "confirm", key: "confirm", state: "todo", at: null, title: "Is it fixed?", detail: "When the job is done, Fixie asks Anna: “Is the Wi-Fi working again?”" },
    ],
    jobs: [
      { templateId: "wifi_comms", title: "Wi-Fi down at VIE-NEU-101", team: "guest_communication", opened: true, ticketKey: "SF-813", whyNot: null, suggested: false, line: "Guest communication · within 30 min · SF-813, late" },
      { templateId: "check_router", title: "Check router at VIE-NEU-101", team: "property_management", opened: false, ticketKey: null, whyNot: "only when it happens again within 30 days (first time)", suggested: true, line: "Maintenance · not opened: only when it happens again within 30 days (first time). Fixie suggests it in Next jobs." },
    ],
    tips: ["Business guest with a call → offer a mobile hotspot code or a nearby café with good Wi-Fi right away.", "Check the provider’s outage page before sending anyone."],
  },
  next: [{ ticketId: "tkt_820", ticketKey: "SF-820", title: "Pre-arrival check", line: "Before the next guest, Tuesday · Cleaning Vienna", status: { word: "To do", tone: "open" } }],
  main: { ticketId: "tkt_813", ticketKey: "SF-813", title: "Wi-Fi down at VIE-NEU-101", guestFacing: true },
  guestInHouse: true,
  guestWaitsFor: { ticketId: "tkt_813", title: "Wi-Fi down at VIE-NEU-101" },
  teamNotes: later
    ? [
        note("n0", "18:40", "fixie", "Summary: router restarted twice, still down. Work call at 9 tomorrow. Guest writes in English."),
        note("n1", "19:12", "fixie", "Fixie added Lena Meyer: Anna asked for a person."),
        note("n2", "19:42", "fixie", "“Wi-Fi down at VIE-NEU-101” is late and was raised to Urgent."),
        note("n3", "19:45", "jonas", "@Tom can you look at the router tomorrow at 8?"),
      ]
    : [
        note("n1", "19:12", "fixie", "Fixie added Lena Meyer: Anna asked for a person."),
        note("n2", "19:42", "fixie", "“Wi-Fi down at VIE-NEU-101” is late and was raised to Urgent."),
        note("n3", "19:45", "jonas", "@Tom can you look at the router tomorrow at 8?"),
      ],
  history: [
    { at: at("18:31"), text: "Anna reported it in the chat" },
    { at: at("18:40"), text: "Ticket SF-813 opened for Guest Communication" },
    { at: at("19:12"), text: "Anna asked for a person · Lena added" },
    { at: at("19:42"), text: "Late · raised to Urgent" },
  ],
});

const doc = (id: string, kind: DocumentSummary["kind"], status: DocumentSummary["status"], title: string, line: string, hhmm: string, audience: DocumentSummary["audience"] = "team"): DocumentSummary => ({
  id,
  caseId: CASE_ID,
  unitId: "u_vie_101",
  kind,
  status,
  audience,
  title,
  line,
  createdBy: { type: "agent", agentId: "fixie" },
  createdAt: at(hhmm),
  updatedAt: at(hhmm),
  sentAt: null,
  signedAt: null,
  decidedBy: null,
  remindedAt: null,
});
const REFUND = doc("doc_refund", "compensation", "needs_ok", "Refund for the missing Wi-Fi", "Fixie wrote it at 19:46: one night’s Wi-Fi share, €18, for Anna Nguyen. Nothing goes to Anna until someone sends it.", "19:46", "guest");
export const DOCUMENTS: CaseDocuments = {
  documents: [
    REFUND,
    doc("doc_order", "repair_order", "sent", "Repair order", "Written by Fixie · 19:40", "19:40"),
    doc("doc_file", "case_file", "planned", "Case file", "Kept up to date by Fixie · 19:46", "19:46", "record"),
    doc("doc_incident", "incident_report", "draft", "Incident report", "Draft · nobody has sent it", "19:46", "owner"),
  ],
};
export const REFUND_PAPER: Document = {
  ...REFUND,
  amountCents: 1800,
  body: {
    issuer: "StayFix · Neubaugasse 7, 1070 Vienna",
    number: "C-124 · RF-1",
    title: "Refund",
    dateLine: "27 November",
    to: { name: "Anna Nguyen", line: "Guest" },
    about: { name: "VIE-NEU-101", line: "Neubaugasse 7, 1070 Vienna" },
    sections: [
      {
        kind: "facts",
        heading: null,
        rows: [
          { label: "Guest", value: "Anna Nguyen" },
          { label: "Apartment", value: "VIE-NEU-101" },
          { label: "Stay", value: "Until Monday" },
          { label: "Reason", value: "No Wi-Fi from 18:31 on 27 November" },
          { label: "Amount", value: "€18.00" },
        ],
      },
      { kind: "text", heading: null, paragraphs: ["We are sorry the Wi-Fi did not work during your stay. We refund the share of one night for it to the card you booked with."] },
    ],
    footer: "Written by Fixie from case C-124.",
  },
};

export const STAY: CaseStay = {
  booking: { code: "BK-48213", channel: "bookingcom" },
  checkIn: at("15:00"),
  checkOut: at("11:00", "2025-12-01"),
  arrivedAt: at("16:10"),
  nights: 4,
  nightNow: 1,
  guests: 1,
  language: "en",
  contact: { email: "anna.n@example.com", phone: "+43 660 000 0000" },
  payment: { totalEur: 480, paidEur: 480, openEur: 0, paidAt: at("12:00", "2025-11-20"), paidBy: "Booking.com", includes: "4 nights, cleaning included" },
  extras: [{ title: "Late check-out to 13:00", amountEur: 25, status: "Agreed", askedAt: at("10:00", "2025-11-26"), charge: "on_check_out", chargedAt: null }],
  refunds: [{ documentId: "doc_refund", title: "Wi-Fi, one night’s share", amountEur: 18, status: { word: "Needs your OK", tone: "attention" }, line: "€18.00 · written by Fixie at 19:46 · nothing sent yet" }],
  otherCases: [{ caseId: "case_towels", key: "VIE-NEU-101 · C-127", title: "No towels", status: { word: "Closed", tone: "done" }, line: "Fixed by Fixie · Thursday 17:02" }],
};

export const APARTMENT: CaseApartment = {
  code: "VIE-NEU-101",
  name: "Neubaugasse studio",
  address: "Neubaugasse 7, 1070 Vienna",
  access: "Key box at the door, code sent on check-in day",
  internet: { provider: "Magenta fibre", router: "router next to the TV" },
  sleeps: 2,
  tonight: { guest: "Anna Nguyen", until: at("11:00", "2025-12-01"), isThisCase: true },
  nextGuest: { checkIn: at("15:00", "2025-12-02") },
  owner: { name: "Markus Wagner", approvalLimitEur: 300, asksWaiting: 0 },
  otherWork: [
    { ticketKey: "SF-801", title: "Dripping kitchen tap", team: "Maintenance Vienna", person: "Tom Weber", status: "acknowledged", when: "tomorrow 10:00" },
    { ticketKey: "SF-820", title: "Pre-arrival check", team: "Cleaning Vienna", person: null, status: "todo", when: "before Tuesday" },
  ],
  managedBy: { id: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", name: "Arbio", kind: "first_party", city: "Vienna", escalation: { id: "jonas", name: "Jonas Becker", role: "ops lead" } },
  teams: [
    { teamId: "t_comms", name: "Guest communication", kind: "guest_communication", lead: { id: "jonas", name: "Jonas Becker" }, onDuty: { id: "lena", name: "Lena Meyer" }, open: 4, late: 0, inGroup: true },
    { teamId: "t_maint_vie", name: "Maintenance Vienna", kind: "property_management", lead: { id: "ali", name: "Ali Demir" }, onDuty: { id: "tom", name: "Tom Weber" }, open: 3, late: 1, inGroup: false },
    { teamId: "t_clean_vie", name: "Cleaning Vienna", kind: "cleaning", lead: null, onDuty: { id: "sofia", name: "Sofia Leitner" }, open: 2, late: 0, inGroup: false },
  ],
};

/** The room's messages in the conversation's shape (`Message`), for the live panel's chat. */
function roomMessages(withPrivate: boolean, later: boolean) {
  const said = (withPrivate ? [...MESSAGES, ...PRIVATE] : MESSAGES).map((m) => ({
    id: m.id,
    conversationId: CONV,
    role: m.author.side === "guest" ? "guest" : m.author.side === "fixie" ? "agent" : "staff",
    text: m.text,
    audience: m.audience,
    internal: m.audience !== "everyone",
    ...(m.audience === "private" ? { privateTo: "lena" } : {}),
    author: m.author.side === "team" ? { id: m.author.id, name: m.author.name } : m.author.side === "fixie" ? { id: "fixie", name: "Fixie" } : null,
    attachments: [],
    createdAt: m.at,
  }));
  // The team's notes are team lines of the same conversation (never in the timeline; Work reads them).
  const notes = work(later).teamNotes.map((n) => ({
    id: n.id,
    conversationId: CONV,
    role: n.author.side === "fixie" ? "agent" : "staff",
    text: n.text,
    audience: "team",
    internal: true,
    author: { id: n.author.id, name: n.author.name },
    attachments: [],
    createdAt: n.at,
  }));
  return [...said, ...notes].sort((x, y) => x.createdAt.localeCompare(y.createdAt));
}

/**
 * The case routes as the design shows them. `later`: the team panel cards' moment (the refund waits
 * for an OK); else the panel's.
 */
export function caseRoutes({ later, withPrivate = false }: { later: boolean; withPrivate?: boolean }): FixtureRoute[] {
  const view: CaseView = later ? { ...VIEW, teamPanel: { papersForYou: 1 } } : VIEW;
  return [
    { path: /^\/cases\/case_wifi$/, handle: () => structuredClone(view) },
    { path: /^\/cases\/case_wifi\/messages$/, handle: () => structuredClone(withPrivate ? [...MESSAGES, ...PRIVATE] : MESSAGES) },
    { path: /^\/cases\/case_wifi\/work$/, handle: () => structuredClone(work(later)) },
    { path: /^\/cases\/case_wifi\/documents$/, handle: () => structuredClone(later ? DOCUMENTS : { documents: DOCUMENTS.documents.slice(1) }) },
    { path: /^\/documents\/doc_refund$/, handle: () => structuredClone(REFUND_PAPER) },
    { path: /^\/cases\/case_wifi\/stay$/, handle: () => structuredClone(STAY) },
    { path: /^\/cases\/case_wifi\/apartment$/, handle: () => structuredClone(APARTMENT) },
    { path: /^\/cases\/case_wifi\/copilot$/, handle: () => ({ suggestedReply: DRAFT }) },
    // The live panel's room: the conversation and its messages, as `GET /conversations/:id*` answer.
    { path: /^\/conversations\/conv_wifi$/, handle: () => ({ id: CONV, reservationId: "res_wifi", channel: "app_chat", mode: "agent", assigneeId: null, assigneeName: null, members: [{ id: "lena", name: "Lena Meyer" }], createdAt: at("18:31") }) },
    { path: /^\/conversations\/conv_wifi\/messages$/, handle: () => roomMessages(withPrivate, later) },
    { path: /^\/conversations\/conv_wifi\/copilot$/, handle: () => ({ suggestedReply: DRAFT, watchOuts: [], nextStep: { label: "", why: "" }, source: "rules" }) },
  ];
}
