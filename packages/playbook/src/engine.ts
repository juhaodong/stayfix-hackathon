import type { CreateTicket, DoorKind, Severity, TicketScope } from "@stayfix/contracts";
import type { Condition, Playbook, TicketTemplate } from "./types.js";

/**
 * What we know about a case at the moment we decide. The api gathers these; the engine only
 * reads them, so every decision is reproducible in a test.
 */
export interface CaseFacts {
  now: Date;
  /** IANA zone of the apartment, for "night" rules. */
  timeZone: string;
  severity: Severity;
  selfServeFailed: boolean;
  /** Rounds of self-serve steps the guest has tried. Past the playbook's maxRounds we escalate. */
  selfServeRounds: number;
  guestRequestedHuman: boolean;
  /** Everything the guest wrote in this case. */
  guestText: string;
  /** Next arrival in the same unit after the current stay, if any. */
  nextCheckIn: Date | null;
  /** Earlier cases of the same type in the same unit. */
  previousSameTypeCases: Date[];
  /** How the apartment door is locked; unknown counts as a key handed over. */
  doorKind?: DoorKind;
}

const SEVERITY_ORDER: Severity[] = ["low", "medium", "high", "critical"];

function localHour(now: Date, timeZone: string): number {
  const h = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone }).format(now);
  return Number(h);
}

/** True when the condition holds for these facts. */
export function holds(cond: Condition, f: CaseFacts): boolean {
  switch (cond.kind) {
    case "always":
    case "on_report":
      return true;
    case "self_serve_failed":
      return f.selfServeFailed;
    case "guest_requests_human":
      return f.guestRequestedHuman;
    case "night": {
      const h = localHour(f.now, f.timeZone);
      return cond.fromHour > cond.toHour ? h >= cond.fromHour || h < cond.toHour : h >= cond.fromHour && h < cond.toHour;
    }
    case "next_checkin_within":
      return f.nextCheckIn !== null && f.nextCheckIn.getTime() - f.now.getTime() <= cond.hours * 3_600_000 && f.nextCheckIn >= f.now;
    case "guest_says": {
      const text = f.guestText.toLowerCase();
      return cond.anyOf.some((phrase) => new RegExp(`\\b${escape(phrase.toLowerCase())}\\b`).test(text));
    }
    case "severity_at_least":
      return SEVERITY_ORDER.indexOf(f.severity) >= SEVERITY_ORDER.indexOf(cond.level);
    case "repeat_issue": {
      const since = f.now.getTime() - cond.withinDays * 86_400_000;
      return f.previousSameTypeCases.some((d) => d.getTime() >= since);
    }
    case "door_lock":
      return cond.is.includes(f.doorKind ?? "physical_key");
  }
}

const DOOR_WORDS: Record<DoorKind, string> = { smart_lock: "a smart lock", key_box: "a key from a key box", physical_key: "a key handed over" };

/** Whether the playbook's self-help steps apply behind this door. */
export const stepsApplyBehind = (p: Playbook, door: DoorKind | undefined): boolean => !p.selfServe?.door || p.selfServe.door.includes(door ?? "physical_key");

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Human-readable reason for a condition, for timelines and the copilot. */
export function describe(cond: Condition): string {
  switch (cond.kind) {
    case "always":
      return "always handled by a person";
    case "on_report":
      return "the job opens as soon as the guest reports it";
    case "self_serve_failed":
      return "self-serve steps did not help";
    case "guest_requests_human":
      return "guest asked for a person";
    case "night":
      return `it's night (${cond.fromHour}:00–${cond.toHour}:00)`;
    case "next_checkin_within":
      return `next guest arrives within ${cond.hours}h`;
    case "guest_says":
      return `guest mentioned: ${cond.anyOf.join(", ")}`;
    case "severity_at_least":
      return `severity is ${cond.level} or higher`;
    case "repeat_issue":
      return `same issue in this apartment within ${cond.withinDays} days`;
    case "door_lock":
      return `the door is locked by ${cond.is.map((k) => DOOR_WORDS[k]).join(" or ")}`;
  }
}

export interface Decision {
  escalate: boolean;
  /** Why we escalate (empty when we don't). */
  reasons: string[];
  /** Core tickets to open now (templates without their own `when`). */
  tickets: TicketTemplate[];
}

/**
 * Decide the next move for a case. Escalates when any `escalateWhen` holds and then opens the
 * core tickets (templates without their own `when`). Follow-ups that depend on time or other
 * bookings are the dispatcher's job: see `followUps` and `scopeToWiden`.
 */
