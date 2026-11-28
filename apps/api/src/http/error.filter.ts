import { NotFoundError } from "@mikro-orm/core";
import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger } from "@nestjs/common";
import type { Request, Response } from "express";

/**
 * The api's one error body: `{ error: { code, message, issues? } }`, whatever refused the
 * request. The fronts show `message`; `issues` lists what was wrong with the input (a schema's issues,
 * a playbook's problems); anything else a refusal carries (a 409's rewritten `proposal`) stays beside
 * them in `error`.
 *
 * Codes: `invalid_input` 400, `not_found` 404 (also "not yours"), `conflict` 409 (it changed since
 * it was read), `refused` 422 (the state does not allow it), `idempotency_mismatch` 422 (the same key for
 * another change), `internal` 500. A refusal can name its own `code`.
 */
export type ErrorBody = { error: { code: string; message: string; issues?: unknown[]; [extra: string]: unknown } };

const CODE: Record<number, string> = {
  400: "invalid_input",
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  413: "too_large",
  422: "refused",
  429: "too_many_requests",
  500: "internal",
  502: "unavailable",
  503: "unavailable",
};
/** What a 5xx says: ours, in plain words; the details go to the log only. */
export const INTERNAL_MESSAGE = "Something went wrong on our side.";
export const IDEMPOTENCY_MISMATCH = "This Idempotency-Key was used for another change";

/** The body and status of an HttpException (Nest's, or ours with `{ message, issues?, problems?, code?, … }`). */
export function errorBodyOf(e: HttpException): { status: number; body: ErrorBody } {
  const status = e.getStatus();
  const raw = e.getResponse();
  const o = typeof raw === "string" ? { message: raw } : (raw as Record<string, unknown>);
  const { message, statusCode: _status, error: _name, issues, problems, code, ...extra } = o;
  const said = Array.isArray(message) ? message.join(" ") : typeof message === "string" ? message : e.message;
  const list = Array.isArray(issues) ? issues : Array.isArray(problems) ? problems : undefined;
  const named = typeof code === "string" ? code : status === 422 && said === IDEMPOTENCY_MISMATCH ? "idempotency_mismatch" : (CODE[status] ?? (status >= 500 ? "internal" : "error"));
  return { status, body: { error: { code: named, message: status >= 500 ? INTERNAL_MESSAGE : said, ...(list ? { issues: list } : {}), ...extra } } };
}

/** MikroORM's `findOneOrFail` on an id that names nothing: "Conversation not found ({ id: 'conv_x' })". */
const BY_ID = /^(\w+) not found \(/;

/**
 * A lookup by an id that names nothing is "not found" ("No case case_x"), not a failure of the server: only when
 * the missing thing is the one the request named in its path. A dangling reference found on the way
 * ("the case's unit") is broken data: a 500, logged with its stack.
 */
export function ormNotFound(error: NotFoundError, req: Request): string | null {
  const entity = BY_ID.exec(error.message)?.[1];
  if (!entity) return null;
  const named = Object.values(req.params ?? {}).filter((v): v is string => typeof v === "string" && v.length > 0);
  const id = [...error.message.matchAll(/'([^']+)'/g)].map((m) => m[1]).find((q) => named.includes(q!));
  if (!id) return null;
  // Said like the access guard's 404 ("No case case_x"), so a missing id and one that is not yours read the same.
  return `No ${entity.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()} ${id}`;
}

/** Every error of an HTTP request, in the one body. */
@Catch()
export class ApiErrorFilter implements ExceptionFilter {
  private readonly log = new Logger("Error");

  catch(error: unknown, host: ArgumentsHost) {
    if (host.getType() !== "http") throw error;
    const req = host.switchToHttp().getRequest<Request>();
    const res = host.switchToHttp().getResponse<Response>();
    let out: { status: number; body: ErrorBody };
    if (error instanceof HttpException) out = errorBodyOf(error);
    else if (error instanceof NotFoundError && ormNotFound(error, req)) {
      this.log.warn(`${req.method} ${req.originalUrl}: ${error.message}`);
      out = { status: 404, body: { error: { code: "not_found", message: ormNotFound(error, req)! } } };
    } else out = { status: 500, body: { error: { code: "internal", message: INTERNAL_MESSAGE } } };
    if (out.status >= 500) this.log.error(`${req.method} ${req.originalUrl}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    // A stream that already started (SSE, the chat) cannot change its status: it just ends.
    if (res.headersSent) return void res.end();
    res.status(out.status).json(out.body);
  }
}
