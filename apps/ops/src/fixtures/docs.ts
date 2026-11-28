import type { Actor, Document, DocumentAudience, DocumentBody, DocumentKind, DocumentSection, DocumentStatus, DocumentSummary } from "@stayfix/contracts";

import { ApiError, FIXTURE_SCENARIO, ME } from "@/lib/api";
import type { FixtureRoute } from "@/lib/fixture-api";
import { clock, formatCents } from "@/lib/format";

import { at, NOW } from "./board";
import { withScenario } from "./scenario";

/**
 * The design's documents,
 * typed with the contracts. Served instead of the api when VITE_FIXTURES=1. Mutable: the
 * mutations in lib/queries-docs.ts change this store so the screens can be clicked through.
 */

const ISSUER = "Stadtquartier Apartments GmbH";
// Times use the board's clock (fixtures/board.ts): it is 22:50 on Thursday 26 November.

const text = (paragraphs: string[], heading: string | null = null): DocumentSection => ({ kind: "text", heading, paragraphs });
const facts = (heading: string | null, rows: [string, string][]): DocumentSection => ({ kind: "facts", heading, rows: rows.map(([label, value]) => ({ label, value })) });
const money = (heading: string | null, rows: [string, number][]): DocumentSection => ({ kind: "money", heading, rows: rows.map(([label, eur]) => ({ label, cents: Math.round(eur * 100) })) });
const times = (heading: string | null, rows: [string, string][]): DocumentSection => ({ kind: "times", heading, rows: rows.map(([when, t]) => ({ when, text: t })) });
const photos = (heading: string | null, captions: string[]): DocumentSection => ({ kind: "photos", heading, items: captions.map((caption) => ({ attachmentId: null, caption })) });
const note = (heading: string | null, lines: string[]): DocumentSection => ({ kind: "note", heading, lines });
const sign = (rows: { role: string; name: string | null; signedAt: string | null }[]): DocumentSection => ({ kind: "signatures", rows });

const body = (b: Omit<DocumentBody, "issuer">): DocumentBody => ({ issuer: ISSUER, ...b });

