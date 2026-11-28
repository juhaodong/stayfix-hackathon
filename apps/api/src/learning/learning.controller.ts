import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req } from "@nestjs/common";
import { DecideSuggestion, OpenDraft, PatchDraft, PlaybookProposal, type Actor } from "@stayfix/contracts";
import { CurrentActor } from "../http/actor.js";
import { parse } from "../http/zod.js";
import { PlaybookLearner } from "./learner.js";
import { PlaybooksService } from "./playbooks.service.js";
import type { Request } from "express";
import { Access, AccessService, staffIdOf } from "../http/access.js";

const ProposalFilter = PlaybookProposal.pick({ status: true }).partial();

/** Playbooks and Fixie's proposals. Routes with a fixed path come before `:id`. */
@Controller("playbooks")
export class LearningController {
  constructor(
    private readonly playbooks: PlaybooksService,
    private readonly learner: PlaybookLearner,
    private readonly access: AccessService,
  ) {}

  /** The catalogue by group: each row's playbooks, shape, ends, cases and pending suggestions. */
  @Get()
  @Access.none("the playbooks are the platform's: titles, shapes, case counts and suggestion ids, no case")
  list() {
    return this.playbooks.catalogue();
  }

  @Get("proposals")
  @Access.keep("proposal")
  proposals(@Query() query: unknown) {
    return this.playbooks.proposals(parse(ProposalFilter, query));
  }

  @Get("proposals/:id")
  @Access.owns("proposal")
  @Access.keep("proposal")
  proposal(@Param("id") id: string) {
    return this.playbooks.proposal(id);
  }

  /** Make this change, keep it as it is, or bring a dismissed one back, in one route. */
  @Post("proposals/:id/decide")
  @Access.platform("a change to every manager's playbook: Arbio's people decide")
  @HttpCode(200)
  decide(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: Actor) {
    const input = parse(DecideSuggestion, body);
    return this.playbooks.decideSuggestion(id, input, actor);
  }

  // A person's own draft: one open per playbook, checked as it is written, published by a lead of Arbio.
  @Patch("drafts/:id")
  @Access.platform("a draft of every manager's playbook: Arbio's leads write it")
  patchDraft(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: Actor) {
    return this.playbooks.patchDraft(id, parse(PatchDraft, body), actor);
  }

  @Post("drafts/:id/publish")
  @Access.platform("publishes every manager's playbook: Arbio's leads")
  @HttpCode(200)
  publishDraft(@Param("id") id: string, @CurrentActor() actor: Actor) {
    return this.playbooks.publishDraft(id, actor);
  }

  @Delete("drafts/:id")
  @Access.platform("a draft of every manager's playbook: Arbio's leads discard it")
  discardDraft(@Param("id") id: string, @CurrentActor() actor: Actor) {
    return this.playbooks.discardDraft(id, actor);
  }

  @Post(":id/drafts")
  @Access.platform("a draft of every manager's playbook: Arbio's leads open it")
  @HttpCode(200)
  openDraft(@Param("id") id: string, @Body() body: unknown, @CurrentActor() actor: Actor) {
    return this.playbooks.openDraft(id, parse(OpenDraft, body ?? {}), actor);
  }

  /** Its suggestions, pending first (a catalogue-only workflow's by its title). */
  @Get(":id/suggestions")
  @Access.keep("proposal")
  suggestions(@Param("id") id: string) {
    return this.playbooks.suggestionsOf(id);
  }

  /** "Go back to this version": that earlier state published again as a new version. */
  @Post(":id/versions/:versionId/restore")
  @Access.platform("a change to every manager's playbook: Arbio's people decide")
  @HttpCode(200)
  restore(@Param("id") id: string, @Param("versionId") versionId: string, @CurrentActor() actor: Actor) {
    return this.playbooks.restore(id, versionId, actor);
  }

  /** Look for patterns now (it also runs once a day). Returns the proposals this run added. */
  @Post("learn")
  @Access.platform("a learning run over every manager's cases")
  @HttpCode(200)
  async learn() {
    return { proposals: await this.learner.learn() };
  }

  @Get(":id")
  @Access.keep("proposal", "proposals")
  @Access.none("its history is the platform's: published changes may be read by anyone, a partner's person sees colleagues by first name")
  async detail(@Param("id") id: string, @Req() req: Request) {
    const partner = await this.access.partnerOf(staffIdOf(req));
    return this.playbooks.detail(id, { firstNames: !!partner });
  }
}
