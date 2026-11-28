import { DocumentBody, DocumentKind } from "@stayfix/contracts";
import { describe, expect, it } from "vitest";
import * as T from "../src/index.js";
import { writeDocument, type DocumentInput, type FactsByKind, type PlaceFacts } from "../src/index.js";

/** Every template the tests call, with the last facts it was called with (checked once more at the end). */
const used = new Map<DocumentKind, unknown>();
function recorded<K extends DocumentKind>(kind: K, template: (f: FactsByKind[K]) => DocumentBody) {
  return (f: FactsByKind[K]) => {
    used.set(kind, f);
    return template(f);
  };
}
const repairOrder = recorded("repair_order", T.repairOrder);
const costApproval = recorded("cost_approval", T.costApproval);
const supplierOrder = recorded("supplier_order", T.supplierOrder);
const warrantyClaim = recorded("warranty_claim", T.warrantyClaim);
const insuranceNotice = recorded("insurance_notice", T.insuranceNotice);
const buildingNotice = recorded("building_notice", T.buildingNotice);
const apartmentChange = recorded("apartment_change", T.apartmentChange);
const compensation = recorded("compensation", T.compensation);
const stayConfirmation = recorded("stay_confirmation", T.stayConfirmation);
const landlordConfirmation = recorded("landlord_confirmation", T.landlordConfirmation);
const incidentReport = recorded("incident_report", T.incidentReport);
const caseFile = recorded("case_file", T.caseFile);

/**
 * Pinned against the reference content (the sample evening, Thursday 26 November 2026 in Berlin). Where the record has no such fact
 * (a parts breakdown in someone's words, "at home until 23:30") the test says so.
 */

const tz = "Europe/Berlin";
// Times on the sample evening (CET, UTC+1).
const at = (hhmm: string, day = "2026-11-26") => new Date(`${day}T${hhmm}:00+01:00`).toISOString();
const base = { issuer: "Stadtquartier", timeZone: tz, now: at("22:50") };

const mitte101: PlaceFacts = { unitCode: "BER-MIT-101", address: "Torstraße 101, 10115 Berlin", floor: 2, wholeBuilding: false };
const linden: PlaceFacts = { unitCode: "BER-LIN-401", address: "Lindenstraße 112, 10969 Berlin", floor: 4, wholeBuilding: true };

/** Sections by heading; checks the body against the contract on the way. */
function sectionsOf(body: DocumentBody) {
  expect(DocumentBody.parse(body)).toEqual(body);
  return Object.fromEntries(body.sections.map((s) => [("heading" in s && s.heading) || s.kind, s]));
}

