import { unitWhere, guestUnitOf, accessStepsOf, resolvedOf, appliancesOfUnit } from "../domain/places.js";
import { PROBLEM_CASES } from "../domain/cases.service.js";
import { EntityManager } from "@mikro-orm/postgresql";
import { Injectable, NotFoundException, Optional } from "@nestjs/common";
import { OPEN_TICKET_STATUSES } from "@stayfix/contracts";
import type * as C from "@stayfix/contracts";
import { DocumentsService } from "../documents/documents.service.js";
import { HANDOVER_STEP, scopeUnitIds } from "../domain/tickets.service.js";
import { CaseSchema, CitySchema, ManagerSchema, ReservationSchema, TicketSchema, UnitSchema, type Case, type Reservation, type Ticket, type Unit } from "../entities/index.js";
import { JobViewService } from "./job-view.js";
import { CaseViewService } from "./case-view/service.js";
import { cardOf } from "./case-view/card.js";
import { type NeedsYou } from "./case-view/needs.js";
import * as S from "./case-view/sentences.js";
import { timeZoneOf } from "../domain/time.js";
import { arrivesLater, staysNow, OFF_STATES } from "../domain/stays.js";
import { notDoneBy } from "./facts/work.js";

const DAY = 86_400_000;

/** Apartments as staff see them: who's in, who's next, the owner, open work. Queries only. */
@Injectable()
export class ApartmentsService {
  constructor(
    private readonly em: EntityManager,
    private readonly board: JobViewService,
    private readonly caseBoard: CaseViewService,
    @Optional() private readonly documents?: DocumentsService,
  ) {}

  /** Arbio and the partner managers (Verwalter) on the platform. */
  async managers(): Promise<C.Manager[]> {
    return (await this.em.fork().find(ManagerSchema, {}, { orderBy: { kind: "asc", name: "asc" } })).map((m) => ({ id: m.id, name: m.name, kind: m.kind }));
  }

  /**
   * The cities with apartments the viewer may see, by name, each with how many and who runs
   * them. With `manager` (a partner's person: `Access.manager`), only that manager's apartments count,
   * and a city without one of them is left out.
   */
  async cities(query: { manager?: string } = {}): Promise<C.CitySummary[]> {
    const em = this.em.fork();
    const [cities, units] = await Promise.all([
      em.find(CitySchema, {}, { orderBy: { name: "asc" } }),
      em.find(UnitSchema, query.manager ? { manager: query.manager } : {}, { populate: ["building", "manager"] }),
    ]);
    return cities.flatMap((c) => {
      const here = units.filter((u) => (u.building.cityRef ? u.building.cityRef.id === c.id : u.building.city === c.name));
      if (!here.length) return [];
      const managers = [...new Set(here.map((u) => u.manager.name))].sort();
      return [{ id: c.id, name: c.name, country: c.country, tz: c.tz, lat: c.lat, lng: c.lng, zoom: c.zoom, apartments: here.length, managers }];
    });
  }

  /** With `manager`, only that manager's apartments (a partner sees only their own). */
  async list(query: { manager?: string } = {}, now = new Date()): Promise<C.ApartmentSummary[]> {
    const em = this.em.fork();
    const units = await em.find(UnitSchema, query.manager ? { manager: query.manager } : {}, { populate: ["building", "owner", "manager"], orderBy: { idReference: "asc" } });
    return this.summaries(em, units, now);
  }