export function decide(playbook: Playbook, f: CaseFacts): Decision {
  const reasons = playbook.escalateWhen.filter((c) => holds(c, f)).map(describe);
  const maxRounds = playbook.selfServe?.maxRounds;
  if (maxRounds !== undefined && f.selfServeRounds >= maxRounds && !reasons.includes(describe({ kind: "self_serve_failed" }))) {
    reasons.push(`tried ${f.selfServeRounds} round(s) of self-serve (max ${maxRounds})`);
  }
  if (reasons.length === 0) return { escalate: false, reasons: [], tickets: [] };
  return {
    escalate: true,
    reasons,
    tickets: playbook.tickets.filter((t) => !t.when),
  };
}

/** Follow-up templates whose condition holds now (the dispatcher opens them once). */
export function followUps(playbook: Playbook, f: CaseFacts): { template: TicketTemplate; reason: string }[] {
  return playbook.tickets.flatMap((t) => (t.when && holds(t.when, f) ? [{ template: t, reason: describe(t.when) }] : []));
}

/** Hours before the next arrival under which an apartment problem stops being one guest's problem. */
export const WIDEN_BEFORE_ARRIVAL_HOURS = 48;

/**
 * A reservation-scoped ticket about the apartment itself (its template says `widenBeforeArrival`)
 * should cover the apartment once another guest is about to arrive: returns the reason, or null.
 */
export function scopeToWiden(scope: TicketScope, template: TicketTemplate | undefined, f: CaseFacts): string | null {
  if (!template?.widenBeforeArrival) return null;
  if (scope.kind !== "reservation" || !f.nextCheckIn) return null;
  if (!holds({ kind: "next_checkin_within", hours: WIDEN_BEFORE_ARRIVAL_HOURS }, f)) return null;
  const hours = Math.round((f.nextCheckIn.getTime() - f.now.getTime()) / 3_600_000);
  return `next guest arrives in ${hours} h, so it has to be fixed for the apartment, not just this stay`;
}

export interface TicketContext {
  caseId: string;
  reservationId: string;
  unitId: string;
  buildingId: string;
  /** All units in the building, for building-wide tickets. */
  buildingUnitIds: string[];
  /** Values for {placeholders} in titles and descriptions, e.g. { unit: { code } }. */
  vars: Record<string, unknown>;
}

export function scopeFor(template: TicketTemplate, ctx: TicketContext): TicketScope {
  switch (template.scope) {
    case "reservation":
      return { kind: "reservation", reservationId: ctx.reservationId, unitId: ctx.unitId };
    case "unit":
      return { kind: "unit", unitId: ctx.unitId };
    case "building":
      return { kind: "building", buildingId: ctx.buildingId, unitIds: ctx.buildingUnitIds };
  }
}

/** Fill {a.b} placeholders from a nested object; unknown keys stay as they are. */
export function fill(template: string, vars: Record<string, unknown>): string {
  return template.replace(/\{([\w.]+)\}/g, (match, path: string) => {
    const value = path.split(".").reduce<unknown>((acc, key) => {
      return acc && typeof acc === "object" ? (acc as Record<string, unknown>)[key] : undefined;
    }, vars);
    return value === undefined || value === null ? match : String(value);
  });
}

/** The shortest time a ticket due before the next arrival gets, so it is never due on opening. */
export const MIN_DUE_MINUTES = 30;

/**
 * When a ticket from this template is due: now + its SLA, or, for work due before the next arrival
 * (`dueBeforeNextArrivalMinutes`), the next check-in minus that buffer when that is earlier, but
 * never sooner than 30 min from now, and never later than the arrival itself. Null for a template without that field or without a next arrival
 * (the SLA applies as usual).
 */
export function dueBeforeArrival(template: TicketTemplate, now: Date, nextCheckIn: Date | null): Date | null {
  if (template.dueBeforeNextArrivalMinutes === undefined || !nextCheckIn) return null;
  const sla = now.getTime() + template.slaMinutes * 60_000;
  // The 30 min floor never goes past the arrival itself (a guest 20 min away: due at the arrival).
  const floor = Math.min(now.getTime() + MIN_DUE_MINUTES * 60_000, nextCheckIn.getTime());
  const arrival = Math.max(nextCheckIn.getTime() - template.dueBeforeNextArrivalMinutes * 60_000, floor);
  return new Date(Math.min(sla, arrival));
}

/** Turn a playbook ticket template into the api's CreateTicket input. */
export function instantiateTicket(template: TicketTemplate, ctx: TicketContext): CreateTicket {
  return {
    caseId: ctx.caseId,
    title: fill(template.title, ctx.vars),
    description: fill(template.description, ctx.vars),
    team: template.team,
    scope: scopeFor(template, ctx),
    priority: template.priority,
    slaMinutes: template.slaMinutes,
    playbookStep: template.id,
    guestFacing: template.guestFacing ?? false,
    parentId: null,
    blocksParent: false,
  };
}
