import { LockMode } from "@mikro-orm/core";
import { EntityManager } from "@mikro-orm/postgresql";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from "@nestjs/common";
import { OnEvent } from "@nestjs/event-emitter";
import type { Actor, DecideProposal, DraftResult, OpenDraft, PatchDraft, PlaybookCatalogue, PlaybookDetail, PlaybookProposal as PlaybookProposalDto, PlaybookSummary, PlaybookVersion } from "@stayfix/contracts";
import { catalogueEntry, catalogueOf, codePlaybook, describe, diffPlaybooks, flowStats, getPlaybook, isLearned, mergePatch, parsePlaybook, playbookChapters, playbooks, setLearnedPlaybooks, suggestionIsAbout, TEAM_LABEL, type Playbook } from "@stayfix/playbook";
import type { AssistantAsker, DraftChangeResult, PlaybookStats } from "@stayfix/agents";
import { AgentsService } from "../agents/agents.service.js";
import { loadTeams } from "../domain/people.js";
import { CaseSchema } from "../entities/index.js";
import { DEMO_RESET, EventBus, makeEvent, type Uow } from "../domain/event-bus.js";
import { newId } from "../domain/ids.js";
import { env } from "../env.js";
import { redraft } from "./drafts.js";
import { PlaybookProposalSchema, PlaybookRevisionSchema, type PlaybookProposal, type PlaybookRevision } from "./entities.js";
import { checkDraft, FIXIE, PlaybookLearner } from "./learner.js";
import { toProposalDto } from "./mappers.js";

/** A playbook as text with its keys in order: two versions read the same exactly when these are equal. */
export function canonical(v: unknown): string {
  const sort = (x: unknown): unknown =>
    Array.isArray(x) ? x.map(sort) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x as Record<string, unknown>).filter(([, y]) => y !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([k, y]) => [k, sort(y)])) : x;
  return JSON.stringify(sort(v ?? null));
}

const withReplaced = (p: PlaybookProposalDto, replaced: Set<string>): PlaybookProposalDto => (replaced.has(p.id) ? { ...p, replaced: true } : p);

/** The version shipped with the product, in a playbook's history. */
export const CODE_VERSION = "code";

/** How long after start the api looks for patterns once, when nothing waits for a decision. */
const FIRST_LOOK_MS = 3_000;

const ofManagers = (managers: readonly string[] | undefined) => (managers ? { unit: { manager: { $in: [...managers] } } } : {});

/**
 * Playbooks in force and the decisions on Fixie's proposals. Published versions live in
 * `playbook_revision`; this service keeps the registry in @stayfix/playbook in step with them: at
 * start, after each publish and after a demo reset. Lookups stay synchronous for every caller.
 */
/** A suggestion is not made while a draft of its playbook is open; the console says the same. */
export const DRAFT_OPEN = "Finish or discard the open draft first.";

