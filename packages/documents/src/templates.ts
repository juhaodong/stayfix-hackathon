import { REFUND_TERMS, type DocumentBody } from "@stayfix/contracts";
import type * as F from "./facts.js";
import {
  ago,
  dateLong,
  dateRange,
  dateShort,
  dateTime,
  dayMonth,
  dayMonthShort,
  daysBetween,
  duration,
  euroInText,
  euroWhole,
  lowerFirst,
  nights,
  ordinal,
  plural,
  sameDay,
  sentence,
  street,
  time,
  timeFrom,
  upperFirst,
  weekday,
  withApartment,
} from "./format.js";
import { compact, facts, money, note, photos, signatures, text, times } from "./sections.js";

/**
 * One pure function per kind of document: (facts) → DocumentBody.
 * No model writes these: the same facts always read the same.
 */

const NEEDS_OK = "Needs a person’s OK.";
const sentBy = (name: string | null) => (name ? `Sent by ${name}.` : NEEDS_OK);

/** "BER-MIT-101, Torstraße 101, 2nd floor" or "Lindenstraße 112, whole building" */
export function placeLine(p: F.PlaceFacts): string {
  if (p.wholeBuilding || !p.unitCode) return `${street(p.address)}, whole building`;
  return [p.unitCode, street(p.address), p.floor !== null ? `${ordinal(p.floor)} floor` : null].filter(Boolean).join(", ");
}

/** "BER-MIT-101" or, for a whole building, "Lindenstraße 112" */
export const placeName = (p: F.PlaceFacts) => (p.wholeBuilding || !p.unitCode ? street(p.address) : p.unitCode);

/** The apartment's number inside its building: "BER-MIT-101" → "101". */
const apartmentNumber = (code: string) => code.split("-").at(-1)!;

const withTotal = (costs: F.CostLineFacts[], totalCents: number, label = "Total"): [string, number][] => [
  ...costs.map((c): [string, number] => [c.label, c.cents]),
  [label, totalCents],
];

const CHANNEL: Record<string, string> = { airbnb: "Airbnb", booking: "Booking.com", expedia: "Expedia", direct: "" };

export function repairOrder(f: F.RepairOrderFacts): DocumentBody {
  const tz = f.timeZone;
  const a = f.appliance;
  return {
    issuer: f.issuer,
    number: `${f.caseNumber} · RO-${f.serial ?? 1}`,
    title: "Repair order",
    dateLine: dateTime(f.sentAt ?? f.now, tz),
    to: { name: f.team, line: f.acceptedBy ? `Accepted by ${f.acceptedBy}` : "Nobody has taken it yet" },
    about: { name: f.problemTitle, line: placeLine(f.place) },
    sections: compact([
      facts("The job", [
        ["Problem", f.problem],
        ["Appliance", a && [a.model, a.location].filter(Boolean).join(", ")],
        ["Last time", a?.lastServicedAt && `Serviced on ${dayMonth(a.lastServicedAt, tz)}${a.servicedBy ? ` by ${a.servicedBy}` : ""}`],
        ["Fix by", f.fixBy && `${timeFrom(f.fixBy, f.now, tz)}.${f.guest ? " A guest is in the apartment." : ""}`],
      ]),
      facts("Getting in", [
        ["Guest", f.guest && `${f.guest.name}, ${plural(f.guest.guests, "guest")}.`],
        ["If nobody is home", f.access && `${sentence(f.access)} Ask the team for the code.`],
      ]),
      facts("Money", [
        ["Without asking", `Parts and work up to ${euroWhole(f.approvalLimitEur)}`],
        ["Above that", "Send an estimate on the job. The owner has to approve first."],
        ["In an emergency", f.emergencyRule],
      ]),
      note("When you are done", [f.whenDone ?? "Mark the job done and add a photo of the result."]),
    ]),
    footer: f.sentAt
      ? `Written by Fixie from case ${f.caseNumber} when the team was assigned.`
      : `Written by Fixie from case ${f.caseNumber}. It goes out when someone takes the job.`,
  };
}

