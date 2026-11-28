import type { Playbook } from "./types.js";

/** A published change says: when the guest says this, the self-help steps are skipped. */
export interface SelfHelpSkipped {
  /** What the guest said that the rule names ("F28"). */
  phrase: string;
  /** One line for the concierge, why there are no steps: "No reset for F28: it did not help in earlier cases." */
  line: string;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Whether a published change skips this playbook's self-help steps for what the guest said.
 * Such a change ("Skip the reset when the boiler shows F28", `drafts.ts` in the api's learning) marks
 * its `guest_says` rule `skipsSelfHelp`; any other rule (the code playbooks' own, a learned new
 * playbook's "no power" with its `line`) keeps the steps.
 * `steps`: the steps that would be offered (the apartment's own or the playbook's), to name them.
 */
export function selfHelpSkipped(playbook: Playbook, guestText: string, steps: readonly string[] = playbook.selfServe?.fallbackSteps ?? []): SelfHelpSkipped | null {
  const text = guestText.toLowerCase();
  for (const c of playbook.escalateWhen) {
    if (c.kind !== "guest_says" || !c.skipsSelfHelp) continue;
    const phrase = c.anyOf.find((p) => new RegExp(`\\b${escape(p.toLowerCase())}\\b`).test(text));
    if (!phrase) continue;
    const what = steps.some((s) => /\breset\b/i.test(s)) ? "reset" : "self-help steps";
    return { phrase, line: `No ${what} for ${phrase}: it did not help in earlier cases.` };
  }
  return null;
}

/**
 * The escalation line as the guest may read it: "Thanks for trying." / "Thanks for checking."
 * only when the guest tried something; a guest whose steps were skipped (F28) tried nothing.
 */
export function escalatedLine(line: string, tried: boolean): string {
  return tried ? line : line.replace(/^Thanks for (trying|checking)\.\s*/i, "");
}
