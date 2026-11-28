import { Body,ConflictException,Controller,Delete,Get,NotFoundException,Optional,Param,Post,Query } from "@nestjs/common";
import { LockMode } from "@mikro-orm/core";
import { EntityManager } from "@mikro-orm/postgresql";
import * as C from "@stayfix/contracts";
import { z } from "zod";

import { CopilotService } from "../copilot/copilot.service.js";
import { RefundsService } from "../domain/refunds.service.js";
import { CaseWorkflowService } from "../domain/case-workflow.service.js";
import { CasesService } from "../domain/cases.service.js";
import { ConversationsService } from "../domain/conversations.service.js";
import { RelocationService } from "../domain/relocation.service.js";
import { CaseSchema, ReservationSchema, PersonSchema } from "../entities/index.js";
import { CaseViewService, caseVersion, CHANGED_SINCE_READ } from "../read/case-view/service.js";
import { EventBus, type Uow } from "../domain/event-bus.js";
import type { Viewer } from "../read/facts.js";
import { TranslationService } from "../translate/translation.service.js";
import { Access, AccessService } from "./access.js";
import { CurrentActor } from "./actor.js";
import { ConversationsController } from "./conversations.controller.js";
import { parse } from "./zod.js";

const ListQuery = C.BoardQuery.extend({ conversationId: z.string().optional() });
const Close = z.object({ to: z.enum(["resolved", "closed"]).default("resolved") }).extend(C.BasedOn.shape);
/** A hint only on these commands (`BasedOn`): taken off before the body is read. */
const withoutHint = (body: unknown) => (body && typeof body === "object" && "basedOn" in body ? (({ basedOn: _hint, ...rest }) => rest)(body as Record<string, unknown>) : body);
const Note = z.object({ text: z.string().min(1) });
const AddMember = z.object({ staffId: z.string().min(1) });

const viewerOf = (a: C.Actor): Viewer => (a.type === "staff" ? { staffId: a.staffId, name: a.name } : { staffId: null, name: null });

/**
 * The case read model and its commands: `GET /cases*` for Cases, the
 * Board's right panel and an apartment's page, and every command on a case under `/cases/:id/*`.
 * The viewer is the x-staff-id caller.
 */
@Controller("cases")
export class CaseViewController {
  private readonly room: ConversationsController;

  constructor(
    private readonly views: CaseViewService,
    private readonly em: EntityManager,
    private readonly cases: CasesService,
    private readonly workflow: CaseWorkflowService,
    private readonly conversations: ConversationsService,
    private readonly relocation: RelocationService,
    private readonly bus: EventBus,
    @Optional() private readonly refunds?: RefundsService,
    @Optional() private readonly copilot?: CopilotService,
    @Optional() translations?: TranslationService,
    @Optional() private readonly access?: AccessService,
  ) {
    // One way to post in a room: the case's routes and the conversation's run the same code.
    this.room = new ConversationsController(conversations, workflow, translations);
  }

  // ── Reads ──────────────────────────────────────────────────────────────────────────────────

  /** `?scope=` the list (`CaseList`); `?conversationId=` the case of a conversation. */
  @Get()
  @Access.manager()
  @Access.owns("conversation", "query:conversationId")
  list(@Query() query: unknown, @CurrentActor() actor: C.Actor): Promise<C.CaseList> {
    const q = parse(ListQuery, query);
    if (q.conversationId) return this.views.ofConversation(q.conversationId, viewerOf(actor));
    const { conversationId: _drop, ...board } = q;
    return this.views.list(board, viewerOf(actor));
  }

  @Get(":id")
  @Access.owns("case")
  @Access.manager()
  view(@Param("id") id: string, @Query() query: unknown, @CurrentActor() actor: C.Actor): Promise<C.CaseView> {
    return this.views.view(id, viewerOf(actor), parse(C.BoardQuery, query));
  }

  @Get(":id/work")
  @Access.owns("case")
  @Access.manager()
  async work(@Param("id") id: string, @Query() query: unknown, @CurrentActor() actor: C.Actor): Promise<C.CaseWork> {
    const w = await this.views.work(id, viewerOf(actor), parse(C.BoardQuery, query));
    return this.refunds ? { ...w, refunds: await this.refunds.forViewer(w.refunds, actor) } : w;
  }

  @Get(":id/messages")
  @Access.owns("case")
  @Access.external("the guest-visible chat of the case of a job given to them")
  async messages(@Param("id") id: string, @CurrentActor() actor: C.Actor): Promise<C.CaseMessage[]> {
    const all = await this.views.messages(id, viewerOf(actor));
    return actor.type === "staff" && !!(await this.access?.isExternal(actor.staffId)) ? all.filter((m) => m.audience === "everyone") : all;
  }

  @Get(":id/stay")
  @Access.owns("case")
  @Access.manager()
  stay(@Param("id") id: string): Promise<C.CaseStay> {
    return this.views.stay(id);
  }

  @Get(":id/apartment")
  @Access.owns("case")
  @Access.manager()
  apartment(@Param("id") id: string, @CurrentActor() actor: C.Actor): Promise<C.CaseApartment> {
    return this.views.apartment(id, viewerOf(actor));
  }

  /** The copilot's draft for this case's guest (`?refresh=1`, `?source=rules` as before). */
  @Get(":id/copilot")
  @Access.owns("case")
  async copilotOf(@Param("id") id: string, @CurrentActor() actor: C.Actor, @Query("refresh") refresh?: string, @Query("source") source?: string) {
    if (!this.copilot) throw new NotFoundException("No copilot here");
    const reader = actor.type === "staff" ? { name: actor.name } : null;
    return this.copilot.suggest(await this.conversationOf(id), { refresh: refresh === "1", rulesOnly: source === "rules", reader });
  }

