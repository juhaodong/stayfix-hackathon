import { Controller, Get, Query } from "@nestjs/common";
import * as C from "@stayfix/contracts";

import { InsightsService } from "../read/insights.service.js";
import { Access } from "./access.js";
import { parse } from "./zod.js";

/** Insights: how the last 30 days went, for one manager's apartments (a partner's person always gets their own). */
@Controller()
export class InsightsController {
  constructor(private readonly insights: InsightsService) {}

  @Get("insights")
  @Access.manager()
  get(@Query() query: unknown): Promise<C.Insights> {
    return this.insights.insights(parse(C.InsightsQuery, query));
  }
}