export function costApproval(f: F.CostApprovalFacts): DocumentBody {
  const tz = f.timeZone;
  const d = f.decision;
  const arrivals = f.arrivals.count && f.arrivals.firstAt ? `${plural(f.arrivals.count, "booking")} ${f.arrivals.count === 1 ? "arrives" : "arrive"} ${arrivalDay(f.arrivals.firstAt, f.now, tz)}.` : null;
  return {
    issuer: f.issuer,
    number: `${f.caseNumber} · CA-${f.serial ?? 1}`,
    title: "Cost approval",
    dateLine: dateTime(f.requestedAt, tz),
    to: { name: f.owner.name, line: `Owner, ${placeName(f.place)}` },
    about: { name: f.problemTitle, line: placeLine(f.place) },
    sections: compact([
      text(null, [
        `${sentence(f.reason)} Your management contract says repairs above ${euroWhole(f.owner.limitEur)} need your approval, so we are asking before we order.`,
      ]),
      money("What it costs", f.costs.length ? withTotal(f.costs, f.totalCents) : [["Total", f.totalCents]]),
      facts("Why now", [
        ["Guests now", f.staying ?? null],
        [f.staying ? "Arriving" : "Guests", arrivals],
        ["If we wait", f.blocked ? "The work is on hold until you answer." : null],
        ["Other quote", "None yet. A second quote takes about 2 working days."],
      ]),
      d && !d.approved ? note("Your answer", [`You declined on ${dateTime(d.at, tz)}${d.note ? `: ${d.note}` : "."}`]) : null,
      signatures([
        { role: `Owner, ${f.owner.name}`, name: d?.approved ? f.owner.name : null, signedAt: d?.approved ? d.at : null },
        { role: `For ${f.issuer}`, name: f.requestedBy ?? "Fixie", signedAt: f.requestedAt },
      ]),
    ]),
    footer: `Written by Fixie from case ${f.caseNumber} and the management contract.${f.checkedBy ? ` Checked by ${f.checkedBy}.` : ""}`,
  };
}

/** "today", "tomorrow", "on 3 December" */
function arrivalDay(iso: string, now: string, tz: string): string {
  if (sameDay(iso, now, tz)) return "today";
  if (sameDay(iso, new Date(Date.parse(now) + 86_400_000).toISOString(), tz)) return "tomorrow";
  return `on ${dayMonth(iso, tz)}`;
}

export function supplierOrder(f: F.SupplierOrderFacts): DocumentBody {
  const tz = f.timeZone;
  const ca = f.approvalNumber ?? `CA-${f.serial ?? 1}`;
  return {
    issuer: f.issuer,
    number: `${f.caseNumber} · PO-${f.serial ?? 1}`,
    title: "Order",
    dateLine: f.sentAt ? dateTime(f.sentAt, tz) : f.signedAt ? "Goes out when a person sends it" : "Goes out when the owner signs",
    to: f.supplier ?? { name: "[Supplier]", line: "Chosen by the team" },
    about: { name: `${f.problemTitle}, ${placeName(f.place)}`, line: placeLine(f.place) },
    sections: compact([
      facts("What we order", [
        ["Work", f.work],
        ["When", f.when ? `${dayMonth(f.when, tz)}, ${time(f.when, tz)}` : "As soon as possible"],
        ["On site", f.onSite],
      ]),
      money("Agreed price", withTotal(f.costs, f.maxCents, "Not more than")),
      note(null, [`Please confirm the time by replying to this order. Anything above ${euroInText(f.maxCents)} needs a new approval before the work starts.`]),
    ]),
    footer: f.sentAt
      ? `Written by Fixie from case ${f.caseNumber} after cost approval ${ca} was signed.`
      : f.signedAt
        ? `Written by Fixie from case ${f.caseNumber}. Cost approval ${ca} is signed; it goes out when a person sends it.`
        : `Written by Fixie from case ${f.caseNumber}. Held until cost approval ${ca} is signed.`,
  };
}

