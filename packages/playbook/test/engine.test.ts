import { describe, expect, it } from "vitest";
import { decide, dueBeforeArrival, fill, followUps, getPlaybook, holds, instantiateTicket, INTERNAL_WORDING, playbooks, scopeToWiden, type CaseFacts } from "../src/index.js";

const hotWater = getPlaybook("no_hot_water")!;
const lockedOut = getPlaybook("locked_out")!;

// 2026-11-27 22:10 in Berlin (CET, UTC+1)
const at = (hhmm: string, day = "2026-11-27") => new Date(`${day}T${hhmm}:00+01:00`);

const base: CaseFacts = {
  now: at("22:10"),
  timeZone: "Europe/Berlin",
  severity: "high",
  selfServeFailed: false,
  selfServeRounds: 0,
  guestRequestedHuman: false,
  guestText: "there's no hot water in the shower",
  nextCheckIn: null,
  previousSameTypeCases: [],
};

const ctx = {
  caseId: "case_1",
  reservationId: "r1",
  unitId: "u1",
  buildingId: "b1",
  buildingUnitIds: ["u1", "u2"],
  vars: { unit: { code: "BER-MIT-101" }, appliance: { model: "Vaillant ecoTEC plus" } },
};

describe("decide: no_hot_water", () => {
  it("keeps going with self-serve while nothing has failed", () => {
    expect(decide(hotWater, base)).toEqual({ escalate: false, reasons: [], tickets: [] });
  });

  it("escalates to maintenance once self-serve failed", () => {
    const d = decide(hotWater, { ...base, selfServeFailed: true });
    expect(d.escalate).toBe(true);
    expect(d.reasons).toEqual(["self-serve steps did not help"]);
    expect(d.tickets.map((t) => t.id)).toEqual(["fix_boiler"]);
  });

  it("opens only the core ticket on escalation; follow-ups are the dispatcher's", () => {
    const d = decide(hotWater, { ...base, selfServeFailed: true, nextCheckIn: at("15:00", "2026-11-28") });
    expect(d.tickets.map((t) => t.id)).toEqual(["fix_boiler"]);
  });

  it("names the pre-arrival check as a follow-up when the next guest arrives within 48h", () => {
    const soon = followUps(hotWater, { ...base, nextCheckIn: at("15:00", "2026-11-28") });
    expect(soon.map((x) => [x.template.id, x.reason])).toEqual([["precheck_next_arrival", "next guest arrives within 48h"]]);
    expect(followUps(hotWater, { ...base, nextCheckIn: at("15:00", "2026-12-05") })).toEqual([]);
  });

  it("widens a reservation ticket to the apartment when the next guest is close", () => {
    const scope = { kind: "reservation" as const, reservationId: "r1", unitId: "u1" };
    const fix = hotWater.tickets.find((t) => t.id === "fix_boiler");
    const soon = { ...base, nextCheckIn: at("15:00", "2026-11-28") };
    expect(scopeToWiden(scope, fix, soon)).toBe("next guest arrives in 17 h, so it has to be fixed for the apartment, not just this stay");
    expect(scopeToWiden(scope, fix, { ...base, nextCheckIn: at("15:00", "2026-12-05") })).toBeNull();
    expect(scopeToWiden({ kind: "unit", unitId: "u1" }, fix, soon)).toBeNull();
    // Letting this guest in is about this stay, not the apartment: never widened.
    expect(scopeToWiden(scope, lockedOut.tickets.find((t) => t.id === "let_guest_in"), soon)).toBeNull();
  });

  it("escalates right away on a safety phrase, even before self-serve", () => {
    const d = decide(hotWater, { ...base, guestText: "No hot water and there's a smell of gas in the kitchen" });
    expect(d.escalate).toBe(true);
    expect(d.reasons[0]).toMatch(/guest mentioned/);
  });

  it("matches safety phrases as words, not inside other words", () => {
    expect(holds({ kind: "guest_says", anyOf: ["gas"] }, { ...base, guestText: "the gastro place downstairs" })).toBe(false);
  });

  it("escalates without steps when the guest follows up or says every tap is cold, also for the heating", () => {
    expect(decide(hotWater, { ...base, guestText: "Any update? Every tap is still cold." }).escalate).toBe(true);
    expect(decide(getPlaybook("no_heating")!, { ...base, guestText: "It's every tap and every radiator, since 8 am." }).escalate).toBe(true);
    expect(decide(hotWater, { ...base, guestText: "The shower is cold." }).escalate).toBe(false);
  });

  it("escalates when the guest asks for a person", () => {
    expect(decide(hotWater, { ...base, guestRequestedHuman: true }).escalate).toBe(true);
  });
});

describe("conditions", () => {
  it("night wraps around midnight in the apartment's time zone", () => {
    const night = { kind: "night", fromHour: 22, toHour: 7 } as const;
    expect(holds(night, { ...base, now: at("23:40") })).toBe(true);
    expect(holds(night, { ...base, now: at("06:59") })).toBe(true);
    expect(holds(night, { ...base, now: at("07:00") })).toBe(false);
    expect(holds(night, { ...base, now: at("21:59") })).toBe(false);
    // 22:30 UTC is 23:30 in Berlin
    expect(holds(night, { ...base, now: new Date("2026-11-27T21:30:00Z") })).toBe(true);
  });

  it("at night a lockout still tries the lock first, and escalates when it fails", () => {
    expect(decide(lockedOut, { ...base, severity: "critical", now: at("23:40") }).escalate).toBe(false);
    const d = decide(lockedOut, { ...base, severity: "critical", now: at("23:40"), selfServeFailed: true });
    expect(d.escalate).toBe(true);
    expect(d.tickets.map((t) => t.team)).toEqual(["property_management", "property_management"]);
  });

  it("severity_at_least compares levels", () => {
    const c = { kind: "severity_at_least", level: "medium" } as const;
    expect(holds(c, { ...base, severity: "low" })).toBe(false);
    expect(holds(c, { ...base, severity: "medium" })).toBe(true);
    expect(holds(c, { ...base, severity: "critical" })).toBe(true);
  });

  it("repeat_issue looks back the given number of days", () => {
    const c = { kind: "repeat_issue", withinDays: 30 } as const;
    expect(holds(c, { ...base, previousSameTypeCases: [at("10:00", "2026-11-10")] })).toBe(true);
    expect(holds(c, { ...base, previousSameTypeCases: [at("10:00", "2026-10-01")] })).toBe(false);
  });

  it("next_checkin_within ignores arrivals in the past", () => {
    const c = { kind: "next_checkin_within", hours: 48 } as const;
    expect(holds(c, { ...base, nextCheckIn: at("15:00", "2026-11-26") })).toBe(false);
  });
});

