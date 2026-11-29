import type { ApartmentAccessView, ApartmentFilesView, ApartmentCalendar, ApartmentCodeReveal, ApartmentDetailsView, ApartmentTeamsView, ApartmentView } from "@stayfix/contracts";

/**
 * The apartment design's detail page for BER-KRZ-101 (`design-A3` to `design-A7`): Fri 27 Nov 2026, 14:20, Jonas looking. The codes are masked on the page; the change
 * dialog's new code is a plain fake one (123456).
 */
export const clock = "2026-11-27T14:20:00+01:00";

const p = (id: string, name: string) => ({ id, name });
const TOM = p("tom", "Tom Weber");
const AYLIN = p("aylin", "Aylin Demir");
const MARTA = p("marta", "Marta Kowalski");
const LENA = p("lena", "Lena Meyer");
const JONAS = p("jonas", "Jonas Becker");
const SVEN = p("sven", "Sven Hoffmann");
const HANNES = p("hannes", "Hannes Haas");
const ERIK = p("erik", "Erik Lange");

export const VIEW: ApartmentView = {
  code: "BER-KRZ-101",
  name: "Spacious 2-bedroom in Oranienstraße",
  lead: "Spacious 2-bedroom in Oranienstraße · Oranienstraße 31, 10999 Berlin, floor 1 · 2 bedrooms, sleeps 4 · Managed by Arbio",
  status: { word: "Guest here now", tone: "open" },
  place: { city: "Berlin", lat: 52.4998, lng: 13.4215 },
  owner: { id: "o_kaiser", name: "Kaiser Immobilien GmbH", approvalLimitEur: 800 },
  facts: {
    owner: "Kaiser Immobilien GmbH · OK needed above €800",
    gettingIn: "Keypad at the street door, then keybox",
    wifi: "Stay-BER-KRZ-101 · FRITZ!Box 7590",
    onDuty: [TOM, AYLIN, MARTA, LENA],
  },
  now: {
    at: "Fri 27 Nov, 14:20",
    staying: { person: p("g_james", "James Haddad"), guests: 3, line: "25 Nov to Sun 29 Nov, checks out 11:00 · Booking.com · business", reservationCode: "R-240120" },
    openLabel: "Open here · 1 case, 3 jobs",
    open: [
      { kind: "case", title: "BER-KRZ-101 · C-148", line: "Shower water only lukewarm · Tom comes at 16:00", status: { word: "Waiting for Tom", tone: "open" }, opens: { caseId: "case_hot_water_krz" } },
      { kind: "job", title: "SF-231 Check the boiler pressure", line: "Tom Weber · visit today 16:00–17:00", status: { word: "Accepted", tone: "open" }, opens: { jobKey: "SF-231" } },
      { kind: "job", title: "SF-233 Turnover cleaning", line: "Marta Kowalski · due Sun 29 Nov, 15:00", status: { word: "To do", tone: "open" }, opens: { jobKey: "SF-233" } },
      { kind: "job", title: "SF-234 Pre-arrival check", line: "Local team Berlin · due Mon 30 Nov, 18:00", status: { word: "Nobody yet", tone: "attention" }, opens: { jobKey: "SF-234" } },
    ],
    next: { person: p("g_anna", "Anna Patel"), guests: 3, line: "Tue 1 Dec 15:00 to Fri 4 Dec · Direct · speaks Italian", reservationCode: "R-240121" },
    freeLine: "Free tonight after James leaves: Sun 29 and Mon 30 Nov.",
  },
};

const day = (d: number, m = 11) => `2026-${m}-${String(d).padStart(2, "0")}`;
type Item = ApartmentCalendar["items"][number];
const item = (o: Partial<Item> & Pick<Item, "id" | "kind" | "day" | "label">): Item => ({ time: null, slot: null, weekLabel: o.label, weekLine: null, done: false, needsYou: false, detail: null, ...o });