export function warrantyClaim(f: F.WarrantyClaimFacts): DocumentBody {
  const tz = f.timeZone;
  const name = f.appliance.name;
  const days = Math.max(0, daysBetween(f.servicedAt, f.reportedAt, tz));
  const repair = sameDay(f.reportedAt, f.now, tz) ? "today’s repair" : "the repair";
  return {
    issuer: f.issuer,
    number: `${f.caseNumber} · WC-${f.serial ?? 1}`,
    title: "Warranty claim",
    dateLine: dateLong(f.now, tz),
    to: { name: f.servicedBy, line: `Serviced this ${name} on ${dayMonth(f.servicedAt, tz)}` },
    about: { name: `${upperFirst(name)} failed again after ${ago(f.servicedAt, f.reportedAt)}`, line: [f.place.unitCode, f.appliance.model].filter(Boolean).join(", ") },
    sections: compact([
      text(null, [
        `You serviced this ${name} on ${dayMonth(f.servicedAt, tz)}. On ${dayMonth(f.reportedAt, tz)} it failed again: ${lowerFirst(sentence(f.problem))} We believe the fault was not fully repaired and ask you to cover ${repair} under your warranty for the work.`,
      ]),
      // The basis of the claim: the service on file (the same record Fixie answers from).
      facts("What this is based on", [
        ["Last service", `${dayMonth(f.servicedAt, tz)}, by ${f.servicedBy}`],
        ["On file for", [f.place.unitCode, f.appliance.model].filter(Boolean).join(", ")],
      ]),
      times("What happened", [
        [dayMonthShort(f.servicedAt, tz), "Service by your technician."],
        ...f.timeline.map((m): [string, string] => [dayMonthShort(m.at, tz), `${time(m.at, tz)}, ${lowerFirst(sentence(m.text))}`]),
      ]),
      // Without a cost on file the section is left out: no promise of one.
      f.totalCents !== null ? money("What we ask you to cover", f.costs.length ? withTotal(f.costs, f.totalCents) : [["Total", f.totalCents]]) : null,
      photos("Attached", f.photos),
    ]),
    footer: `Drafted by Fixie because the same ${name} was serviced ${plural(days, "day")} ago. ${f.sentBy ? `Sent by ${f.sentBy}.` : "Needs a person’s OK before it is sent."}`,
  };
}

export function insuranceNotice(f: F.InsuranceNoticeFacts): DocumentBody {
  const tz = f.timeZone;
  const found = f.foundHow ?? (f.foundBy === "guest" ? "reported by the guest" : "found by the team");
  const why = f.why
    ? `Drafted by Fixie because the playbook asks for a notice ${f.why}.`
    : `Drafted by Fixie${f.requestedBy ? ` because ${f.requestedBy} asked for it` : ""}.`;
  return {
    issuer: f.issuer,
    number: `${f.caseNumber} · IN-${f.serial ?? 1}`,
    title: f.title ?? "Notice of damage",
    dateLine: dateLong(f.now, tz),
    to: f.insurer ? { name: f.insurer.name, line: `Policy ${f.insurer.policyNumber}` } : { name: "[Insurer of the building]", line: "Policy [policy number]" },
    about: { name: f.problemTitle, line: placeLine(f.place) },
    sections: compact([
      facts("What happened", [
        ["Found", `${dayMonth(f.foundAt, tz)}, ${time(f.foundAt, tz)}, ${found}`],
        ["Cause", sentence(f.cause)],
        // A line without a fact is left out: no placeholder ever goes out.
        ["Damage so far", f.damage],
        ["Done so far", f.doneSoFar],
      ]),
      photos("Photos", f.photos),
      note("What comes next", [
        `The repair estimate follows as soon as the technician has seen it.${f.emptyUntil ? ` Nobody is staying in the apartment until ${weekday(f.emptyUntil, tz)}.` : ""}`,
      ]),
    ]),
    footer: `${why} ${sentBy(f.sentBy)}`,
  };
}

export function buildingNotice(f: F.BuildingNoticeFacts): DocumentBody {
  const tz = f.timeZone;
  const at = f.sentAt ?? f.now;
  return {
    issuer: f.issuer,
    number: `${f.caseNumber} · BN-${f.serial ?? 1}`,
    title: f.title ?? f.problemTitle,
    dateLine: dateTime(at, tz),
    to: {
      name: `Guests at ${street(f.address)}`,
      line: `${f.sentAt ? "Sent" : "Goes"} in the app to the guests of ${plural(f.apartmentsTold, "apartment")}`,
    },
    about: { name: street(f.address), line: f.lines ? `Since ${timeFrom(f.since, at, tz)}` : f.expectedBack ? `Expected back by ${timeFrom(f.expectedBack, at, tz)}` : "Being repaired" },
    sections: [
      text(
        null,
        f.lines ?? [
          `We are sorry: ${lowerFirst(f.problemTitle)} in your building since ${timeFrom(f.since, at, tz)}. ${
            f.expectedBack ? `We expect it to be fixed by ${timeFrom(f.expectedBack, at, tz)}.` : "We are working on it."
          }`,
          "If this is a problem for you, tell us in the app and someone will come and help.",
        ],
      ),
    ],
    footer: f.sentAt
      ? `Written by Fixie from case ${f.caseNumber} and sent to every guest in the building.`
      : `Written by Fixie from case ${f.caseNumber}. ${NEEDS_OK.replace(".", "")} before it goes to every guest in the building.`,
  };
}

