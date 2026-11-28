import type { MastraModelConfig } from "@mastra/core/llm";
import { MESSAGE_ORDER } from "../domain/message-order.js";
import { EntityManager } from "@mikro-orm/postgresql";
import { Inject, Injectable, Logger, Optional, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import type { Actor, CaseStatus, PlaybookProposal as PlaybookProposalDto } from "@stayfix/contracts";
import { catalogue, catalogueOnlyProblem, codePlaybook, diffPlaybooks, getPlaybook, handoverProblems, parsePlaybook, playbooks, type Playbook } from "@stayfix/playbook";
import { AGENT_MODEL, AgentsService } from "../agents/agents.service.js";
import { HANDOVER_STEP } from "../domain/case-workflow.service.js";
import { EventBus, makeEvent } from "../domain/event-bus.js";
import { newId } from "../domain/ids.js";
import { CaseSchema, EventSchema, MessageSchema, ReservationSchema, TicketSchema } from "../entities/index.js";
import { env } from "../env.js";
import { draftChange, draftNew, type Basis, type Draft } from "./drafts.js";
import { PlaybookProposalSchema, PlaybookRevisionSchema, type PlaybookProposal } from "./entities.js";
import { findChanges, findNewPatterns, type ClosedCase } from "./finders.js";
import { toProposalDto } from "./mappers.js";
import { DOCUMENT_REQUEST, PROBLEM_CASES } from "../domain/cases.service.js";
import { allTexts, privacyProblems } from "../domain/privacy.js";
import { PlaybookWriter } from "./writer.js";

export const FIXIE: Actor = { type: "agent", agentId: "fixie" };
/** Closed cases older than this don't count. */
export const LEARNING_WINDOW_DAYS = 30;
const EVERY_MS = 24 * 3_600_000;
const CLOSED: CaseStatus[] = ["resolved", "closed"];

interface Found {
  key: string;
  basis: Basis;
  caseIds: string[];
  template: Draft;
  base: Playbook | undefined;
}

/** A draft that may be stored or published: parsed, valid against its base, and free of anything about the guests. */
export function checkDraft(d: Draft, base: Playbook | undefined, guestNames: string[]): { ok: true; draft: Playbook } | { ok: false; problems: string[] } {
  const parsed = parsePlaybook(d.draft, { base: [codePlaybook(d.playbookId), base] });
  if (!parsed.ok) return { ok: false, problems: parsed.problems };
  // A catalogue-only workflow is never run, and a hand-over must land on a playbook of the set it
  // joins without going round in a circle.
  const shown = catalogueOnlyProblem(parsed.playbook);
  if (shown) return { ok: false, problems: [shown] };
  const set = [...catalogue().filter((p) => p.id !== parsed.playbook.id), parsed.playbook];
  // The set in force has none (a test checks the code's), so any problem here is the draft's.
  const links = handoverProblems(set);
  if (links.length) return { ok: false, problems: links };
  const leaks = privacyProblems([d.headline, d.finding, d.summary, d.playbookTitle, ...allTexts(parsed.playbook)], guestNames);
  if (leaks.length) return { ok: false, problems: leaks.map((l) => `contains ${l}`) };
  return { ok: true, draft: parsed.playbook };
}

/**
 * Fixie looks at recently closed cases and proposes playbooks: rules find what repeats
 * (finders.ts), templates write the draft and every sentence about the cases (drafts.ts), a model
 * rewords the body of a new playbook when one is configured (writer.ts). Proposals wait for a
 * person; nothing here changes a playbook.
 */
@Injectable()
export class PlaybookLearner implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(PlaybookLearner.name);
  private readonly writer: PlaybookWriter | null;
  private timer?: NodeJS.Timeout;
  private running: Promise<PlaybookProposalDto[]> | null = null;

  constructor(
    private readonly em: EntityManager,
    private readonly bus: EventBus,
    @Optional() agents?: AgentsService,
    @Optional() @Inject(AGENT_MODEL) model?: MastraModelConfig,
  ) {
    const configured = model ?? (agents?.hasModel ? env.model : undefined);
    this.writer = configured ? new PlaybookWriter(configured) : null;
  }

  onModuleInit() {
    if (env.test) return; // tests call learn() themselves
    this.timer = setInterval(() => void this.learn().catch((err) => this.log.warn(`learning failed: ${(err as Error).message}`)), EVERY_MS);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** Resolves when no learning run is going (readers wait for one that is, e.g. right after a reset). */
  async idle(): Promise<void> {
    await this.running?.catch(() => undefined);
  }

  /**
   * One learning run; a second call while one runs gets the same result. Returns the new proposals.
   * `model: false` runs on the rules alone (after a reset, at start).
   */
  learn(now = new Date(), { model = true }: { model?: boolean } = {}): Promise<PlaybookProposalDto[]> {
    this.running ??= this.learnNow(now, model).finally(() => (this.running = null));
    return this.running;
  }

  private async learnNow(now: Date, useModel: boolean): Promise<PlaybookProposalDto[]> {
    const earlier = await this.em.fork().find(PlaybookProposalSchema, {});
    // Cases a published proposal was written from have taught what they can: they leave the pool.
    const used = new Set(earlier.filter((p) => p.status === "published").flatMap((p) => p.caseIds));
    const cases = (await this.closedCases(now)).filter((c) => !used.has(c.id));

    const found: Found[] = [];
    for (const p of findNewPatterns(cases, playbooks)) {
      const template = draftNew(p);
      if (getPlaybook(template.playbookId)) continue; // already a playbook
      found.push({ key: `new:${p.keyword}`, basis: { kind: "new", pattern: p }, caseIds: p.caseIds, template, base: undefined });
    }
    for (const c of findChanges(cases, playbooks)) {
      const base = getPlaybook(c.playbookId)!;
      found.push({ key: `change:${c.playbookId}:${c.fact.toLowerCase()}`, basis: { kind: "change", pattern: c }, caseIds: c.caseIds, template: draftChange(base, c), base });
    }

    const created: PlaybookProposalDto[] = [];
    for (const f of found) {
      if (alreadyProposed(f, earlier)) continue;
      try {
        const sources = cases.filter((c) => f.caseIds.includes(c.id));
        const names = sources.flatMap((c) => c.guestNames);
        let checked = checkDraft(f.template, f.base, names);
        if (checked.ok && useModel && this.writer && f.basis.kind === "new") {
          const worded = await this.reword(f, sources);
          if (worded) {
            const again = checkDraft(worded, f.base, names);
            // A model answer that is invalid falls back to the template; one that leaks a guest is not stored at all.
            if (!again.ok && again.problems.some((p) => p.startsWith("contains "))) checked = again;
            else if (again.ok) checked = again;
          }
        }
        if (!checked.ok) {
          this.log.warn(`proposal ${f.key} not stored: ${checked.problems.join("; ")}`);
          continue;
        }
        created.push(await this.store(f, { ...f.template, draft: checked.draft }));
      } catch (err) {
        this.log.warn(`proposal ${f.key} failed: ${String(err).slice(0, 200)}`);
      }
    }
    if (created.length) this.log.log(`learning: ${created.length} new proposal(s) from ${cases.length} closed case(s)`);
    return created;
  }

  private async reword(f: Found, sources: ClosedCase[]): Promise<Draft | null> {
    try {
      return await this.writer!.write(f.template, sources);
    } catch (err) {
      this.log.warn(`model wording for ${f.key} failed, using the template: ${String(err).slice(0, 200)}`);
      return null;
    }
  }

  private store(f: Found, d: Draft): Promise<PlaybookProposalDto> {
    return this.bus.run(async ({ em, emit }) => {
      const base = await em.findOne(PlaybookRevisionSchema, { playbookId: d.playbookId }, { orderBy: { publishedAt: "desc", id: "desc" } });
      const row = em.create(PlaybookProposalSchema, {
        id: newId("pps"),
        key: f.key,
        kind: f.basis.kind,
        playbookId: d.playbookId,
        playbookTitle: d.draft.title,
        headline: d.headline,
        finding: d.finding,
        summary: d.summary,
        caseIds: f.caseIds,
        draft: d.draft,
        changes: diffPlaybooks(f.base, d.draft),
        basis: f.basis,
        baseRevisionId: base?.id ?? null,
        status: "pending",
        createdBy: FIXIE,
        decidedBy: null,
        decidedAt: null,
      });
      await em.flush();
      emit(makeEvent("playbook.proposal_changed", FIXIE, { proposalId: row.id, status: "pending" }));
      return toProposalDto(row);
    });
  }

  /** The guests' names of these cases, for the privacy check at publishing. */
  async guestNamesOf(caseIds: string[]): Promise<string[]> {
    if (!caseIds.length) return [];
    const rows = await this.em.fork().find(CaseSchema, { id: { $in: caseIds } }, { populate: ["reservation"] });
    return rows.flatMap((c) => (c.reservation?.guest?.fullName ? [c.reservation.guest.fullName] : []));
  }

  /**
   * Guests' cases closed in the window, with what was said and done, as the finders read them. Only
   * guests' cases teach a playbook: a problem a team found (`origin: "team"`) is filed under "other"
   * with a ticket title as its summary.
   */
  async closedCases(now = new Date()): Promise<ClosedCase[]> {
    const em = this.em.fork();
    const since = new Date(now.getTime() - LEARNING_WINDOW_DAYS * 86_400_000);
    const rows = await em.find(CaseSchema, { status: { $in: CLOSED }, updatedAt: { $gte: since, $lte: now }, origin: "guest", kind: "problem" }, { orderBy: { createdAt: "asc" } });
    if (!rows.length) return [];
    const ids = rows.map((c) => c.id);
    const convIds = [...new Set(rows.map((c) => c.conversation.id))];
    const reservationIds = [...new Set(rows.flatMap((c) => (c.reservation ? [c.reservation.id] : [])))];
    const [messages, tickets, changes, inConversations, reservations] = await Promise.all([
      em.find(MessageSchema, { conversation: { $in: convIds } }, { orderBy: MESSAGE_ORDER }),
      em.find(TicketSchema, { case: { $in: ids } }),
      em.find(EventSchema, { caseId: { $in: ids }, type: "case.status_changed" }, { orderBy: { at: "asc" } }),
      // A document request never bounds a problem's record.
      em.find(CaseSchema, { conversation: { $in: convIds }, ...PROBLEM_CASES }, { orderBy: { createdAt: "asc" }, fields: ["id", "conversation", "createdAt", "updatedAt"] }),
      em.find(ReservationSchema, { id: { $in: reservationIds } }),
    ]);

    return rows.map((c) => {
      const moves = changes.filter((e) => e.caseId === c.id).map((e) => e.payload as Extract<typeof e.payload, { type: "case.status_changed" }>);
      const at = (to: CaseStatus) => changes.find((e) => e.caseId === c.id && (e.payload as { to: CaseStatus }).to === to)?.at ?? null;
      const closedAt = changes.find((e) => e.caseId === c.id && CLOSED.includes((e.payload as { to: CaseStatus }).to))?.at ?? c.updatedAt;
      const escalatedAt = at("escalated");
      // A conversation can hold several cases: this one's messages are those after the previous case closed.
      const prev = inConversations.filter((o) => o.conversation.id === c.conversation.id && o.createdAt < c.createdAt).at(-1);
      const own = messages.filter((m) => m.conversation.id === c.conversation.id && m.createdAt <= closedAt && (!prev || m.createdAt > prev.updatedAt));
      // What the guest said before people took over; without an escalation, the report (before the steps).
      const cut = escalatedAt ?? at("self_serve") ?? closedAt;
      const own_tickets = tickets.filter((t) => t.case?.id === c.id);
      // Only the guest asking for a person; money, an answer or urgency is no failed step.
      const askedForPerson = own_tickets.some((t) => t.playbookStep === HANDOVER_STEP && (t.handoverKind ?? "asked_for_person") === "asked_for_person" && (!escalatedAt || t.createdAt <= escalatedAt));
      const guest = reservations.find((r) => r.id === c.reservation?.id)?.guest;
      return {
        id: c.id,
        playbookId: c.playbookId ?? null,
        summary: c.summary,
        openedAt: c.createdAt,
        closedAt,
        guestText: own.filter((m) => m.role === "guest" && m.createdAt <= cut).map((m) => m.text).join("\n"),
        staffText: own.filter((m) => m.role === "staff" && m.audience === "everyone").map((m) => m.text).join("\n"),
        guestNames: guest?.fullName ? [guest.fullName] : [],
        teams: own_tickets.filter((t) => t.status !== "cancelled" && t.playbookStep !== HANDOVER_STEP).map((t) => t.team),
        selfServeFailed: moves.some((m) => m.from === "self_serve" && m.to === "escalated") && !askedForPerson,
        escalatedAt,
      };
    });
  }
}

/**
 * Proposed before: a pending proposal with the same finding or mostly the same cases; or a dismissed
 * one, unless the cases behind the pattern have at least doubled since.
 */
function alreadyProposed(f: Found, earlier: PlaybookProposal[]): boolean {
  const overlap = (ids: string[]) => f.caseIds.filter((id) => ids.includes(id)).length * 2 > f.caseIds.length;
  return earlier.some((p) => {
    if (p.status === "published") return false; // its cases already left the pool
    const same = p.key === f.key || overlap(p.caseIds);
    if (!same) return false;
    return p.status === "pending" || f.caseIds.length < 2 * p.caseIds.length;
  });
}