describe("repair order", () => {
  const facts = {
    ...base,
    caseNumber: "SF-317",
    sentAt: at("22:33"),
    team: "Maintenance Berlin",
    acceptedBy: "Hannes Haas",
    problemTitle: "No hot water",
    place: mitte101,
    problem: "No hot water. The boiler shows a red light. The guest tried the reset once, it did not help.",
    appliance: { model: "Junkers Cerapur ZSB 14-5", location: "in the hallway behind the mirror door", lastServicedAt: at("10:00", "2026-11-05"), servicedBy: null },
    fixBy: at("00:31", "2026-11-27"),
    guest: { name: "Mei Rossi", guests: 2 },
    access: "Key box left of the entrance.",
    approvalLimitEur: 300,
    emergencyRule: null,
    whenDone: "Mark the job done and add two photos: the boiler display and the hot tap running.",
  };

  it("says the job, getting in and the money as on the reference paper", () => {
    const body = repairOrder(facts);
    expect(body).toMatchObject({
      title: "Repair order",
      number: "SF-317 · RO-1",
      dateLine: "26 November 2026, 22:33",
      to: { name: "Maintenance Berlin", line: "Accepted by Hannes Haas" },
      about: { name: "No hot water", line: "BER-MIT-101, Torstraße 101, 2nd floor" },
      footer: "Written by Fixie from case SF-317 when the team was assigned.",
    });
    const s = sectionsOf(body);
    expect(s["The job"]).toEqual({
      kind: "facts",
      heading: "The job",
      rows: [
        { label: "Problem", value: "No hot water. The boiler shows a red light. The guest tried the reset once, it did not help." },
        { label: "Appliance", value: "Junkers Cerapur ZSB 14-5, in the hallway behind the mirror door" },
        // The record knows when, not what was done: "pressure refilled" is not in it.
        { label: "Last time", value: "Serviced on 5 November" },
        { label: "Fix by", value: "00:31 tonight. A guest is in the apartment." },
      ],
    });
    expect(s["Getting in"]).toMatchObject({
      rows: [
        { label: "Guest", value: "Mei Rossi, 2 guests." },
        { label: "If nobody is home", value: "Key box left of the entrance. Ask the team for the code." },
      ],
    });
    expect(s["Money"]).toMatchObject({
      rows: [
        { label: "Without asking", value: "Parts and work up to €300" },
        { label: "Above that", value: "Send an estimate on the job. The owner has to approve first." },
      ],
    });
    expect(s["When you are done"]).toEqual({ kind: "note", heading: "When you are done", lines: [facts.whenDone] });
  });

  it("is a draft until someone takes the job, and leaves out what a team case does not have", () => {
    const body = repairOrder({ ...facts, sentAt: null, acceptedBy: null, guest: null, fixBy: null, appliance: null });
    expect(body.to.line).toBe("Nobody has taken it yet");
    expect(body.dateLine).toBe("26 November 2026, 22:50");
    expect(body.footer).toBe("Written by Fixie from case SF-317. It goes out when someone takes the job.");
    expect(sectionsOf(body)["The job"]).toMatchObject({ rows: [{ label: "Problem" }] });
    expect(sectionsOf(body)["Getting in"]).toMatchObject({ rows: [{ label: "If nobody is home" }] });
  });
});

describe("cost approval", () => {
  const facts = {
    ...base,
    caseNumber: "SF-315",
    owner: { name: "K. Brandt", limitEur: 300 },
    problemTitle: "Lift out of order",
    place: linden,
    reason: "The lift at Lindenstraße 112 stopped working today. The door sensor is broken and has to be replaced.",
    costs: [
      { label: "Door sensor, original part", cents: 41000 },
      { label: "Fitting, 2 hours", cents: 18000 },
      { label: "Call-out", cents: 5000 },
    ],
    totalCents: 64000,
    requestedAt: at("19:40"),
    requestedBy: "Lena Meyer",
    checkedBy: "Lena Meyer",
    arrivals: { count: 2, firstAt: at("15:00", "2026-11-27") },
    blocked: true,
    decision: null,
  };

  it("asks the owner with the costs, why now and a place to sign", () => {
    const body = costApproval(facts);
    expect(body).toMatchObject({
      title: "Cost approval",
      number: "SF-315 · CA-1",
      dateLine: "26 November 2026, 19:40",
      to: { name: "K. Brandt", line: "Owner, Lindenstraße 112" },
      about: { name: "Lift out of order", line: "Lindenstraße 112, whole building" },
      footer: "Written by Fixie from case SF-315 and the management contract. Checked by Lena Meyer.",
    });
    const [intro, costs, why, sign] = body.sections;
    // The reference names the contract's section; the owner's terms on file do not have it.
    expect(intro).toEqual({
      kind: "text",
      heading: null,
      paragraphs: [
        "The lift at Lindenstraße 112 stopped working today. The door sensor is broken and has to be replaced. Your management contract says repairs above €300 need your approval, so we are asking before we order.",
      ],
    });
    expect(costs).toEqual({
      kind: "money",
      heading: "What it costs",
      rows: [
        { label: "Door sensor, original part", cents: 41000 },
        { label: "Fitting, 2 hours", cents: 18000 },
        { label: "Call-out", cents: 5000 },
        { label: "Total", cents: 64000 },
      ],
    });
    expect(why).toMatchObject({ heading: "Why now", rows: [{ label: "Guests", value: "2 bookings arrive tomorrow." }, { label: "If we wait" }, { label: "Other quote", value: "None yet. A second quote takes about 2 working days." }] });
    expect(sign).toEqual({
      kind: "signatures",
      rows: [
        { role: "Owner, K. Brandt", name: null, signedAt: null },
        { role: "For Stadtquartier", name: "Lena Meyer", signedAt: at("19:40") },
      ],
    });
  });

  it("carries the owner's signature, or their no with the note", () => {
    const signed = costApproval({ ...facts, decision: { approved: true, at: at("20:15"), note: null } });
    expect(signed.sections.at(-1)).toMatchObject({ rows: [{ name: "K. Brandt", signedAt: at("20:15") }, {}] });
    const declined = costApproval({ ...facts, decision: { approved: false, at: at("20:15"), note: "Get a second quote" } });
    expect(sectionsOf(declined)["Your answer"]).toEqual({ kind: "note", heading: "Your answer", lines: ["You declined on 26 November 2026, 20:15: Get a second quote"] });
    expect(declined.sections.at(-1)).toMatchObject({ rows: [{ name: null, signedAt: null }, {}] });
  });
});