export function apartmentChange(f: F.ApartmentChangeFacts): DocumentBody {
  const tz = f.timeZone;
  const to = f.to;
  return {
    issuer: f.issuer,
    number: `${f.caseNumber} · AC-${f.serial ?? 1}`,
    title: "Change of apartment",
    dateLine: dateTime(f.movedAt, tz),
    to: { name: f.guest.name, line: `Booking ${f.guest.bookingCode}, ${plural(f.guest.guests, "guest")}` },
    about: { name: f.sameBuilding ? "Your stay moves next door" : "Your stay moves to another apartment", line: `From ${f.fromUnitCode} to ${to.unitCode}` },
    sections: [
      text(null, [
        `${sentence(f.reason)} Instead of making you wait for the fix, we are moving you to ${f.sameBuilding ? "an apartment in the same building" : "another apartment"} that is ready now.`,
      ]),
      facts("What changes", [
        ["New apartment", `${to.unitCode}, ${street(to.address)}, ${ordinal(to.floor)} floor, ${plural(to.bedrooms, "bedroom")}`],
        ["Door code", "In your app."],
      ]),
      facts("What stays the same", [
        ["Dates", dateRange(f.checkIn, f.checkOut, tz)],
        ["Price", "As booked. Nothing extra to pay."],
        ["House rules", "The same as in your booking"],
      ]),
      signatures([
        // The guest signs only what they accepted.
        ...(f.acceptedAt ? [{ role: "Guest", name: f.guest.name, signedAt: f.acceptedAt }] : []),
        { role: `For ${f.issuer}`, name: f.movedBy, signedAt: f.movedAt },
      ]),
    ],
    footer: `Written by Fixie from case ${f.caseNumber} when the move was approved.${f.acceptedAt ? " Accepted by the guest in the app." : ""}`,
  };
}

export function compensation(f: F.CompensationFacts): DocumentBody {
  const tz = f.timeZone;
  const fixed = f.fixedAt && sameDay(f.fixedAt, f.from, tz) ? ` It was fixed at ${time(f.fixedAt, tz)}.` : "";
  // The playbook's own sentence, never the case's title pushed into a frame; without one, neutral.
  const told = f.statement
    ? `${f.statement} You told us at ${time(f.from, tz)} on ${dayMonth(f.from, tz)}.${fixed}`
    : `You reported a problem with the apartment at ${time(f.from, tz)} on ${dayMonth(f.from, tz)}.${fixed}`;
  return {
    issuer: f.issuer,
    number: `${f.caseNumber} · CR-${f.serial ?? 1}`,
    title: "Refund for your stay",
    dateLine: dateLong(f.now, tz),
    to: { name: f.guest.name, line: `Booking ${f.guest.bookingCode}` },
    about: { name: f.problemTitle, line: f.unitCode },
    sections: compact([
      text(null, [
        // From when the guest told us: it may have started before.
        `${told} We are sorry for that, and we are refunding part of that night.`,
      ]),
      f.amountCents !== null
        ? money("Your refund", [
            ...(f.nightCents !== null ? [[`Night of ${dayMonth(f.from, tz)}`, f.nightCents] as [string, number]] : []),
            [f.percent !== null ? `Refund, ${f.percent} percent` : "Refund", f.amountCents],
          ])
        : facts("Your refund", [["Amount", "[Set by a person before it is sent]"]]),
      facts("How you get it", [
        // The manager's terms (policy text): the same words the console's preview shows.
        ["Paid to", REFUND_TERMS.paidTo("you")],
        ["When", `Within ${REFUND_TERMS.workingDays} working days`],
      ]),
    ]),
    footer: `Drafted by Fixie from case ${f.caseNumber} and the playbook. ${f.setBy ? `The amount was set by ${f.setBy}.` : "A person sets the amount before it is sent."}${f.sent ? "" : ` ${NEEDS_OK}`}`,
  };
}

