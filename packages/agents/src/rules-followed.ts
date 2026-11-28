import { applianceKindOf, type GuestSafeContext } from "@stayfix/contracts";
import { escalatedLine, getPlaybook, selfHelpSkipped, type Playbook, type SelfHelpSkipped } from "@stayfix/playbook";
import { classify } from "./guest-words.js";

/**
 * A published change is followed in full: when it skips the self-help steps for what the
 * guest said, the steps are not in what the concierge is given for that case at all — not the
 * apartment's appliance steps in the stay, not the playbook's own steps — and one line says why.
 * The model concierge (its context note and its get_stay / read_playbook tools) and the rules
 * concierge read through this one function.
 */
export function followedRules<T extends GuestSafeContext>(stay: T, guestSaid: string, playbook?: Playbook | null): { stay: T; playbook: Playbook | null; skipped: SelfHelpSkipped | null } {
  const p = playbook ?? (stay.activeCase ? getPlaybook(stay.activeCase.playbookId) : classify(guestSaid)) ?? null;
  if (!p || !guestSaid.trim()) return { stay, playbook: p, skipped: null };
  const own = p.selfServe?.appliance ? stay.unit.appliances.find((a) => a.kind === p.selfServe?.appliance)?.selfHelpSteps : undefined;
  const skipped = selfHelpSkipped(p, guestSaid, own?.length ? own : (p.selfServe?.fallbackSteps ?? []));
  if (!skipped) return { stay, playbook: p, skipped: null };
  // Only the appliance the rule is about loses its steps (the boiler, not the washing machine).
  const about = p.selfServe?.appliance;
  return {
    stay: {
      ...stay,
      unit: {
        ...stay.unit,
        appliances: stay.unit.appliances.map((a) => (!about || a.kind === about ? { ...a, selfHelpSteps: [] } : a)),
        ...(stay.unit.equipment ? { equipment: stay.unit.equipment.map((e) => (!about || applianceKindOf(e.name) === about ? { ...e, instructions: [] } : e)) } : {}),
      },
    },
    playbook: withoutSelfHelp(p),
    skipped,
  };
}


/**
 * A playbook without its self-help: no steps, no intro that announces them ("Most of the time
 * a boiler reset fixes it…"), and an escalation line that does not thank the guest for trying.
 */
export function withoutSelfHelp(p: Playbook): Playbook {
  return { ...p, selfServe: undefined, guestComms: { ...p.guestComms, selfServeIntro: undefined, escalated: escalatedLine(p.guestComms.escalated, false) } };
}