describe("supplier order", () => {
  const facts = {
    ...base,
    caseNumber: "SF-315",
    supplier: { name: "Aufzugtechnik Berger", line: "Service partner for the lift" },
    problemTitle: "Door sensor",
    place: linden,
    work: "Fitting and test run",
    when: at("09:00", "2026-11-27"),
    onSite: "Erik Lange, Building services",
    costs: [
      { label: "Part and fitting", cents: 59000 },
      { label: "Call-out", cents: 5000 },
    ],
    maxCents: 64000,
    signedAt: null,
    sentAt: null,
  };

  it("is held until the owner signs", () => {
    const body = supplierOrder(facts);
    expect(body).toMatchObject({
      title: "Order",
      number: "SF-315 · PO-1",
      dateLine: "Goes out when the owner signs",
      to: { name: "Aufzugtechnik Berger", line: "Service partner for the lift" },
      about: { name: "Door sensor, Lindenstraße 112" },
      footer: "Written by Fixie from case SF-315. Held until cost approval CA-1 is signed.",
    });
    expect(sectionsOf(body)["Agreed price"]).toEqual({
      kind: "money",
      heading: "Agreed price",
      rows: [
        { label: "Part and fitting", cents: 59000 },
        { label: "Call-out", cents: 5000 },
        { label: "Not more than", cents: 64000 },
      ],
    });
    expect(body.sections.at(-1)).toEqual({
      kind: "note",
      heading: null,
      lines: ["Please confirm the time by replying to this order. Anything above €640 needs a new approval before the work starts."],
    });
  });

  it("goes out when a person sends it after the cost approval is signed", () => {
    const body = supplierOrder({ ...facts, signedAt: at("20:15"), sentAt: at("20:15"), supplier: null });
    expect(body.dateLine).toBe("26 November 2026, 20:15");
    expect(body.to).toEqual({ name: "[Supplier]", line: "Chosen by the team" });
    expect(body.footer).toBe("Written by Fixie from case SF-315 after cost approval CA-1 was signed.");
  });
});

