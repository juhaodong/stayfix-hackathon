import { ConflictException, Injectable } from "@nestjs/common";
import type * as C from "@stayfix/contracts";
import { lockStayThenCase, matchesReading } from "./case-lock.js";
import { CaseWorkflowService } from "./case-workflow.service.js";
import { CasesService } from "./cases.service.js";
import { EventBus, type Uow } from "./event-bus.js";
import { refundUndecidedWhy } from "./refund-ask.js";

/**
 * A person closing a case, or opening it again. A close is refused while the guest's refund is
 * undecided, decided in the close's own transaction under the stay's and the case's locks.
 */
@Injectable()
export class CaseClosingService {
  constructor(
    private readonly bus: EventBus,
    private readonly cases: CasesService,
    private readonly workflow: CaseWorkflowService,
  ) {}

  /** Resolving goes through the workflow so the guest's status line follows. */
  close(caseId: string, to: "resolved" | "closed", basedOn: number | undefined, actor: C.Actor): Promise<C.Case> {
    return this.guarded(caseId, basedOn, (uow) => (to === "resolved" ? this.workflow.resolve({ caseId, guestConfirmed: false }, actor, uow) : this.cases.setStatus(caseId, to, actor, uow)));
  }

  /** "Close without <guest>'s answer": offered after two hours with no answer to "is it fixed?", or after check-out. */
  async closeWithoutAnswer(caseId: string, basedOn: number | undefined, actor: C.Actor, now = new Date()): Promise<C.Case> {
    const closed = await this.guarded(caseId, basedOn, (uow) => this.workflow.closeWithoutAnswer(caseId, actor, now, uow));
    if (!closed) throw new ConflictException("Not yet: the guest was asked less than two hours ago, or answered");
    return closed;
  }

  /** Opening it again never acts on a stale reading, so it takes no `basedOn`. */
  reopen(caseId: string, actor: C.Actor): Promise<C.Case> {
    return this.cases.setStatus(caseId, "in_progress", actor);
  }

  private guarded<T>(caseId: string, basedOn: number | undefined, write: (uow: Uow) => Promise<T>): Promise<T> {
    return this.bus.run(async (uow) => {
      await lockStayThenCase(uow.em, caseId);
      const why = await refundUndecidedWhy(uow.em, caseId);
      if (why) throw new ConflictException(why);
      await matchesReading(uow.em, caseId, basedOn);
      return write(uow);
    });
  }
}