/** The twelve papers, by kind. */
export const PAPERS: Record<DocumentKind, DocumentBody> = {
  repair_order: body({
    number: "SF-317 · RO-1",
    title: "Repair order",
    dateLine: "26 November 2026, 22:33",
    to: { name: "Maintenance Berlin", line: "Accepted by Hannes Haas" },
    about: { name: "No hot water", line: "BER-MIT-101, Torstraße 101, 2nd floor" },
    footer: "Written by Fixie from case SF-317 when the team was assigned.",
    sections: [
      facts("The job", [
        ["Problem", "No hot water. The boiler shows a red light. The guest tried the reset once, it did not help."],
        ["Appliance", "Junkers Cerapur ZSB 14-5, in the hallway behind the mirror door"],
        ["Last time", "Serviced on 5 November, pressure refilled"],
        ["Fix by", "00:31 tonight. A guest is in the apartment."],
      ]),
      facts("Getting in", [
        ["Guest", "Mei Rossi, 2 guests. At home until 23:30."],
        ["If nobody is home", "Key box left of the entrance. Ask the team for the code."],
      ]),
      facts("Money", [
        ["Without asking", "Parts and work up to €300"],
        ["Above that", "Send an estimate on the job. The owner has to approve first."],
      ]),
      note("When you are done", ["Mark the job done and add two photos: the boiler display and the hot tap running."]),
    ],
  }),
  cost_approval: body({
    number: "SF-315 · CA-1",
    title: "Cost approval",
    dateLine: "26 November 2026, 19:40",
    to: { name: "K. Brandt", line: "Owner, Lindenstraße 112" },
    about: { name: "Lift out of order", line: "Lindenstraße 112, whole building" },
    footer: "Written by Fixie from case SF-315 and the management contract. Checked by Lena Meyer.",
    sections: [
      text([
        "The lift at Lindenstraße 112 stopped working today. The door sensor is broken and has to be replaced. Your management contract (section 5) says repairs above €300 need your approval, so we are asking before we order.",
      ]),
      money("What it costs", [
        ["Door sensor, original part", 410],
        ["Fitting, 2 hours", 180],
        ["Call-out", 50],
        ["Total", 640],
      ]),
      facts("Why now", [
        ["Guests", "2 bookings arrive tomorrow. One is on the 4th floor."],
        ["If we wait", "The supplier can fit it tomorrow at 9:00 only if we order tonight."],
        ["Other quote", "None yet. A second quote takes about 2 working days."],
      ]),
      sign([
        { role: "Owner, K. Brandt", name: null, signedAt: null },
        { role: "For Stadtquartier", name: "Lena Meyer", signedAt: at("19:40") },
      ]),
    ],
  }),
  supplier_order: body({
    number: "SF-315 · PO-1",
    title: "Order",
    dateLine: "Goes out when the owner signs",
    to: { name: "Aufzugtechnik Berger", line: "Service partner for the lift" },
    about: { name: "Door sensor, Lindenstraße 112", line: "Lift 1, built 2014" },
    footer: "Written by Fixie from case SF-315. Held until cost approval CA-1 is signed.",
    sections: [
      facts("What we order", [
        ["Part", "Door sensor, original part, for lift 1"],
        ["Work", "Fitting and test run"],
        ["When", "Tomorrow, 27 November, 9:00"],
        ["On site", "Erik Lange, Building services"],
      ]),
      money("Agreed price", [
        ["Part and fitting", 590],
        ["Call-out", 50],
        ["Not more than", 640],
      ]),
      note(null, ["Please confirm the time by replying to this order. Anything above €640 needs a new approval before the work starts."]),
    ],
  }),
  warranty_claim: body({
    number: "SF-317 · WC-1",
    title: "Warranty claim",
    dateLine: "26 November 2026",
    to: { name: "Heizungsservice Krüger", line: "Serviced this boiler on 5 November" },
    about: { name: "Boiler failed again after 3 weeks", line: "BER-MIT-101, Junkers Cerapur ZSB 14-5" },
    footer: "Drafted by Fixie because the same boiler was serviced 21 days ago. Needs a person’s OK before it is sent.",
    sections: [
      text([
        "You serviced this boiler on 5 November and refilled the pressure. On 26 November it stopped heating again and showed a red light. We believe the fault was not fully repaired and ask you to cover today’s repair under your warranty for the work.",
      ]),
      times("What happened", [
        ["5 Nov", "Service by your technician. Pressure refilled to 1.5 bar."],
        ["26 Nov", "22:31, guest reports no hot water. Pressure at 0.4 bar."],
        ["26 Nov", "23:20, our technician replaced the heating element and found a leaking valve."],
      ]),
      money("What we ask you to cover", [
        ["Heating element and valve", 145],
        ["Work, 1.5 hours at night", 135],
        ["Total", 280],
      ]),
      photos("Attached", ["Pressure gauge at 0.4 bar", "Leaking valve", "Your service report"]),
    ],
  }),
  insurance_notice: body({
    number: "SF-316 · IN-1",
    title: "Notice of water damage",
    dateLine: "26 November 2026",
    to: { name: "[Insurer of the building]", line: "Policy [policy number]" },
    about: { name: "Dishwasher leak", line: "BER-MIT-205, Torstraße 101, 4th floor" },
    footer: "Drafted by Fixie because the playbook asks for a notice whenever water reaches the floor. Needs a person’s OK.",
    sections: [
      facts("What happened", [
        ["Found", "26 November, 18:05, during the check-out clean"],
        ["Cause", "Water under the dishwasher after a cycle. The inlet hose is the likely cause."],
        ["Damage so far", "Laminate swollen over about 1 square metre. No water in the apartment below."],
        ["Done so far", "Water shut off at the valve. Repair planned for 27 November."],
      ]),
      photos("Photos", ["Water under the machine", "Swollen floor"]),
      note("What comes next", ["The repair estimate follows as soon as the technician has seen it. Nobody is staying in the apartment until Saturday."]),
    ],
  }),
  building_notice: body({
    number: "SF-315 · BN-1",
    title: "The lift is out of order",
    dateLine: "26 November 2026, 16:30",
    to: { name: "Guests at Lindenstraße 112", line: "Sent to 3 guests in the app" },
    about: { name: "Lift 1", line: "Expected back tomorrow morning" },
    footer: "Written by Fixie from case SF-315 and sent to every guest in the building.",
    sections: [
      text([
        "We are sorry: the lift in your building stopped working this afternoon. A new part is being fitted tomorrow morning.",
        "Until then, please use the stairs to the left of the entrance. If stairs are a problem for you or you have heavy luggage, tell us in the app and someone will come and help.",
      ]),
    ],
  }),
  apartment_change: body({
    number: "SF-310 · AC-1",
    title: "Change of apartment",
    dateLine: "26 November 2026, 22:45",
    to: { name: "Anna Rossi", line: "Booking R-48251, 4 guests" },
    about: { name: "Your stay moves next door", line: "From BER-KRZ-102 to BER-KRZ-204" },
    footer: "Written by Fixie from case SF-310 when the move was approved. Accepted by the guest in the app.",
    sections: [
      text([
        "The bathroom in your apartment was not clean when you arrived. Instead of making you wait for the cleaning team, we are moving you to an apartment in the same building that is ready now.",
      ]),
      facts("What changes", [
        ["New apartment", "BER-KRZ-204, Oranienstraße 12, 2nd floor, 2 bedrooms"],
        ["Door code", "In your app. The old code stops working at midnight."],
      ]),
      facts("What stays the same", [
        ["Dates", "26 to 29 November 2026"],
        ["Price", "As booked. Nothing extra to pay."],
        ["House rules", "The same as in your booking"],
      ]),
      sign([
        { role: "Guest", name: "Accepted in the app", signedAt: at("22:45") },
        { role: "For Stadtquartier", name: "Lena Meyer", signedAt: at("22:44") },
      ]),
    ],
  }),
  compensation: body({
    number: "SF-317 · CR-1",
    title: "Refund for your stay",
    dateLine: "26 November 2026",
    to: { name: "Mei Rossi", line: "Booking R-48213" },
    about: { name: "An evening without hot water", line: "BER-MIT-101" },
    footer: "Drafted by Fixie from case SF-317 and the playbook. The amount was set by Lena Meyer.",
    sections: [
      text(["You had no hot water from when you told us at 22:31 until the repair at 23:20 on 26 November. We are sorry for that, and we are refunding part of that night."]),
      money("Your refund", [
        ["Night of 26 November", 120],
        ["Refund, 25 percent", 30],
      ]),
      facts("How you get it", [
        ["Paid to", "The card you booked with"],
        ["When", "Within 5 working days"],
      ]),
    ],
  }),
  stay_confirmation: body({
    number: "R-48170 · SC-1",
    title: "Confirmation of stay",
    dateLine: "26 November 2026",
    to: { name: "Anna Nguyen", line: "For her employer" },
    about: { name: "Stay in Vienna", line: "VIE-NEU-101" },
    footer: "Filled in by Fixie from the booking when the guest asked for it. Needs a person’s OK.",
    sections: [
      text(["We confirm that Anna Nguyen stayed with us as follows."]),
      facts(null, [
        ["Address", "Neubaugasse 7, apartment 101, 1070 Vienna"],
        ["From", "23 November 2026"],
        ["To", "27 November 2026, 4 nights"],
        ["Guests", "1"],
        ["Paid", "In full, by card, on 20 November 2026"],
      ]),
      sign([{ role: "For Stadtquartier", name: "Lena Meyer", signedAt: at("21:40") }]),
    ],
  }),
  landlord_confirmation: body({
    number: "R-47902 · LC-1",
    title: "Landlord’s confirmation of moving in",
    dateLine: "Wohnungsgeberbestätigung, section 19 of the Federal Registration Act",
    to: { name: "Lukas Bauer", line: "For the registration office" },
    about: { name: "Moving in on 1 November 2026", line: "MUC-SCH-204" },
    footer: "Filled in by Fixie from the booking and the owner’s details. The owner or an authorised manager has to sign.",
    sections: [
      facts("Home", [
        ["Address", "Schellingstraße 40, apartment 204, 80799 Munich"],
        ["Moved in", "1 November 2026"],
      ]),
      facts("Person registering", [
        ["Name", "Lukas Bauer"],
        ["Others", "Nobody else"],
      ]),
      facts("Landlord", [
        ["Owner", "[Owner’s name and address]"],
        ["Signing for the owner", "Isar Homes GmbH, authorised by the management contract"],
      ]),
      sign([
        { role: "Landlord or authorised manager", name: null, signedAt: null },
        { role: "Place and date", name: "Munich", signedAt: at("12:00") },
      ]),
    ],
  }),
  incident_report: body({
    number: "SF-317 · IR-1",
    title: "Incident report",
    dateLine: "27 November 2026",
    to: { name: "K. Brandt", line: "Owner, BER-MIT-101" },
    about: { name: "No hot water", line: "Fixed in 49 minutes" },
    footer: "Written by Fixie from the record of case SF-317 when the case was closed.",
    sections: [
      text([
        "The boiler in your apartment stopped heating on the evening of 26 November. A technician replaced the heating element and a leaking valve the same night. The guest confirmed that the water is hot again.",
      ]),
      times("What happened", [
        ["22:31", "The guest reported no hot water. The reset from the manual did not help."],
        ["22:33", "Maintenance Berlin took the job."],
        ["23:09", "The technician arrived."],
        ["23:20", "Fixed. The guest confirmed at 23:24."],
      ]),
      money("What it cost", [
        ["Parts", 145],
        ["Work at night", 135],
        ["Total, below your €300 limit", 280],
      ]),
      note("What we are doing about it", [
        "The boiler was serviced three weeks ago, so we have asked the service company to cover the €280. We also checked the hot water again before the next guest arrived at 15:00.",
      ]),
    ],
  }),
  case_file: body({
    number: "SF-317",
    title: "Case file",
    dateLine: "Closed 26 November 2026, 23:24",
    to: { name: "Whoever needs proof", line: "Owner, booking platform, insurer" },
    about: { name: "No hot water", line: "BER-MIT-101 · Mei Rossi, booking R-48213" },
    footer: "Put together by Fixie from the full record of case SF-317. Nothing in it can be changed afterwards.",
    sections: [
      text(["Everything that was said and done in this case, in order, with the people and the times. Use it when someone asks what happened."]),
      facts("In this file", [
        ["Timeline", "14 entries, from the first message to the guest’s confirmation"],
        ["Conversation", "11 messages with the guest, 4 notes inside the team"],
        ["Photos", "2 from the technician"],
        ["Documents", "Repair order, warranty claim, refund, incident report"],
      ]),
      photos("Proof of repair", ["Boiler display after the repair", "Hot tap running"]),
      facts("Confirmed by", [
        ["Technician", "Hannes Haas, 23:20"],
        ["Guest", "Mei Rossi, 23:24, “Yes, it’s hot again, thank you.”"],
      ]),
    ],
  }),
};