  /** By listing reference (LST-7304) or id. With `manager`, another manager's apartment is not found. */
  async detail(codeOrId: string, query: { manager?: string } = {}, now = new Date()): Promise<C.ApartmentDetail> {
    const em = this.em.fork();
    const u = await em.findOne(UnitSchema, unitWhere(codeOrId), { populate: ["building", "owner", "manager"] });
    if (!u || (query.manager && u.manager.id !== query.manager)) throw new NotFoundException(`No apartment ${codeOrId}`);
    const [summary] = await this.summaries(em, [u], now);
    const stays = await em.find(ReservationSchema, { unit: u.id }, { orderBy: { checkInAt: "desc" }, limit: 10 });
    const tickets = (
      await em.find(TicketSchema, { $or: [{ status: { $in: [...OPEN_TICKET_STATUSES] } }, { updatedAt: { $gte: new Date(now.getTime() - 30 * DAY) } }] }, { orderBy: { updatedAt: "desc" } })
      // The apartment's work: repairs and visits, not the guest communication of a stay ("asked for a person").
    ).filter((t) => scopeUnitIds(t.scope).includes(u.id) && t.team !== "guest_communication" && t.playbookStep !== HANDOVER_STEP);
    return {
      ...summary!,
      access: { type: guestUnitOf(u, { wifi: null, door: null }).access.type, instructions: accessStepsOf(resolvedOf(u)).map((x) => `${x.title}: ${x.text}`).join(" ") },
      // The same service record the warranty claim reads: Fixie and the papers know the same facts.
      appliances: appliancesOfUnit(u).map((a) => ({ kind: a.kind, model: a.model, status: a.status, lastServicedAt: a.lastServicedAt, servicedBy: a.servicedBy })),
      stays: stays.map((s) => ({
        reservationCode: s.externalId,
        guestName: s.guest.fullName,
        checkIn: s.checkInAt.toISOString(),
        checkOut: s.checkOutAt.toISOString(),
        guests: s.guest.composition.numberOfGuests,
        status: s.lifecycleState,
        channel: s.channelName,
      })),
      tickets: await this.jobsWithLines(tickets, u.city, now),
      terms: {
        ownerName: u.owner.name,
        approvalLimitEur: u.owner.approvalLimitEur,
        emergencyRule: u.owner.emergencyRule ?? null,
        contractEndsOn: u.owner.contractEndsOn ?? null,
        whoPays: u.owner.whoPays ?? null,
        insurer: u.owner.insurer ?? null,
        policyNumber: u.owner.policyNumber ?? null,
      },
      ...(this.documents ? { documents: await this.documents.listForUnit(u.id) } : {}),
    };
  }

  /**
   * The apartment's jobs, each with its sentence: from the same facts the case board
   * reads (a blocked job's reason and since), so the page never shows a due time that stopped holding.
   */
  private async jobsWithLines(tickets: Ticket[], city: string, now: Date): Promise<C.ApartmentDetail["tickets"]> {
    const views = await this.board.viewsOf(tickets.map((t) => t.id));
    const caseIds = [...new Set(tickets.flatMap((t) => (t.case ? [t.case.id] : [])))];
    const facts = new Map((await this.caseBoard.factsOf(caseIds, now)).flatMap((f) => f.tickets.map((t) => [t.id, { t, tz: f.timeZone }] as const)));
    return views.map((v) => {
      const hit = facts.get(v.id);
      return hit ? { ...v, line: S.placeJobLine(hit.t, now, hit.tz) } : { ...v, line: S.placeJobLine(viewFacts(v), now, timeZoneOf(city)) };
    });
  }

