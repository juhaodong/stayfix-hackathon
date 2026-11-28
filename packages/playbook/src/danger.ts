import { fill } from "./engine.js";
import { DANGER_LANGS, type DangerComms, type DangerLang, type DangerTexts, type Playbook } from "./types.js";

/** The language a danger's texts are said in: the guest's when written by hand, else English. */
export function dangerLangOf(lang: string | null | undefined): DangerLang {
  return (DANGER_LANGS as readonly string[]).includes(lang ?? "") ? (lang as DangerLang) : "en";
}

/** What the safety message says about this apartment: its country's numbers, the building's gas line, where the stop valve is. */
/** The emergency number that works everywhere in the EU: said in place of a number we could not read. */
export const EU_EMERGENCY = "112";

export interface DangerFacts {
  /**
   * The fire brigade's number; null when the building's country could not be read (a data error, or
   * the database down): the instruction to call stays, with "Emergency: 112" in its place.
   */
  fire: string | null;
  gas?: string | null;
  /** Where the appliance is, in this language (the apartment's data); without it the playbook's `whereUnknown`. */
  where?: string | null;
}

/**
 * The safety message, one instruction per line: the first line alone, the instructions as a
 * list, then whom to call with each number on its own line, then the last line. The guest app keeps
 * line breaks.
 */
export function safetyMessage(t: DangerTexts, f: DangerFacts, vars: Record<string, unknown> = {}): string {
  const v = { ...vars, emergency: { fire: f.fire, gas: f.gas ?? "" }, appliance: { where: f.where ?? t.whereUnknown ?? "" } };
  const line = (x: string) => fill(x, v).replace(/\s{2,}/g, " ").trim();
  const numbers = [f.fire ? line(t.fireLine) : fill(t.emergencyLine, { number: EU_EMERGENCY }), ...(f.gas && t.gasLine ? [line(t.gasLine)] : [])];
  return [line(t.first), "", ...t.steps.map((s) => `• ${line(s)}`), "", line(t.call), ...numbers, "", line(t.after)].join("\n");
}

/** The second message: what happens next, and who answers (`person`, a first name) or that the team was told. */
export function nextMessage(t: DangerTexts, person: string | null): string {
  return `${t.next}\n${person ? fill(t.person, { person }) : t.noPerson}`;
}

/** A danger case's status lines in this language: the playbook's own in English, the hand-written ones otherwise. */
export function dangerComms(p: Playbook, lang: DangerLang): DangerComms | null {
  return p.danger?.texts[lang]?.comms ?? null;
}

/**
 * A danger's emergency numbers for a building: its country's, and the building's own gas
 * line before the country's. Null when the country is not listed: a data error the seed reports; no
 * number is guessed.
 */
export function emergencyFor(p: Playbook, building: { country?: string | null; gasEmergencyLine?: string | null }): { fire: string; gas: string | null } | null {
  const n = p.danger && building.country ? p.danger.emergency[building.country] : undefined;
  return n ? { fire: n.fire, gas: building.gasEmergencyLine ?? n.gas ?? null } : null;
}