/** The cases of the design: the shell's fixture ids (fixtures/cases.ts), so each case panel shows its state. */
export const CASES = {
  wifi: "case_wifi",
  water: "case_water",
  bath: "case_bath",
  keypad: "case_keypad",
  lift: "case_lift",
  /** Only on /dev/docs: the lift after the owner said no. */
  liftDeclined: "case_lift_declined",
  dish: "case_dish",
} as const;

const FIXIE: Actor = { type: "agent", agentId: "fixie" };
const AUDIENCE: Record<DocumentKind, DocumentAudience> = {
  repair_order: "team",
  supplier_order: "supplier",
  warranty_claim: "supplier",
  case_file: "record",
  cost_approval: "owner",
  incident_report: "owner",
  insurance_notice: "insurer",
  compensation: "guest",
  building_notice: "guest",
  apartment_change: "guest",
  stay_confirmation: "guest",
  landlord_confirmation: "guest",
};

let seq = 0;
function doc(
  caseId: string | null,
  kind: DocumentKind,
  status: DocumentStatus,
  title: string,
  line: string,
  opts: { id?: string; body?: Partial<DocumentBody>; createdAt?: string; sentAt?: string; signedAt?: string; unitId?: string } = {},
): Document {
  seq += 1;
  const createdAt = opts.createdAt ?? at("22:00");
  return {
    id: opts.id ?? `doc_${String(seq).padStart(2, "0")}_${kind}`,
    caseId,
    unitId: opts.unitId ?? null,
    kind,
    status,
    audience: AUDIENCE[kind],
    title,
    line,
    body: { ...PAPERS[kind], ...opts.body },
    createdBy: FIXIE,
    createdAt,
    updatedAt: createdAt,
    sentAt: opts.sentAt ?? null,
    signedAt: opts.signedAt ?? null,
    decidedBy: null,
    remindedAt: null,
  };
}

