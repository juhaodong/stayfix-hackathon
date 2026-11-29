import { createHash } from "node:crypto";
import { type CallHandler, type ExecutionContext, Injectable, type NestInterceptor, type OnModuleDestroy, UnprocessableEntityException } from "@nestjs/common";
import { ROUTE_ARGS_METADATA } from "@nestjs/common/constants.js";
import { RouteParamtypes } from "@nestjs/common/enums/route-paramtypes.enum.js";
import type { Request } from "express";
import { verifyGuestToken } from "../domain/guest-token.js";
import { IDEMPOTENCY_MISMATCH } from "./error.filter.js";
import { defer, finalize, from, mergeMap, type Observable, of, tap } from "rxjs";

/** A route whose answer is never kept for a repeat (a logged reveal: every call must reach it and be logged). */
export const NOT_KEPT = "stayfix:idempotency-not-kept";
export const NotKept = (): MethodDecorator => (_target, _key, descriptor) => {
  Reflect.defineMetadata(NOT_KEPT, true, descriptor.value as object);
  return descriptor;
};

/** How long a change's answer is kept for its repeats. */
export const KEEP_MS = 10 * 60_000;
/** At most this many answers are kept; the oldest go first. */
export const KEEP_MAX = 10_000;
const SWEEP_MS = 60_000;

type Answer = { status: "done"; body: unknown } | { status: "again" };
type Entry = { at: number; bodyHash: string; answer: Promise<Answer>; settle: (a: Answer) => void };

/**
 * A change sent again is not done again. A key belongs to one act of a person: the fronts make
 * it at random when they click and send it again only with that failed action's own "Try again". The
 * api keeps the answer of a change that happened (2xx) for KEEP_MS per caller (a colleague, an owner, a
 * guest's conversation, else the address), method, path and key: a
 * repeat gets that answer without running the handler; a repeat that comes while the first is still
 * running waits for it. Nothing else is kept: a refusal (4xx) changed nothing and a failure of ours
 * (5xx) was rolled back, so their repeat runs again; after such a first try one waiter runs, the others
 * wait for that one; so do the waiters of a first try that ended with no value (cancelled) or whose
 * entry was swept away. The same key with another body is refused (422): it is not the same act.
 *
 * Kept in memory, at most KEEP_MAX: an api restart between the first request and its repeat forgets
 * the key (the repeat runs again). Handlers that write the response themselves (`@Res()`: the chat's
 * stream, a photo) are not covered; the guest's outbox checks the stored thread before it sends again.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor, OnModuleDestroy {
  private readonly kept = new Map<string, Entry>();
  private readonly sweeper = setInterval(() => this.sweep(), SWEEP_MS);

  constructor() {
    // The sweep never keeps the process alive.
    this.sweeper.unref();
  }

  onModuleDestroy() {
    clearInterval(this.sweeper);
  }

  /** Answers older than KEEP_MS go. */
  sweep(now = Date.now()) {
    for (const [k, v] of this.kept)
      if (now - v.at > KEEP_MS) {
        this.kept.delete(k);
        // Whoever still waits for it (a first try that never ended) runs again; a no-op when it has an answer.
        v.settle({ status: "again" });
      }
  }

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (ctx.getType() !== "http") return next.handle();
    if (Reflect.getMetadata(NOT_KEPT, ctx.getHandler())) return next.handle();
    const req = ctx.switchToHttp().getRequest<Request>();
    const key = req.header("idempotency-key");
    if (!key || ["GET", "HEAD", "OPTIONS"].includes(req.method) || writesItsOwnResponse(ctx)) return next.handle();
    const guest = verifyGuestToken(req.header("x-guest-token"), "session")?.conversationId;
    const actor = req.header("x-staff-id")
      ? `staff:${req.header("x-staff-id")}`
      : req.header("x-owner-id")
        ? `owner:${req.header("x-owner-id")}`
        : guest
          ? `guest:${guest}`
          : `ip:${req.ip ?? "unknown"}`;
    const id = `${actor} ${req.method} ${req.path} ${key}`;
    const bodyHash = createHash("sha256").update(JSON.stringify(req.body ?? null)).digest("hex");
    return this.handle(id, bodyHash, next);
  }

  /** Wait for a first try of this act, or be it. */
  private handle(id: string, bodyHash: string, next: CallHandler): Observable<unknown> {
    return defer(() => {
      const seen = this.kept.get(id);
      if (!seen) return this.first(id, bodyHash, next);
      if (seen.bodyHash !== bodyHash) throw new UnprocessableEntityException({ message: IDEMPOTENCY_MISMATCH, code: "idempotency_mismatch" });
      // Done: its answer. A first try that changed nothing: this one runs (or waits for whoever runs first).
      return from(seen.answer).pipe(mergeMap((a) => (a.status === "done" ? of(a.body) : this.handle(id, bodyHash, next))));
    });
  }

  /** Run the handler; keep its answer only if the change happened. */
  private first(id: string, bodyHash: string, next: CallHandler): Observable<unknown> {
    let settle!: (a: Answer) => void;
    if (this.kept.size >= KEEP_MAX) {
      const oldest = this.kept.keys().next().value!;
      this.kept.get(oldest)?.settle({ status: "again" });
      this.kept.delete(oldest);
    }
    const answer = new Promise<Answer>((r) => (settle = r));
    const entry: Entry = { at: Date.now(), bodyHash, answer, settle };
    this.kept.set(id, entry);
    let answered = false;
    return next.handle().pipe(
      tap({
        next: (body) => {
          answered = true;
          settle({ status: "done", body });
        },
        error: () => {
          // A refusal or a failure of ours: nothing happened to keep. The next one runs.
          answered = true;
          if (this.kept.get(id) === entry) this.kept.delete(id);
          settle({ status: "again" });
        },
      }),
      // Ended with no value and no error (a cancelled request): nothing happened that we know of; the waiters run again.
      finalize(() => {
        if (answered) return;
        if (this.kept.get(id) === entry) this.kept.delete(id);
        settle({ status: "again" });
      }),
    );
  }
}

/** The handler takes `@Res()`: its answer is a stream or bytes it writes itself, nothing to keep. */
function writesItsOwnResponse(ctx: ExecutionContext): boolean {
  const args = (Reflect.getMetadata(ROUTE_ARGS_METADATA, ctx.getClass(), ctx.getHandler().name) ?? {}) as Record<string, unknown>;
  return Object.keys(args).some((k) => Number(k.split(":")[0]) === RouteParamtypes.RESPONSE);
}
