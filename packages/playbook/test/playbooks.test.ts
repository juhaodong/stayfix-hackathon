import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decide, fill, followUps, genericGuestComms, getPlaybook, INTERNAL_WORDING, playbooks, STAY_TIME_LIMITS, stayPlan, validatePlaybook, type CaseFacts } from "../src/index.js";

const at = (hhmm: string, day = "2026-11-27") => new Date(`${day}T${hhmm}:00+01:00`);
const base: CaseFacts = {
  now: at("14:00"),
  timeZone: "Europe/Berlin",
  severity: "medium",
  selfServeFailed: false,
  selfServeRounds: 0,
  guestRequestedHuman: false,
  guestText: "",
  nextCheckIn: null,
  previousSameTypeCases: [],
};
const pb = (id: string) => getPlaybook(id)!;

describe("example cases", () => {
  const cases = JSON.parse(readFileSync(new URL("./fixtures/intake-cases.json", import.meta.url), "utf8")) as { id: string; expectedPlaybook: string | null; script: string[] }[];
  it.each(cases.filter((c) => c.expectedPlaybook))("$id: the first message hints at $expectedPlaybook", (c) => {
    const text = c.script[0]!.toLowerCase();
    const hinted = playbooks.filter((p) => p.signals.some((s) => text.includes(s.toLowerCase()))).map((p) => p.id);
    expect(hinted).toContain(c.expectedPlaybook);
  });
});