/** Every document, in the order each case lists them. */
export const documents: Document[] = [
  // docs: No hot water, Mei Rossi. A warranty claim waits for the viewer's OK.
  doc(CASES.water, "warranty_claim", "needs_ok", "Warranty claim to the service company", "This boiler was serviced 3 weeks ago. Fixie drafted a claim so they pay for tonight’s repair, €280.", { createdAt: at("23:21") }),
  doc(CASES.water, "repair_order", "sent", "Repair order", "Sent to Maintenance Berlin at 22:33.", { createdAt: at("22:33"), sentAt: at("22:33") }),
  doc(CASES.water, "compensation", "draft", "Refund for Mei", "Fixie suggests €30 (25 percent of one night). You set the amount.", { createdAt: at("22:40") }),
  doc(CASES.water, "incident_report", "planned", "Incident report for the owner", "Fixie writes it when the case closes."),
  doc(CASES.water, "case_file", "planned", "Case file", "The full record with photos, as proof."),
  // docs-sign / docs-open: the lift. The owner has not signed the cost approval.
  // The id the case fixture's Fix tab reminds by ("Remind the owner").
  doc(CASES.lift, "cost_approval", "waiting_signature", "Cost approval, €640", "Sent to K. Brandt at 19:40. Not signed yet. Nothing can be ordered until it is.", { id: "doc_lift_cost", createdAt: at("19:40"), sentAt: at("19:40") }),
  doc(CASES.lift, "supplier_order", "draft", "Order for the door sensor", "Ready. Goes to the supplier the moment the owner signs.", { createdAt: at("19:40") }),
  doc(CASES.lift, "building_notice", "sent", "Notice to guests in the building", "Sent to 3 guests at 16:30.", { createdAt: at("16:30"), sentAt: at("16:30") }),
  // docs-declined: the owner said no to the lift's cost approval (status from the coming contract).
  doc(CASES.liftDeclined, "cost_approval", "declined", "Cost approval, €640", "K. Brandt declined at 20:15: “Please get a second quote first.”", { createdAt: at("19:40"), sentAt: at("19:40") }),
  // Withdrawn by Fixie itself (not by a person): no "Write it again"; it comes back with its reason.
  {
    ...doc(CASES.liftDeclined, "supplier_order", "dismissed", "Order for the door sensor", "Withdrawn by Fixie: the owner declined the cost approval.", { createdAt: at("19:40") }),
    decidedBy: { type: "agent", agentId: "fixie" },
  },
  doc(CASES.liftDeclined, "building_notice", "sent", "Notice to guests in the building", "Sent to 3 guests at 16:30.", { createdAt: at("16:30"), sentAt: at("16:30") }),
  // docs-draft: Wi-Fi down, Anna Nguyen asked for a stay confirmation.
  doc(CASES.wifi, "stay_confirmation", "needs_ok", "Stay confirmation for Anna’s employer", "Anna asked for it at 21:40. Fixie filled it in from her booking.", { createdAt: at("21:40") }),
  // docs-moved: the dirty bathroom; Anna Rossi was moved.
  // After a move the paper is a draft: the move already posted the new address; a person may send it.
  doc(CASES.bath, "apartment_change", "draft", "Change of apartment", "Same dates, same price, new door code. The new address is already in Anna’s chat.", { createdAt: at("22:44"), sentAt: at("22:44"), signedAt: at("22:45") }),
  doc(CASES.bath, "repair_order", "sent", "Cleaning order", "Sent to Cleaning Berlin at 22:24, with Anna’s two photos.", {
    createdAt: at("22:24"),
    sentAt: at("22:24"),
    body: {
      number: "SF-310 · RO-1",
      title: "Cleaning order",
      dateLine: "26 November 2026, 22:24",
      to: { name: "Cleaning Berlin", line: "Accepted by Marta Kowalski" },
      about: { name: "Bathroom not clean", line: "BER-KRZ-102, Oranienstraße 12" },
      footer: "Written by Fixie from case SF-310 when the team was assigned.",
      sections: [
        facts("The job", [
          ["Problem", "Hair in the shower and no towels. The guests arrived at 22:15."],
          ["Bring", "Fresh towels for 4 guests"],
          ["Fix by", "23:39 tonight. Four guests are in the apartment, two of them small children."],
        ]),
        photos("From the guest", ["Shower", "Towel rail"]),
      ],
    },
  }),
  // Anna was moved, so the case closed for her; the cleaning goes on, and the report waits for it.
  doc(CASES.bath, "incident_report", "planned", "Incident report for the owner", "Fixie writes it when the work is done."),
  // docs-insurance: the dishwasher leak, found by the cleaner.
  doc(CASES.dish, "insurance_notice", "needs_ok", "Notice of water damage to the insurer", "Water reached the floor, so the playbook asks for a notice. Fixie filled it in with the two photos from the cleaner.", { createdAt: at("18:10") }),
  doc(CASES.dish, "repair_order", "draft", "Repair order", "Waits until someone takes the job.", {
    createdAt: at("18:05"),
    body: {
      number: "SF-316 · RO-1",
      dateLine: "Goes out when someone takes the job",
      to: { name: "Maintenance Berlin", line: "Not taken yet" },
      about: { name: "Dishwasher leaks", line: "BER-MIT-205, Torstraße 101, 4th floor" },
      footer: "Written by Fixie from case SF-316. Held until someone takes the job.",
      sections: [
        facts("The job", [
          ["Problem", "Water under the dishwasher after the cycle. The inlet hose is the likely cause."],
          ["Found", "At the check-out clean, 18:05"],
          ["Fix by", "Tomorrow 12:00. Nobody stays here until Saturday."],
        ]),
        facts("Money", [
          ["Without asking", "Parts and work up to €300"],
          ["Above that", "Send an estimate on the job. The owner has to approve first."],
        ]),
      ],
    },
  }),
  // docs-closed: the keypad, Isar Homes.
  doc(CASES.keypad, "incident_report", "sent", "Incident report for Isar Homes", "Keypad reset, 40 minutes from report to fixed, no cost.", {
    createdAt: at("21:55"),
    sentAt: at("21:55"),
    body: {
      number: "SF-312 · IR-1",
      issuer: "Isar Homes GmbH",
      dateLine: "26 November 2026",
      to: { name: "Isar Homes", line: "Manager, MUC-SCH-102" },
      about: { name: "Keypad rejects code", line: "Fixed in 40 minutes" },
      footer: "Written by Fixie from the record of case SF-312 when the case was closed.",
      sections: [
        text(["The keypad at MUC-SCH-102 did not accept the guest’s code. David reset it on site. The guest confirmed she was in."]),
        times("What happened", [
          ["21:12", "The guest reported the keypad does not accept her code."],
          ["21:13", "Isar Homes Maintenance took the job."],
          ["21:30", "David arrived."],
          ["21:50", "Fixed. The guest confirmed at 21:52."],
        ]),
        money("What it cost", [["Total", 0]]),
      ],
    },
  }),
  doc(CASES.keypad, "case_file", "filed", "Case file", "The full record with 2 photos from David and Yuki’s confirmation.", { createdAt: at("21:55") }),
  // Apartment papers, not tied to a case. The management contract is not a kind Fixie writes;
  // `case_file` (a record) stands in for it until the api says how contracts are listed.
  doc(null, "case_file", "signed", "Management contract", "Signed by K. Brandt and Stadtquartier on 14 December 2024.", {
    unitId: "unit_ber_mit_101",
    createdAt: at("12:00", -712),
    signedAt: at("12:00", -712),
    body: {
      number: "MC-BER-MIT-101",
      title: "Management contract",
      dateLine: "Signed 14 December 2024",
      to: { name: "K. Brandt", line: "Owner of BER-MIT-101" },
      about: { name: "Short-term letting and upkeep", line: "BER-MIT-101, Torstraße 101, 2nd floor" },
      footer: "The terms Fixie decides by. Kept on file.",
      sections: [
        facts("Terms", [
          ["Runs until", "31 December 2027. Renews for a year unless cancelled 3 months before."],
          ["Repairs", "Up to €300 without asking. Above that, the owner signs first."],
          ["Emergencies", "Water, gas, no heating in winter: act first, tell the owner within 24 hours."],
          ["Who pays", "Wear and tear: the owner. Damage by a guest: the guest’s deposit first."],
        ]),
        sign([
          { role: "Owner", name: "K. Brandt", signedAt: at("12:00", -712) },
          { role: "For Stadtquartier", name: "Lena Meyer", signedAt: at("12:00", -712) },
        ]),
      ],
    },
  }),
  doc(null, "incident_report", "sent", "Incident report, blown fuse", "Sent to the owner today at 18:45.", {
    unitId: "unit_ber_mit_101",
    createdAt: at("18:45"),
    sentAt: at("18:45"),
    body: {
      number: "SF-301 · IR-1",
      dateLine: "26 November 2026",
      about: { name: "Blown fuse in the kitchen", line: "Fixed in 70 minutes" },
      footer: "Written by Fixie from the record of case SF-301 when the case was closed.",
      sections: [
        text(["The kitchen circuit tripped this afternoon when the kettle and the oven ran together. Maintenance reset the fuse and checked the sockets. Nothing was damaged."]),
        money("What it cost", [["Total, below your €300 limit", 0]]),
      ],
    },
  }),
  doc(null, "case_file", "filed", "Service report, boiler", "From Heizungsservice Krüger, 5 November.", {
    unitId: "unit_ber_mit_101",
    createdAt: at("11:00", -21),
    body: {
      number: "SR-1105",
      issuer: "Heizungsservice Krüger",
      title: "Service report",
      dateLine: "5 November 2026",
      to: { name: "Stadtquartier Apartments", line: "For BER-MIT-101" },
      about: { name: "Yearly boiler service", line: "Junkers Cerapur ZSB 14-5" },
      footer: "Filed by Fixie from the service company’s email.",
      sections: [facts("Done", [["Pressure", "Refilled to 1.5 bar"], ["Burner", "Cleaned, flame checked"], ["Next service", "November 2027"]])],
    },
  }),
  doc(null, "landlord_confirmation", "waiting_signature", "Landlord’s confirmation for Lukas Bauer", "For the registration office. Waits for Isar Homes to sign.", { unitId: "unit_muc_sch_204", createdAt: at("12:00") }),
];

