import type { CaseStage, TeamKind } from "@stayfix/contracts";

export const TEAM_LABEL: Record<TeamKind, string> = {
  guest_communication: "Guest Communication",
  property_management: "Property Management",
  guest_experience: "Guest Experience",
  central_ops: "Central Ops",
  finops: "FinOps",
  cleaning: "Cleaning",
};

/** The one word a board row ends with. */
export const STAGE_LABEL: Record<CaseStage, string> = {
  reported: "Reported",
  assigned: "Assigned",
  in_progress: "In progress",
  fixed: "Fixed",
  confirmed: "Confirmed",
};

/** "22:31" */
export const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

const companies = new Set<string>();

/** The technicians are companies ("Haustechnik Kowalczyk"): they keep their whole name where people go by their first. */
export const noteCompanies = (names: Iterable<string>) => {
  for (const n of names) companies.add(n);
};

export const firstName = (name: string) => (companies.has(name) ? name : (name.split(" ")[0] ?? name));

/** Whole euros: "€640". */
export const formatEuros = (amount: number) => `€${amount.toLocaleString("en-GB")}`;

/** Cents: "€640", "€12.50", "−€30" (a true minus sign, before the euro sign); cents only when there are some. */
export const formatCents = (cents: number) => {
  const digits = cents % 100 === 0 ? 0 : 2;
  return `${cents < 0 ? "\u2212" : ""}€${(Math.abs(cents) / 100).toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
};

const LANGUAGES: Record<string, string> = { en: "English", de: "German", fr: "French", es: "Spanish", it: "Italian", ja: "Japanese", ko: "Korean", nl: "Dutch", ru: "Russian", pt: "Portuguese" };

/** "de" → "German"; an unknown code as it is. */
export const languageName = (code: string) => LANGUAGES[code] ?? code;

/**
 * A group's name: where and which case, "VIE-NEU-101 · C-142" (a whole building: its
 * address). What happened is said under it, never as the name.
 */
export const groupName = (place: string, caseKey?: string) => (caseKey ? `${place} · ${caseKey}` : place);

/** A message as one quoted line: no bold marks, lines joined, cut at `max` characters. */
export const quoteLine = (text: string, max = 160) => {
  const flat = text.replace(/\*\*/g, "").replace(/\s*\n+\s*/g, " · ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

const DAY = 86_400_000;
const startOfDay = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** A time relative to now: "today 15:00", "tomorrow 11:00", "on Saturday", "on 3 December". `until` drops the "on". */
export function when(iso: string, opts: { until?: boolean; now?: number } = {}): string {
  const now = opts.now ?? Date.now();
  const d = new Date(iso);
  const days = Math.round((startOfDay(d.getTime()) - startOfDay(now)) / DAY);
  const on = opts.until ? "" : "on ";
  if (days === 0) return `today ${clock(iso)}`;
  if (days === 1) return `tomorrow ${clock(iso)}`;
  if (days === -1) return `yesterday ${clock(iso)}`;
  if (days > 1 && days < 7) return `${on}${d.toLocaleDateString("en-GB", { weekday: "long" })}`;
  return `${on}${d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: Math.abs(days) > 300 ? "numeric" : undefined })}`;
}

export const dayMonth = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
