import { LockMode } from "@mikro-orm/core";
import type { EntityManager } from "@mikro-orm/postgresql";
import { ConflictException, NotFoundException } from "@nestjs/common";

import { CaseSchema, ReservationSchema } from "../entities/index.js";
import { caseVersion, CHANGED_SINCE_READ } from "../read/case-view/service.js";
import type { EventBus, Uow } from "./event-bus.js";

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
    await lockStayThenCase(uow.em, caseId);
    await matchesReading(uow.em, caseId, basedOn);
    return write(uow);
  });
}

/** Locks the case's stay (when it has one), then the case. */
export async function lockStayThenCase(em: EntityManager, caseId: string): Promise<void> {
  const stayId = (await em.fork().findOne(CaseSchema, caseId, { fields: ["reservation"] }))?.reservation?.id;
  if (stayId) await em.findOne(ReservationSchema, stayId, { lockMode: LockMode.PESSIMISTIC_WRITE });
  const row = await em.findOne(CaseSchema, caseId, { lockMode: LockMode.PESSIMISTIC_WRITE });
  if (!row) throw new NotFoundException(`No case ${caseId}`);
}

/** The case is still as the person read it (`basedOn`); nothing is checked without one. */
export async function matchesReading(em: EntityManager, caseId: string, basedOn: number | undefined): Promise<void> {
  if (basedOn === undefined) return;
  const row = await em.findOneOrFail(CaseSchema, caseId, { fields: ["conversation"] });
  if ((await caseVersion(em, caseId, row.conversation.id)) !== basedOn) throw new ConflictException(CHANGED_SINCE_READ);
}
