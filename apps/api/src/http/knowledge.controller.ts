import { Controller, Get, Query } from "@nestjs/common";
import { z } from "zod";
import { KnowledgeService } from "../read/knowledge.service.js";
import { Access } from "./access.js";
import { parse } from "./zod.js";

const Search = z.object({ q: z.string().default(""), apartment: z.string().optional() });

/** What the team wrote down (knowledge entries) and the shared ops mailbox. Arbio's own: team only. */
@Controller()
export class KnowledgeController {
  constructor(private readonly knowledge: KnowledgeService) {}

  @Get("knowledge")
  @Access.platform("the organisation's own notes, by words, for an apartment or everywhere")
  search(@Query() query: unknown) {
    const q = parse(Search, query);
    return this.knowledge.search({ question: q.q, apartment: q.apartment }, 20);
  }

  @Get("emails")
  @Access.platform("the organisation's shared ops mailbox")
  mail(@Query() query: unknown) {
    return this.knowledge.mail({ question: parse(Search, query).q }, 50);
  }
}
