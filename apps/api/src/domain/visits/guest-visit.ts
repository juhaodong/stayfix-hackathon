import type { EntityManager } from "@mikro-orm/postgresql";
import type * as C from "@stayfix/contracts";
import { AppointmentSchema, type Person, type Ticket } from "../../entities/index.js";
import { loadUnit, unitTimeZone } from "../places.js";
import { ROLE, visitWhen } from "./lines.js";

/** A visit concerns a guest only while they stay in the job's apartment, or its building for a building's job. */
export function guestIsIn(t: Pick<Ticket, "scope">, unit: { id: string; building: { id: string } } | undefined): boolean {
  if (!unit) return false;
  return t.scope.kind === "building" ? unit.building.id === t.scope.buildingId : t.scope.unitId === unit.id;
}

/** How the guest reads who comes: a company by its name, a colleague by first name. */
export const visitorName = (p: Pick<Person, "name" | "type">) => (p.type === "Employee" ? p.name.split(" ")[0]! : p.name);

/** The visit pinned on the guest's chat: booked with them while they stay in the job's apartment. */
export async function guestVisitOf(em: EntityManager, caseId: string): Promise<C.GuestVisit | null> {
  const a = await em.findOne(AppointmentSchema, { case: caseId, status: "booked", nobodyStays: false }, { populate: ["person", "ticket", "case.reservation.unit"], orderBy: { start: "desc" } });
  const t = a?.ticket as unknown as Ticket | undefined;
  if (!a?.start || !a.end || !t || !guestIsIn(t, a.case?.reservation?.unit as never)) return null;
  const unit = await loadUnit(em, a.case!.reservation!.unit.id);
  const tz = unit ? unitTimeZone(unit) : "Europe/Berlin";
  return { start: a.start.toISOString(), end: a.end.toISOString(), when: visitWhen(a.start, a.end, tz), firstName: a.person ? visitorName(a.person) : "Someone", role: ROLE[t.team], what: t.title, entry: a.entry ?? null };
}