@Injectable()
export class PlaybooksService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(PlaybooksService.name);
  /** The published playbooks in the registry, by id. */
  private learned = new Map<string, Playbook>();
  private firstLook?: NodeJS.Timeout;
  /** The reload and learning run after a demo reset, while it goes. */
  private resetting: Promise<void> | null = null;

  constructor(
    private readonly em: EntityManager,
    private readonly bus: EventBus,
    @Optional() private readonly learner?: PlaybookLearner,
    @Optional() private readonly agents?: AgentsService,
  ) {}

  async onApplicationBootstrap() {
    // Fixie's playbook tools call these; the agents cannot import this module.
    this.agents?.bindPlaybookTools({ playbookStats: (id, asker) => this.statsForFixie(id, asker), draftPlaybookChange: (id, change, asker) => this.draftWithFixie(id, change, asker) });
    await this.reload();
    if (env.test || !this.learner) return;
    // A few seconds after start, look once (rules only) unless something already waits for a person.
    this.firstLook = setTimeout(() => void this.lookIfQuiet().catch((err) => this.log.warn(`first look failed: ${(err as Error).message}`)), FIRST_LOOK_MS);
  }

  onModuleDestroy() {
    clearTimeout(this.firstLook);
  }

  private async lookIfQuiet() {
    if (await this.em.fork().count(PlaybookProposalSchema, { status: "pending" })) return;
    await this.learner!.learn(new Date(), { model: false });
  }

  /**
   * The tables were wiped and seeded again: back to the playbooks in code (and whatever is
   * published), then look for patterns in the seeded cases (rules only), so the Playbooks page
   * shows the proposals right away. Readers wait for this run (`settled`).
   */
  @OnEvent(DEMO_RESET)
  onReset(): Promise<void> {
    // Set before the emitter returns, so a request right after the reset waits for it.
    this.resetting = (async () => {
      await this.reload();
      await this.learner?.learn(new Date(), { model: false });
    })();
    return this.resetting;
  }

  /** Wait for a reset or a learning run that is going (after a reset the page must find its proposals). */
  private async settled() {
    await this.resetting?.catch(() => undefined);
    await this.learner?.idle();
  }

  /** Load the newest valid revision of each playbook into the registry; an invalid one falls back to the one before (logged). */
  async reload(): Promise<void> {
    const rows = await this.em.fork().find(PlaybookRevisionSchema, {}, { orderBy: { publishedAt: "desc", id: "desc" } });
    const next = new Map<string, Playbook>();
    const numbers = new Map<string, number>();
    for (const [i, r] of rows.entries()) {
      if (next.has(r.playbookId)) continue;
      const parsed = parsePlaybook(r.playbook, { base: [codePlaybook(r.playbookId)] });
      if (parsed.ok) {
        next.set(r.playbookId, parsed.playbook);
        // Rows are newest first: this one's number is how many of the playbook's revisions are this old or older.
        numbers.set(r.playbookId, rows.slice(i).filter((x) => x.playbookId === r.playbookId).length);
      } else this.log.warn(`revision ${r.id} of ${r.playbookId} not loaded: ${parsed.problems.join("; ")}`);
    }
    this.apply(next, numbers);
  }

  /** The revision number in force per playbook: a case records the one it followed. */
  private numbers = new Map<string, number>();

  private apply(next: Map<string, Playbook>, numbers: ReadonlyMap<string, number> = this.numbers) {
    this.learned = next;
    this.numbers = new Map(numbers);
    setLearnedPlaybooks([...next.values()], this.numbers);
  }

  async summaries(): Promise<PlaybookSummary[]> {
    await this.settled();
    const em = this.em.fork();
    const counts = new Map<string, number>();
    // Only guests' cases: a team's own problem is no case "handled with" a playbook.
    const rows: { playbook_id: string; n: string }[] = await em.getConnection().execute(`select playbook_id, count(*) as n from guest_case where origin = 'guest' group by playbook_id`);
    for (const r of rows) counts.set(r.playbook_id, Number(r.n));
    const proposals = await em.find(PlaybookProposalSchema, { status: { $in: ["pending", "published"] } });
    const revisions = await em.find(PlaybookRevisionSchema, {}, { orderBy: { publishedAt: "desc" } });
    return playbooks.map((p) => ({
      id: p.id,
      title: p.title,
      defaultSeverity: p.defaultSeverity,
      line: whoWorks(p),
      ...whoHandles(p),
      // A playbook from code stays "code" when a change to it is published; `changedAt` says when.
      source: codePlaybook(p.id) ? "code" : "learned",
      pendingProposals: proposals.filter((x) => x.playbookId === p.id && x.status === "pending").length,
      // Cases of its type, plus the "anything else" cases a new playbook was learned from.
      cases: (counts.get(p.id) ?? 0) + proposals.filter((x) => x.playbookId === p.id && x.status === "published" && x.kind === "new").reduce((n, x) => n + x.caseIds.length, 0),
      changedAt: revisions.find((r) => r.playbookId === p.id)?.publishedAt.toISOString() ?? null,
    }));
  }

  /** `firstNames`: the reader is a partner manager's person; the history names Arbio's colleagues by first name. */
  async detail(id: string, opts: { firstNames?: boolean } = {}): Promise<PlaybookDetail> {
    const playbook = getPlaybook(id);
    const shown = playbook ? null : catalogueEntry(id);
    // A catalogue-only workflow: its data, no counts, no history; its suggestions by its title.
    if (shown?.catalogueOnly) {
      const suggestions = (await this.suggestionsOf(id)).filter((p) => p.status === "pending");
      return {
        summary: { id, title: shown.title, defaultSeverity: shown.defaultSeverity, line: whoWorks(shown), ...whoHandles(shown), source: "code", pendingProposals: suggestions.length, cases: 0, changedAt: null },
        playbook: shown,
        chapters: playbookChapters(shown),
        revision: null,
        proposals: suggestions,
        history: [],
        draft: null,
      };
    }
    if (!playbook) throw new NotFoundException(`No playbook ${id}`);
    const em = this.em.fork();
    const summary = (await this.summaries()).find((s) => s.id === id)!;
    // The revision in force: the newest that loads (`reload`), not one today's checks refuse.
    const revision = isLearned(id) ? ((await em.find(PlaybookRevisionSchema, { playbookId: id }, { orderBy: { publishedAt: "desc", id: "desc" } })).find((r) => parsePlaybook(r.playbook, { base: [codePlaybook(r.playbookId)] }).ok) ?? null) : null;
    const pending = await em.find(PlaybookProposalSchema, { playbookId: id, status: "pending" }, { orderBy: { createdAt: "desc" } });
    return {
      summary,
      playbook,
      chapters: playbookChapters(playbook),
      revision: revision ? { id: revision.id, publishedAt: revision.publishedAt.toISOString(), publishedBy: revision.publishedBy, proposalId: revision.proposalId ?? null } : null,
      proposals: pending.filter((p) => p.kind !== "edit").map(toProposalDto),
      // A partner's person (`firstNames`) never sees a lead's open draft.
      draft: ((d) => (d && !opts.firstNames ? toProposalDto(d) : null))(pending.find((p) => p.kind === "edit")),
      history: await this.history(id, em, opts.firstNames),
      flowStats: await this.flowStatsOf(id, em),
    };
  }

  /**
   * Every version, newest first: each published revision with who, when and what changed
   * in one sentence (the proposal's own summary), then the version in code it started from. The one
   * in force is the newest revision that loads (`reload`), else the code.
   */
  private async history(id: string, em: EntityManager, firstNames = false): Promise<PlaybookVersion[]> {
    const rows = await em.find(PlaybookRevisionSchema, { playbookId: id }, { orderBy: { publishedAt: "desc", id: "desc" } });
    const proposals = await em.find(PlaybookProposalSchema, { id: { $in: rows.flatMap((r) => (r.proposalId ? [r.proposalId] : [])) } });
    // Published changes are the platform's and anyone may read them; a partner's person sees who by first name.
    const who = (a: Actor): Actor => (firstNames && (a.type === "staff" || a.type === "owner") ? { ...a, name: a.name.split(" ")[0]! } : a);
    // A revision that no longer loads (kept from before a check) says why, once, where people read the versions.
    const problemsOf = new Map(rows.map((r) => [r.id, parsePlaybook(r.playbook, { base: [codePlaybook(r.playbookId)] }).problems]));
    const inForce = isLearned(id) ? rows.find((r) => !problemsOf.get(r.id)?.length)?.id : undefined;
    const inUse = canonical(getPlaybook(id));
    const at = (rid: string) => rows.find((r) => r.id === rid)?.publishedAt.toISOString() ?? null;
    const versions: PlaybookVersion[] = rows.map((r) => ({
      id: r.id,
      publishedAt: r.publishedAt.toISOString(),
      publishedBy: who(r.publishedBy),
      summary: proposals.find((x) => x.id === r.proposalId)?.summary ?? null,
      restoredFrom: r.restoredFrom ? { id: r.restoredFrom, publishedAt: r.restoredFrom === CODE_VERSION ? null : at(r.restoredFrom) } : null,
      current: r.id === inForce,
      sameAsInUse: canonical(r.playbook) === inUse,
      ...(problemsOf.get(r.id)?.length ? { notUsed: problemsOf.get(r.id)![0]! } : {}),
    }));
    const code = codePlaybook(id);
    if (code) versions.push({ id: CODE_VERSION, publishedAt: null, publishedBy: null, summary: null, restoredFrom: null, current: !inForce, sameAsInUse: canonical(code) === inUse });
    return versions;
  }

  /**
   * "Go back to this version": the earlier state (a revision, or the version in code) is
   * published again as a new version, by the person who asked. Only a person publishes; nothing is
   * deleted. It passes the same checks as any publish: parsed strictly (the ticket template ids of
   * the code and of the version in force kept) and checked for anything about the guests of the
   * cases it was learned from.
   */
  async restore(playbookId: string, versionId: string, actor: Actor): Promise<PlaybookDetail> {
    if (actor.type !== "staff") throw new ForbiddenException("Only a person can publish a playbook");
    let published: Playbook | null = null;
    let committed = false;
    try {
      await this.bus.run(async (uow) => {
        published = null;
        const { em, emit } = uow;
        await em.getConnection().execute("select pg_advisory_xact_lock(hashtext(?))", [`playbook:${playbookId}`], "all", em.getTransactionContext());
        const latest = await em.findOne(PlaybookRevisionSchema, { playbookId }, { orderBy: { publishedAt: "desc", id: "desc" } });
        const current = latest?.playbook ?? codePlaybook(playbookId);
        if (!current) throw new NotFoundException(`No playbook ${playbookId}`);
        const target = versionId === CODE_VERSION ? null : await em.findOne(PlaybookRevisionSchema, { id: versionId, playbookId });
        const state = versionId === CODE_VERSION ? codePlaybook(playbookId) : target?.playbook;
        if (!state) throw new NotFoundException(`No version ${versionId} of ${playbookId}`);
        // Compared with what is in force (the registry), word for word: going back to it changes nothing.
        if (canonical(state) === canonical(getPlaybook(playbookId))) throw new ConflictException("This version is already the one in use");
        // The privacy check of any publish: the cases this version was learned from name no guest in it.
        // A version that was itself a going back was learned from where that one came from.
        let origin = target;
        for (let hops = 0; origin && !origin.proposalId && origin.restoredFrom && origin.restoredFrom !== CODE_VERSION && hops < 50; hops++) {
          origin = await em.findOne(PlaybookRevisionSchema, { id: origin.restoredFrom, playbookId });
        }
        const proposal = origin?.proposalId ? await em.findOne(PlaybookProposalSchema, origin.proposalId) : null;
        const names = proposal ? ((await this.learner?.guestNamesOf(proposal.caseIds)) ?? []) : [];
        const checked = checkDraft({ playbookId, playbookTitle: state.title, headline: "", finding: "", summary: "", draft: state }, current, names);
        if (!checked.ok) throw new UnprocessableEntityException({ message: "This version can't be published again", problems: checked.problems });
        const now = new Date(Math.max(Date.now(), (latest?.publishedAt.getTime() ?? 0) + 1));
        em.create(PlaybookRevisionSchema, { id: newId("pbr"), playbookId, playbook: checked.draft, publishedAt: now, publishedBy: actor, proposalId: null, restoredFrom: versionId });
        await em.flush();
        emit(makeEvent("playbook.published", actor, { playbookId, proposalId: null }));
        published = checked.draft;
      });
      committed = true;
    } finally {
      const p = published as Playbook | null;
      if (p && committed) {
        this.apply(new Map([...this.learned, [p.id, p]]), new Map([...this.numbers, [p.id, (this.numbers.get(p.id) ?? 0) + 1]]));
        this.log.log(`playbook ${p.id} went back to ${versionId}`);
      } else if (p) {
        await this.reload().catch((err) => this.log.warn(`registry reload failed: ${(err as Error).message}`));
      }
    }
    return this.detail(playbookId);
  }

  /**
   * "Bring it back": a proposal a person threw away waits for a decision again. Publishing
   * it later passes every check of a publish (a playbook changed meanwhile has it written again).
   */
  async bringBack(id: string, actor: Actor): Promise<PlaybookProposalDto> {
    if (actor.type !== "staff") throw new ForbiddenException("Only a person can bring a proposal back");
    return this.bus.run(async ({ em, emit }) => {
      const row = await em.findOne(PlaybookProposalSchema, id, { lockMode: LockMode.PESSIMISTIC_WRITE });
      if (!row) throw new NotFoundException(`No proposal ${id}`);
      if (row.status !== "dismissed") throw new ConflictException(`This proposal is ${row.status}`);
      // Fixie withdrew it because it no longer applies: nothing to bring back.
      if (row.decidedBy?.type !== "staff") throw new ConflictException("Fixie withdrew this proposal because it no longer applies");
      if ((await this.replacedIds([row], em)).has(row.id)) throw new ConflictException("A newer change replaced this one.");
      Object.assign(row, { status: "pending", decidedBy: null, decidedAt: null });
      await em.flush();
      emit(makeEvent("playbook.proposal_changed", actor, { proposalId: row.id, status: "pending" }));
      return toProposalDto(row);
    });
  }

  /** Fixie's suggestions, pending first, then newest first. A person's draft is its playbook's (`detail().draft`), never listed here. */
  async proposals(filter: { status?: PlaybookProposalDto["status"] } = {}): Promise<PlaybookProposalDto[]> {
    await this.settled();
    const em = this.em.fork();
    const rows = await em.find(PlaybookProposalSchema, { kind: { $ne: "edit" }, ...(filter.status ? { status: filter.status } : {}) }, { orderBy: { createdAt: "desc" } });
    const replaced = await this.replacedIds(rows, em);
    return rows.sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending")).map((r) => withReplaced(toProposalDto(r), replaced));
  }

  async proposal(id: string): Promise<PlaybookProposalDto> {
    const em = this.em.fork();
    const row = await em.findOne(PlaybookProposalSchema, id);
    if (!row) throw new NotFoundException(`No proposal ${id}`);
    return withReplaced(toProposalDto(row), await this.replacedIds([row], em));
  }

  /**
   * Of these, the dismissed proposals a newer change replaced: another proposal for the same
   * playbook waits for a decision, or a version of it was published after the dismissal. Those are
   * not brought back (it would make two, or undo what was decided since).
   */
  private async replacedIds(rows: PlaybookProposal[], em: EntityManager): Promise<Set<string>> {
    const dismissed = rows.filter((r) => r.status === "dismissed");
    if (!dismissed.length) return new Set();
    const ids = [...new Set(dismissed.map((r) => r.playbookId))];
    const pending = await em.find(PlaybookProposalSchema, { playbookId: { $in: ids }, status: "pending" }, { fields: ["id", "playbookId"] });
    const revisions = await em.find(PlaybookRevisionSchema, { playbookId: { $in: ids } }, { fields: ["id", "playbookId", "publishedAt"] });
    return new Set(
      dismissed
        .filter((r) => pending.some((p) => p.playbookId === r.playbookId && p.id !== r.id) || revisions.some((v) => v.playbookId === r.playbookId && (!r.decidedAt || v.publishedAt > r.decidedAt)))
        .map((r) => r.id),
    );
  }

  /**
   * A person publishes or dismisses a proposal. Publishing is serialized per playbook (an advisory
   * lock in the transaction). When the playbook changed since the draft was written, the proposal is
   * written again on the current version and the answer is 409 with it. Otherwise the draft is
   * parsed (strict, the base's ticket template ids kept) and checked for anything about the guests,
   * and the parsed value is stored as a revision and put in the registry, even when publishing the
   * events afterwards fails.
   */
  async decide(id: string, input: DecideProposal, actor: Actor): Promise<PlaybookProposalDto> {
    if (actor.type !== "staff") throw new ForbiddenException("Only a person can decide on a proposal");
    // A person's own draft is published by a lead of Arbio; Fixie's suggestions as before.
    if (input.decision === "publish" && (await this.em.fork().findOne(PlaybookProposalSchema, id, { fields: ["id", "kind"] }))?.kind === "edit") await this.mustLeadArbio(actor);
    let published: Playbook | null = null;
    let rewritten: PlaybookProposalDto | null = null;
    let committed = false;
    try {
      const result = await this.bus.run(async (uow) => {
        // EventBus.run may run this again after a deadlock: nothing from a rolled-back try survives.
        published = null;
        rewritten = null;
        const { em, emit } = uow;
        const row = await em.findOne(PlaybookProposalSchema, id, { lockMode: LockMode.PESSIMISTIC_WRITE });
        if (!row) throw new NotFoundException(`No proposal ${id}`);
        if (row.status !== "pending") throw new ConflictException(`This proposal is already ${row.status}`);

        if (input.decision === "dismiss") {
          Object.assign(row, { status: "dismissed", decidedBy: actor, decidedAt: new Date() });
          await em.flush();
          emit(makeEvent("playbook.proposal_changed", actor, { proposalId: row.id, status: "dismissed" }));
          return toProposalDto(row);
        }

        // One publish per playbook at a time: the second one sees the first one's revision.
        await em.getConnection().execute("select pg_advisory_xact_lock(hashtext(?))", [`playbook:${row.playbookId}`], "all", em.getTransactionContext());
        const latest = await em.findOne(PlaybookRevisionSchema, { playbookId: row.playbookId }, { orderBy: { publishedAt: "desc", id: "desc" } });
        const current = latest?.playbook ?? codePlaybook(row.playbookId);
        if ((latest?.id ?? null) !== (row.baseRevisionId ?? null)) {
          // A person's draft is not written again for them: they open it again on the version in force.
          if (row.kind === "edit") throw new ConflictException("The playbook changed since this draft was opened. Open the draft again on the version in force.");
          rewritten = await this.rewrite(row, latest, current, uow);
          return rewritten;
        }

        const draftInput = input.draft ?? row.draft;
        if (!draftInput || typeof draftInput !== "object" || (draftInput as { id?: unknown }).id !== row.playbookId) {
          throw new BadRequestException(`The draft must be the playbook "${row.playbookId}"`);
        }
        if (row.kind === "new" && codePlaybook(row.playbookId)) throw new ConflictException(`A playbook "${row.playbookId}" already exists`);
        const names = await this.learner?.guestNamesOf(row.caseIds) ?? [];
        const checked = checkDraft({ playbookId: row.playbookId, playbookTitle: row.playbookTitle, headline: row.headline, finding: row.finding, summary: row.summary, draft: draftInput as Playbook }, current, names);
        if (!checked.ok) throw new UnprocessableEntityException({ message: "This playbook can't be published", problems: checked.problems });
        const draft = checked.draft;

        // Strictly after the revision before, so the newest one is never a tie.
        const now = new Date(Math.max(Date.now(), (latest?.publishedAt.getTime() ?? 0) + 1));
        em.create(PlaybookRevisionSchema, { id: newId("pbr"), playbookId: row.playbookId, playbook: draft, publishedAt: now, publishedBy: actor, proposalId: row.id });
        Object.assign(row, {
          status: "published",
          decidedBy: actor,
          decidedAt: now,
          draft,
          playbookTitle: draft.title,
          changes: diffPlaybooks(row.kind === "new" ? undefined : current, draft),
        });
        await em.flush();
        emit(makeEvent("playbook.published", actor, { playbookId: row.playbookId, proposalId: row.id }));
        emit(makeEvent("playbook.proposal_changed", actor, { proposalId: row.id, status: "published" }));
        published = draft;
        return toProposalDto(row);
      });
      committed = true;
      if (rewritten) throw new ConflictException({ message: "The playbook changed since Fixie wrote this proposal. Fixie wrote it again on the current version.", proposal: rewritten });
      return result;
    } finally {
      const p = published as Playbook | null;
      if (p && committed) {
        this.apply(new Map([...this.learned, [p.id, p]]), new Map([...this.numbers, [p.id, (this.numbers.get(p.id) ?? 0) + 1]]));
        this.log.log(`playbook ${p.id} published from ${id}`);
      } else if (p) {
        // Committed or not, publishing the events failed: read what the database holds.
        await this.reload().catch((err) => this.log.warn(`registry reload failed: ${(err as Error).message}`));
      }
    }
  }

  /** GET /playbooks: the catalogue by group, each row with its guests' cases and pending suggestions. */
  async catalogue(): Promise<PlaybookCatalogue> {
    await this.settled();
    const em = this.em.fork();
    const cases: Record<string, number> = {};
    const rows: { playbook_id: string; n: string }[] = await em.getConnection().execute(`select playbook_id, count(*) as n from guest_case where origin = 'guest' and playbook_id is not null group by playbook_id`);
    for (const r of rows) cases[r.playbook_id] = Number(r.n);
    const proposals = await em.find(PlaybookProposalSchema, { status: "pending", kind: { $ne: "edit" } }, { fields: ["id", "kind", "status", "playbookId", "playbookTitle"] });
    return { rows: catalogueOf(cases, proposals) };
  }

  /** How its cases of the last 30 days went, from their traces: the flow's counts (only `managers`' apartments when set). */
  private async flowStatsOf(id: string, em: EntityManager, managers?: readonly string[]) {
    const since = new Date(Date.now() - 30 * 86_400_000);
    const rows = await em.find(CaseSchema, { playbookId: id, origin: "guest", createdAt: { $gte: since }, playbookTrace: { $ne: null }, ...ofManagers(managers) }, { fields: ["id", "playbookTrace"] });
    return flowStats(rows.map((r) => r.playbookTrace!));
  }

  /**
   * `playbook_stats`: how the playbook's cases of the last 30 days went, from their
   * traces, with the cases' keys as sources. Read-only; the numbers are the record's, never a model's.
   * A partner's person (`asker.managers`) hears only about their managers' cases.
   */
  async statsForFixie(id: string, asker?: AssistantAsker): Promise<PlaybookStats> {
    const playbook = getPlaybook(id);
    if (!playbook) throw new NotFoundException(`No playbook ${id}`);
    const em = this.em.fork();
    const since = new Date(Date.now() - 30 * 86_400_000);
    const rows = await em.find(CaseSchema, { playbookId: id, origin: "guest", createdAt: { $gte: since }, ...ofManagers(asker?.managers) }, { fields: ["id", "key", "summary", "status", "createdAt"], orderBy: { createdAt: "desc" } });
    return {
      playbook: id,
      title: playbook.title,
      casesLast30Days: rows.length,
      flow: await this.flowStatsOf(id, em, asker?.managers),
      sources: rows.slice(0, 20).map((r) => ({ key: r.key, title: r.summary, status: r.status, at: r.createdAt.toISOString() })),
    };
  }

  /**
   * `draft_playbook_change`: Fixie writes a change into the asker's open draft (opened if none
   * is), through the drafts' own checks, marked "written with Fixie". Only a lead of Arbio; never published.
   * A refusal comes back as problems for Fixie to fix or say, not as an error.
   */
  async draftWithFixie(id: string, change: { patch: Record<string, unknown>; why: string }, asker: AssistantAsker): Promise<DraftChangeResult> {
    if (!asker.staffId || asker.managers?.length) return { ok: false, problems: ["Only a lead of Arbio changes a playbook: I can read its numbers, not write a draft."] };
    const actor: Actor = { type: "staff", staffId: asker.staffId, name: asker.name ?? asker.staffId };
    // Fixie writes only into a draft the asker opened: another lead's open draft stays theirs.
    const theirs = await this.em.fork().findOne(PlaybookProposalSchema, { playbookId: id, kind: "edit", status: "pending" }, { fields: ["id", "createdBy"] });
    if (theirs && !(theirs.createdBy.type === "staff" && theirs.createdBy.staffId === asker.staffId)) {
      const who = "name" in theirs.createdBy && theirs.createdBy.name ? theirs.createdBy.name.split(" ")[0] : "Someone";
      return { ok: false, problems: [`${who} is editing this playbook right now. Ask them, or wait until they publish or discard it.`] };
    }
    try {
      const open = await this.openDraft(id, {}, actor);
      const { draft } = await this.patchDraft(open.id, { patch: change.patch, why: change.why.slice(0, 300) }, actor, "fixie");
      return { ok: true, draftId: draft.id, summary: draft.summary, changes: draft.changes };
    } catch (err) {
      if (err instanceof ForbiddenException) return { ok: false, problems: ["Only a lead of Arbio changes a playbook: I can read its numbers, not write a draft."] };
      if (err instanceof UnprocessableEntityException) {
        const body = err.getResponse() as { problems?: string[]; message?: string };
        return { ok: false, problems: body.problems?.length ? body.problems : [body.message ?? "This change can't be kept"] };
      }
      if (err instanceof NotFoundException || err instanceof ConflictException) return { ok: false, problems: [err.message] };
      throw err;
    }
  }

  /** GET /playbooks/:id/suggestions: its suggestions, pending first; a catalogue-only workflow's by its title. */
  async suggestionsOf(id: string): Promise<PlaybookProposalDto[]> {
    if (!getPlaybook(id) && !catalogueEntry(id)) throw new NotFoundException(`No playbook ${id}`);
    return (await this.proposals()).filter((p) => p.kind !== "edit" && (p.playbookId === id || suggestionIsAbout(p, [id])));
  }

  /** Only a lead of Arbio's teams publishes a person's draft or writes one; a partner's people read. */
  private async mustLeadArbio(actor: Actor): Promise<void> {
    const teams = await loadTeams(this.em.fork());
    if (actor.type !== "staff" || !teams.some((t) => t.leadId === actor.staffId && t.manager.kind === "first_party")) throw new ForbiddenException("Only a lead of Arbio changes a playbook");
  }

  /**
   * POST /playbooks/:id/drafts: the playbook's one open draft. One already open is returned
   * as it is; else it starts from the version in force, or from a pending suggestion's draft.
   */
  async openDraft(playbookId: string, input: OpenDraft, actor: Actor): Promise<PlaybookProposalDto> {
    await this.mustLeadArbio(actor);
    const current = getPlaybook(playbookId);
    if (!current) throw new NotFoundException(catalogueEntry(playbookId) ? `"${playbookId}" is a catalogue-only workflow; the engine does not run it yet` : `No playbook ${playbookId}`);
    return this.bus.run(async ({ em, emit }) => {
      await em.getConnection().execute("select pg_advisory_xact_lock(hashtext(?))", [`draft:${playbookId}`], "all", em.getTransactionContext());
      const open = await em.findOne(PlaybookProposalSchema, { playbookId, kind: "edit", status: "pending" });
      if (open) return toProposalDto(open);
      const from = input.fromSuggestion ? await em.findOne(PlaybookProposalSchema, { id: input.fromSuggestion, playbookId, status: "pending" }) : null;
      if (input.fromSuggestion && !from) throw new NotFoundException(`No pending suggestion ${input.fromSuggestion} for ${playbookId}`);
      const latest = await em.findOne(PlaybookRevisionSchema, { playbookId }, { orderBy: { publishedAt: "desc", id: "desc" } });
      const draft = (from?.draft ?? current) as Playbook;
      const row = em.create(PlaybookProposalSchema, {
        id: newId("pbp"),
        key: `edit:${playbookId}`,
        kind: "edit",
        playbookId,
        playbookTitle: current.title,
        headline: "",
        finding: "",
        summary: from?.summary ?? "",
        caseIds: from?.caseIds ?? [],
        draft,
        changes: diffPlaybooks(current, draft),
        basis: from?.basis ?? ({ kind: "edit" } as never),
        baseRevisionId: latest?.id ?? null,
        status: "pending",
        createdBy: actor,
        decidedBy: null,
        decidedAt: null,
        writtenWith: null,
      });
      await em.flush();
      emit(makeEvent("playbook.proposal_changed", actor, { proposalId: row.id, status: "pending" }));
      return toProposalDto(row);
    });
  }

  /**
   * PATCH /playbooks/drafts/:id: a JSON merge patch on the draft, checked as a publish checks
   * it (parsed strictly, guests' names, catalogue-only, hand-overs). Only a valid draft is stored; a
   * patch with problems answers 422 with them and the draft as it was.
   */
  async patchDraft(id: string, input: PatchDraft, actor: Actor, writtenWith: "fixie" | null = null): Promise<DraftResult> {
    await this.mustLeadArbio(actor);
    return this.bus.run(async ({ em, emit }) => {
      const row = await em.findOne(PlaybookProposalSchema, id, { lockMode: LockMode.PESSIMISTIC_WRITE });
      if (!row || row.kind !== "edit") throw new NotFoundException(`No draft ${id}`);
      if (row.status !== "pending") throw new ConflictException(`This draft is already ${row.status}`);
      const current = getPlaybook(row.playbookId);
      const next = mergePatch(row.draft, input.patch) as Playbook;
      const problems: string[] = [];
      if ((next as { id?: unknown }).id !== row.playbookId) problems.push(`id: the draft is the playbook "${row.playbookId}"`);
      const names = (await this.learner?.guestNamesOf(row.caseIds)) ?? [];
      const checked = problems.length ? null : checkDraft({ playbookId: row.playbookId, playbookTitle: row.playbookTitle, headline: "", finding: "", summary: input.why ?? row.summary, draft: next }, current, names);
      if (!checked?.ok) throw new UnprocessableEntityException({ message: "This change can't be kept", problems: [...problems, ...(checked && !checked.ok ? checked.problems : [])], draft: toProposalDto(row) });
      Object.assign(row, { draft: checked.draft, changes: diffPlaybooks(current, checked.draft), summary: input.why ?? row.summary, ...(writtenWith ? { writtenWith } : {}) });
      await em.flush();
      emit(makeEvent("playbook.proposal_changed", actor, { proposalId: row.id, status: "pending" }));
      return { draft: toProposalDto(row), problems: [] };
    });
  }

  /** POST /playbooks/drafts/:id/publish: today's publish path, by a lead of Arbio. */
  /**
   * POST /playbooks/proposals/:id/decide: Fixie's suggestions only. A person's draft is not
   * there (404): it is published, discarded and opened only through `/playbooks/drafts`, by Arbio's leads.
   */
  async decideSuggestion(id: string, input: { decision: "publish" | "dismiss" | "bring_back"; draft?: unknown }, actor: Actor): Promise<PlaybookProposalDto> {
    const row = await this.em.fork().findOne(PlaybookProposalSchema, id, { fields: ["id", "kind", "playbookId"] });
    if (!row || row.kind === "edit") throw new NotFoundException(`No proposal ${id}`);
    if (input.decision === "bring_back") return this.bringBack(id, actor);
    // Published under someone's open draft, the draft would meet a 409 at its Publish: finish or discard it first.
    if (input.decision === "publish" && row.kind === "change" && (await this.em.fork().count(PlaybookProposalSchema, { playbookId: row.playbookId, kind: "edit", status: "pending" })))
      throw new ConflictException(DRAFT_OPEN);
    return this.decide(id, { decision: input.decision, ...(input.draft !== undefined ? { draft: input.draft as Playbook } : {}) }, actor);
  }

  async publishDraft(id: string, actor: Actor): Promise<PlaybookProposalDto> {
    const row = await this.em.fork().findOne(PlaybookProposalSchema, id, { fields: ["id", "kind"] });
    if (!row || row.kind !== "edit") throw new NotFoundException(`No draft ${id}`);
    return this.decide(id, { decision: "publish" }, actor);
  }

  /** DELETE /playbooks/drafts/:id: Discard. Nothing is published; the draft is kept as dismissed. */
  async discardDraft(id: string, actor: Actor): Promise<PlaybookProposalDto> {
    await this.mustLeadArbio(actor);
    return this.bus.run(async ({ em, emit }) => {
      const row = await em.findOne(PlaybookProposalSchema, id, { lockMode: LockMode.PESSIMISTIC_WRITE });
      if (!row || row.kind !== "edit") throw new NotFoundException(`No draft ${id}`);
      if (row.status !== "pending") throw new ConflictException(`This draft is already ${row.status}`);
      Object.assign(row, { status: "dismissed", decidedBy: actor, decidedAt: new Date() });
      await em.flush();
      emit(makeEvent("playbook.proposal_changed", actor, { proposalId: row.id, status: "dismissed" }));
      return toProposalDto(row);
    });
  }

  /** The proposal written again from what it was found from, on the playbook as it is now. */
  private async rewrite(row: PlaybookProposal, latest: PlaybookRevision | null, current: Playbook | undefined, { em, emit }: Uow): Promise<PlaybookProposalDto> {
    const d = redraft(row.basis, current);
    const names = await this.learner?.guestNamesOf(row.caseIds) ?? [];
    const checked = d ? checkDraft(d, current, names) : null;
    const changes = checked?.ok ? diffPlaybooks(row.kind === "new" ? undefined : current, checked.draft) : [];
    if (!d || !checked?.ok || !changes.length) {
      // Nothing sensible to propose on the new version: Fixie withdraws it.
      Object.assign(row, { status: "dismissed", decidedBy: FIXIE, decidedAt: new Date() });
      await em.flush();
      emit(makeEvent("playbook.proposal_changed", FIXIE, { proposalId: row.id, status: "dismissed" }));
      return toProposalDto(row);
    }
    Object.assign(row, {
      headline: d.headline,
      finding: d.finding,
      summary: d.summary,
      playbookTitle: checked.draft.title,
      draft: checked.draft,
      changes,
      baseRevisionId: latest?.id ?? null,
    });
    await em.flush();
    emit(makeEvent("playbook.proposal_changed", FIXIE, { proposalId: row.id, status: "pending" }));
    return toProposalDto(row);
  }
}