describe("warranty claim", () => {
  it("asks the company that serviced the boiler 21 days ago to cover the repair", () => {
    const body = warrantyClaim({
      ...base,
      caseNumber: "SF-317",
      servicedBy: "Heizungsservice Krüger",
      servicedAt: at("10:00", "2026-11-05"),
      appliance: { name: "boiler", model: "Junkers Cerapur ZSB 14-5" },
      place: mitte101,
      reportedAt: at("22:31"),
      problem: "It stopped heating again and showed a red light",
      timeline: [
        { at: at("22:31"), text: "Guest reports no hot water" },
        { at: at("23:20"), text: "Our technician replaced the heating element and found a leaking valve" },
      ],
      costs: [
        { label: "Heating element and valve", cents: 14500 },
        { label: "Work, 1.5 hours at night", cents: 13500 },
      ],
      totalCents: 28000,
      photos: [{ attachmentId: "att_1", caption: "Pressure gauge at 0.4 bar" }],
      sentBy: null,
    });
    expect(body).toMatchObject({
      title: "Warranty claim",
      number: "SF-317 · WC-1",
      dateLine: "26 November 2026",
      to: { name: "Heizungsservice Krüger", line: "Serviced this boiler on 5 November" },
      about: { name: "Boiler failed again after 3 weeks", line: "BER-MIT-101, Junkers Cerapur ZSB 14-5" },
      footer: "Drafted by Fixie because the same boiler was serviced 21 days ago. Needs a person’s OK before it is sent.",
    });
    expect(body.sections[0]).toEqual({
      kind: "text",
      heading: null,
      paragraphs: [
        "You serviced this boiler on 5 November. On 26 November it failed again: it stopped heating again and showed a red light. We believe the fault was not fully repaired and ask you to cover today’s repair under your warranty for the work.",
      ],
    });
    expect(sectionsOf(body)["What happened"]).toEqual({
      kind: "times",
      heading: "What happened",
      rows: [
        { when: "5 Nov", text: "Service by your technician." },
        { when: "26 Nov", text: "22:31, guest reports no hot water." },
        { when: "26 Nov", text: "23:20, our technician replaced the heating element and found a leaking valve." },
      ],
    });
    expect(sectionsOf(body)["What we ask you to cover"]).toMatchObject({ kind: "money", rows: [{}, {}, { label: "Total", cents: 28000 }] });
    expect(sectionsOf(body)["Attached"]).toMatchObject({ kind: "photos", items: [{ attachmentId: "att_1" }] });
  });
});

describe("insurance notice", () => {
  const facts = {
    ...base,
    caseNumber: "SF-316",
    title: "Notice of water damage",
    why: "whenever water reaches the floor",
    requestedBy: null,
    problemTitle: "Dishwasher leak",
    place: { unitCode: "BER-MIT-205", address: "Torstraße 101, 10115 Berlin", floor: 4, wholeBuilding: false },
    foundAt: at("18:05"),
    foundHow: "during the check-out clean",
    foundBy: "team" as const,
    cause: "Water under the dishwasher after a cycle. The inlet hose is the likely cause.",
    damage: null,
    doneSoFar: null,
    photos: [
      { attachmentId: "a1", caption: "Water under the machine" },
      { attachmentId: "a2", caption: "Swollen floor" },
    ],
    emptyUntil: at("15:00", "2026-11-28"),
    insurer: null,
    sentBy: null,
  };

  it("tells the insurer what happened, and leaves out what the record does not know", () => {
    const body = insuranceNotice(facts);
    expect(body).toMatchObject({
      title: "Notice of water damage",
      number: "SF-316 · IN-1",
      dateLine: "26 November 2026",
      to: { name: "[Insurer of the building]", line: "Policy [policy number]" },
      about: { name: "Dishwasher leak", line: "BER-MIT-205, Torstraße 101, 4th floor" },
      footer: "Drafted by Fixie because the playbook asks for a notice whenever water reaches the floor. Needs a person’s OK.",
    });
    expect(body.sections[0]).toMatchObject({
      rows: [
        { label: "Found", value: "26 November, 18:05, during the check-out clean" },
        { label: "Cause", value: "Water under the dishwasher after a cycle. The inlet hose is the likely cause." },
      ],
    });
    expect(sectionsOf(body)["What comes next"]).toEqual({
      kind: "note",
      heading: "What comes next",
      lines: ["The repair estimate follows as soon as the technician has seen it. Nobody is staying in the apartment until Saturday."],
    });
  });

  it("says who asked when no playbook did", () => {
    const body = insuranceNotice({ ...facts, title: null, why: null, requestedBy: "Lena Meyer" });
    expect(body.title).toBe("Notice of damage");
    expect(body.footer).toBe("Drafted by Fixie because Lena Meyer asked for it. Needs a person’s OK.");
  });
});

