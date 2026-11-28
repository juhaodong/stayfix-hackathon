// Generates mock data in the shape we expect from Arbio (units, reservations, example cases).
// Deterministic. Dates are anchored at ANCHOR; the seed shifts them so "today" is always the demo day.
// Run: node data/generate.mjs   (replace with the real Arbio files once we have them)
import { writeFileSync } from "node:fs";

const ANCHOR = "2026-11-27T00:00:00.000Z";
const day = (offset, hour = 15) => new Date(Date.parse(ANCHOR) + offset * 864e5 + hour * 36e5).toISOString();

let seed = 42;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const pick = (xs) => xs[Math.floor(rand() * xs.length)];

// Cities with apartments: the console's city picker, a map's centre and zoom, the time zone.
// The three main cities and the five the design's picker shows, with exactly its apartment counts.
const cities = [
  { id: "c_berlin", name: "Berlin", country: "DE", tz: "Europe/Berlin", lat: 52.52, lng: 13.405, zoom: 12 },
  { id: "c_munich", name: "Munich", country: "DE", tz: "Europe/Berlin", lat: 48.137, lng: 11.575, zoom: 12 },
  { id: "c_vienna", name: "Vienna", country: "AT", tz: "Europe/Vienna", lat: 48.208, lng: 16.373, zoom: 12 },
  { id: "c_cologne", name: "Cologne", country: "DE", tz: "Europe/Berlin", lat: 50.938, lng: 6.96, zoom: 12 },
  { id: "c_frankfurt", name: "Frankfurt", country: "DE", tz: "Europe/Berlin", lat: 50.111, lng: 8.682, zoom: 12 },
  { id: "c_hamburg", name: "Hamburg", country: "DE", tz: "Europe/Berlin", lat: 53.551, lng: 9.994, zoom: 12 },
  { id: "c_leipzig", name: "Leipzig", country: "DE", tz: "Europe/Berlin", lat: 51.34, lng: 12.375, zoom: 12 },
  { id: "c_salzburg", name: "Salzburg", country: "AT", tz: "Europe/Vienna", lat: 47.81, lng: 13.055, zoom: 13 },
];
const cityId = (name) => cities.find((c) => c.name === name).id;

const buildings = [
  {
    id: "b_ber_mitte",
    name: "Linienstraße 112",
    city: "Berlin",
    address: "Linienstraße 112, 10115 Berlin",
    country: "DE",
    // Where it is, for the Board's map: written here once, never looked up at run time.
    lat: 52.5275,
    lng: 13.3935,
    // Who services the building itself: a supplier order about the lift goes to them (console v2 documents).
    serviceCompanies: [{ playbook: "lift_out_of_order", name: "Aufzugtechnik Berger GmbH", line: "Service partner for the lift" }],
  },
  {
    id: "b_ber_kreuz", name: "Oranienstraße 31", city: "Berlin", address: "Oranienstraße 31, 10999 Berlin", country: "DE", lat: 52.4998, lng: 13.4215,
    entrance: "Street door between the bakery and the bike shop. Through the archway, staircase B is on the left. No lift.",
  },
  { id: "b_muc_schw", name: "Hohenzollernstraße 8", city: "Munich", address: "Hohenzollernstraße 8, 80801 München", country: "DE", lat: 48.1593, lng: 11.5779 },
  { id: "b_vie_neu", name: "Neubaugasse 44", city: "Vienna", address: "Neubaugasse 44, 1070 Wien", country: "AT", lat: 48.2003, lng: 16.3497 },
];

// How to find the way in, and the city each building is in.
const DISTRICT = { b_ber_mitte: "Mitte", b_ber_kreuz: "Kreuzberg", b_muc_schw: "Schwabing", b_vie_neu: "Neubau" };
const ENTRANCE = {
  b_ber_mitte: "Main door on Linienstraße, next to the café. The lift is straight ahead.",
  b_muc_schw: "Glass door at number 8, between the pharmacy and the tailor. Lift on the right.",
  b_vie_neu: "Wooden gate at number 44. The staircase is across the courtyard; no lift.",
};
for (const b of buildings) Object.assign(b, { cityId: cityId(b.city), ...(DISTRICT[b.id] ? { district: DISTRICT[b.id] } : {}), ...(ENTRANCE[b.id] && !b.entrance ? { entrance: ENTRANCE[b.id] } : {}) });

