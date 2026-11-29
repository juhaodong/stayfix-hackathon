import { Body, Controller, Get, HttpCode, Param, Post, Query, UnprocessableEntityException } from "@nestjs/common";
import * as C from "@stayfix/contracts";
import { FieldReportService } from "../domain/field-report.service.js";
import { OwnersService } from "../domain/owners.service.js";
import { actorStaffId } from "../domain/people.js";
import { TicketsService } from "../domain/tickets.service.js";
import { VisitsService } from "../domain/visits/visits.service.js";
import { JobViewService } from "../read/job-view.js";
import { CurrentActor } from "./actor.js";
import { parse } from "./zod.js";
import { Access, AccessService, externalEvent } from "./access.js";

/**
 * Jobs: read with GET, every change a `POST /jobs/:key/<verb>`
 * that answers with the job as it is now (`JobView`). `:key` is the id or the key (SF-123). The same
 * `TicketsService` commands as the agents; each route keeps the access rules its
 * job's command had before (`owns("ticket")`, a partner's another manager's job is "No job …").
 */
@Controller()
export class JobsController {
  constructor(
    private readonly tickets: TicketsService,
    private readonly owners: OwnersService,
    private readonly jobs: JobViewService,
    private readonly visits: VisitsService,
    private readonly access: AccessService,
    private readonly reports: FieldReportService,
  ) {}

  /** The Board: the cards, the buildings for the map, the technicians the viewer may see. */
  @Get("jobs")
  @Access.manager()
  @Access.external("only the jobs given to them, and no technicians on the map")
  async board(@Query() query: unknown, @CurrentActor() actor: C.Actor) {
    const view = await this.jobs.board(parse(C.JobsQuery, query), actor.type === "staff" ? { staffId: actor.staffId, name: actor.name } : { staffId: null, name: null });
    if (actor.type !== "staff" || !(await this.access.isExternal(actor.staffId))) return view;
    const mine = (j: C.JobCard) => j.person?.id === actor.staffId;
    const own = (j: C.JobCard): C.JobCard => ({ ...j, case: j.case && { ...j.case, jobs: undefined }, parent: null, subJobs: [], blockedBy: null, blocks: null });
    const jobs = view.jobs.filter(mine).map(own);
    const doneToday = view.doneToday.filter(mine).map(own);
    const buildings = new Set([...jobs, ...doneToday].map((j) => j.place.buildingId));
    return { ...view, jobs, doneToday, buildings: view.buildings.filter((b) => buildings.has(b.id)), technicians: [] };
  }

  @Get("jobs/:key")
  @Access.owns("ticket", "key", "job")
  @Access.external("a job given to them: its guest-visible chat, its own moves, no other jobs")
  async detail(@Param("key") key: string, @CurrentActor() actor: C.Actor) {
    const d = await this.jobs.detail(key);
    if (!(await this.external(actor))) return d;
    return { ...d, timeline: d.timeline.filter(externalEvent), conversation: d.conversation.filter((m) => m.audience === "everyone"), related: [], ownerApproval: null };
  }

  @Get("jobs/:key/place")
  @Access.owns("ticket", "key", "job")
  @Access.external("a job given to them: its apartment's address and how to get in")
  place(@Param("key") key: string) {
    return this.jobs.place(key);
  }

  /** "Report a problem" from the apartment: a team note in the job's case group (`FieldReportService`). */
  @Post("jobs/:key/report")
  @HttpCode(200)
  @Access.owns("ticket", "key", "job")
  @Access.external("a job given to them")
  report(@Param("key") key: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    return this.reports.report(key, parse(C.FieldReport, body), actor);
  }

  @Get("jobs/:key/timeline")
  @Access.owns("ticket", "key", "job")
  @Access.external("a job given to them: its own moves only")
  async timeline(@Param("key") key: string, @CurrentActor() actor: C.Actor) {
    const events = await this.jobs.timeline(key);
    return (await this.external(actor)) ? events.filter(externalEvent) : events;
  }

  private async external(actor: C.Actor): Promise<boolean> {
    return actor.type === "staff" && (await this.access.isExternal(actor.staffId));
  }

  /** A case's jobs, every state: what the console reads back after it opened or moved one. */
  @Get("cases/:id/jobs")
  @Access.owns("case")
  ofCase(@Param("id") id: string) {
    return this.jobs.ofCase(id);
  }

  @Post("jobs")
  @Access.owns("ticket", "body:parentId", "job")
  @Access.owns("case", "body:caseId")
  @Access.owns("unit", "body:scope.unitId")
  @Access.owns("unit", "body:scope.unitIds")
  @Access.owns("reservation", "body:scope.reservationId")
  async create(@Body() body: unknown, @CurrentActor() actor: C.Actor) {
    return this.view((await this.tickets.create(parse(C.CreateTicket, body), actor)).id);
  }