export const CALENDAR: ApartmentCalendar = {
  from: day(16),
  weeks: 5,
  weekOf: day(23),
  today: day(27),
  nowTime: "14:20",
  stays: [
    { reservationCode: "R-240119", name: "Mei Nguyen", label: "Mei Nguyen · 2 guests", checkIn: day(18), checkOut: day(24), state: "left", caseId: null },
    { reservationCode: "R-240120", name: "James Haddad", label: "James Haddad · 3 guests", checkIn: day(25), checkOut: day(29), state: "here", caseId: "case_hot_water_krz" },
    { reservationCode: "R-240121", name: "Anna Patel", label: "Anna Patel · 3 guests", checkIn: day(1, 12), checkOut: day(4, 12), state: "coming", caseId: null },
    { reservationCode: "R-240188", name: "Sofia Rossi", label: "Sofia Rossi · 2 guests", checkIn: day(10, 12), checkOut: day(14, 12), state: "coming", caseId: null },
  ],
  blocks: [{ id: "blk_krz101_worktop", from: day(7, 12), to: day(8, 12), reason: "new kitchen worktop" }],
  items: [
    item({ id: "i1", kind: "check", day: day(17), time: "14:00", label: "Pre-arrival check", done: true }),
    item({ id: "i2", kind: "maintenance", day: day(20), time: "10:30", label: "Shower drain", done: true }),
    item({ id: "i3", kind: "job", day: day(24), time: "11:00", slot: { start: "11:00", end: "14:00" }, label: "Turnover cleaning", weekLine: "Marta Kowalski · done", done: true }),
    item({ id: "i9", kind: "check", day: day(25), slot: { start: "15:00", end: "16:00" }, label: "Self check-in · James Haddad", weekLine: "Code sent by Fixie at 08:00", done: true }),
    item({ id: "i4", kind: "check", day: day(26), time: "10:00", slot: { start: "10:00", end: "10:45" }, label: "Smoke alarm test", weekLine: "Aylin Demir · done", done: true }),
    item({
      id: "i5",
      kind: "visit",
      day: day(27),
      time: "16:00",
      slot: { start: "16:00", end: "17:00" },
      label: "Visit · Tom, boiler",
      weekLabel: "Visit · check the boiler pressure",
      weekLine: "Tom Weber · SF-231 · C-148",
      detail: {
        title: "Visit · check the boiler pressure",
        status: { word: "Accepted", tone: "open" },
        when: "Fri 27 Nov, 16:00–17:00",
        who: { person: TOM, team: "Maintenance Berlin" },
        case: "C-148 · Shower water only lukewarm",
        entry: "James is home, lets Tom in",
        actions: [
          { label: "Open SF-231 on the Board", opens: { jobKey: "SF-231" } },
          { label: "Open the group", opens: { caseId: "case_hot_water_krz" } },
        ],
      },
    }),
    item({ id: "i6", kind: "job", day: day(29), time: "15:00", slot: { start: "12:00", end: "15:00" }, label: "Cleaning due", weekLabel: "Turnover cleaning", weekLine: "Marta Kowalski · due 15:00 · SF-233" }),
    item({ id: "i7", kind: "check", day: day(30), time: "18:00", label: "Pre-arrival check", needsYou: true }),
    item({ id: "i8", kind: "job", day: day(4, 12), time: "15:00", label: "Cleaning due" }),
    item({ id: "i10", kind: "maintenance", day: day(7, 12), time: "09:00", label: "Worktop fitted" }),
    item({ id: "i11", kind: "maintenance", day: day(9, 12), time: "09:00", label: "Boiler service" }),
    item({ id: "i12", kind: "check", day: day(9, 12), time: "18:00", label: "Pre-arrival check" }),
    item({ id: "i13", kind: "job", day: day(14, 12), time: "15:00", label: "Cleaning due" }),
  ],
};

export const TEAMS: ApartmentTeamsView = {
  managedBy: "Managed by Arbio, Berlin",
  teams: [
    { id: "t_maint_berlin", name: "Maintenance Berlin", about: "Repairs in the apartment", lead: JONAS, onDuty: { person: TOM, until: "until 22:00" }, people: [JONAS, HANNES, TOM], open: { word: "1 visit today", tone: "open" } },
    { id: "t_local_berlin", name: "Local team Berlin", about: "Check-ins, keys, checks before arrival", lead: SVEN, onDuty: { person: AYLIN, until: "until 22:00" }, people: [SVEN, AYLIN], open: { word: "1 to pick up", tone: "attention" } },
    { id: "t_clean_berlin", name: "Cleaning Berlin", about: "Cleaning between stays", lead: MARTA, onDuty: { person: MARTA, until: "until 22:00" }, people: [MARTA], open: { word: "1 due Sunday", tone: "open" } },
    { id: "t_comms", name: "Guest Communication", about: "Answers the guest when Fixie hands over", lead: LENA, onDuty: { person: LENA, until: "until 22:00" }, people: [LENA], open: null },
    { id: "t_building_berlin", name: "Building services", about: "Lifts, hallways, shared heating", lead: ERIK, onDuty: { person: ERIK, until: "until 22:00" }, people: [ERIK], open: null },
  ],
};