const boilers = [
  { model: "Vaillant ecoTEC plus", steps: ["Open the cupboard left of the kitchen sink.", "Check the pressure gauge is between 1 and 2 bar.", "Press the reset button (flame symbol) for 3 seconds.", "Wait 2 minutes, then run the hot tap."] },
  { model: "Junkers Cerapur", steps: ["The boiler is in the bathroom behind the mirror door.", "If the display shows an error code, press 'reset' once.", "Wait 2 minutes, then run the hot tap."] },
  { model: "Stiebel Eltron DHB-E (electric)", steps: ["The water heater is under the bathroom sink.", "Check the fuse box in the hallway: switch 'Durchlauferhitzer' must be up.", "Run the hot tap for 1 minute."] },
];
const locks = [
  { type: "smart_lock", instructions: "Nuki smart lock. Touch the keypad, type the code, press ✓.", steps: ["Touch the keypad to wake it.", "Type the 6-digit code, then ✓.", "If it blinks red 3 times, wait 30 s and try again."] },
  { type: "keypad", instructions: "Keypad at the building door, then key from the keybox next to the apartment door.", steps: ["Type the code and press #.", "Turn the handle within 5 seconds."] },
  { type: "keybox", instructions: "Keybox to the left of the apartment door.", steps: ["Turn all 4 dials to the code.", "Push the button down to open."] },
];

// Owners (Eigentümer): Arbio manages their apartments. Repairs above their limit need their OK.
// Assigned by building, without random draws, so the rest of the data stays the same.
// The management contract's terms (console v2): what the documents quote and the rules read.
const EMERGENCY = "Water, gas, no heating in winter: act first, tell the owner within 24 hours.";
const WHO_PAYS = "Wear and tear: the owner. Damage by a guest: the guest’s deposit first.";
const owners = [
  { id: "o_weber", name: "Helga Weber", email: "helga.weber@example.com", language: "de", approvalLimitEur: 300, emergencyRule: EMERGENCY, contractEndsOn: "2027-12-31", whoPays: WHO_PAYS, insurer: "Allianz Versicherungs-AG", policyNumber: "WG-4471-2093" },
  { id: "o_kaiser", name: "Kaiser Immobilien GmbH", email: "verwaltung@kaiser-immo.example.com", language: "de", approvalLimitEur: 800, emergencyRule: EMERGENCY, contractEndsOn: "2028-06-30", whoPays: WHO_PAYS, insurer: "HDI Versicherung AG", policyNumber: "GB-88-310457" },
  { id: "o_brandt", name: "Dr. Thomas Brandt", email: "t.brandt@example.com", language: "de", approvalLimitEur: 500, emergencyRule: EMERGENCY, contractEndsOn: "2027-03-31", whoPays: WHO_PAYS, insurer: "Versicherungskammer Bayern", policyNumber: "VKB-2201-7764" },
  { id: "o_gruber", name: "Familie Gruber", email: "gruber@example.at", language: "de", approvalLimitEur: 400, emergencyRule: "Water and gas: act first, tell the owner the same day.", contractEndsOn: "2027-09-30", whoPays: WHO_PAYS, insurer: "Wiener Städtische", policyNumber: "WS-5530-118" },
];
// Managers (Verwalter): Arbio runs most apartments itself (first party); a partner manages the
// Munich building with its own teams on the platform (third party).
const managers = [
  // On-duty numbers guests call for an urgent problem: obviously fake (555), well-formed.
  { id: "m_arbio", name: "Arbio", kind: "first_party", onDutyPhone: "+49 30 5550 1000", refundLimitEur: 100 },
  { id: "m_isar", name: "Isar Homes GmbH", kind: "third_party", onDutyPhone: "+49 89 5550 2000", refundLimitEur: 100 },
];
const managerOf = (prefix) => (prefix === "MUC-SCH" ? "m_isar" : "m_arbio");

const ownerOf = (prefix, i) =>
  prefix === "BER-MIT" ? (i <= 3 ? "o_weber" : "o_kaiser") : prefix === "BER-KRZ" ? "o_kaiser" : prefix === "MUC-SCH" ? "o_brandt" : "o_gruber";

