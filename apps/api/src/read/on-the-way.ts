import type { EntityManager } from "@mikro-orm/postgresql";
import type * as C from "@stayfix/contracts";
import { ON_THE_WAY_FRESH_MS } from "@stayfix/contracts";
import { onTheWayEnds, stillOnTheWay } from "../domain/staff-location.service.js";
import { waitedFor } from "../domain/tickets.service.js";
import { visitorName } from "../domain/visits/guest-visit.js";
import { CaseSchema, StaffLocationSchema, PersonSchema, type Person, type StaffLocation, type Ticket } from "../entities/index.js";
import { GUEST_ROLE } from "./guest-group.js";
import { metres } from "./job-view.js";

type Point = { lat: number; lng: number };

/** The guest sees the position to about 100 m: enough to watch someone approach, not to follow them. */
const coarse = (deg: number) => Math.round(deg * 1000) / 1000;
type Location = Pick<StaffLocation, "lat" | "lng" | "at" | "onTheWayTo" | "onTheWayUntil">;

/**
 * What the guest sees of the person coming to them: they tapped "On my way" for this job and it still
 * holds (`stillOnTheWay`), they share their location, and the position is recent. Null otherwise.
 */
export function onTheWayFrom(
  job: Pick<Ticket, "id" | "status" | "eta" | "team" | "assignee" | "guestFacing">,
  person: { id: string; name: string; type: Person["type"]; shareLocation: boolean } | null,
  location: Partial<Location> | null,
  destination: Point | null,
  now: Date,
): C.GuestOnTheWay | null {
  if (!person?.shareLocation || !destination || !stillOnTheWay(job, person.id, location, now)) return null;
  if (location?.lat == null || location.lng == null || !location.at) return null;
  if (now.getTime() - location.at.getTime() > ON_THE_WAY_FRESH_MS) return null;
  const here = { lat: location.lat, lng: location.lng };
  return {
    firstName: visitorName(person),
    role: GUEST_ROLE[job.team],
    position: { lat: coarse(here.lat), lng: coarse(here.lng) },
    destination,
    distanceM: Math.round(metres(here, destination)),
    at: location.at.toISOString(),
    until: onTheWayEnds({ onTheWayUntil: location.onTheWayUntil! }, job).toISOString(),
  };
}

/** The person on the job this case's guest waits for (to match position signals), and what the guest sees of them. */
export async function loadOnTheWay(em: EntityManager, caseId: string, now = new Date()): Promise<{ staffId: string | null; view: C.GuestOnTheWay | null }> {
  const job = await waitedFor(em, caseId);
  const staffId = job?.assignee?.id ?? null;
  if (!job || !staffId) return { staffId, view: null };
  const location = await em.findOne(StaffLocationSchema, { person: staffId });
  if (!stillOnTheWay(job, staffId, location, now)) return { staffId, view: null };
  const [person, c] = await Promise.all([em.findOne(PersonSchema, staffId, { fields: ["id", "name", "type", "shareLocation"] }), em.findOneOrFail(CaseSchema, caseId, { populate: ["unit.building"] })]);
  const { lat, lng } = c.unit.building;
  return { staffId, view: onTheWayFrom(job, person, location, lat == null || lng == null ? null : { lat, lng }, now) };
}