it("building notice: every guest in the building hears it", () => {
  const body = buildingNotice({
    ...base,
    caseNumber: "SF-315",
    problemTitle: "The lift is out of order",
    address: "Lindenstraße 112, 10969 Berlin",
    apartmentsTold: 3,
    since: at("14:10"),
    sentAt: at("16:30"),
    expectedBack: at("10:00", "2026-11-27"),
  });
  expect(body).toEqual({
    issuer: "Stadtquartier",
    number: "SF-315 · BN-1",
    title: "The lift is out of order",
    dateLine: "26 November 2026, 16:30",
    to: { name: "Guests at Lindenstraße 112", line: "Sent in the app to the guests of 3 apartments" },
    about: { name: "Lindenstraße 112", line: "Expected back by 10:00 tomorrow" },
    sections: [
      {
        kind: "text",
        heading: null,
        paragraphs: [
          "We are sorry: the lift is out of order in your building since 14:10 today. We expect it to be fixed by 10:00 tomorrow.",
          "If this is a problem for you, tell us in the app and someone will come and help.",
        ],
      },
    ],
    footer: "Written by Fixie from case SF-315 and sent to every guest in the building.",
  });
});

it("apartment change: same dates, same price, a new apartment", () => {
  const body = apartmentChange({
    ...base,
    caseNumber: "SF-310",
    guest: { name: "Anna Rossi", bookingCode: "R-48251", guests: 4 },
    fromUnitCode: "BER-KRZ-102",
    to: { unitCode: "BER-KRZ-204", address: "Oranienstraße 12, 10999 Berlin", floor: 2, bedrooms: 2 },
    sameBuilding: true,
    reason: "The bathroom in your apartment was not clean when you arrived",
    checkIn: at("15:00"),
    checkOut: at("11:00", "2026-11-29"),
    movedAt: at("22:45"),
    movedBy: "Lena Meyer",
    acceptedAt: at("22:45"),
  });
  expect(body).toMatchObject({
    title: "Change of apartment",
    number: "SF-310 · AC-1",
    dateLine: "26 November 2026, 22:45",
    to: { name: "Anna Rossi", line: "Booking R-48251, 4 guests" },
    about: { name: "Your stay moves next door", line: "From BER-KRZ-102 to BER-KRZ-204" },
    footer: "Written by Fixie from case SF-310 when the move was approved. Accepted by the guest in the app.",
  });
  const s = sectionsOf(body);
  expect(s["What changes"]).toMatchObject({ rows: [{ label: "New apartment", value: "BER-KRZ-204, Oranienstraße 12, 2nd floor, 2 bedrooms" }, { label: "Door code" }] });
  expect(s["What stays the same"]).toMatchObject({
    rows: [
      { label: "Dates", value: "26 to 29 November 2026" },
      { label: "Price", value: "As booked. Nothing extra to pay." },
      { label: "House rules", value: "The same as in your booking" },
    ],
  });
  expect(body.sections.at(-1)).toEqual({
    kind: "signatures",
    rows: [
      { role: "Guest", name: "Anna Rossi", signedAt: at("22:45") },
      { role: "For Stadtquartier", name: "Lena Meyer", signedAt: at("22:45") },
    ],
  });
});