const units = [];
const plan = [
  ["b_ber_mitte", "BER-MIT", 6], ["b_ber_kreuz", "BER-KRZ", 4], ["b_muc_schw", "MUC-SCH", 4], ["b_vie_neu", "VIE-NEU", 3],
];
for (const [buildingId, prefix, count] of plan) {
  const b = buildings.find((x) => x.id === buildingId);
  for (let i = 1; i <= count; i++) {
    const floor = Math.ceil(i / 2);
    const boiler = pick(boilers);
    const lock = pick(locks);
    const bedrooms = pick([1, 1, 2, 2, 3]);
    const code = `${prefix}-${String(floor)}${String(i).padStart(2, "0")}`;
    units.push({
      id: `u_${code.toLowerCase().replaceAll("-", "_")}`,
      code,
      name: `${pick(["Bright", "Quiet", "Cosy", "Spacious", "Modern"])} ${bedrooms}-bedroom in ${b.name.split(" ")[0]}`,
      buildingId,
      ownerId: ownerOf(prefix, i),
      managerId: managerOf(prefix),
      city: b.city,
      floor,
      bedrooms,
      maxGuests: bedrooms * 2,
      access: { type: lock.type, code: String(100000 + Math.floor(rand() * 899999)), instructions: lock.instructions },
      wifi: { ssid: `Stay-${code}`, password: `stay-${Math.floor(rand() * 9e5 + 1e5)}` },
      appliances: [
        { kind: "boiler", model: boiler.model, location: boiler.steps[0], selfHelpSteps: boiler.steps },
        { kind: "smart_lock", model: lock.type, selfHelpSteps: lock.steps },
        { kind: "router", model: "FRITZ!Box 7590", location: "Hallway shelf", selfHelpSteps: ["Unplug the router for 10 seconds.", "Plug it back in and wait 3 minutes."] },
        { kind: "washing_machine", model: "Bosch Serie 6", selfHelpSteps: ["Make sure the door is fully closed.", "Hold 'Start' for 3 seconds."] },
        // Where the water stop valve is, for a water leak. No random draw: the rest stays as it was.
        i % 2
          ? { kind: "water_main", location: "The stop valve is under the kitchen sink.", locations: { de: "Der Absperrhahn ist unter der Küchenspüle.", fr: "Le robinet d'arrêt est sous l'évier de la cuisine.", es: "La llave de paso está debajo del fregadero de la cocina.", it: "Il rubinetto generale dell'acqua è sotto il lavello della cucina." }, selfHelpSteps: [] }
          : { kind: "water_main", location: "The stop valve is in the bathroom, behind the panel under the washbasin.", locations: { de: "Der Absperrhahn ist im Bad, hinter der Blende unter dem Waschbecken.", fr: "Le robinet d'arrêt est dans la salle de bains, derrière le panneau sous le lavabo.", es: "La llave de paso está en el baño, detrás del panel debajo del lavabo.", it: "Il rubinetto generale dell'acqua è in bagno, dietro il pannello sotto il lavabo." }, selfHelpSteps: [] },
      ],
      houseRules: ["Quiet hours 22:00–07:00", "No smoking", "No parties"],
    });
  }
}

// The boiler at the live demo apartment was serviced three weeks ago: a repair now is a warranty
// claim to the service company (console v2 documents). Shifted with the other dates at seed time.
const demoBoiler = units.find((u) => u.code === "BER-MIT-101").appliances.find((a) => a.kind === "boiler");
Object.assign(demoBoiler, { lastServicedAt: day(-22, 10), servicedBy: "Heizungsservice Krüger" });

// A free 3-bedroom in Berlin tonight: where the hot-water guest (6 people) can be moved.
const spare = units.find((u) => u.code === "BER-KRZ-204");
Object.assign(spare, { bedrooms: 3, maxGuests: 6, name: "Spacious 3-bedroom in Oranienstraße" });