describe("instantiateTicket", () => {
  it("fills placeholders and builds the scope", () => {
    const fix = hotWater.tickets.find((t) => t.id === "fix_boiler")!;
    expect(instantiateTicket(fix, ctx)).toEqual({
      guestFacing: true,
      caseId: "case_1",
      title: "No hot water at BER-MIT-101",
      description: "Guest reports no hot water. Self-serve reset did not help. Boiler: Vaillant ecoTEC plus.",
      team: "property_management",
      scope: { kind: "reservation", reservationId: "r1", unitId: "u1" },
      priority: "p2",
      slaMinutes: 120,
      playbookStep: "fix_boiler",
      parentId: null,
      blocksParent: false,
    });
  });

  it("builds reservation and building scopes", () => {
    const letIn = lockedOut.tickets.find((t) => t.id === "let_guest_in")!;
    expect(instantiateTicket(letIn, ctx).scope).toEqual({ kind: "reservation", reservationId: "r1", unitId: "u1" });
    expect(instantiateTicket({ ...letIn, scope: "building" }, ctx).scope).toEqual({ kind: "building", buildingId: "b1", unitIds: ["u1", "u2"] });
  });

  it("leaves unknown placeholders visible", () => {
    expect(fill("ETA {eta}", {})).toBe("ETA {eta}");
  });
});

describe("playbooks", () => {
  it("have unique ids and ticket ids", () => {
    expect(new Set(playbooks.map((p) => p.id)).size).toBe(playbooks.length);
    for (const p of playbooks) expect(new Set(p.tickets.map((t) => t.id)).size).toBe(p.tickets.length);
  });
});

describe("self-serve rounds and fallback", () => {
  it("escalates once the guest has tried maxRounds rounds", () => {
    expect(decide(lockedOut, { ...base, now: at("12:00"), severity: "critical", selfServeRounds: 1 }).escalate).toBe(false);
    const d = decide(lockedOut, { ...base, now: at("12:00"), severity: "critical", selfServeRounds: 2 });
    expect(d.escalate).toBe(true);
    expect(d.reasons).toEqual(["tried 2 round(s) of self-serve (max 2)"]);
  });

  it("always sends 'other' to a person", () => {
    const d = decide(getPlaybook("other")!, base);
    expect(d.escalate).toBe(true);
    expect(d.tickets.map((t) => t.team)).toEqual(["guest_communication"]);
  });

  it("marks the ticket the guest waits for as guest-facing", () => {
    const fix = hotWater.tickets.find((t) => t.id === "fix_boiler")!;
    const pre = hotWater.tickets.find((t) => t.id === "precheck_next_arrival")!;
    expect(instantiateTicket(fix, ctx).guestFacing).toBe(true);
    expect(instantiateTicket(pre, ctx).guestFacing).toBe(false);
  });
});

describe("guest wording", () => {
  it("names roles, never a team's name or kind (\"our team\" is fine)", () => {
    for (const p of playbooks) {
      for (const line of Object.values(p.guestComms)) expect(line, `${p.id}: ${line}`).not.toMatch(INTERNAL_WORDING);
    }
  });
});

describe("dueBeforeArrival", () => {
  const precheck = hotWater.tickets.find((t) => t.id === "precheck_next_arrival")!;
  const now = at("16:58");
  const h = (n: number) => new Date(now.getTime() + n * 3_600_000);

  it("is due 2 h before a next arrival that comes before the SLA", () => {
    expect(dueBeforeArrival(precheck, now, h(23))).toEqual(h(21));
  });
  it("keeps the SLA when the arrival is later than it", () => {
    expect(dueBeforeArrival(precheck, now, h(40))).toEqual(h(24));
  });
  it("is never due sooner than 30 min from now", () => {
    expect(dueBeforeArrival(precheck, now, h(1))).toEqual(h(0.5));
  });
  it("is never due after the arrival itself", () => {
    const soon = new Date(now.getTime() + 20 * 60_000);
    expect(dueBeforeArrival(precheck, now, soon)).toEqual(soon);
  });
  it("changes nothing without a next arrival or without the field", () => {
    expect(dueBeforeArrival(precheck, now, null)).toBeNull();
    expect(dueBeforeArrival(hotWater.tickets.find((t) => t.id === "fix_boiler")!, now, h(23))).toBeNull();
  });
  it("is set on every follow-up that must be done before the next arrival", () => {
    const beforeArrival = playbooks.flatMap((p) => p.tickets.filter((t) => t.dueBeforeNextArrivalMinutes !== undefined).map((t) => `${p.id}/${t.id}`));
    expect(beforeArrival.sort()).toEqual(["lost_key/change_lock_code", "no_hot_water/precheck_next_arrival", "pests/pest_control", "smoke_detector/replace_detector"]);
  });
});