export const summary = ({ body: _body, ...rest }: Document): DocumentSummary => rest;

/** Set `sessionStorage["stayfix-fixture-fail"] = "1"` to see how a failed write looks. */
const failing = () => typeof sessionStorage !== "undefined" && sessionStorage.getItem("stayfix-fixture-fail") === "1";

/** The api's bounds for a refund: €1 to €1,000. */
const REFUND = { min: 100, max: 100_000 };

/** A decision, as the api takes it: send (a compensation from its draft, with the amount), dismiss, remind. */
/** Kinds a person sends from their draft (the rest wait for an OK first), as the api says. */
const SENDS_FROM_DRAFT = new Set<DocumentKind>(["compensation", "incident_report", "apartment_change"]);
/** Set `sessionStorage["stayfix-fixture-rewrite"] = "1"`: the next send finds the record changed (409), once. */
const rewriteNext = () => typeof sessionStorage !== "undefined" && sessionStorage.getItem("stayfix-fixture-rewrite") === "1";

/** A decision as the api takes it (apps/api/src/documents/documents.service.ts), with its refusals. */
function decideFixture(id: string, { decision, amountCents }: { decision: "send" | "dismiss" | "remind"; amountCents?: number }, who: Actor): Document {
  if (failing()) throw new ApiError(0, "No connection");
  const found = documents.find((x) => x.id === id);
  if (!found) throw new ApiError(404, `No document ${id}`);
  // The calm scenario's lift is served as signed: decide on what the person sees.
  const d = Object.assign(found, asServed(found));
  const time = clock(NOW);
  const word = d.status.replace("_", " ");
  if (decision === "remind") {
    if (d.status !== "waiting_signature") throw new ApiError(409, `Only a document waiting for a signature can be reminded; this one is ${word}`);
    d.remindedAt = NOW;
    d.line = `Sent to ${d.body.to.name}${d.sentAt ? ` at ${clock(d.sentAt)}` : ""}. Not signed yet. Reminded at ${time}.`;
  } else if (decision === "dismiss") {
    if (!["needs_ok", "planned", "draft"].includes(d.status)) throw new ApiError(409, `This document is ${word}; it cannot be dismissed`);
    d.status = "dismissed";
    d.line = `Not needed, said ${"name" in who ? who.name : "a colleague"} at ${time}.`;
  } else {
    if (d.status !== "needs_ok" && !(d.status === "draft" && SENDS_FROM_DRAFT.has(d.kind))) throw new ApiError(409, `Only a document that needs an OK can be sent; this one is ${word}`);
    if (d.kind === "compensation" && !amountCents) throw new ApiError(400, "Set the amount (amountCents) to send a refund");
    if (amountCents !== undefined && (amountCents < REFUND.min || amountCents > REFUND.max)) throw new ApiError(400, "A refund is between €1 and €1,000");
    // The paper would carry a placeholder: refused with the reason (422), as the api does.
    if (d.kind === "insurance_notice" && d.body.to.name.startsWith("["))
      throw new ApiError(422, "The insurer of BER-MIT-205 is not on file. Add it to the owner's terms first.");
    if (rewriteNext()) {
      sessionStorage.removeItem("stayfix-fixture-rewrite");
      d.line = `${d.line.replace(/ Written again at .*$/, "")} Written again at ${time}.`;
      d.body = { ...d.body, dateLine: `${d.body.dateLine} (written again at ${time})` };
      remember();
      throw new ApiError(409, "The record changed since this was written. Read it again.");
    }
    if (d.kind === "compensation") {
      // The paper says the amount that was sent.
      for (const sec of d.body.sections) if (sec.kind === "money" && sec.rows.length) sec.rows[sec.rows.length - 1]!.cents = amountCents!;
    }
    d.status = "sent";
    d.sentAt = NOW;
    d.line = d.kind === "compensation" ? `${formatCents(amountCents!)} sent to ${d.body.to.name.split(" ")[0]} at ${time}.` : `Sent to ${d.body.to.name} at ${time}.`;
  }
  d.decidedBy = who;
  d.updatedAt = NOW;
  remember();
  return d;
}

