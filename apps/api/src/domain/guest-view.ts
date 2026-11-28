import type * as C from "@stayfix/contracts";
import { OPEN_TICKET_STATUSES } from "@stayfix/contracts";
import type { Playbook } from "@stayfix/playbook";

/**
 * The facts the guest app needs beside the stage, as pure functions of the case: how the
 * work the guest waits for is going, whether steps to try are out, the confirm question's answers
 * and, for an urgent problem, the number to call. Guest-safe: no team, no ticket text, no note.
 */

/** The confirm question's answers when the playbook has no pair of its own. */
export const DEFAULT_CONFIRM_REPLIES: [string, string] = ["Yes, it works", "No, still not working"];

type Visit = { status: C.TicketStatus; eta?: Date | null; team?: string };

/**
 * On hold while the work cannot go on; started once it is in progress (work done in the chat: once
 * a colleague accepted it, nobody comes); late once the time given has passed with the work not
 * started (`missed`: the same `etaMissed` the guest's line follows); coming while a time
 * holds or someone accepted the work; waiting before that. Nothing when no work the guest waits
 * for is open.
 */
export function workProgress(visit: Visit | null, missed = false, opts: { withdrawn?: boolean } = {}): C.GuestCaseView["progress"] {
  if (!visit || !OPEN_TICKET_STATUSES.includes(visit.status)) return undefined;
  if (visit.status === "blocked") return "on_hold";
  // A job passed to someone who has not accepted it is to do again (TicketsService.assign).
  const accepted = visit.status === "acknowledged";
  if (visit.status === "in_progress" || (accepted && visit.team === "guest_communication")) return "started";
  // A time that passed, or a time the guest was told that no longer holds: "Delayed".
  if (missed || opts.withdrawn) return "late";
  if (visit.eta || accepted) return "coming";
  return "waiting";
}

/** The steps the guest can try alone for this problem in this apartment (its appliance's own first). */
export function stepsFor(playbook: Playbook, appliances: { kind: string; selfHelpSteps: string[] }[]): string[] {
  const own = playbook.selfServe?.appliance ? appliances.find((a) => a.kind === playbook.selfServe?.appliance) : undefined;
  return own?.selfHelpSteps.length ? own.selfHelpSteps : (playbook.selfServe?.fallbackSteps ?? []);
}

/**
 * Urgent for the guest (the console's "Urgent"): the playbook starts this kind of problem critical,
 * or a colleague raised this case to critical. A lockout lowered later stays urgent: a guest outside
 * is a guest outside.
 */
export const isUrgent = (playbook: Playbook, severity?: C.Severity) => playbook.defaultSeverity === "critical" || severity === "critical";

/**
 * The guest is trying the steps they were given: the concierge recorded when it gave
 * them (`stepsHandedAt`, never read from the words, so a model that rewords them or another language
 * counts the same), and since then the guest has not answered and no colleague has written to them.
 * A question asked first records nothing: then no "That worked" chip.
 */
export function tryingStepsSince(stepsHandedAt: Date | null | undefined, since: { role: string; createdAt: Date }[]): boolean {
  if (!stepsHandedAt) return false;
  return !since.some((m) => m.createdAt > stepsHandedAt && (m.role === "guest" || m.role === "staff"));
}

export function guestViewFacts(input: {
  caseStatus: C.CaseStatus;
  stage: C.GuestStage;
  visit: Visit | null;
  playbook: Playbook;
  appliances: { kind: string; selfHelpSteps: string[] }[];
  onDutyPhone: string | null | undefined;
  /** The time given passed with the work not started (`etaMissed`). */
  missed?: boolean;
  /** A time the guest was told no longer holds, with no new one. */
  withdrawn?: boolean;
  /** The case's severity now (a colleague may have raised it). */
  severity?: C.Severity;
  /** When the concierge last gave the guest the steps. */
  stepsHandedAt?: Date | null;
  /** The visible guest and staff messages since then. */
  saidSinceSteps?: { role: string; createdAt: Date }[];
}): Pick<C.GuestCaseView, "progress" | "tryingSteps" | "confirmReplies" | "callUs"> {
  const { caseStatus, stage, visit, playbook } = input;
  const open = stage !== "fixed" && stage !== "moved" && caseStatus !== "resolved" && caseStatus !== "closed";
  const progress = open && stage !== "confirm" ? workProgress(visit, input.missed, { withdrawn: input.withdrawn }) : undefined;
  const steps = stepsFor(playbook, input.appliances);
  const tryingSteps = (caseStatus === "triage" || caseStatus === "self_serve") && steps.length > 0 && tryingStepsSince(input.stepsHandedAt, input.saidSinceSteps ?? []);
  return {
    ...(progress ? { progress } : {}),
    tryingSteps,
    ...(stage === "confirm"
      ? { confirmReplies: [playbook.guestComms.confirmYes ?? DEFAULT_CONFIRM_REPLIES[0], playbook.guestComms.confirmNo ?? DEFAULT_CONFIRM_REPLIES[1]] as [string, string] }
      : {}),
    ...(open && isUrgent(playbook, input.severity) && input.onDutyPhone ? { callUs: input.onDutyPhone } : {}),
  };
}
