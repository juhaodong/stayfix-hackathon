import { applianceLabel, TEAM_ROLE } from "./chapters.js";
import type { Condition, Playbook } from "./types.js";

/** A suggested change in the words the Suggestions page reads it in. */
export interface ChangeExplained {
  /** What changes for a guest, after what Fixie found: "With this change, a guest who mentions F28 …". */
  effect: string;
  /** The change itself, one line: "Adds a rule before the steps; the reset is not offered with F28". */
  changes: string;
  /** What the guest reads where the change takes them (the playbook's own line), or null. */
  guestReads: string | null;
}

const sameWords = (a: string[], b: string[]) => a.length === b.length && a.every((w, i) => w.toLowerCase() === b[i]!.toLowerCase());
const skips = (c: Condition): c is Extract<Condition, { kind: "guest_says" }> => c.kind === "guest_says" && !!c.skipsSelfHelp;

/**
 * Explains a change that adds one rule skipping the self-serve steps (the learner's kind of change,
 * F28): what it does for a guest, the change in one line, and the line the guest reads instead. Any
 * other change returns null and the page lists its lines by chapter.
 */
export function explainChange(before: Playbook, after: Playbook): ChangeExplained | null {
  const added = after.escalateWhen.filter(skips).filter((c) => !before.escalateWhen.some((b) => skips(b) && sameWords(b.anyOf, c.anyOf)));
  const s = before.selfServe;
  if (added.length !== 1 || !s) return null;
  const fact = added[0]!.anyOf[0]!;
  const reset = s.fallbackSteps.some((x) => /\breset\b/i.test(x));
  const thing = s.appliance ? `the ${applianceLabel(s.appliance)}` : "the appliance";
  const core = before.tickets.find((t) => !t.when && t.guestFacing) ?? before.tickets.find((t) => !t.when);
  const role = core ? TEAM_ROLE[core.team].replace(/^an? /, "") : null;
  return {
    effect: `With this change, a guest who mentions ${fact} is not asked to ${reset ? `reset ${thing}` : "try the steps"}: ${role ? `the ${role}'s job opens` : "a person takes over"} right after Fixie's questions. Every other guest still tries the ${s.fallbackSteps.length} steps first.`,
    changes: `Adds a rule before the steps; ${reset ? "the reset is" : "the steps are"} not offered with ${fact}`,
    guestReads: after.guestComms.escalated ? `"${after.guestComms.escalated}"` : null,
  };
}