/**
 * At most one live document per case and kind: asking again rewrites it (also one a person
 * dismissed). A compensation starts as a draft, the amount is set when it is sent.
 */
function requestFixture(caseId: string, kind: DocumentKind): Document {
  if (failing()) throw new ApiError(0, "No connection");
  const status: DocumentStatus = kind === "compensation" ? "draft" : "needs_ok";
  const line = kind === "compensation" ? "Fixie suggests €30 (25 percent of one night). You set the amount." : "You asked for it just now. Fixie filled it in from the record.";
  const same = documents.find((d) => d.caseId === caseId && d.kind === kind);
  if (same) {
    if (same.status === "dismissed" && same.decidedBy?.type !== "staff") throw new ApiError(409, "Fixie withdrew it because its work is gone; it comes back by itself when the work does");
    Object.assign(same, { status, line, updatedAt: NOW, sentAt: null, decidedBy: null });
    remember();
    return same;
  }
  const d = doc(caseId, kind, status, PAPERS[kind].title, line, { createdAt: NOW });
  documents.push(d);
  remember();
  return d;
}

/**
 * Decisions made with fixtures stay for the session (a reload does not bring "Needs your OK" back):
 * the store is kept in sessionStorage after every write and read back when the module loads.
 */
const KEPT = "stayfix-fixture-documents";
function remember() {
  try {
    sessionStorage.setItem(KEPT, JSON.stringify(documents));
  } catch {
    // Storage blocked: decisions last until the page reloads.
  }
}
try {
  const kept = typeof sessionStorage === "undefined" ? null : sessionStorage.getItem(KEPT);
  if (kept) documents.splice(0, documents.length, ...(JSON.parse(kept) as Document[]));
} catch {
  // Unreadable: start from the design's documents.
}