describe("compensation", () => {
  const facts = {
    ...base,
    caseNumber: "SF-317",
    guest: { name: "Mei Rossi", bookingCode: "R-48213" },
    unitCode: "BER-MIT-101",
    problemTitle: "No hot water",
    from: at("22:31"),
    fixedAt: at("23:20"),
    nightCents: 12000,
    percent: 25,
    amountCents: 3000,
    setBy: "Lena Meyer",
    sent: true,
  };

  it("refunds part of the night, as a person set it", () => {
    const body = compensation({ ...facts, statement: "You had no hot water." });
    expect(body).toMatchObject({
      title: "Refund for your stay",
      number: "SF-317 · CR-1",
      to: { name: "Mei Rossi", line: "Booking R-48213" },
      about: { name: "No hot water", line: "BER-MIT-101" },
      footer: "Drafted by Fixie from case SF-317 and the playbook. The amount was set by Lena Meyer.",
    });
    expect(body.sections[0]).toMatchObject({
      paragraphs: ["You had no hot water. You told us at 22:31 on 26 November. It was fixed at 23:20. We are sorry for that, and we are refunding part of that night."],
    });
    // Without a playbook's sentence: neutral, never the case's title pushed into a frame.
    expect(compensation({ ...facts, statement: null }).sections[0]).toMatchObject({
      paragraphs: ["You reported a problem with the apartment at 22:31 on 26 November. It was fixed at 23:20. We are sorry for that, and we are refunding part of that night."],
    });
    expect(sectionsOf(body)["Your refund"]).toEqual({
      kind: "money",
      heading: "Your refund",
      rows: [
        { label: "Night of 26 November", cents: 12000 },
        { label: "Refund, 25 percent", cents: 3000 },
      ],
    });
    expect(sectionsOf(body)["How you get it"]).toMatchObject({ rows: [{ value: "The card you booked with" }, { value: "Within 5 working days" }] });
  });

  it("leaves the amount to a person until one sets it", () => {
    const body = compensation({ ...facts, amountCents: null, nightCents: null, percent: null, setBy: null, sent: false });
    expect(sectionsOf(body)["Your refund"]).toMatchObject({ kind: "facts", rows: [{ value: "[Set by a person before it is sent]" }] });
    expect(body.footer).toBe("Drafted by Fixie from case SF-317 and the playbook. A person sets the amount before it is sent. Needs a person’s OK.");
  });
});

it("stay confirmation: filled in from the booking", () => {
  const body = stayConfirmation({
    ...base,
    guest: { name: "Anna Nguyen", guests: 1 },
    bookingCode: "R-48170",
    purpose: "business",
    unit: { code: "VIE-NEU-101", city: "Vienna", address: "Neubaugasse 7, 1070 Vienna" },
    checkIn: at("15:00", "2026-11-23"),
    checkOut: at("11:00", "2026-11-27"),
    channel: "booking",
    askedBy: "guest",
    signedBy: { name: "Lena Meyer", at: at("22:50") },
  });
  expect(body).toMatchObject({
    title: "Confirmation of stay",
    number: "R-48170 · SC-1",
    dateLine: "26 November 2026",
    to: { name: "Anna Nguyen", line: "For the employer" },
    about: { name: "Stay in Vienna", line: "VIE-NEU-101" },
    footer: "Filled in by Fixie from the booking when the guest asked for it. Sent by Lena Meyer.",
  });
  expect(body.sections[0]).toMatchObject({ paragraphs: ["We confirm that Anna Nguyen is staying with us as follows."] });
  expect(body.sections[1]).toMatchObject({
    rows: [
      { label: "Address", value: "Neubaugasse 7, apartment 101, 1070 Vienna" },
      { label: "From", value: "23 November 2026" },
      { label: "To", value: "27 November 2026, 4 nights" },
      { label: "Guests", value: "1" },
      { label: "Booked", value: "Through Booking.com" },
    ],
  });
  expect(body.sections[2]).toEqual({ kind: "signatures", rows: [{ role: "For Stadtquartier", name: "Lena Meyer", signedAt: at("22:50") }] });
});

it("stay confirmation after a move: each address with its own dates", () => {
  const body = stayConfirmation({
    ...base,
    guest: { name: "Anna Nguyen", guests: 1 },
    bookingCode: "R-48170",
    purpose: "leisure",
    unit: { code: "VIE-NEU-203", city: "Vienna", address: "Neubaugasse 7, 1070 Vienna" },
    checkIn: at("15:00", "2026-11-23"),
    checkOut: at("11:00", "2026-11-27"),
    channel: "direct",
    askedBy: "guest",
    signedBy: null,
    earlier: { address: "Neubaugasse 7, 1070 Vienna", unitCode: "VIE-NEU-101", until: at("22:45", "2026-11-25") },
  });
  expect(body.sections[1]).toMatchObject({
    rows: [
      { label: "Address", value: "Neubaugasse 7, apartment 101, 1070 Vienna" },
      { label: "From", value: "23 November 2026" },
      { label: "Until", value: "25 November 2026" },
      { label: "Then at", value: "Neubaugasse 7, apartment 203, 1070 Vienna" },
      { label: "From", value: "25 November 2026" },
      { label: "To", value: "27 November 2026, 4 nights in all" },
      { label: "Guests", value: "1" },
      { label: "Booked", value: "Directly with us" },
    ],
  });
});

