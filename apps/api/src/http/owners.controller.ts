import { Controller, ForbiddenException, Get, Param } from "@nestjs/common";
import * as C from "@stayfix/contracts";
import { OwnerPortalService } from "../read/owner-portal.service.js";
import { CurrentActor } from "./actor.js";
import { Access } from "./access.js";

/**
 * The owner portal. Mock login: the portal sends `x-owner-id`; an owner can only decide
 * repairs on their own apartments.
 */
@Controller("owners")
export class OwnersController {
  constructor(private readonly portal: OwnerPortalService) {}

  /** For the portal's mock sign-in. */
  @Get()
  @Access.public("the owner portal's mock sign-in list, before anyone is signed in: id and name only")
  list() {
    return this.portal.owners();
  }

  /** Only to the owner signed in: it carries their history, their notes and their papers. */
  @Get(":id")
  @Access.owner("only the signed-in owner sees their portal")
  overview(@Param("id") id: string, @CurrentActor() actor: C.Actor) {
    if (actor.type !== "owner" || actor.ownerId !== id) throw new ForbiddenException("Sign in as this owner to see their portal");
    return this.portal.overview(id);
  }

  /** A paper sent to this owner: only to the owner signed in, and only their own. */
  @Get(":id/documents/:docId")
  @Access.owner("only the signed-in owner reads their own papers")
  paper(@Param("id") id: string, @Param("docId") docId: string, @CurrentActor() actor: C.Actor) {
    if (actor.type !== "owner" || actor.ownerId !== id) throw new ForbiddenException("Sign in as this owner to read their papers");
    return this.portal.paper(id, docId);
  }

  // The owner decides with POST /decisions/:id/decide: `approval.decisionId` on each waiting repair.
}