const firstNames = ["Anna", "Lukas", "Sofia", "James", "Mei", "Omar", "Elena", "Noah", "Priya", "Jonas", "Chloé", "Mateo", "Yuki", "Fatima"];
const lastNames = ["Schmidt", "Rossi", "Nguyen", "Smith", "Kowalski", "Haddad", "Fischer", "García", "Tanaka", "Dubois", "Patel", "Novak"];
const langs = ["en", "de", "en", "fr", "es", "it", "en"];
const reservations = [];
let n = 240100;
for (const u of units) {
  // previous stay, current stay (in house), next arrival
  const stays = [
    { start: -9, nights: 4 + Math.floor(rand() * 3), status: "checked_out" },
    { start: -2 - Math.floor(rand() * 2), nights: 4 + Math.floor(rand() * 4), status: "in_house" },
  ];
  const cur = stays[1];
  let gap = pick([0, 1, 2, 5]);
  // The live demo apartment: the guest leaves tomorrow morning and the next one arrives tomorrow
  // afternoon, so a repair here is urgent for the apartment, not just this stay (dispatcher, demo step 4).
  if (u.code === "BER-MIT-101") {
    cur.start = -3;
    cur.nights = 4;
    gap = 0;
  }
  // The spare apartment: its last guest left this morning, the next one arrives in four days.
  if (u === spare) {
    cur.start = -4;
    cur.nights = 4;
    cur.status = "checked_out";
    gap = 4;
  }
  stays.push({ start: cur.start + cur.nights + gap, nights: 2 + Math.floor(rand() * 5), status: "upcoming" });
  for (const s of stays) {
    const first = pick(firstNames), last = pick(lastNames);
    reservations.push({
      id: `r_${++n}`,
      code: `R-${n}`,
      unitId: u.id,
      guest: { name: `${first} ${last}`, email: `${first}.${last}@example.com`.toLowerCase(), phone: `+49 151 ${Math.floor(rand() * 9e7 + 1e7)}`, language: pick(langs) },
      checkIn: day(s.start, 15),
      checkOut: day(s.start + s.nights, 11),
      guests: 1 + Math.floor(rand() * u.maxGuests),
      channel: pick(["airbnb", "booking", "direct", "airbnb", "booking", "expedia"]),
      status: s.status,
      purpose: pick(["leisure", "leisure", "business"]),
    });
  }
}

// The apartment page's sample data (the approved apartment design). Everything below draws no
// random number, so the data above stays as it was.
// BER-KRZ-101's boiler is serviced once a year: last on 9 Dec, so the next service is due on 9 Dec.
Object.assign(units.find((u) => u.code === "BER-KRZ-101").appliances.find((a) => a.kind === "boiler"), {
  lastServicedAt: day(-353, 10),
  servicedBy: "Heizungsservice Krüger",
  serviceEveryMonths: 12,
});
const guest = (name, language) => ({ name, email: `${name.replace(" ", ".")}@example.com`.toLowerCase(), phone: "+49 151 55500000", language });
const stay = (id, unitCode, g, start, nights, guests, channel, status) => ({
  id: `r_${id}`, code: `R-${id}`, unitId: units.find((u) => u.code === unitCode).id, guest: g,
  checkIn: day(start, 15), checkOut: day(start + nights, 11), guests, channel, status, purpose: "leisure",
});
// Getting in at BER-KRZ-101, step by step (the Access tab), with its keybox code beside the door code.
Object.assign(units.find((u) => u.code === "BER-KRZ-101").access, {
  keyboxCode: "4711",
  steps: [
    { title: "Street door, Oranienstraße 31", text: "Between the bakery and the bike shop. Keypad on the right: type the code and press #, turn the handle within 5 seconds.", code: "door" },
    { title: "Courtyard, staircase B", text: "Straight through the archway; staircase B is on the left. No lift.", code: null },
    { title: "Keybox next to the apartment door", text: "1st floor, door on the left. The keybox hangs on the right of the door frame.", code: "keybox" },
    { title: "Apartment door", text: "Key from the keybox. Put it back in the keybox at check-out.", code: null },
  ],
});
// A later stay at BER-KRZ-101 (10–14 Dec in the design).
reservations.push(stay(240188, "BER-KRZ-101", guest("Sofia Rossi", "it"), 13, 4, 2, "airbnb", "upcoming"));

