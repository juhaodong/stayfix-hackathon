import { BadRequestException, Controller, Get, NotFoundException, Param, Query } from "@nestjs/common";
import * as C from "@stayfix/contracts";
import { z } from "zod";
import { PeopleService } from "../read/people.service.js";
import { Access, AccessService } from "./access.js";
import { CurrentActor } from "./actor.js";
import { parse } from "./zod.js";

const DayQuery = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "a day: YYYY-MM-DD") });

/** People: a colleague, their day, and the caller (their location sharing is `MeLocationController`). */
@Controller()
export class PeopleController {
  constructor(
    private readonly people: PeopleService,
    private readonly access: AccessService,
  ) {}

  @Get("me")
  @Access.external("their own")
  @Access.none("the caller themselves")
  async me(@CurrentActor() actor: C.Actor) {
    const id = staffOf(actor);
    return this.people.me(id, await this.access.partnerOf(id));
  }

  @Get("people")
  @Access.public("the field app's mock sign-in list, before anyone is signed in: id, name, type and team name only")
  signIn() {
    return this.people.signInList();
  }

  @Get("people/:id")
  @Access.handler("a colleague only; a partner's person only their managers' people (PeopleService.person, 404 otherwise)")
  async person(@Param("id") id: string, @CurrentActor() actor: C.Actor) {
    const viewer = colleagueOr404(actor, id);
    return this.people.person(id, viewer, await this.access.partnerOf(viewer));
  }

  @Get("people/:id/day")
  @Access.handler("a colleague only: the person, their team-mates and leads, the manager's leads (PeopleService.day, 404 otherwise)")
  @Access.external("their own day only")
  async day(@Param("id") id: string, @Query() query: unknown, @CurrentActor() actor: C.Actor) {
    const viewer = colleagueOr404(actor, id);
    if (viewer !== id && (await this.access.isExternal(viewer))) throw new NotFoundException(`No person ${id}`);
    return this.people.day(id, parse(DayQuery, query).date, viewer, await this.access.partnerOf(viewer));
  }
}

/** A person and their day are the team's: an owner, a guest or nobody signed in reads them as missing. */
const colleagueOr404 = (a: C.Actor, id: string): string => {
  if (a.type !== "staff") throw new NotFoundException(`No person ${id}`);
  return a.staffId;
};

const staffOf = (a: C.Actor): string => {
  if (a.type !== "staff") throw new BadRequestException("Only a colleague signed in to the console is someone here.");
  return a.staffId;
};
