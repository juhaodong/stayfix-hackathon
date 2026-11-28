import { Controller, Get, Query } from "@nestjs/common";
import { TeamsService } from "../read/teams.service.js";
import { ManagerQuery } from "./apartments.controller.js";
import { parse } from "./zod.js";
import { Access } from "./access.js";

/** The teams (one job is `GET /jobs/:key`). */
@Controller()
export class BoardController {
  constructor(private readonly teamsRead: TeamsService) {}

  /** The teams with their people, a sentence about them and their open work. */
  @Get("teams")
  @Access.manager()
  teams(@Query() query: unknown) {
    return this.teamsRead.list(parse(ManagerQuery, query));
  }
}