it("landlord confirmation: the Wohnungsgeberbestätigung, waiting for a signature", () => {
  const body = landlordConfirmation({
    ...base,
    guest: { name: "Lukas Bauer", guests: 1 },
    bookingCode: "R-47902",
    unit: { code: "MUC-SCH-204", city: "Munich", address: "Schellingstraße 40, 80799 Munich" },
    checkIn: at("15:00", "2026-11-01"),
    ownerName: "Dr. Thomas Brandt",
    managerName: "Isar Homes GmbH",
    signedBy: null,
  });
  expect(body).toMatchObject({
    title: "Landlord’s confirmation of moving in",
    number: "R-47902 · LC-1",
    dateLine: "Wohnungsgeberbestätigung, section 19 of the Federal Registration Act",
    to: { name: "Lukas Bauer", line: "For the registration office" },
    about: { name: "Moving in on 1 November 2026", line: "MUC-SCH-204" },
    footer: "Filled in by Fixie from the booking and the owner’s details. The owner or an authorised manager has to sign.",
  });
  expect(body.sections.map((s) => ("heading" in s ? s.heading : null))).toEqual(["Home", "Person registering", "Landlord", null]);
  expect(body.sections[0]).toMatchObject({ rows: [{ value: "Schellingstraße 40, apartment 204, 80799 Munich" }, { value: "1 November 2026" }] });
  expect(body.sections[1]).toMatchObject({ rows: [{ value: "Lukas Bauer" }, { label: "Others", value: "Nobody else" }] });
  expect(body.sections[2]).toMatchObject({ rows: [{}, { label: "Signing for the owner", value: "Isar Homes GmbH, authorised by the management contract" }] });
  expect(body.sections[3]).toEqual({
    kind: "signatures",
    rows: [
      { role: "Landlord or authorised manager", name: null, signedAt: null },
      { role: "Place and date", name: "Munich, 26 Nov 2026", signedAt: null },
    ],
  });
});

describe("incident report", () => {
  const facts = {
    ...base,
    caseNumber: "SF-317",
    to: { name: "K. Brandt", line: "Owner, BER-MIT-101", isOwner: true },
    problemTitle: "No hot water",
    place: mitte101,
    openedAt: at("22:31"),
    closedAt: at("23:24"),
    fixedAt: at("23:20"),
    outcome: { kind: "guest_confirmed" as const },
    timeline: [
      { at: at("22:31"), text: "The guest reported no hot water. The reset from the manual did not help" },
      { at: at("22:33"), text: "Maintenance Berlin took the job" },
      { at: at("23:09"), text: "The technician arrived" },
      { at: at("23:20"), text: "Fixed" },
    ],
    cost: { lines: [{ label: "Boiler repair, within your €300 limit", cents: 28000 }], declinedCents: 0 },
    limitEur: 300,
    followUps: ["The boiler was serviced 3 weeks ago, so we have asked the service company to cover the €280."],
  };

  it("tells the owner what happened, what it cost and what comes next", () => {
    const body = incidentReport(facts);
    expect(body).toMatchObject({
      title: "Incident report",
      number: "SF-317 · IR-1",
      dateLine: "26 November 2026",
      to: { name: "K. Brandt", line: "Owner, BER-MIT-101" },
      about: { name: "No hot water", line: "Fixed in 49 minutes" },
      footer: "Written by Fixie from the record of case SF-317 when the case was closed.",
    });
    expect(sectionsOf(body)["What happened"]).toEqual({
      kind: "times",
      heading: "What happened",
      rows: [
        { when: "22:31", text: "The guest reported no hot water. The reset from the manual did not help." },
        { when: "22:33", text: "Maintenance Berlin took the job." },
        { when: "23:09", text: "The technician arrived." },
        { when: "23:20", text: "Fixed." },
      ],
    });
    expect(sectionsOf(body)["What it cost"]).toEqual({ kind: "money", heading: "What it cost", rows: [{ label: "Boiler repair, within your €300 limit", cents: 28000 }, { label: "Total", cents: 28000 }] });
    expect(sectionsOf(body)["What we are doing about it"]).toMatchObject({ lines: facts.followUps });
  });

  it("is planned while the case is open", () => {
    const body = incidentReport({ ...facts, closedAt: null, fixedAt: null, followUps: [], cost: null });
    expect(body.dateLine).toBe("When the case closes");
    expect(body.about.line).toBe("Still open");
    expect(body.footer).toBe("Fixie writes it from the record of case SF-317 when the case closes.");
  });
});

