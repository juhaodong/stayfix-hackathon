import type { ApartmentRow, CityOption } from "@stayfix/contracts";

/**
 * The apartment design's sample data (`design-A1`, `design-A2`): Berlin's
 * fifteen apartments in four buildings as its list shows them, the next 7 nights from Fri 27 Nov.
 */
export const clock = "2026-11-27T14:20:00+01:00";

const NIGHTS = ["2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03"];
const BUILDINGS = {
  mitte: { id: "b_ber_mitte", name: "Linienstraße 112", lat: 52.5275, lng: 13.3935, postcode: "10115", district: "Mitte" },
  kreuz: { id: "b_ber_kreuz", name: "Oranienstraße 31", lat: 52.4998, lng: 13.4215, postcode: "10999", district: "Kreuzberg" },
  pberg: { id: "b_ber_pberg", name: "Kastanienallee 12", lat: 52.5372, lng: 13.41, postcode: "10435", district: "Prenzlauer Berg" },
  berg: { id: "b_ber_berg", name: "Bergmannstraße 5", lat: 52.4897, lng: 13.392, postcode: "10961", district: "Kreuzberg" },
};
const OWNERS = {
  weber: { id: "o_weber", name: "Helga Weber", approvalLimitEur: 300 },
  kaiser: { id: "o_kaiser", name: "Kaiser Immobilien GmbH", approvalLimitEur: 800 },
  petersen: { id: "o_petersen", name: "Lars Petersen", approvalLimitEur: 400 },
  nordwerk: { id: "o_nordwerk", name: "Nordwerk Wohnen GmbH", approvalLimitEur: 600 },
};
const ON_DUTY = [
  { id: "tom", name: "Tom Weber" },
  { id: "aylin", name: "Aylin Demir" },
  { id: "marta", name: "Marta Kowalski" },
  { id: "lena", name: "Lena Meyer" },
];
const ARBIO = { id: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", name: "Arbio", kind: "first_party" as const, onDuty: ON_DUTY };
const LIFT: NonNullable<ApartmentRow["openCase"]> = { caseId: "case_lift", key: "C-125", title: "Lift", wholeBuilding: true, waitingFor: null, status: { word: "On hold", tone: "hold" } };
const own = (caseId: string, key: string, title: string, waitingFor: string, tone: "attention" | "open" = "open"): NonNullable<ApartmentRow["openCase"]> => ({
  caseId,
  key,
  title,
  wholeBuilding: false,
  waitingFor,
  status: { word: waitingFor, tone },
});

/** [code, building, owner, bedrooms, nights (1 booked, 0 free, x out), maintenance titles, open case, guest tonight]. */
type Spec = [string, keyof typeof BUILDINGS, keyof typeof OWNERS, number, string, string[], ApartmentRow["openCase"], string | null];
const SPECS: Spec[] = [
  ["BER-MIT-101", "mitte", "weber", 3, "1110000", ["Pre-arrival check Sat"], LIFT, "Mei R."],
  ["BER-MIT-102", "mitte", "weber", 1, "1110011", [], LIFT, "Priya N."],
  ["BER-MIT-203", "mitte", "weber", 1, "1111110", ["Shower head today 20:30"], own("case_refund", "C-123", "Refund", "Refund, waiting for Lena"), "Mateo S."],
  ["BER-MIT-204", "mitte", "kaiser", 2, "1111000", [], LIFT, "Mateo P."],
  ["BER-MIT-305", "mitte", "kaiser", 3, "1111000", ["Dishwasher Sat", "Window lock Sun"], own("case_dishwasher", "C-119", "Dishwasher leaks", "Tom has it"), "Sofia S."],
  ["BER-MIT-306", "mitte", "kaiser", 2, "1110011", [], LIFT, "Sofia G."],
  ["BER-KRZ-101", "kreuz", "kaiser", 2, "1100111", ["Boiler visit today 16:00", "Pre-arrival check Mon"], own("case_hot_water_krz", "C-148", "Shower water only lukewarm", "Waiting for Tom"), "James H."],
  ["BER-KRZ-102", "kreuz", "kaiser", 3, "1111011", [], own("case_dirty", "C-127", "Dirty on arrival", "Nobody yet", "attention"), "Anna R."],
  ["BER-KRZ-203", "kreuz", "kaiser", 1, "1110000", [], null, "James S."],
  ["BER-KRZ-204", "kreuz", "kaiser", 3, "0000111", [], null, null],
  ["BER-PBG-101", "pberg", "petersen", 2, "xxxxxxx", ["Dryer Mon", "Painter Wed"], own("case_water_damage", "C-131", "Water damage", "In progress"), null],
  ["BER-PBG-102", "pberg", "petersen", 1, "1111100", [], null, "Lea H."],
  ["BER-BGM-101", "berg", "nordwerk", 2, "1111000", [], null, "Clara B."],
  ["BER-BGM-102", "berg", "nordwerk", 1, "0011111", [], null, null],
  ["BER-BGM-201", "berg", "nordwerk", 3, "0000000", ["Smoke alarm test Tue"], null, null],
];

export const ROWS: ApartmentRow[] = SPECS.map(([code, b, o, bedrooms, nights, maintenance, openCase, guest]) => {
  const building = BUILDINGS[b];
  return {
    id: `u_${code.toLowerCase().replaceAll("-", "_")}`,
    code,
    bedrooms,
    sleeps: bedrooms * 2,
    address: { street: building.name, postcode: building.postcode, district: building.district, floor: Number(code.slice(-3, -2)) },
    city: "Berlin",
    building: { id: building.id, name: building.name, lat: building.lat, lng: building.lng },
    owner: OWNERS[o],
    managedBy: ARBIO,
    nights: [...nights].map((c, i) => ({ date: NIGHTS[i]!, state: c === "1" ? "booked" : c === "x" ? "out" : "free" })),
    maintenance: { count: maintenance.length, titles: maintenance },
    openCase,
    staying: guest ? { guest, until: "2026-11-29T10:00:00.000Z" } : null,
  };
});

export const CITIES: CityOption[] = [
  { city: "Berlin", apartments: 15, managers: [{ id: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", name: "Arbio" }], mine: true },
  { city: "Cologne", apartments: 8, managers: [{ id: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", name: "Arbio" }], mine: false },
  { city: "Frankfurt", apartments: 6, managers: [{ id: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", name: "Arbio" }], mine: false },
  { city: "Hamburg", apartments: 12, managers: [{ id: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", name: "Arbio" }], mine: false },
  { city: "Leipzig", apartments: 5, managers: [{ id: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", name: "Arbio" }], mine: false },
  { city: "Munich", apartments: 4, managers: [{ id: "m_isar", name: "Isar Homes" }], mine: false },
  { city: "Salzburg", apartments: 4, managers: [{ id: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", name: "Arbio" }], mine: false },
  { city: "Vienna", apartments: 3, managers: [{ id: "7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f", name: "Arbio" }], mine: false },
];

export const apartmentRoutes = [
  { path: /^\/apartments\/cities$/, handle: (): CityOption[] => CITIES },
  { path: /^\/apartments$/, handle: (): ApartmentRow[] => ROWS },
];