// Two more Berlin buildings (the design's list and map), and the five other cities' apartments: simple
// rows (a building, a code, an owner), no stays.
owners.push(
  { id: "o_petersen", name: "Lars Petersen", email: "lars.petersen@example.com", language: "de", approvalLimitEur: 400, emergencyRule: EMERGENCY, contractEndsOn: "2028-03-31", whoPays: WHO_PAYS, insurer: "Allianz Versicherungs-AG", policyNumber: "WG-5120-0081" },
  { id: "o_nordwerk", name: "Nordwerk Wohnen GmbH", email: "vermietung@nordwerk.example.com", language: "de", approvalLimitEur: 600, emergencyRule: EMERGENCY, contractEndsOn: "2029-01-31", whoPays: WHO_PAYS, insurer: "HDI Versicherung AG", policyNumber: "GB-90-118230" },
  { id: "o_hanse", name: "Hanse Wohnen GmbH", email: "kontakt@hanse-wohnen.example.com", language: "de", approvalLimitEur: 700, emergencyRule: EMERGENCY, contractEndsOn: "2028-09-30", whoPays: WHO_PAYS, insurer: "Signal Iduna", policyNumber: "SI-7731-402" },
);
const more = [
  // [id, name, city, address, lat, lng, entrance, prefix, owner, count, country]
  ["b_ber_pberg", "Kastanienallee 12", "Berlin", "Kastanienallee 12, 10435 Berlin", 52.5372, 13.41, "Door to the right of the bookshop; the bell panel lists the apartments by code.", "BER-PBG", "o_petersen", 2, "DE"],
  ["b_ber_berg", "Bergmannstraße 5", "Berlin", "Bergmannstraße 5, 10961 Berlin", 52.4897, 13.392, "Green door at number 5. The keybox is inside the hallway on the left.", "BER-BGM", "o_nordwerk", 3, "DE"],
  ["b_cgn_ehr", "Ehrenstraße 20", "Cologne", "Ehrenstraße 20, 50672 Köln", 50.9384, 6.942, "Door next to the shoe shop; lift at the back of the hallway.", "CGN-EHR", "o_nordwerk", 8, "DE"],
  ["b_fra_brg", "Berger Straße 88", "Frankfurt", "Berger Straße 88, 60316 Frankfurt am Main", 50.1225, 8.699, "Side door in the passage beside the bakery.", "FRA-BRG", "o_nordwerk", 6, "DE"],
  ["b_ham_sch", "Schanzenstraße 14", "Hamburg", "Schanzenstraße 14, 20357 Hamburg", 53.5625, 9.9645, "Red door at number 14; the staircase is on the left.", "HAM-SCH", "o_hanse", 6, "DE"],
  ["b_ham_ott", "Ottenser Hauptstraße 3", "Hamburg", "Ottenser Hauptstraße 3, 22765 Hamburg", 53.552, 9.93, "Entrance in the courtyard, through the gate on the right.", "HAM-OTT", "o_hanse", 6, "DE"],
  ["b_lej_kls", "Karl-Liebknecht-Straße 41", "Leipzig", "Karl-Liebknecht-Straße 41, 04275 Leipzig", 51.326, 12.373, "Door between the café and the bike shop; lift straight ahead.", "LEJ-KLS", "o_nordwerk", 5, "DE"],
  ["b_szg_lnz", "Linzer Gasse 17", "Salzburg", "Linzer Gasse 17, 5020 Salzburg", 47.804, 13.047, "Through the arcade at number 17; the staircase is on the right.", "SZG-LNZ", "o_nordwerk", 4, "AT"],
];
// Fixed codes and passwords for the rows below (no random draw): a number from the apartment's code.
const fixed = (text, mod) => [...text].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % mod, 7);
// Bedrooms by apartment, as the design shows them in Berlin; elsewhere a simple pattern.
const BEDROOMS = { "BER-PBG-101": 2, "BER-PBG-102": 1, "BER-BGM-101": 2, "BER-BGM-102": 1, "BER-BGM-201": 2 };
const MORE_DISTRICT = { b_ber_pberg: "Prenzlauer Berg", b_ber_berg: "Kreuzberg", b_cgn_ehr: "Altstadt-Nord", b_fra_brg: "Nordend", b_ham_sch: "Sternschanze", b_ham_ott: "Ottensen", b_lej_kls: "Südvorstadt", b_szg_lnz: "Altstadt" };
for (const [id, name, city, address, lat, lng, entrance, prefix, ownerId, count, country] of more) {
  buildings.push({ id, name, city, address, country, lat, lng, entrance, district: MORE_DISTRICT[id], cityId: cityId(city) });
  for (let i = 1; i <= count; i++) {
    const floor = Math.ceil(i / 2);
    const code = prefix === "BER-BGM" && i === 3 ? "BER-BGM-201" : `${prefix}-${floor}${String(i).padStart(2, "0")}`;
    const bedrooms = BEDROOMS[code] ?? [1, 2, 2, 3][i % 4];
    const lock = locks[1];
    units.push({
      id: `u_${code.toLowerCase().replaceAll("-", "_")}`,
      code,
      name: `${["Bright", "Quiet", "Cosy", "Spacious", "Modern"][i % 5]} ${bedrooms}-bedroom in ${name.split(" ")[0]}`,
      buildingId: id,
      ownerId,
      managerId: "m_arbio",
      city,
      floor: code === "BER-BGM-201" ? 2 : floor,
      bedrooms,
      maxGuests: bedrooms * 2,
      access: { type: lock.type, code: String(100000 + fixed(code, 899999)), instructions: lock.instructions },
      wifi: { ssid: `Stay-${code}`, password: `stay-${100000 + fixed(`${code}/wifi`, 899999)}` },
      appliances: [
        { kind: "boiler", model: boilers[i % 3].model, location: boilers[i % 3].steps[0], selfHelpSteps: boilers[i % 3].steps },
        { kind: "smart_lock", model: lock.type, selfHelpSteps: lock.steps },
        { kind: "router", model: "FRITZ!Box 7590", location: "Hallway shelf", selfHelpSteps: ["Unplug the router for 10 seconds.", "Plug it back in and wait 3 minutes."] },
        { kind: "water_main", location: "The stop valve is under the kitchen sink.", selfHelpSteps: [] },
      ],
      houseRules: ["Quiet hours 22:00–07:00", "No smoking", "No parties"],
    });
  }
}
// The new Berlin apartments' stays, as the design shows them: Lea in house, Clara arriving today, a
// guest on Sunday. BER-PBG-101 is out of use (blocks below) and BER-BGM-201 has nothing booked.
reservations.push(
  stay(240190, "BER-PBG-102", guest("Lea Hoffmann", "de"), -2, 7, 2, "booking", "in_house"),
  stay(240191, "BER-BGM-101", guest("Clara Becker", "de"), 0, 4, 2, "direct", "upcoming"),
  stay(240192, "BER-BGM-102", guest("Paul Wagner", "en"), 2, 5, 1, "airbnb", "upcoming"),
);
// Days an apartment cannot be used, as local dates; the seed moves them with the anchor.
const blocks = [
  { id: "blk_krz101_worktop", unitId: "u_ber_krz_101", fromDay: "2026-12-07", toDay: "2026-12-08", reason: "New kitchen worktop", by: "jonas" },
  { id: "blk_pbg101_water", unitId: "u_ber_pbg_101", fromDay: "2026-11-27", toDay: "2026-12-03", reason: "Water damage: drying and painting", by: "jonas" },
];

