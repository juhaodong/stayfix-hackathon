import { Body, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import * as C from "@stayfix/contracts";
import { CurrentActor } from "../http/actor.js";
import { parse } from "../http/zod.js";
import { DocumentsService } from "./documents.service.js";
import { Access } from "../http/access.js";

/** The documents Fixie writes for a case (console v2, section 3). */
@Controller()
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  @Get("cases/:id/documents")
  @Access.owns("case")
  async listForCase(@Param("id") id: string, @CurrentActor() actor: C.Actor): Promise<C.CaseDocuments> {
    // What this caller may decide comes along: a refund's limit, its leads, whether they are one.
    // The case read model's shape: `{ documents }`.
    return { documents: await this.documents.forCaller(await this.documents.listForCase(id), actor) };
  }

  /** Ask for one the rules do not write by themselves (stay or landlord confirmation, refund, insurance notice). */
  @Post("cases/:id/documents")
  @Access.owns("case")
  request(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    return this.documents.request(id, parse(C.RequestDocument, body), actor);
  }

  @Get("documents/:id")
  @Access.owns("document")
  async get(@Param("id") id: string, @CurrentActor() actor: C.Actor) {
    return (await this.documents.forCaller([await this.documents.get(id)], actor))[0];
  }

  // Documents as verbs: each a route of its own; the service decides as before.
  // A lead's approve or decline of a refund above the limit is the decision's: POST /decisions/:id/decide.
  /** A person's OK sends it: a compensation with the amount they set (above the limit it asks the leads). */
  @Post("documents/:id/send")
  @Access.owns("document")
  @HttpCode(200)
  async send(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    return this.act(id, { decision: "send", ...parse(C.SendDocument, body ?? {}) }, actor);
  }

  /** Not needed: it is not sent. */
  @Post("documents/:id/dismiss")
  @Access.owns("document")
  @HttpCode(200)
  dismiss(@Param("id") id: string, @CurrentActor() actor: C.Actor) {
    return this.act(id, { decision: "dismiss" }, actor);
  }

  /** Remind the owner of a cost approval that waits for them. */
  @Post("documents/:id/remind")
  @Access.owns("document")
  @HttpCode(200)
  remind(@Param("id") id: string, @CurrentActor() actor: C.Actor) {
    return this.act(id, { decision: "remind" }, actor);
  }

  /** Send a sent paper again (the guest lost it). */
  @Post("documents/:id/resend")
  @Access.owns("document")
  @HttpCode(200)
  resend(@Param("id") id: string, @CurrentActor() actor: C.Actor) {
    return this.act(id, { decision: "resend" }, actor);
  }

  private async act(id: string, input: C.DecideDocument, actor: C.Actor) {
    return (await this.documents.forCaller([await this.documents.decide(id, input, actor)], actor))[0];
  }
}