export const DETAILS: ApartmentDetailsView = {
  location: {
    address: "Oranienstraße 31, 10999 Berlin · Kreuzberg",
    entrance: "Street door between the bakery and the bike shop. Through the courtyard, staircase B, 1st floor, door on the left.",
    sameBuilding: ["BER-KRZ-102", "BER-KRZ-203", "BER-KRZ-204"],
    sameBuildingLine: "· all Kaiser Immobilien GmbH",
  },
  goodToKnow: [
    { label: "Size", value: "2 bedrooms, sleeps 4 · 54 m²" },
    { label: "Floor", value: "1st floor, staircase B, no lift" },
    { label: "Check-in · out", value: "From 15:00 · by 11:00" },
    { label: "House rules", value: "Quiet hours 22:00–07:00 · No smoking · No parties" },
    { label: "Rubbish", value: "Bins in the courtyard, left of staircase B" },
  ],
  owner: {
    name: "Kaiser Immobilien GmbH",
    line: "Owns all 4 apartments at Oranienstraße 31 · German",
    approvalLimit: "€800. Repairs above it wait for their OK in the owner portal.",
    emergencies: "Water, gas, no heating in winter: act first, tell the owner within 24 hours.",
    contact: "verwaltung@kaiser-immo.example.com",
    contractEnds: "ends 30 Jun 2028",
    insurance: "HDI Versicherung AG · GB-88-310457",
    decisions: [
      { title: "Replace the washing machine", line: "€1,180 · 3 Oct", status: { word: "Approved", tone: "done" } },
      { title: "New sofa bed", line: "€920 · 21 Oct · “Wait for the spring.”", status: { word: "Declined", tone: "open" } },
      { title: "New kitchen worktop", line: "€1,450 · 12 Nov · fitted 7 Dec", status: { word: "Approved", tone: "done" } },
    ],
  },
  appliances: [
    { name: "Boiler", model: "Vaillant ecoTEC plus", where: "Cupboard left of the kitchen sink", service: "Service due 9 Dec", file: "Manual" },
    { name: "Door lock", model: "Keypad", where: "Street door, then keybox at the apartment door", service: null, file: "Check-in instructions" },
    { name: "Wi-Fi router", model: "FRITZ!Box 7590", where: "Hallway shelf", service: null, file: "Quick guide" },
    { name: "Washing machine", model: "Bosch Serie 6", where: "Bathroom", service: "New on 3 Oct", file: "Manual" },
  ],
};

export const ACCESS: ApartmentAccessView = {
  steps: [
    { title: "Street door, Oranienstraße 31", text: "Between the bakery and the bike shop. Keypad on the right: type the code and press #, turn the handle within 5 seconds.", code: { which: "door", label: "Street door code" } },
    { title: "Courtyard, staircase B", text: "Straight through the archway; staircase B is on the left. No lift.", code: null },
    { title: "Keybox next to the apartment door", text: "1st floor, door on the left. The keybox hangs on the right of the door frame.", code: { which: "keybox", label: "Keybox code" } },
    { title: "Apartment door", text: "Key from the keybox. Put it back in the keybox at check-out.", code: null },
  ],
  facts: [
    { label: "Lock", value: "Keypad at the street door, mechanical keybox" },
    { label: "Who gets the code", value: "The guest of the stay, from Fixie in their chat on arrival day at 08:00. Never from a file, never earlier." },
    { label: "Sent", value: "James Haddad · Wed 25 Nov, 08:00", more: "· Anna Patel gets it on Tue 1 Dec, 08:00" },
    { label: "Last changed", value: "Tue 24 Nov, after Mei Nguyen left", more: "· next change Sun 29 Nov, at the turnover cleaning" },
    { label: "If it fails", value: "Playbook Locked out: Fixie walks the guest through it, then Local team Berlin goes there. On duty: Aylin Demir." },
  ],
  wifi: { network: "Stay-BER-KRZ-101", router: "FRITZ!Box 7590 on the hallway shelf", guestLine: "· Fixie may tell guests in the stay" },
  locks: [
    { where: "Courtyard gate", locked: true, open: false, batteryLevel: 92, online: true, updated: "Sat 28 Nov, 09:58" },
    { where: "Apartment door", locked: false, open: true, batteryLevel: 88, online: true, updated: "today, 15:12" },
  ],
  changes: [
    { text: "Keybox code changed by Aylin Demir", when: "· Tue 24 Nov, 13:10" },
    { text: "Street door code shown to Lena Meyer", when: "· today, 09:12 · every Show is logged" },
    { text: "Step 2 edited by Sven Hoffmann", when: "· 2 Sep" },
  ],
};