export function stayConfirmation(f: F.StayConfirmationFacts): DocumentBody {
  const tz = f.timeZone;
  const now = Date.parse(f.now);
  const tense = Date.parse(f.checkOut) <= now ? "stayed" : Date.parse(f.checkIn) > now ? "will stay" : "is staying";
  const n = nights(f.checkIn, f.checkOut);
  return {
    issuer: f.issuer,
    number: `${f.bookingCode} · SC-${f.serial ?? 1}`,
    title: "Confirmation of stay",
    dateLine: dateLong(f.now, tz),
    to: { name: f.guest.name, line: f.purpose === "business" ? "For the employer" : "For the guest" },
    about: { name: `Stay in ${f.unit.city}`, line: f.unit.code },
    sections: [
      text(null, [`We confirm that ${f.guest.name} ${tense} with us as follows.`]),
      // After a move each address carries its own dates.
      facts(null, [
        ...(f.earlier
          ? ([
              ["Address", withApartment(f.earlier.address, apartmentNumber(f.earlier.unitCode))],
              ["From", dateLong(f.checkIn, tz)],
              ["Until", dateLong(f.earlier.until, tz)],
              ["Then at", withApartment(f.unit.address, apartmentNumber(f.unit.code))],
              ["From", dateLong(f.earlier.until, tz)],
              ["To", `${dateLong(f.checkOut, tz)}, ${plural(n, "night")} in all`],
            ] as const)
          : ([
              ["Address", withApartment(f.unit.address, apartmentNumber(f.unit.code))],
              ["From", dateLong(f.checkIn, tz)],
              ["To", `${dateLong(f.checkOut, tz)}, ${plural(n, "night")}`],
            ] as const)),
        ["Guests", String(f.guest.guests)],
        ["Booked", CHANNEL[f.channel] === "" ? "Directly with us" : `Through ${CHANNEL[f.channel] ?? f.channel}`],
      ]),
      signatures([{ role: `For ${f.issuer}`, name: f.signedBy?.name ?? null, signedAt: f.signedBy?.at ?? null }]),
    ],
    footer: `Filled in by Fixie from the booking when ${f.askedBy === "guest" ? "the guest" : f.askedBy} asked for it. ${sentBy(f.signedBy?.name ?? null)}`,
  };
}

export function landlordConfirmation(f: F.LandlordConfirmationFacts): DocumentBody {
  const tz = f.timeZone;
  const others = f.guest.guests - 1;
  return {
    issuer: f.issuer,
    number: `${f.bookingCode} · LC-${f.serial ?? 1}`,
    title: "Landlord’s confirmation of moving in",
    dateLine: "Wohnungsgeberbestätigung, section 19 of the Federal Registration Act",
    to: { name: f.guest.name, line: "For the registration office" },
    about: { name: `Moving in on ${dateLong(f.checkIn, tz)}`, line: f.unit.code },
    sections: [
      facts("Home", [
        ["Address", withApartment(f.unit.address, apartmentNumber(f.unit.code))],
        ["Moved in", dateLong(f.checkIn, tz)],
      ]),
      facts("Person registering", [
        ["Name", f.guest.name],
        ["Others", others > 0 ? `${others} more, names to be added` : "Nobody else"],
      ]),
      facts("Landlord", [
        ["Owner", f.ownerName],
        ["Signing for the owner", `${f.managerName}, authorised by the management contract`],
      ]),
      signatures([
        { role: "Landlord or authorised manager", name: f.signedBy ? `${f.signedBy.name}, for ${f.managerName}` : null, signedAt: f.signedBy?.at ?? null },
        { role: "Place and date", name: `${f.unit.city}, ${dateShort(f.now, tz)}`, signedAt: null },
      ]),
    ],
    footer: f.signedBy
      ? `Filled in by Fixie from the booking and the owner’s details. Signed for the owner by ${f.signedBy.name}, ${f.managerName}.`
      : "Filled in by Fixie from the booking and the owner’s details. The owner or an authorised manager has to sign.",
  };
}