  /**
   * A new state, as `TICKET_TRANSITIONS` allows; the job that pays a sent refund is a lead's to cancel.
   * On hold it may say what the fix costs: estimated in the same unit of work.
   */
  @Post("jobs/:key/move")
  @HttpCode(200)
  @Access.owns("ticket", "key", "job")
  @Access.external("a job given to them")
  async move(@Param("key") key: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    const { costEur, note, photo, ...move } = parse(C.MoveJob, body);
    if (costEur !== undefined && move.to !== "blocked") throw new UnprocessableEntityException("A cost goes with putting the job on hold.");
    if ((note || photo) && move.to !== "done") throw new UnprocessableEntityException("A note or a photo goes with marking the job done.");
    if ((move.to === "cancelled" || move.to === "todo") && (await this.external(actor))) throw new UnprocessableEntityException("Only a colleague of the team cancels a job or puts it back to do.");
    const moved =
      costEur !== undefined
        ? await this.owners.holdWithCost(key, { reason: move.reason, hold: move.hold, costEur }, actor)
        : note || photo
          ? await this.reports.finish(key, { note, photo }, actor)
          : await this.tickets.changeStatus(key, move, actor);
    return this.view(moved.id);
  }

  /** The caller takes it (a colleague signed in to the console). */
  @Post("jobs/:key/take")
  @HttpCode(200)
  @Access.owns("ticket", "key", "job")
  async take(@Param("key") key: string, @CurrentActor() actor: C.Actor) {
    const me = actorStaffId(actor);
    if (!me) throw new UnprocessableEntityException("Only a colleague can take a job.");
    return this.view((await this.tickets.assign(key, { assigneeId: me }, actor)).id);
  }

  /** Given to a colleague by id, or by a name among the people it may go to; null gives it back. */
  @Post("jobs/:key/assign")
  @HttpCode(200)
  @Access.owns("ticket", "key", "job")
  async assign(@Param("key") key: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    return this.view((await this.tickets.assign(key, parse(C.AssignTicket, body), actor)).id);
  }

  /** The person leaves with the job still open (it goes on another visit). */
  @Post("jobs/:key/visit-ended")
  @HttpCode(200)
  @Access.owns("ticket", "key", "job")
  @Access.external("a job given to them")
  async visitEnded(@Param("key") key: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    return this.view((await this.tickets.endVisit(key, parse(C.EndVisit, body ?? {}), actor)).id);
  }

  /** A done or cancelled job comes back to do, with a new due time and the reason on its timeline. */
  @Post("jobs/:key/reopen")
  @HttpCode(200)
  @Access.owns("ticket", "key", "job")
  async reopen(@Param("key") key: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    const { reason } = parse(C.ReopenJob, body ?? {});
    return this.view((await this.tickets.reopen(key, { reason: reason ?? "Brought back", slaMinutes: 60 }, actor)).id);
  }

  @Post("jobs/:key/set-eta")
  @HttpCode(200)
  @Access.owns("ticket", "key", "job")
  @Access.external("a job given to them")
  async setEta(@Param("key") key: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    return this.view((await this.tickets.setEta(key, parse(C.SetTicketEta, body), actor)).id);
  }

  @Post("jobs/:key/set-scope")
  @HttpCode(200)
  @Access.owns("ticket", "key", "job")
  @Access.owns("unit", "body:scope.unitId")
  @Access.owns("unit", "body:scope.unitIds")
  @Access.owns("reservation", "body:scope.reservationId")
  async setScope(@Param("key") key: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    return this.view((await this.tickets.changeScope(key, parse(C.ChangeTicketScope, body), actor)).id);
  }

  /** Whether the guest waits for this job: one per case, while the guest is here. */
  @Post("jobs/:key/set-guest-facing")
  @HttpCode(200)
  @Access.owns("ticket", "key", "job")
  async setGuestFacing(@Param("key") key: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    return this.view((await this.tickets.setGuestFacing(key, parse(C.SetGuestFacing, body), actor)).id);
  }

  @Post("jobs/:key/comment")
  @HttpCode(200)
  @Access.owns("ticket", "key", "job")
  @Access.external("a job given to them")
  async comment(@Param("key") key: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    return this.view((await this.tickets.comment(key, parse(C.AddTicketComment, body), actor)).id);
  }

  /** What the fix costs; above the owner's limit the owner is asked first. */
  @Post("jobs/:key/estimate")
  @HttpCode(200)
  @Access.owns("ticket", "key", "job")
  async estimate(@Param("key") key: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    return this.view((await this.owners.estimate(key, parse(C.EstimateCost, body), actor)).id);
  }

  /** The time(s) the technician offered, recorded by a colleague: a guest staying then is asked which works. */
  @Post("jobs/:key/visit")
  @HttpCode(200)
  @Access.owns("ticket", "key", "job")
  async recordVisit(@Param("key") key: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    return this.view((await this.visits.record(key, parse(C.RecordVisit, body), actor)).ticket.id);
  }

  /** Nobody opened: in with the key the guest allowed, else a colleague finds a new time with the guest. */
  @Post("jobs/:key/visit-missed")
  @HttpCode(200)
  @Access.owns("ticket", "key", "job")
  @Access.external("a job given to them")
  async visitMissed(@Param("key") key: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    return this.view((await this.visits.missed(key, parse(C.VisitMissed, body ?? {}), actor)).ticket.id);
  }

  private async view(id: string): Promise<C.JobView> {
    const [v] = await this.jobs.viewsOf([id]);
    return v!;
  }
}