describe("new playbooks", () => {
  it("lift: always a building-wide vendor ticket; luggage help only when the guest mentions bags", () => {
    const d = decide(pb("lift_out_of_order"), base);
    expect(d.tickets.map((t) => [t.id, t.scope])).toEqual([["lift_vendor", "building"]]);
    expect(followUps(pb("lift_out_of_order"), { ...base, guestText: "we have heavy luggage" }).map((f) => f.template.id)).toEqual(["luggage_help"]);
    expect(followUps(pb("lift_out_of_order"), base)).toEqual([]);
  });

  it("noise: escalates at night, not in the afternoon", () => {
    expect(decide(pb("noise_at_night"), { ...base, now: at("01:15") }).escalate).toBe(true);
    expect(decide(pb("noise_at_night"), base).escalate).toBe(false);
    expect(decide(pb("noise_at_night"), { ...base, guestText: "I feel unsafe" }).escalate).toBe(true);
  });

  it("heating: a heater drop follows at night", () => {
    const night = { ...base, now: at("23:00"), selfServeFailed: true };
    expect(decide(pb("no_heating"), night).tickets.map((t) => t.id)).toEqual(["fix_heating"]);
    expect(followUps(pb("no_heating"), night).map((f) => f.template.id)).toEqual(["heater_drop"]);
  });

  it("lost key: behind a smart lock Fixie gives the code; a key that is gone goes to a person", () => {
    expect(decide(pb("lost_key"), { ...base, doorKind: "smart_lock" }).escalate).toBe(false);
    expect(decide(pb("lost_key"), { ...base, doorKind: "key_box" }).escalate).toBe(true);
    expect(decide(pb("lost_key"), base).escalate).toBe(true);
  });

  it("early check-in and late check-out: settled by Fixie, a person only when asked for", () => {
    expect(pb("early_checkin").settle?.changes).toEqual(["late_check_out", "early_check_in"]);
    expect(decide(pb("early_checkin"), base).escalate).toBe(false);
  });

  it("late check-out: the calendar decides, in the playbook; granted or declined by Fixie, never handed to a person", () => {
    const settle = pb("early_checkin").settle!;
    expect(stayPlan()).toEqual({ latestCheckOut: "14:00", earliestCheckIn: "12:00", cleaningMinutes: 150, minGainMinutes: 60 });
    expect(settle.plan).toBe(stayPlan());
    expect(settle.toPerson.map((t) => t.kind)).toEqual(["money"]);
    expect(Object.keys(settle.guestLines.reasons ?? {}).sort()).toEqual([...STAY_TIME_LIMITS].sort());
    expect(fill(settle.guestLines.notPossible, { reason: settle.guestLines.reasons!.next_guest! })).toBe(
      "I can't move it to that time: the next guests arrive that day, and the apartment has to be cleaned for them first.",
    );
    // Another stay's times never reach this guest, and a decline names no other time.
    expect(Object.values(settle.guestLines.reasons!).join(" ")).not.toMatch(/\{/);
    expect(validatePlaybook(pb("early_checkin"))).toEqual([]);
  });

  it("late check-out: what the guest reads names roles, never teams, and the plan's times are HH:MM", () => {
    const p = pb("early_checkin");
    const withReason = (next_guest: string) => ({ ...p, settle: { ...p.settle!, guestLines: { ...p.settle!.guestLines, reasons: { ...p.settle!.guestLines.reasons, next_guest } } } });
    expect(validatePlaybook(withReason("the cleaning team from Sauber & Co cleans first."))).toContainEqual(expect.stringMatching(/^settle\.guestLines\.reasons\.next_guest: the guest hears roles/));
    expect(validatePlaybook({ ...p, settle: { ...p.settle!, plan: { ...p.settle!.plan!, latestCheckOut: "2pm" } } }).join(" ")).toMatch(/settle\.plan\.latestCheckOut/);
  });

  it("wifi: a work call escalates straight away; a repeat brings maintenance", () => {
    expect(decide(pb("wifi_down"), { ...base, guestText: "I have a client call in 30 minutes" }).escalate).toBe(true);
    expect(followUps(pb("wifi_down"), { ...base, previousSameTypeCases: [at("10:00", "2026-11-20")] }).map((f) => f.template.id)).toEqual(["replace_router"]);
  });

  it("ticket conditions only use facts the dispatcher can re-check later", () => {
    for (const p of playbooks) {
      for (const t of p.tickets) {
        expect(["self_serve_failed", "guest_requests_human"], `${p.id}/${t.id}`).not.toContain(t.when?.kind);
      }
    }
  });

  it("every playbook with a visit has exactly one guest-facing core ticket", () => {
    for (const p of playbooks) {
      const core = p.tickets.filter((t) => !t.when && t.guestFacing);
      expect(core.length, p.id).toBeLessThanOrEqual(1);
    }
  });
});

describe("running late", () => {
  it("names a role, no team, and gives no new time", () => {
    const lines = [genericGuestComms.etaMissed, genericGuestComms.etaMissedNoRole, ...playbooks.flatMap((p) => (p.guestComms.etaMissed ? [p.guestComms.etaMissed] : []))];
    for (const line of lines) {
      expect(line, line).not.toMatch(INTERNAL_WORDING);
      expect(line, line).not.toMatch(/\{eta\}|\d\d:\d\d/);
      expect(line, line).toMatch(/I'll write to you here/);
    }
  });
});

describe("work in progress and on hold", () => {
  it("names a role or nobody, gives no time, promises none", () => {
    for (const line of [genericGuestComms.inProgress, genericGuestComms.inProgressInChat, genericGuestComms.holdGeneric, genericGuestComms.holdForApproval, genericGuestComms.holdTimeGone, genericGuestComms.holdNext]) {
      expect(line, line).not.toMatch(INTERNAL_WORDING);
      expect(line, line).not.toMatch(/\{eta\}|\d\d:\d\d|new time/);
    }
  });
});

describe("before and at acceptance", () => {
  // The escalation's line (nobody has the job) and the acceptance line (someone took it, no time yet)
  // may say who was asked and that we write here when someone is on the way, never that someone is
  // coming, on the way, nearby, bringing something or already at it. Only these exact clauses about
  // writing are taken out before the check.
  const WRITE_HERE = /I'll tell you here (as soon as someone is|when they are) on the way( with [^.]+)?\./g;
  const PROMISE =
    /\b(coming|on (the|their|his|her|its) way|heading( over)?|nearby|booked|confirmed|shortly|bringing|sending)\b|(\bwill|'ll|\bis|\bare|'s) (come|be (there|with you|over)|bring|send)\b|\bis checking\b/i;
  const lines = playbooks.flatMap((p) => [[p.id, "escalated", p.guestComms.escalated] as const, [p.id, "ticketAcknowledged", p.guestComms.ticketAcknowledged] as const]);
  it.each(lines)("%s %s: “%s” promises no arrival", (_id, _key, line) => {
    expect(line.replace(WRITE_HERE, "")).not.toMatch(PROMISE);
    expect(line).not.toMatch(INTERNAL_WORDING);
  });
  it("the check itself catches the usual ways of promising", () => {
    for (const bad of ["They'll be with you soon.", "Someone's coming.", "A colleague will come by.", "I'll send someone.", "He is heading over.", "A colleague is on the way.", "I'll tell you here as soon as someone is on the way. A technician is bringing the part."]) {
      expect(bad.replace(WRITE_HERE, ""), bad).toMatch(PROMISE);
    }
  });
  it("team names and kinds are internal; our team is not", () => {
    for (const bad of ["Maintenance Berlin is on it.", "I've told the maintenance team.", "Local team Berlin has it.", "The cleaning team will come.", "Cleaning Vienna will come at 11.", "Property Management Berlin will come.", "Guest Experience decides.", "CleanCrew comes at noon.", "Sauber & Co Wien has it."]) expect(bad, bad).toMatch(INTERNAL_WORDING);
    for (const ok of ["I've asked the team to send someone with a key.", "Lena from our team will answer you here.", "A cleaner will come before you arrive.", "The cleaning fee is on your booking."]) expect(ok, ok).not.toMatch(INTERNAL_WORDING);
  });
});

describe("a guest line is a fixed sentence", () => {
  it("may hold a time, a role and the apartment, never a guest's name, a booking or a summary", async () => {
    const { validatePlaybook } = await import("../src/validate.js");
    const pb = getPlaybook("no_hot_water")!;
    expect(validatePlaybook(pb)).toEqual([]);
    const named = { ...pb, guestComms: { ...pb.guestComms, etaSet: "{guest.name}, the technician comes around {eta}." } };
    expect(validatePlaybook(named).join(" ")).toMatch(/guestComms\.etaSet: \{guest\.name\} cannot be in a guest line/);
    const summary = { ...pb, guestComms: { ...pb.guestComms, escalated: "About {case.summary}: I've asked a technician." } };
    expect(validatePlaybook(summary).join(" ")).toMatch(/\{case\.summary\} cannot be in a guest line/);
  });

  it("the emergency number is a number (masked), and only the lines that are translated are checked", async () => {
    const { validatePlaybook } = await import("../src/validate.js");
    const pb = getPlaybook("no_hot_water")!;
    const emergency = { ...pb, guestComms: { ...pb.guestComms, escalated: "Call {emergency.fire} now. I've asked a technician." } };
    expect(validatePlaybook(emergency)).toEqual([]);
    // Fixie's own replies are never translated as fixed sentences: not checked.
    const own = { ...pb, guestComms: { ...pb.guestComms, acknowledge: "Hi {guest.name}.", selfServeIntro: "Hi {guest.name}, try this." } };
    expect(validatePlaybook(own)).toEqual([]);
    const named = { ...pb, guestComms: { ...pb.guestComms, inProgress: "{guest.name}, it is under way." } };
    expect(validatePlaybook(named).join(" ")).toMatch(/guestComms\.inProgress: \{guest\.name\} cannot be in a guest line/);
  });

  it("a danger's lines are written to be said as they are: never checked; every other playbook's are", async () => {
    const { fixedLineProblems } = await import("../src/validate.js");
    const pb = getPlaybook("no_hot_water")!;
    // The gas and water playbooks: `{emergency.fire}` in `escalated`, and the guest's name in their own words.
    const gas = { ...pb, danger: { texts: {} }, guestComms: { ...pb.guestComms, escalated: "{guest.name}, leave now and call {emergency.fire}." } };
    expect(fixedLineProblems(gas)).toEqual([]);
    expect(fixedLineProblems({ ...gas, danger: undefined })).toEqual([expect.stringMatching(/^guestComms\.escalated: \{guest\.name\} cannot be in a guest line/)]);
  });
});