  private async summaries(em: EntityManager, units: Unit[], now: Date): Promise<C.ApartmentSummary[]> {
    const ids = units.map((u) => u.id);
    const stays = await em.find(ReservationSchema, { unit: { $in: ids }, lifecycleState: { $nin: OFF_STATES } }, { orderBy: { checkInAt: "asc" } });
    const open = await em.find(TicketSchema, { status: { $in: [...OPEN_TICKET_STATUSES] } });
    // Its own open case, else an open case about its whole building (the lift).
    const buildings = [...new Set(units.map((u) => u.building.id))];
    const cases = await em.find(
      CaseSchema,
      { $or: [{ unit: { $in: ids } }, { wholeBuilding: true, unit: { building: { $in: buildings } } }], status: { $nin: ["resolved", "closed"] }, ...PROBLEM_CASES },
      { populate: ["unit"], orderBy: { createdAt: "desc" } },
    );
    // Building-scoped work open in a building (a lift a guest reported): its case, also when closed.
    const buildingWork = open.filter((t) => t.scope.kind === "building" && t.case);
    const workCases = await em.find(CaseSchema, { id: { $in: [...new Set(buildingWork.map((t) => t.case!.id))] } }, { populate: ["unit"] });
    const caseOf = (u: Unit) =>
      cases.find((x) => x.unit.id === u.id) ??
      cases.find((x) => x.wholeBuilding && x.unit.building.id === u.building.id) ??
      workCases.find((x) => buildingWork.some((t) => t.case!.id === x.id && scopeUnitIds(t.scope).includes(u.id)));
    // The apartment's own open work: repairs and visits, not the chat ("asked for a person"). Without
    // an open case of its own (the guest was moved, the case closed) this is what the row says.
    const workOf = (u: Unit) => open.filter((t) => scopeUnitIds(t.scope).includes(u.id) && t.team !== "guest_communication" && t.playbookStep !== HANDOVER_STEP);
    // One word per row: an open case of the apartment's own wins, also over work an older,
    // closed case left behind; that work still makes the sentence say "before the work here is done"
    // when it applies, and the apartment's page lists every open job.
    const ownWorkOf = (u: Unit): Ticket[] => {
      const c = caseOf(u);
      if (c && !wholeBuildingCase(c)) return [];
      // Beside a whole-building problem (said on the heading), only the apartment's own work.
      return workOf(u).filter((t) => !c || (t.case?.id !== c.id && t.scope.kind !== "building"));
    };
    const wholeBuildingCase = (c: Case) => c.wholeBuilding || open.some((t) => t.case?.id === c.id && t.scope.kind === "building");
    const shown = [...new Set(units.flatMap((u) => [...(caseOf(u) ? [caseOf(u)!.id] : []), ...ownWorkOf(u).flatMap((t) => (t.case ? [t.case.id] : []))]))];
    // The same card the board of cases draws, for the same title, stage and line.
    // Its line as said on an apartment: a move names who moved ("Mei moved to …"). The
    // console's Apartments only; the owner portal reads its own service.
    const cards = new Map(
      (await this.caseBoard.factsOf(shown, now)).map((f) => {
        const c = cardOf(f, { staffId: null, name: null }, now);
        return [f.id, f.movedTo ? { ...c, card: { ...c.card, line: S.caseLine(f, c.stage, c.need, c.main, now, { forPlace: true }) } } : c];
      }),
    );
    const tonight = (u: Unit): Reservation | undefined => stays.find((s) => s.unit.id === u.id && staysNow(s, now));
    return units.map((u) => {
      const inHouse = tonight(u);
      const next = stays.find((s) => s.unit.id === u.id && arrivesLater(s, now));
      const c = caseOf(u);
      const card = c ? cards.get(c.id) : undefined;
      return {
        id: u.id,
        code: u.idReference,
        name: u.name,
        city: u.city,
        address: u.building.address,
        buildingName: u.building.name,
        floor: u.floor ?? 0,
        bedrooms: u.bedrooms,
        maxGuests: u.maxOccupancy,
        owner: { id: u.owner.id, name: u.owner.name, approvalLimitEur: u.owner.approvalLimitEur },
        manager: { id: u.manager.id, name: u.manager.name, kind: u.manager.kind },
        tonight: inHouse ? { guestName: inHouse.guest.fullName, reservationCode: inHouse.externalId, checkOut: inHouse.checkOutAt.toISOString(), guests: inHouse.guest.composition.numberOfGuests } : null,
        nextArrival: next
          ? {
              reservationCode: next.externalId,
              checkIn: next.checkInAt.toISOString(),
              guests: next.guest.composition.numberOfGuests,
              ...(workOf(u).some((t) => notDoneBy(t, { id: next.id, checkIn: next.checkInAt }, now)) ? { beforeWorkDone: true } : {}),
            }
          : null,
        openTickets: open.filter((t) => scopeUnitIds(t.scope).includes(u.id)).length,
        openCase: c
          ? {
              id: c.id,
              summary: c.summary,
              status: c.status,
              conversationId: c.conversation.id,
              ...(card ? { title: card.card.title, stage: card.card.stage, attention: attentionOf(card.need), line: card.card.line } : {}),
              // About the whole building: a team's whole-building case, or a case whose open work is
              // building-scoped (a lift a guest reported), on every apartment it shows on.
              wholeBuilding: wholeBuildingCase(c),
            }
          : null,
        openWork: openWorkWord(ownWorkOf(u), cards),
      };
    });
  }
}

