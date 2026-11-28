import { createParamDecorator, type ExecutionContext } from "@nestjs/common";
import type { Actor } from "@stayfix/contracts";
import type { Request } from "express";
import { staffIdOf } from "./access.js";

/**
 * Who is calling. No real auth at the hackathon: the ops console sends `x-staff-id` and
 * `x-staff-name`, the owner portal `x-owner-id`; anything else is `system`, which is never staff: the
 * guard lets it reach only the guest app's and the public routes (`AccessGuard`).
 */
export const CurrentActor = createParamDecorator((_: unknown, ctx: ExecutionContext): Actor => {
  const req = ctx.switchToHttp().getRequest<Request>();
  // The owner portal (mock login) says which owner is acting.
  const ownerId = req.header("x-owner-id");
  if (ownerId) return { type: "owner", ownerId, name: req.header("x-owner-name") ?? ownerId };
  // The same id the guard accepted: the header, or `?staff=` on a GET (never a write).
  const staffId = staffIdOf(req);
  if (staffId) return { type: "staff", staffId, name: req.header("x-staff-name") ?? staffId };
  return { type: "system" };
});
