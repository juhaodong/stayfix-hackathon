import { EU_EMERGENCY } from "./danger.js";

/**
 * Someone's health is at risk (breathing, an inhaler or medicine running out, a fever in a child, an
 * allergic reaction): Fixie says first where to get medical help, whatever the case is about.
 * English, German, French, Spanish and Italian.
 */
const HEALTH =
  /\b(asthma\w*|inhaler|can'?t breathe|breathing|short of breath|allerg\w* reaction|anaphyla\w*|medicine|medication|fever|atemnot|asthma|inhalator|kann nicht atmen|fieber|medikament\w*|asthme|inhalateur|respirer|fi[eè]vre|m[ée]dicament\w*|asma|inhalador|respirar|fiebre|medicamento\w*|inalatore|respirare|febbre|medicin\w*)\b/i;

/** The on-call doctor's number by the apartment's time zone (Germany, Austria). */
const ON_CALL_DOCTOR: Record<string, string> = { "Europe/Berlin": "116117", "Europe/Vienna": "141" };

export const healthAtRisk = (text: string): boolean => HEALTH.test(text);

/** What the model must say first when someone's health is at risk, for the apartment's time zone. */
export function healthRule(timeZone: string | null | undefined): string {
  const doctor = timeZone ? ON_CALL_DOCTOR[timeZone] : undefined;
  return `Someone's health may be at risk. Before anything else, in one sentence: if breathing gets worse or it becomes an emergency, call ${EU_EMERGENCY}${doctor ? `; for medical advice now, the on-call doctor is ${doctor}` : ""}. Then answer the rest.`;
}
