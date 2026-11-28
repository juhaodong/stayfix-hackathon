import { Body, Controller, Get, Param, Post, Query } from "@nestjs/common";
import * as C from "@stayfix/contracts";
import { z } from "zod";
import { SuggestionsService } from "../domain/suggestions.service.js";
import { CurrentActor } from "../http/actor.js";
import { parse } from "../http/zod.js";
import { DispatcherAgentService } from "./dispatcher-agent.service.js";
import { Access } from "../http/access.js";

const SuggestionFilter = z.object({ status: C.SuggestionStatus.optional(), caseId: z.string().optional() });

@Controller("suggestions")
export class SuggestionsController {
  constructor(
    private readonly suggestions: SuggestionsService,
    private readonly dispatcher: DispatcherAgentService,
  ) {}

  /** `?status=pending` for the board's "needs a decision" strip. */
  @Get()
  @Access.owns("case", "query:caseId")
  @Access.keep("suggestion")
  list(@Query() query: unknown) {
    return this.suggestions.list(parse(SuggestionFilter, query));
  }

  /** Accept (runs the change as the caller) or dismiss. 409 if already decided or no longer possible. */
  @Post(":id/resolve")
  @Access.owns("suggestion")
  resolve(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor) {
    return this.suggestions.resolve(id, parse(C.ResolveSuggestion, body), actor);
  }

  /** Ask the dispatcher agent to look at a case now (debug / demo). */
  @Post("/run/:caseId")
  @Access.owns("case", "caseId")
  async run(@Param("caseId") caseId: string) {
    return { stored: await this.dispatcher.run(caseId, "a person asked the dispatcher to take a look") };
  }
}