/** In the calm scenario the owner has signed the lift's cost approval (fixtures/cases.ts `LIFT_APPROVED`). */
function asServed(d: Document): Document {
  if (FIXTURE_SCENARIO !== "calm" || d.caseId !== CASES.lift) return d;
  if (d.kind === "cost_approval") return { ...d, status: "signed", signedAt: at("20:15"), line: "K. Brandt signed in the owner portal at 20:15." };
  // Once the owner signs, the order waits for a person's OK (nothing leaves without one).
  if (d.kind === "supplier_order" && d.status === "draft") return { ...d, status: "needs_ok", line: "The owner signed at 20:15. The order to Aufzugtechnik Berger waits for your OK." };
  return d;
}

/** A case's documents for its detail (`PanelCase.documents`), as the list endpoint gives them. */
export const documentsFor = (caseId: string): DocumentSummary[] => documents.filter((d) => d.caseId === caseId).map((d) => summary(asServed(d)));

const me = (): Actor => ({ type: "staff", staffId: ME.id, name: ME.name });

export const fixtureRoutes: FixtureRoute[] = withScenario([
  {
    empty: { documents: [] },
    path: /^\/cases\/([^/]+)\/documents$/,
    handle: ([, id]) => {
      if (id === "case_missing") throw new ApiError(500, "The documents could not be loaded.");
      return { documents: structuredClone(documentsFor(id!)) };
    },
  },
  { method: "POST", path: /^\/cases\/([^/]+)\/documents$/, handle: ([, id], { body }) => structuredClone(requestFixture(id!, body.kind as DocumentKind)) },
  {
    path: /^\/documents\/([^/]+)$/,
    handle: ([, id]) => {
      const d = documents.find((x) => x.id === id);
      if (!d) throw new ApiError(404, "Document not found");
      return structuredClone(asServed(d));
    },
  },
  {
    method: "POST",
    // Documents as verbs: /send (with its amount), /dismiss, /remind.
    path: /^\/documents\/([^/]+)\/(send|dismiss|remind)$/,
    handle: ([, id, verb], { body }) => structuredClone(decideFixture(id!, { ...(body as { amountCents?: number }), decision: verb as "send" | "dismiss" | "remind" }, me())),
  },
]);