type Card = ReturnType<typeof cardOf>;

/** A job without a case's facts (none in practice: every ticket has a case): what its view says, no block history. */
function viewFacts(v: C.JobView): Parameters<typeof S.placeJobLine>[0] {
  return {
    assignee: v.assignee,
    teamName: v.owner?.name ?? v.team,
    status: v.status,
    dueAt: v.dueAt ? new Date(v.dueAt) : null,
    ownerApproval: v.ownerApproval ?? null,
    blockedAt: null,
    blockReason: null,
    estimateNote: null,
  } as Parameters<typeof S.placeJobLine>[0];
}

/**
 * Work still open on an apartment that has no open case of its own: the case's guest was
 * moved and the case closed, but the repair or the check before the next arrival goes on. One word:
 * - the job a case was about (the repair its fix follows) is still open: the case's name, ", blocked"
 *   when that job is, in the tone the board gives that case ("No hot water, blocked");
 * - only follow-up work is left (the repair is done): "Follow-up work", quiet.
 * Jobs of other closed cases on the apartment do not change it (the apartment's page lists every
 * job). The sentence is the case card's. Null when nothing is open. Pure.
 */
export function openWorkWord(
  work: Pick<Ticket, "id" | "title" | "status" | "assignee" | "createdAt" | "case">[],
  cards: Map<string, Card>,
): C.ApartmentSummary["openWork"] {
  if (!work.length) return null;
  const byAge = [...work].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const cardOfJob = (t: (typeof work)[number]) => (t.case ? cards.get(t.case.id) : undefined);
  // A case's own job still open (a blocked one first), else a job without a case, else follow-ups only.
  const own = byAge.filter((t) => cardOfJob(t)?.main?.id === t.id);
  const main = own.find((t) => t.status === "blocked") ?? own[0] ?? byAge.find((t) => !t.case);
  if (main) {
    const card = cardOfJob(main);
    const blocked = main.status === "blocked";
    const title = card?.card.title ?? main.title;
    const jobs = main.case ? work.filter((t) => t.case?.id === main.case!.id).length : 1;
    return {
      kind: "repair",
      title,
      word: `${title}${blocked ? ", blocked" : ""}`,
      jobs,
      blocked,
      attention: card ? attentionOf(card.need) : blocked ? "blocked" : null,
      caseId: main.case?.id ?? null,
      line: card?.card.line ?? (main.assignee ? `${main.assignee} has it.` : "Nobody has taken it yet."),
    };
  }
  const first = byAge[0]!;
  const card = cardOfJob(first);
  return {
    kind: "follow_up",
    title: "Follow-up work",
    word: "Follow-up work",
    jobs: work.filter((t) => t.case?.id === first.case?.id).length,
    blocked: false,
    attention: null,
    caseId: first.case?.id ?? null,
    line: card?.card.line ?? (first.assignee ? `${first.assignee} has it.` : "Nobody has taken it yet."),
  };
}

/** What the apartments list colours: late or blocked work, or a person waited on; null when on track. */
export function attentionOf(need: NeedsYou | null): "late" | "blocked" | "waiting" | null {
  if (!need) return null;
  if (need.reason === "late" || need.reason === "blocked") return need.reason;
  return "waiting";
}
