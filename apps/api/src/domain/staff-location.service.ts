import { EntityManager } from "@mikro-orm/postgresql";
import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import type * as C from "@stayfix/contracts";
import { StaffLocationSchema, PersonSchema, TicketSchema, type Person, type Team, type Ticket } from "../entities/index.js";
import { loadTeams, staffName, withinHours } from "./people.js";

export { staffName } from "./people.js";

/** Jobs a technician is on or heading to. */
export const WORKING: C.TicketStatus[] = ["acknowledged", "in_progress"];

/** The ticket is this colleague's (by id, never by name). */
export const assignedTo = (t: Pick<Ticket, "assignee">, staffId: string | null) => !!staffId && t.assignee?.id === staffId;

/**
 * On duty, the one rule: inside one of their shifts (`person.shifts`), the person on duty of one
 * of their teams, or a job accepted or in progress. A position is kept and shown only then.
 */
export function onDutyOf(teams: Pick<Team, "onDutyId" | "people">[], working: Pick<Ticket, "assignee">[], staffId: string, staff?: Pick<Person, "shifts"> | null, now = new Date()): boolean {
  if (withinHours(staff?.shifts, now)) return true;
  if (teams.some((t) => t.onDutyId === staffId)) return true;
  return working.some((t) => assignedTo(t, staffId));
}

/**
 * A technician's location for the Board's map. Sharing is their own choice
 * (`person.share_location`, off until they turn it on); a position is kept only while they share and
 * are on duty, only the latest one. Off duty or not sharing, it is dropped: on the next report, and by
 * the sweeper about once a minute. The console reports only while it says sharing and on duty. No
 * domain event: the event log is kept forever.
 */
@Injectable()
export class StaffLocationService {
  constructor(private readonly em: EntityManager) {}

  async mine(staffId: string, now = new Date()): Promise<C.MyLocation> {
    const em = this.em.fork();
    const staff = await em.findOne(PersonSchema, { id: staffId });
    if (!staff) return { sharing: false, onDuty: false, at: null };
    const onDuty = await this.onDuty(em, staff, now);
    const row = await em.findOne(StaffLocationSchema, { person: staffId });
    if (row && (!staff.shareLocation || !onDuty)) {
      em.remove(row);
      await em.flush();
      return { sharing: staff.shareLocation, onDuty, at: null };
    }
    return { sharing: staff.shareLocation, onDuty, at: row?.at ? row.at.toISOString() : null };
  }

  async setSharing(staffId: string, body: C.SetLocationSharing): Promise<C.MyLocation> {
    const em = this.em.fork();
    const staff = await em.findOne(PersonSchema, { id: staffId });
    if (!staff) throw new NotFoundException(`No colleague ${staffId}`);
    staff.shareLocation = body.on;
    if (!body.on) await em.nativeDelete(StaffLocationSchema, { person: staffId });
    await em.flush();
    return this.mine(staffId);
  }

  /** The phone says where it is. Refused while sharing is off; off duty it is not kept (and the answer says so). */
  async report(staffId: string, body: C.ReportLocation, now = new Date()): Promise<C.MyLocation> {
    const em = this.em.fork();
    const staff = await em.findOne(PersonSchema, { id: staffId });
    if (!staff?.shareLocation) throw new BadRequestException("Location sharing is off. Turn it on first.");
    if (await this.onDuty(em, staff, now)) await em.upsert(StaffLocationSchema, { person: staffId, lat: body.lat, lng: body.lng, accuracy: body.accuracy ?? null, at: now });
    else await em.nativeDelete(StaffLocationSchema, { person: staffId });
    return this.mine(staffId, now);
  }

  /** About once a minute: the positions of people no longer sharing or no longer on duty are dropped. Returns how many. */
  async dropOffDuty(now = new Date()): Promise<number> {
    const em = this.em.fork();
    const rows = await em.find(StaffLocationSchema, {}, { populate: ["person"] });
    if (!rows.length) return 0;
    const [teams, working] = await Promise.all([loadTeams(em), em.find(TicketSchema, { status: { $in: WORKING } }, { fields: ["assignee"] })]);
    const gone = rows.filter((r) => !r.person.shareLocation || !onDutyOf(teams, working, r.person.id, r.person, now));
    for (const r of gone) em.remove(r);
    await em.flush();
    return gone.length;
  }

  private async onDuty(em: EntityManager, staff: Person, now = new Date()): Promise<boolean> {
    const [teams, working] = await Promise.all([loadTeams(em), em.find(TicketSchema, { status: { $in: WORKING } }, { fields: ["assignee"] })]);
    return onDutyOf(teams, working, staff.id, staff, now);
  }
}
