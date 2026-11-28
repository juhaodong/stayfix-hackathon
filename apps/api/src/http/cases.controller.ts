import { Body, ConflictException, Controller, ForbiddenException, HttpCode, Optional, Param, Post } from "@nestjs/common";
import { RefundsService } from "../domain/refunds.service.js";
import * as C from "@stayfix/contracts";
import { CaseWorkflowService } from "../domain/case-workflow.service.js";
import { CasesService } from "../domain/cases.service.js";
import { RelocationService } from "../domain/relocation.service.js";
import { CurrentActor } from "./actor.js";
import { parse } from "./zod.js";
import { Access } from "./access.js";
import { checked } from "./case-view.controller.js";
import { EventBus } from "../domain/event-bus.js";

@Controller("cases")
export class CasesController {
  constructor(
    private readonly cases: CasesService,
    private readonly workflow: CaseWorkflowService,
    private readonly relocation: RelocationService,
    private readonly bus: EventBus,
    @Optional() private readonly refunds?: RefundsService,
  ) {}

  /** Leave a timed hold as it is while the guest lives with it. */
  @Post(":id/hold-accepted")
  @Access.owns("case")
  acceptHold(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    return this.cases.acceptHold(id, parse(C.AcceptHold, body), actor);
  }

  /** A guest's case from their conversation; with `origin: "team"`, a problem no guest reported: its own team-only group. */
  @Post()
  @Access.owns("conversation", "body:conversationId")
  @Access.owns("unit", "body:unitId")
  open(@Body() body: unknown, @CurrentActor() actor: C.Actor) {
    if (body && typeof body === "object" && (body as { origin?: string }).origin === "team") {
      const { origin: _team, ...rest } = body as Record<string, unknown>;
      return this.cases.openTeam(parse(C.OpenTeamCase, rest), actor);
    }
    return this.cases.open(parse(C.OpenCase, body), actor);
  }

  /** "Close without <guest>'s answer": offered after two hours with no answer to "is it fixed?", or after check-out. */
  @Post(":id/close-without-answer")
  @Access.owns("case")
  async closeWithoutAnswer(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    const { basedOn } = parse(C.BasedOn, body ?? {});
    // Not while the guest's refund is undecided: the same rule as closing.
    const why = await this.refunds?.refundUndecided(id);
    if (why) throw new ConflictException(why);
    const closed = await checked(this.bus, id, basedOn, (uow) => this.workflow.closeWithoutAnswer(id, actor, new Date(), uow));
    if (!closed) throw new ConflictException("Not yet: the guest was asked less than two hours ago, or answered");
    return closed;
  }

  /** "No refund" or "Not a refund request" for the guest's money request. The colleague sends their sentence themselves. */
  @Post(":id/refund-request")
  @Access.owns("case")
  async settleRefund(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    if (actor.type !== "staff") throw new ForbiddenException("Only a person in the team decides on a refund");
    if (!this.refunds) throw new ConflictException("Refunds are not available here");
    await this.refunds.settleRefundRequest(id, parse(C.SettleRefundRequest, body), actor);
    return this.cases.get(id);
  }

  /** A refund for the case's stay, proposed for a colleague who may give that much to decide (`POST /decisions/:id/decide`). */
  @Post(":id/refunds")
  @Access.owns("case")
  @HttpCode(201)
  proposeRefund(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    if (!this.refunds) throw new ConflictException("Refunds are not available here");
    return this.refunds.propose(id, parse(C.ProposeRefund, body), actor);
  }

  @Post(":id/escalate")
  @Access.owns("case")
  escalate(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    return this.workflow.escalate(parse(C.EscalateCase, { ...(body as object), caseId: id }), actor);
  }

}
