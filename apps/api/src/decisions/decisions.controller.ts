import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from "@nestjs/common";
import * as C from "@stayfix/contracts";
import type { Request } from "express";
import { z } from "zod";
import { Access, AccessService, staffIdOf } from "../http/access.js";
import { CurrentActor } from "../http/actor.js";
import { parse } from "../http/zod.js";
import { DecisionsService } from "./decisions.service.js";

const ListQuery = z.object({ scope: C.DecisionScope.default("mine") });

/** Decisions: one door for the owner's OK on a repair and a colleague's on a refund. */
@Controller("decisions")
export class DecisionsController {
  constructor(
    private readonly decisions: DecisionsService,
    private readonly access: AccessService,
  ) {}

  @Get()
  @Access.handler("an owner reads their own; a partner's person their managers' (DecisionsService.list)")
  @Access.owner("an owner reads only their own decisions")
  async list(@Query() query: unknown, @CurrentActor() actor: C.Actor, @Req() req: Request) {
    return this.decisions.list(parse(ListQuery, query).scope, actor, await this.access.partnerOf(staffIdOf(req)));
  }

  @Post(":id/decide")
  @Access.handler("only the owner it waits for, or a colleague who may give the refund, within the caller's managers (DecisionsService.decide, 404 otherwise)")
  @Access.owner("the owner portal decides a repair that waits for its owner")
  @HttpCode(200)
  async decide(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: C.Actor, @Req() req: Request) {
    return this.decisions.decide(id, parse(C.DecideDecision, body), actor, await this.access.partnerOf(staffIdOf(req)));
  }

  @Post(":id/withdraw")
  @Access.handler("a refund, by the person who asked or one who may decide it, within the caller's managers (DecisionsService.withdraw, 404 otherwise)")
  @HttpCode(200)
  async withdraw(@Param("id") id: string, @CurrentActor() actor: C.Actor, @Req() req: Request) {
    return this.decisions.withdraw(id, actor, await this.access.partnerOf(staffIdOf(req)));
  }
}