it("case file: the full record, closed", () => {
  const body = caseFile({
    ...base,
    caseNumber: "SF-317",
    problemTitle: "No hot water",
    place: mitte101,
    guest: { name: "Mei Rossi", bookingCode: "R-48213" },
    closedAt: at("23:24"),
    counts: { timeline: 14, guestMessages: 11, teamNotes: 4 },
    guestConfirmed: true,
    documents: ["Repair order", "Warranty claim", "Refund", "Incident report"],
    photos: [
      { attachmentId: "p1", caption: "Boiler display after the repair" },
      { attachmentId: "p2", caption: "Hot tap running" },
    ],
    fixedBy: { name: "Hannes Haas", at: at("23:20") },
    confirmedByGuest: { name: "Mei Rossi", at: at("23:24"), quote: "Yes, it’s hot again, thank you." },
  });
  expect(body).toMatchObject({
    title: "Case file",
    number: "SF-317",
    dateLine: "Closed 26 November 2026, 23:24",
    to: { name: "Whoever needs proof", line: "Owner, booking platform, insurer" },
    about: { name: "No hot water", line: "BER-MIT-101 · Mei Rossi, booking R-48213" },
    footer: "Put together by Fixie from the full record of case SF-317. Nothing in it can be changed afterwards.",
  });
  expect(body.sections[0]).toMatchObject({ paragraphs: ["Everything that was said and done in this case, in order, with the people and the times. Use it when someone asks what happened."] });
  expect(sectionsOf(body)["In this file"]).toMatchObject({
    rows: [
      { label: "Timeline", value: "14 entries, from the first report to the guest’s confirmation" },
      { label: "Conversation", value: "11 messages with the guest, 4 notes inside the team" },
      { label: "Photos", value: "2 from the guest" },
      { label: "Documents", value: "Repair order, Warranty claim, Refund, Incident report" },
    ],
  });
  expect(sectionsOf(body)["Confirmed by"]).toMatchObject({
    rows: [
      { label: "Technician", value: "Hannes Haas, 23:20" },
      { label: "Guest", value: "Mei Rossi, 23:24, “Yes, it’s hot again, thank you.”" },
    ],
  });
});

it("a team case file leaves out the guest", () => {
  const body = caseFile({
    ...base,
    caseNumber: "SF-1",
    problemTitle: "Lift out of order",
    place: linden,
    guest: null,
    closedAt: null,
    counts: { timeline: 0, guestMessages: 0, teamNotes: 0 },
    guestConfirmed: false,
    documents: [],
    photos: [],
    fixedBy: null,
    confirmedByGuest: null,
  });
  expect(body.about.line).toBe("Lindenstraße 112");
  expect(sectionsOf(body)["In this file"]).toMatchObject({ rows: [{ label: "Timeline" }, { label: "Conversation", value: "0 notes inside the team" }] });
});

it("all twelve templates give a body the contract accepts, and the same facts give the same paper", () => {
  expect([...used.keys()].sort()).toEqual([...DocumentKind.options].sort());
  for (const [kind, facts] of used) {
    const input = { kind, facts } as DocumentInput;
    const body = writeDocument(input);
    expect(DocumentBody.parse(body)).toEqual(body);
    expect(writeDocument(structuredClone(input))).toEqual(body);
  }
});