  /** Free apartments this case's guest could move to. */
  @Get(":id/move-options")
  @Access.owns("case")
  moveOptions(@Param("id") id: string) {
    return this.relocation.options(id);
  }

  // ── Commands ───────────────────────────────────────────────────────────────────────────────

  /** Move the guest: the reservation moves, the guest gets the new address in the chat. */
  @Post(":id/move-guest")
  @Access.owns("case")
  @Access.owns("unit", "body:unitId")
  moveGuest(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    const { basedOn, ...input } = parse(C.Relocate.extend(C.BasedOn.shape), body);
    return checked(this.bus, id, basedOn, (uow) => this.relocation.relocate(id, input, actor, uow).then((r) => r));
  }

  /** Close the case (resolved, or closed). Not while the guest's refund is undecided. */
  @Post(":id/close")
  @Access.owns("case")
  async close(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    const { to, basedOn } = parse(Close, body ?? {});
    if (this.refunds) {
      const why = await this.refunds.refundUndecided(id);
      if (why) throw new ConflictException(why);
    }
    // Resolving goes through the workflow so the guest's status line follows.
    return checked(this.bus, id, basedOn, (uow) => (to === "resolved" ? this.workflow.resolve({ caseId: id, guestConfirmed: false }, actor, uow) : this.cases.setStatus(id, to, actor, uow)));
  }

  /** Open a closed case again (the work goes on). */
  @Post(":id/reopen")
  @Access.owns("case")
  reopen(@Param("id") id: string, @CurrentActor() actor: C.Actor) {
    // `basedOn` is a hint here: opening it again never acts on a stale reading.
    return this.cases.setStatus(id, "in_progress", actor);
  }

  @Post(":id/set-severity")
  @Access.owns("case")
  setSeverity(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    const { to, basedOn } = parse(z.object({ to: C.Severity }).extend(C.BasedOn.shape), body);
    return checked(this.bus, id, basedOn, (uow) => this.cases.setSeverity(id, to, actor, uow));
  }

  /** A line a person wrote is theirs, as written: never translated, never cached. */
  @Post(":id/set-guest-status")
  @Access.owns("case")
  setGuestStatus(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    const { guestStatus, basedOn } = parse(C.SetGuestStatus.extend(C.BasedOn.shape), body);
    return checked(this.bus, id, basedOn, (uow) => this.cases.setGuestStatus(id, guestStatus, actor, uow, { asWritten: true }));
  }

  /** A message in the case's group (`PostStaffMessage`: everyone or private). */
  @Post(":id/messages")
  @Access.owns("case")
  @Access.external("the case of a job given to them")
  async post(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    return this.room.post(await this.conversationOf(id), withoutHint(body), actor);
  }

  /** A team note (the Work tab's, never the chat's). */
  @Post(":id/notes")
  @Access.owns("case")
  @Access.external("the case of a job given to them")
  async note(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    return this.room.post(await this.conversationOf(id), { text: parse(Note, withoutHint(body)).text, audience: "team" }, actor);
  }

  /** Add a colleague to the group (`staffId`; without a body, yourself). */
  @Post(":id/members")
  @Access.owns("case")
  async addMember(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    const conv = await this.conversationOf(id);
    if (body && typeof body === "object" && "staffId" in body) {
      const { staffId } = parse(AddMember, withoutHint(body));
      const staff = await this.em.fork().findOne(PersonSchema, staffId);
      if (!staff) throw new NotFoundException(`Who is ${staffId}? Pick a colleague.`);
      return this.conversations.setMember(conv, { id: staff.id, name: staff.name }, true, actor);
    }
    return this.room.join(conv, undefined, actor);
  }

  /** Take someone out of the group (`me`: yourself). The person answering leaves: Fixie answers again. */
  @Delete(":id/members/:staffId")
  @Access.owns("case")
  async removeMember(@Param("id") id: string, @Param("staffId") staffId: string, @CurrentActor() actor: C.Actor) {
    const who = staffId === "me" && actor.type === "staff" ? actor.staffId : staffId;
    return this.room.leave(await this.conversationOf(id), who, actor);
  }

  private async conversationOf(caseId: string): Promise<string> {
    const row = await this.em.fork().findOne(CaseSchema, caseId, { fields: ["conversation"] });
    if (!row) throw new NotFoundException(`No case ${caseId}`);
    return row.conversation.id;
  }
}

/**
 * A command that acts on what the person read (`BasedOn`): its version counted and the write
 * done in one transaction under the locks, so two writers on the same reading cannot both pass. The
 * locks follow the order of the refund's send and the move: the stay first, then the case, so
 * a move or a close never waits on the case while a send holds the stay. Without `basedOn` nothing is
 * checked and nothing is locked here (the command takes its own locks).
 */
export function checked<T>(bus: EventBus, caseId: string, basedOn: number | undefined, write: (uow: Uow) => Promise<T>): Promise<T> {
  if (basedOn === undefined) return bus.run(write);
  return bus.run(async (uow) => {
    const stayId = (await uow.em.fork().findOne(CaseSchema, caseId, { fields: ["reservation"] }))?.reservation?.id;
    if (stayId) await uow.em.findOne(ReservationSchema, stayId, { lockMode: LockMode.PESSIMISTIC_WRITE });
    const row = await uow.em.findOne(CaseSchema, caseId, { lockMode: LockMode.PESSIMISTIC_WRITE });
    if (!row) throw new NotFoundException(`No case ${caseId}`);
    if ((await caseVersion(uow.em, caseId, row.conversation.id)) !== basedOn) throw new ConflictException(CHANGED_SINCE_READ);
    return write(uow);
  });
}