/** The Files tab: the mock's eight files and Fixie's answer from the boiler's manual. */
const FILE = (id: string, badge: string, title: string, subtitle: string, kind: ApartmentFilesView["files"][number]["kind"], fixieMayUse: boolean | null, updatedAt: string, note: string | null, mediaType = "application/pdf"): ApartmentFilesView["files"][number] => ({
  id,
  title,
  subtitle,
  kind,
  applianceKind: null,
  mediaType,
  badge,
  pages: null,
  fixieMayUse,
  note,
  version: 1,
  updatedAt: `${updatedAt}T10:00:00.000Z`,
  citedThisMonth: note?.startsWith("Cited") ? 6 : 0,
});
export const FILES: ApartmentFilesView = {
  files: [
    FILE("file_vaillant", "PDF", "Vaillant ecoTEC plus · user manual", "48 pages · boiler", "manual", true, "2025-03-12", "Cited 6 times this month"),
    FILE("file_bosch", "PDF", "Bosch Serie 6 · washing machine manual", "64 pages", "manual", true, "2026-10-03", null),
    FILE("file_fritz", "PDF", "FRITZ!Box 7590 · quick guide", "6 pages · Wi-Fi", "manual", true, "2025-03-12", null),
    FILE("file_rules", "PDF", "House rules", "English and German", "house_rules", true, "2026-09-02", null),
    FILE("file_checkin", "PDF", "Check-in instructions", "Street door, courtyard, keybox", "check_in", true, "2026-09-02", "No codes: they come from the stay"),
    FILE("file_plan", "PNG", "Floor plan", "54 m² · 1st floor", "floor_plan", true, "2025-03-12", null, "image/png"),
    FILE("file_photos", "JPG", "Photos", "14 photos · after cleaning 24 Nov", "photos", false, "2026-11-24", null, "image/jpeg"),
    FILE("file_contract", "PDF", "Management contract", "Kaiser Immobilien GmbH · signed 1 Jul 2024", "contract", null, "2024-07-01", "Never: not for guests"),
  ],
  lastCitation: {
    group: "BER-KRZ-101 · C-148",
    caseId: "case_hot_water_krz",
    at: "2026-11-27T12:52:00.000Z",
    text: "The boiler is in the cupboard left of the kitchen sink. Check the needle on the pressure gauge: it should be between 1 and 2 bar. If it is below 1, press the reset button with the flame for 3 seconds and wait 2 minutes.",
    fileId: "file_vaillant",
    fileTitle: "Vaillant ecoTEC plus · user manual",
    page: 12,
  },
};

export const detailRoutes = [
  { path: /^\/apartments\/BER-KRZ-101$/, handle: (): ApartmentView => VIEW },
  { path: /^\/apartments\/BER-KRZ-101\/calendar$/, handle: (): ApartmentCalendar => CALENDAR },
  { path: /^\/apartments\/BER-KRZ-101\/teams$/, handle: (): ApartmentTeamsView => TEAMS },
  { path: /^\/apartments\/BER-KRZ-101\/details$/, handle: (): ApartmentDetailsView => DETAILS },
  { path: /^\/apartments\/BER-KRZ-101\/access$/, handle: (): ApartmentAccessView => ACCESS },
  { path: /^\/apartments\/BER-KRZ-101\/files$/, handle: (): ApartmentFilesView => FILES },
  // Show and Change (A3 serves them, logged). Plainly fake values; shown for 15 s from the click. Only a
  // click asks these, never a compared frame.
  {
    method: "POST",
    path: /^\/apartments\/BER-KRZ-101\/access\/codes\/(door|keybox|wifi)\/show$/,
    handle: (m: RegExpMatchArray): ApartmentCodeReveal => {
      const which = m[1] as ApartmentCodeReveal["which"];
      const now = Date.now();
      return { which, value: which === "wifi" ? "fake-wifi-000" : "000000", shownAt: new Date(now).toISOString(), until: new Date(now + 15_000).toISOString() };
    },
  },
  { method: "POST", path: /^\/apartments\/BER-KRZ-101\/access\/codes$/, handle: () => ({ ok: true }) },
];