export function incidentReport(f: F.IncidentReportFacts): DocumentBody {
  const tz = f.timeZone;
  const closed = f.closedAt;
  const fixed = f.fixedAt;
  const outcome =
    f.outcome.kind === "moved"
      ? // Never where to: the other apartment is often another owner's.
        `The guest was moved to another apartment for the rest of the stay.${fixed ? "" : " The repair is still to be done."}`
      : !fixed
        ? "It was not fixed when the case was closed."
        : f.outcome.kind === "guest_confirmed"
          ? "The guest confirmed that it works again."
          : "The case was closed after the repair.";
  const when = (iso: string) => (sameDay(iso, f.openedAt, tz) ? time(iso, tz) : `${dayMonthShort(iso, tz)}, ${time(iso, tz)}`);
  const c = f.cost;
  const spent = c && closed && c.lines.length ? c.lines.reduce((n, l) => n + l.cents, 0) : 0;
  const declined =
    c && closed && c.declinedCents
      ? `An estimate of ${euroInText(c.declinedCents)} was declined${f.to.isOwner ? " by you" : " by the owner"}. Nothing was spent on it.`
      : null;
  const cost = [
    spent ? money("What it cost", [...c!.lines.map((l): [string, number] => [l.label, l.cents]), ["Total", spent]]) : null,
    declined ? text(spent ? null : "What it cost", [declined]) : null,
  ];
  const aboutLine = !closed ? "Still open" : f.outcome.kind === "moved" ? `Guest moved after ${duration(f.openedAt, closed)}` : fixed ? `Fixed in ${duration(f.openedAt, fixed)}` : "Not fixed";
  return {
    issuer: f.issuer,
    number: `${f.caseNumber} · IR-${f.serial ?? 1}`,
    title: "Incident report",
    dateLine: closed ? dateLong(closed, tz) : "When the case closes",
    to: { name: f.to.name, line: f.to.line },
    about: { name: f.problemTitle, line: aboutLine },
    sections: compact([
      text(null, [`${sentence(f.problemTitle)} It was reported at ${placeName(f.place)} on ${dayMonth(f.openedAt, tz)} at ${time(f.openedAt, tz)}.${f.reported ? ` What was reported: ${sentence(f.reported)}` : ""}${closed ? ` ${outcome}` : ""}`]),
      times("What happened", f.timeline.map((m): [string, string] => [when(m.at), sentence(m.text)])),
      ...cost,
      note("What we are doing about it", f.followUps),
    ]),
    footer: closed
      ? `Written by Fixie from the record of case ${f.caseNumber} when the case was closed.`
      : `Fixie writes it from the record of case ${f.caseNumber} when the case closes.`,
  };
}

export function caseFile(f: F.CaseFileFacts): DocumentBody {
  const tz = f.timeZone;
  const c = f.counts;
  return {
    issuer: f.issuer,
    number: f.caseNumber,
    title: "Case file",
    dateLine: f.closedAt ? `Closed ${dateTime(f.closedAt, tz)}` : "Put together when the case closes",
    to: { name: "Whoever needs proof", line: "Owner, booking platform, insurer" },
    about: { name: f.problemTitle, line: f.guest ? `${placeName(f.place)} · ${f.guest.name}, booking ${f.guest.bookingCode}` : placeName(f.place) },
    sections: compact([
      text(null, ["Everything that was said and done in this case, in order, with the people and the times. Use it when someone asks what happened."]),
      facts("In this file", [
        ["Timeline", `${c.timeline} ${c.timeline === 1 ? "entry" : "entries"}, from the first report to ${f.guestConfirmed ? "the guest’s confirmation" : "the close"}`],
        ["Conversation", f.guest ? `${plural(c.guestMessages, "message")} with the guest, ${plural(c.teamNotes, "note")} inside the team` : `${plural(c.teamNotes, "note")} inside the team`],
        ["Photos", f.photos.length ? `${f.photos.length} from the guest` : null],
        ["Documents", f.documents.length ? f.documents.join(", ") : null],
      ]),
      photos("Photos", f.photos),
      facts("Confirmed by", [
        ["Technician", f.fixedBy && `${f.fixedBy.name}, ${time(f.fixedBy.at, tz)}`],
        ["Guest", f.confirmedByGuest && `${f.confirmedByGuest.name}, ${time(f.confirmedByGuest.at, tz)}${f.confirmedByGuest.quote ? `, “${f.confirmedByGuest.quote}”` : ""}`],
      ]),
    ]),
    footer: `Put together by Fixie from the full record of case ${f.caseNumber}. Nothing in it can be changed afterwards.`,
  };
}