// The design's cast (apps/api/src/seed/cast.ts): who is on which team.
const person = (id, name) => ({ id, name });
const LENA = person("lena", "Lena Meyer");
const JONAS = person("jonas", "Jonas Becker");
const TOM = person("tom", "Tom Weber");
const HANNES = person("hannes", "Hannes Haas");
const MARTA = person("marta", "Marta Kowalski");
const ERIK = person("erik", "Erik Lange");
const DAVID = person("david", "David Thaler");
// Isar Homes' property manager in the console (the partner persona): who she is decides what she sees.
const KATRIN = person("katrin", "Katrin Huber");
// Local team Berlin (the apartment design): Sven leads it, Aylin is on duty.
const SVEN = person("sven", "Sven Hoffmann");
const AYLIN = person("aylin", "Aylin Demir");
const PEOPLE = {
  t_comms: { people: [LENA], onDutyId: LENA.id },
  t_maint_berlin: { people: [JONAS, HANNES, TOM], leadId: JONAS.id },
  t_clean_berlin: { people: [MARTA] },
  t_building_berlin: { people: [ERIK], about: "Lifts, hallways, shared heating." },
  t_maint_munich: { people: [KATRIN, DAVID], leadId: KATRIN.id },
  t_local_berlin: { people: [SVEN, AYLIN], leadId: SVEN.id, onDutyId: AYLIN.id, about: "Check-ins, keys, checks before arrival." },
};

// What each kind of team looks after, one short sentence (the design's Teams page).
const ABOUT = {
  guest_comms: "Answers guests who need a person.",
  cleaning: "Cleaning between stays, and again when a guest finds it not clean.",
  maintenance: "Repairs in the apartments: water, heating, appliances.",
  local_ops: "Check-ins, keys, checks before arrival.",
};

