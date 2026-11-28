import type { EntityManager } from "@mikro-orm/postgresql";
import type * as C from "@stayfix/contracts";
import { getPlaybook } from "@stayfix/playbook";
import { AppointmentSchema, type Person, type Ticket } from "../../entities/index.js";
import { loadUnit, unitTimeZone } from "../places.js";
import { ROLE, visitWhen } from "./lines.js";

/** A visit concerns a guest only while they stay in the job's apartment, or its building for a building's job. */
export function guestIsIn(t: Pick<Ticket, "scope">, unit: { id: string; building: { id: string } } | undefined): boolean {
  if (!unit) return false;
  return t.scope.kind === "building" ? unit.building.id === t.scope.buildingId : t.scope.unitId === unit.id;
}

/** How the guest reads who comes: a company by its name, a colleague by first name. */
/** What the guest may call a visitor: a colleague's first name; a partner company goes by its role. */
export const visitorName = (p: Pick<Person, "name" | "type">): string | null => (p.type === "Employee" ? p.name.split(" ")[0]! : null);

/** The visit pinned on the guest's chat: booked with them while they stay in the job's apartment. */
export async function guestVisitOf(em: EntityManager, caseId: string): Promise<C.GuestVisit | null> {
  const a = await em.findOne(AppointmentSchema, { case: caseId, status: "booked", nobodyStays: false }, { populate: ["person", "ticket", "case.reservation.unit"], orderBy: { start: "desc" } });
  const t = a?.ticket as unknown as Ticket | undefined;
  if (!a?.start || !a.end || !t || !guestIsIn(t, a.case?.reservation?.unit as never)) return null;
  const unit = await loadUnit(em, a.case!.reservation!.unit.id);
  const tz = unit ? unitTimeZone(unit) : "Europe/Berlin";
  return { start: a.start.toISOString(), end: a.end.toISOString(), when: visitWhen(a.start, a.end, tz), firstName: a.person ? visitorName(a.person) : null, role: ROLE[t.team], what: doesWhat(getPlaybook(a.case?.playbookId)?.tickets.find((x) => x.id === t.playbookStep)?.name ?? null, ROLE[t.team]), entry: a.entry ?? null };
}

/**
 * What they come for, as the pinned visit says it: the playbook step's name ("Swap the router" →
 * "swaps the router"), which playbook tests keep guest-safe; never the job's title, which the team writes.
 */
export function doesWhat(name: string | null, role: string): string {
  if (!name) return role === "cleaner" ? "does the cleaning" : "does the repair";
  const [verb, ...rest] = name.split(" ");
  const v = verb!.toLowerCase();
  const third = /(s|sh|ch|x|z)$/.test(v) ? `${v}es` : /[^aeiou]y$/.test(v) ? `${v.slice(0, -1)}ies` : `${v}s`;
  return [third, ...rest].join(" ");
}