/**
 * Who takes the work first and who follows up when, apart: the facts of `whoWorks`, for a
 * table that gives each its own column. "Fixie and the guest" when the playbook opens no job.
 */
export function whoHandles(p: Playbook): { handledBy: string; followUps: string[] } {
  const core = [...new Set(p.tickets.filter((t) => !t.when).map((t) => TEAM_LABEL[t.team]))];
  const building = p.tickets.some((t) => !t.when && t.scope === "building");
  const later = new Map<string, string>();
  for (const t of p.tickets) if (t.when && !later.has(t.team)) later.set(t.team, `${TEAM_LABEL[t.team]}, when ${describe(t.when)}`);
  return { handledBy: core.length ? `${core.join(", then ")}${building ? ", for the whole building" : ""}` : "Fixie and the guest", followUps: [...later.values()] };
}

/** "Maintenance. Local team follows up when next guest arrives within 48h." */
export function whoWorks(p: Playbook): string {
  const core = [...new Set(p.tickets.filter((t) => !t.when).map((t) => TEAM_LABEL[t.team]))];
  const building = p.tickets.some((t) => !t.when && t.scope === "building");
  const first = core.length ? `${core.join(", then ")}${building ? ", for the whole building" : ""}.` : "Fixie and the guest, no team.";
  const later = new Map<string, string>();
  for (const t of p.tickets) if (t.when && !later.has(t.team)) later.set(t.team, `${TEAM_LABEL[t.team]} follows up when ${describe(t.when)}.`);
  return [first, ...later.values()].join(" ");
}

/** RFC 7396: a merge patch on a JSON value (null removes a key; arrays and values replace). */
