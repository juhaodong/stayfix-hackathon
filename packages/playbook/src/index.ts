export * from "./types.js";
export * from "./engine.js";
export * from "./registry.js";
export * from "./validate.js";
export * from "./chapters.js";
export * from "./person-calls.js";
export * from "./danger.js";
export * from "./skip.js";

/**
 * A line as Fixie may post it while a colleague answers the guest: the facts only. Fixie
 * cannot keep a promise then ("I'll tell you here when…", "I'll stay here with you."), so a sentence
 * that starts with one goes ("I'll", "I’ll", "I will", "We'll", "We will"), and a trailing "and I'll …"
 * clause too. A line that is only a promise keeps the time it names as a fact ("I'll confirm by 14:00."
 * → "Expected by 14:00."); with no time it has no fact: "" (not said while a colleague answers).
 */
export function factsOnly(line: string): string {
  // "I'll", "I’ll" (a curly apostrophe), "I will", "We'll", "We will": a promise, whoever makes it.
  const PROMISE = /^(?:I|We)(?:['’]ll| will)\b/i;
  const CLAUSE = /,?\s+and (?:I|we)(?:['’]ll| will)\b[^.!?]*([.!?])/i;
  const sentences = line.split(/(?<=[.!?])\s+/);
  const kept = sentences.map((s) => s.replace(CLAUSE, "$1")).filter((s) => !PROMISE.test(s.trim()));
  const left = kept.join(" ").trim();
  if (left) return left;
  // Only a promise with the time the team gave ("I'll confirm by 14:00."): that time, as a fact.
  // Only a promise and nothing else: no fact to say (""), so the line is not said.
  const time = /\b(by|around) (\d{1,2}:\d{2}|\{eta\})/.exec(line);
  return time ? `Expected ${time[1]} ${time[2]}.` : "";
}

/** Lines that don't belong to one playbook. */
export const genericGuestComms = {
  resolvedConfirmed: "Fixed — thanks for confirming.",
  resolvedByStaff: "We've marked this as fixed. Tell us here if anything is still wrong.",
  /**
   * The work is on hold: no time, and no promise of one. Said in parts: why
   * (an approval of the cost, else nothing more), that a time given before no longer holds (only when
   * one stood when the hold began), and what happens next. One message.
   */
  holdForApproval: "This needs an approval before the work can go on.",
  holdGeneric: "This is on hold for now.",
  /** A part is on its way; `{day}`: the day it arrives ("Monday 30 November"), when the team said one. */
  holdForPart: "A part is needed and arrives on {day}.",
  holdForPartNoDay: "A part is needed and has been ordered.",
  holdTimeGone: "The time we gave you no longer holds.",
  holdNext: "I'll write to you here when I know more.",
  /**
   * The guest said it is not fixed and the job went back to the person who did it: true, no
   * "asked again", and nothing about anyone coming back (a lock reset from the office: nobody came).
   * By the job's kind, as the role lines: work on site, the local team's, or done in the chat.
   */
  notFixedBackOnSite: "It is back with the {role} who worked on it. I'll tell you here when they are on the way.",
  notFixedBackInChat: "It is back with the colleague who looked at it. They will answer you here.",
  /** The local team's work, possibly done from the office (a lock reset): nobody "on the way". */
  notFixedBackLocal: "It is back with the colleague who worked on it. I'll tell you here when there is news.",
  /** Before the line after "not fixed", while Fixie answers. */
  notFixedSorry: "I'm sorry it's still not right.",
  /** A colleague closed the case without the guest's answer to "is it fixed?". */
  closedUnconfirmed: "We have closed this. Write here if it is not right.",
  /** A tapped "Yes" / "No" that no longer answers an open question (a double tap, a stale tap). */
  answerNoted: "We noted your answer already. Write here if anything has changed.",
  /** A tapped "No" after the case was closed (an old screen): what is true, and what to do. */
  answerAfterClosed: "This is closed. Write here what is still not right.",
  /** A tapped "Yes" while the job is open again after a "No": passed on, nothing changed by it. */
  answerWhileOpen: "Thanks. I've passed that on to the team.",
  /** No job to reopen: a colleague is called to look at it. */
  notFixedNoJob: "A colleague will look at it and answer you here.",
  /** The approval came and no time is set yet: the first news, not "the time no longer holds". */
  approvedNoTime: "The repair is approved. I'll tell you here when there is a time.",
  /** A new time in place of an earlier one the guest was told. `{eta}`, `{was}`: clock times. */
  newTime: "New time: around {eta} (it was {was}).",
  newTimeInChat: "New time: by {eta} (it was {was}).",
  /** A time the guest was told stopped holding with no new one (given back, reassigned, cleared) . */
  timeWithdrawn: "The time we gave you no longer holds. I'll write to you here when there is a new one.",
  /**
   * The time given has passed and nobody has started, for a playbook without its own
   * `guestComms.etaMissed`. `{role}` is who comes, as the guest may hear it ("The technician").
   */
  etaMissed: "{role} is running late. We're checking with them, and I'll write to you here.",
  /** The same when there is nobody to name: work done in the chat, or a job nobody has taken yet. */
  etaMissedNoRole: "This is taking longer than we said. We're checking, and I'll write to you here.",
  /**
   * The work has started, for a playbook without its own `guestComms.inProgress`: about the
   * work, never a clock. `{role}` as above.
   */
  inProgress: "{role} is working on it now.",
  /** The same for work done in the chat. */
  inProgressInChat: "We're working on it now.",
  /**
   * A job a person added by hand that the guest waits for: no playbook template words it, so
   * the lines go by the team's role. `{role}`: "A technician"; `{theRole}`: "The technician".
   */
  /** Nobody has taken it yet: who was asked, and that I write here (no promise of anyone coming). `{aRole}`: "a technician". */
  escalatedByRole: "I've asked for {aRole} to look at this. I'll tell you here as soon as someone is on the way.",
  escalatedInChat: "I've passed this to a colleague. I'll tell you here as soon as someone has it.",
  ticketAcknowledgedByRole: "{role} has taken this on. I'll tell you here when they are on the way.",
  ticketAcknowledgedInChat: "A colleague has taken this on and will answer you here.",
  etaSetByRole: "{theRole} expects to arrive around {eta}.",
  etaSetInChat: "We expect to have this sorted by {eta}.",
  resolvedCheckByRole: "{theRole} marked it as done. Is everything working now?",
  resolvedCheckInChat: "We've marked this as done. Is everything sorted now?",
};
export * from "./flow.js";
export * from "./catalogue-rows.js";
export * from "./merge-patch.js";
export * from "./explain.js";
export * from "./lanes.js";
export * from "./trace.js";
export * from "./health.js";
export * from "./wording.js";
export * from "./hot-water-alternative.js";
export * from "./lock-events.js";