const teams = [
  { id: "t_comms", kind: "guest_comms", name: "Guest Communication", city: null, managerId: "m_arbio" },
  // Building-wide repairs in Berlin (the lift): its own people.
  { id: "t_building_berlin", kind: "maintenance", name: "Building services", city: "Berlin", managerId: "m_arbio", buildingWide: true },
  ...["Berlin", "Munich", "Vienna"].flatMap((city) => {
    const c = city.toLowerCase();
    // Munich's apartments are Isar Homes': their own teams do the work there.
    if (city === "Munich") {
      return [
        { id: `t_clean_${c}`, kind: "cleaning", name: "Isar Homes Cleaning", city, managerId: "m_isar" },
        { id: `t_maint_${c}`, kind: "maintenance", name: "Isar Homes Maintenance", city, managerId: "m_isar" },
        { id: `t_local_${c}`, kind: "local_ops", name: "Isar Homes Local team", city, managerId: "m_isar" },
      ];
    }
    return [
      { id: `t_clean_${c}`, kind: "cleaning", name: `Cleaning ${city}`, city, managerId: "m_arbio" },
      { id: `t_maint_${c}`, kind: "maintenance", name: `Maintenance ${city}`, city, managerId: "m_arbio" },
      { id: `t_local_${c}`, kind: "local_ops", name: `Local team ${city}`, city, managerId: "m_arbio" },
    ];
  }),
// A team with people is said by its people (the design's lines); one without, by what it looks after.
].map((t) => ({ ...t, ...(PEOPLE[t.id] ?? { about: ABOUT[t.kind] }) }));

const inHouse = (code) => reservations.find((r) => r.status === "in_house" && units.find((u) => u.id === r.unitId).code === code);
const cases = [
  { id: "case_hot_water", title: "No hot water at night", expectedPlaybook: "no_hot_water", reservationId: inHouse("BER-MIT-101").id, at: "22:10",
    script: ["Hi, there's no hot water in the shower, it's completely cold.", "Since about an hour. Kitchen tap is cold too.", "I pressed the button, nothing changed. Still cold."] },
  { id: "case_locked_out", title: "Code doesn't work", expectedPlaybook: "locked_out", reservationId: inHouse("MUC-SCH-102").id, at: "23:40",
    script: ["The door code isn't working!! We're standing outside with two kids.", "Apartment door. It blinks red.", "Tried again, still red."] },
  { id: "case_dirty", title: "Dirty on arrival", expectedPlaybook: "unit_not_clean", reservationId: inHouse("BER-KRZ-102").id, at: "16:20",
    script: ["We just arrived and the bathroom is dirty, hair in the shower and no towels.", "Bathroom and the bedroom, the sheets look used."] },
  { id: "case_wifi", title: "Wi-Fi down during a work stay", expectedPlaybook: "wifi_down", reservationId: inHouse("VIE-NEU-101").id, at: "09:05",
    script: ["Wifi is not working and I have a client call in 30 minutes."] },
  { id: "case_building_lift", title: "Lift broken — affects the whole building", expectedPlaybook: "lift_out_of_order", reservationId: inHouse("BER-MIT-203").id, at: "10:30",
    script: ["The lift isn't working, we're on the 3rd floor with heavy luggage leaving tomorrow."] },
  { id: "case_noise", title: "Noise from neighbours", expectedPlaybook: "noise_at_night", reservationId: inHouse("BER-MIT-102").id, at: "01:15",
    script: ["There's a loud party upstairs, it's 1am and we can't sleep."] },
];

const out = (name, data) => writeFileSync(new URL(`./${name}.json`, import.meta.url), JSON.stringify(data, null, 2) + "\n");
out("meta", { anchor: ANCHOR, note: "Mock data in Arbio's shape. Dates are shifted at seed time so the anchor day is today." });
out("cities", cities);
out("buildings", buildings);
out("blocks", blocks);
out("owners", owners);
out("managers", managers);
out("units", units);
out("reservations", reservations);
out("teams", teams);
out("cases", cases);
console.log(`${cities.length} cities, ${buildings.length} buildings, ${blocks.length} blocks, ${units.length} units, ${reservations.length} reservations, ${teams.length} teams, ${cases.length} cases`);
