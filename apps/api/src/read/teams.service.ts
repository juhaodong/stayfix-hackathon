import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable } from "@nestjs/common";
import type * as C from "@stayfix/contracts";
import { OPEN_TICKET_STATUSES } from "@stayfix/contracts";
import { toTeamDto } from "../domain/mappers.js";
import { servesManager } from "../domain/routing.js";
import { timeZoneOf } from "../domain/time.js";
import { CaseSchema, TeamSchema, TicketSchema, UnitSchema, type Team } from "../entities/index.js";
import { teamFor } from "../domain/routing.js";
import { CaseViewService } from "./case-view/service.js";
import { chatIsTeams } from "./case-view/card.js";
import { guestIsWaiting } from "./facts/guest.js";
import { isLate, teamWorkOf } from "./facts/work.js";
import { isTeamCase } from "./case-view/needs.js";
import { teamLine, teamWord } from "./case-view/sentences.js";
import { loadTeams } from "../domain/people.js";


/**
 * GET /teams: each team with its people, one sentence about them, and its open work counted
 * the way the board of cases counts it, so the Teams page needs one request. With `manager`, only the
 * teams that work for that manager's apartments (its own, and the platform's that stand in, such as
 * guest communication), counting only the work on its apartments. Queries only.
 */
@Injectable()
export class TeamsService {
  constructor(
    private readonly em: EntityManager,
    private readonly cases: CaseViewService,
  ) {}

  async list(query: { manager?: string } = {}, now = new Date()): Promise<C.Team[]> {
    const em = this.em.fork();
    const all = await loadTeams(em, {}, { city: "asc", kind: "asc", name: "asc" });
    const units = await em.find(UnitSchema, {});
    const mine = (managerId: string) => !query.manager || managerId === query.manager;

    // The teams in view: for a manager, every team that teamFor picks for one of its apartments.
    const teams = query.manager ? all.filter((t) => servesManager(t, all, units, query.manager!)) : all;

    // Counted by case, the cases the team's board (`teamId`) lists: isTeamCase decides for both. A case
    // counts once per team, by its most pressing state; the chat ("asked for a person") is a guest
    // waiting, not work.
    const open = await em.find(TicketSchema, { status: { $in: [...OPEN_TICKET_STATUSES] } }, { fields: ["case"] });
    const openCases = await em.find(CaseSchema, { status: { $nin: ["resolved", "closed"] } }, { fields: ["id"] });
    // Guests who wait: on a closed case too, or in a conversation without a case, as the team's board lists them.
    const waitingGuests = await this.cases.waitingGuests(now);
    const ids = [...new Set([...openCases.map((c) => c.id), ...open.flatMap((t) => (t.case ? [t.case.id] : [])), ...waitingGuests.flatMap((c) => (c.latestCaseId ? [c.latestCaseId] : []))])];
    const facts = (await this.cases.factsOf(ids, now)).filter((f) => mine(f.managerId));

    const work = new Map<string, C.TeamWork>(teams.map((t) => [t.id, { guestsWaiting: 0, toPickUp: 0, inProgress: 0, blocked: 0, late: 0 }]));
    for (const f of facts) {
      // The fact, not the case's top reason (a guest who says it is not fixed may wait too).
      const waiting = guestIsWaiting(f, now);
      for (const team of teams) {
        if (!isTeamCase(f, team, all, now)) continue;
        const w = work.get(team.id)!;
        const own = teamWorkOf(f, team.id);
        if (waiting && teamFor(all, "guest_comms", f.city, f.managerId)?.id === team.id) w.guestsWaiting++;
        else if (own.some((t) => t.status === "blocked")) w.blocked++;
        else if (own.some((t) => t.status === "todo" && !t.assignee)) w.toPickUp++;
        // Its own work under way, or one of its people answering the guest.
        else w.inProgress++;
        if (own.some((t) => isLate(t, now))) w.late++;
      }
    }

    for (const c of waitingGuests) {
      if (c.latestCaseId || !mine(c.managerId)) continue;
      for (const team of teams) if (chatIsTeams(c, team, all)) work.get(team.id)!.guestsWaiting++;
    }

    return teams.map((t): C.Team => {
      const w = work.get(t.id)!;
      return {
        ...toTeamDto(t),
        people: t.people ?? [],
        leadId: t.leadId ?? null,
        onDutyId: t.onDutyId ?? null,
        about: t.about ?? null,
        buildingWide: t.buildingWide,
        line: teamLine(wordsOf(t), now),
        work: w,
        ...teamWord(w),
      };
    });
  }
}

const wordsOf = (t: Team) => ({
  people: t.people ?? [],
  leadId: t.leadId ?? null,
  onDutyId: t.onDutyId ?? null,
  about: t.about ?? null,
  partnerName: t.manager.kind === "third_party" ? t.manager.name : null,
  timeZone: timeZoneOf(t.city ?? "Berlin"),
});
