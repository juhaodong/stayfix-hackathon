import { EntityManager } from "@mikro-orm/postgresql";
import { traceCases } from "./trace.js";
import { Injectable } from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import type { Actor, DomainEvent, DomainEventType, EventFields } from "@stayfix/contracts";
import { EventSchema } from "../entities/index.js";
import { newId } from "./ids.js";

/** Channel every committed DomainEvent is published on (in-process). Consume with @OnEvent. */
/** Emitted (not a domain event) after the demo data was wiped and seeded again. */
export const DEMO_RESET = "demo.reset";
export const DOMAIN_EVENT = "domain";

export function makeEvent<T extends DomainEventType>(
  type: T,
  actor: Actor,
  fields: EventFields<T>,
): Extract<DomainEvent, { type: T }> {
  return { id: newId("evt"), at: new Date().toISOString(), type, actor, ...fields } as Extract<DomainEvent, { type: T }>;
}

/** One unit of work: a transaction-bound EntityManager and a place to record events. */
export interface Uow {
  em: EntityManager;
  emit(event: DomainEvent): void;
  /** The events emitted so far in this unit of work (stored only at commit): a reading of "now" inside it includes them. */
  pending?(): readonly DomainEvent[];
  /** Run once the transaction has committed (never when it rolls back). Optional: a hand-made unit of work has none. */
  afterCommit?(fn: () => void): void;
}

const pick = (e: DomainEvent, key: "ticketId" | "caseId" | "conversationId"): string | null => {
  const v = (e as Record<string, unknown>)[key];
  return typeof v === "string" ? v : null;
};

/** How often a unit of work runs again after its transaction was a deadlock's victim. */
export const DEADLOCK_RETRIES = 2;

/**
 * The first event of the commit each recent event was published with: one click can make
 * several events (a job assigned and accepted); the guest's update and the team's lines of that click
 * share this id as their `cause`. Kept for the last few thousand events only.
 */
const commits = new Map<string, string>();
export const commitOf = (eventId: string): string => commits.get(eventId) ?? eventId;

/** Postgres 40P01 (MikroORM's DeadlockException), however it is wrapped. */
export function isDeadlock(err: unknown): boolean {
  for (let e = err as { name?: string; code?: string; cause?: unknown } | undefined, depth = 0; e && depth < 4; e = e.cause as typeof e, depth++) {
    if (e.name === "DeadlockException" || e.code === "40P01") return true;
  }
  return false;
}

/**
 * Runs a command in one transaction. State changes and their events commit together; events
 * are published only after the commit. A listener therefore never sees an event for a write
 * that was rolled back, and a multi-step command (escalate) is all or nothing.
 */
@Injectable()
export class EventBus {
  constructor(
    private readonly emitter: EventEmitter2,
    private readonly em: EntityManager,
  ) {}

  /** Read models written in the same transaction as the events that move them (a case's playbook trace). */
  private readonly beforeCommit: ((em: EntityManager, events: readonly DomainEvent[]) => Promise<void>)[] = [traceCases];

  /** Run `fn` inside every unit of work that emitted events, after they are stored and before the commit. */
  onBeforeCommit(fn: (em: EntityManager, events: readonly DomainEvent[]) => Promise<void>): void {
    this.beforeCommit.push(fn);
  }

  /**
   * When Postgres picks this transaction as a deadlock's victim it is rolled back whole, so the unit
   * of work runs again on a fresh transaction (at most twice more, after a short pause). Only here,
   * where the call opened the transaction itself: `within(uow)` joins a caller's transaction and
   * leaves the retry to that caller. Units of work only touch the database before they commit (no
   * http or model call inside), so running one again repeats nothing outside it. Events are
   * published once, after the commit that succeeded.
   */
  async run<T>(work: (uow: Uow) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.once(work);
      } catch (err) {
        if (attempt >= DEADLOCK_RETRIES || !isDeadlock(err)) throw err;
        await new Promise((r) => setTimeout(r, 20 + Math.random() * 40 * (attempt + 1)));
      }
    }
  }

  private async once<T>(work: (uow: Uow) => Promise<T>): Promise<T> {
    const events: DomainEvent[] = [];
    const committed: (() => void)[] = [];
    const result = await this.em.fork().transactional(async (em) => {
      events.length = 0;
      committed.length = 0;
      const value = await work({ em, emit: (e) => events.push(e), afterCommit: (fn) => committed.push(fn), pending: () => events });
      for (const e of events) {
        em.create(EventSchema, {
          id: e.id,
          type: e.type,
          at: new Date(e.at),
          actor: e.actor,
          ticketId: pick(e, "ticketId"),
          caseId: pick(e, "caseId"),
          conversationId: pick(e, "conversationId"),
          payload: e,
        });
      }
      if (events.length && this.beforeCommit.length) {
        await em.flush();
        for (const fn of this.beforeCommit) await fn(em, events);
      }
      return value;
    });
    for (const e of events) commits.set(e.id, events[0]!.id);
    while (commits.size > 5_000) commits.delete(commits.keys().next().value!);
    for (const e of events) this.emitter.emit(DOMAIN_EVENT, e);
    for (const fn of committed) fn();
    return result;
  }

  /** Join the caller's unit of work if there is one, else start a new one. */
  within<T>(uow: Uow | undefined, work: (uow: Uow) => Promise<T>): Promise<T> {
    return uow ? work(uow) : this.run(work);
  }
}
