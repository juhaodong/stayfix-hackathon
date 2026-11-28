import { StayTimesService } from "../domain/stay-times.service.js";
import { Inject, Injectable, NotFoundException, Optional } from "@nestjs/common";
import type { MastraModelConfig } from "@mastra/core/llm";
import { createStayfixMastra, NOT_OPENED_AFTER_MOVE, NOT_OPENED_ON_THANKS, onlyThanks, refusedAfterMove, shortTitle, truthful, type AgentDeps, type OpsDeps, type StayfixMastra } from "@stayfix/agents";
import type { Actor, FileHit } from "@stayfix/contracts";
import { FALLBACK_PLAYBOOK_ID, getPlaybook, isDanger } from "@stayfix/playbook";
import { DocumentsService } from "../documents/documents.service.js";
import { CaseWorkflowService } from "../domain/case-workflow.service.js";
import { CasesService } from "../domain/cases.service.js";
import { TicketsService } from "../domain/tickets.service.js";
import { ApartmentFilesService } from "../domain/apartment-files.service.js";
import { KnowledgeService } from "../read/knowledge.service.js";
import { filesFor } from "../domain/apartment-files.js";
import { AccessService } from "../http/access.js";
import { FloorPlanViewService } from "../read/floor-plan.service.js";
import { ConversationsService } from "../domain/conversations.service.js";
import { VisitsService } from "../domain/visits/visits.service.js";
import { ApartmentsService } from "../read/apartments.service.js";
import { AssistantFactsService } from "../read/assistant-facts.service.js";
import { JobViewService } from "../read/job-view.js";
import { env } from "../env.js";
import { withLocalTimes, withPlainNow } from "./local-times.js";
import { OutsideWorldService } from "./outside-world.service.js";

const concierge: Actor = { type: "agent", agentId: "concierge" };

/** Optional provider to replace the model (tests use a mock). */
export const AGENT_MODEL = Symbol("AGENT_MODEL");

/**
 * Builds the Mastra instance and gives the agents their tools, backed by the domain services.
 * Each agent writes under its own actor; the concierge only ever sees guest-safe data.
 */
const NO_PLAYBOOK_TOOLS = { ok: false as const, reason: "Playbooks are not available here." };

@Injectable()
export class AgentsService {
  readonly mastra: StayfixMastra;
  readonly deps: AgentDeps;
  /**
   * Fixie's playbook tools, bound late by `PlaybooksService` (the learning module imports this
   * one, so it cannot be injected here); absent where learning is not loaded.
   */
  private playbookTools?: Required<Pick<OpsDeps, "playbookStats" | "draftPlaybookChange">>;
  bindPlaybookTools(tools: Required<Pick<OpsDeps, "playbookStats" | "draftPlaybookChange">>): void {
    this.playbookTools = tools;
  }
  /** What the models' tools read: `deps` with each time also as local text. */
  readonly modelDeps: AgentDeps;
  /** False when the configured model can't run (e.g. no ANTHROPIC_API_KEY): callers use their fallbacks. */
  readonly hasModel: boolean;
  /** The translator's own model can run: a test's mock, or its provider has its key. */
  readonly hasTranslator: boolean;
  /** The apartment's passages Fixie read in a conversation's current turn: kept here, never shown to the model by file or page. */
  private readonly fileHits = new Map<string, FileHit[]>();

  /** The passages read in this conversation since the last call (a turn runs alone per conversation). */
  takeFileHits(conversationId: string): FileHit[] {
    const hits = this.fileHits.get(conversationId) ?? [];
    this.fileHits.delete(conversationId);
    return hits;
  }

  constructor(
    cases: CasesService,
    tickets: TicketsService,
    readonly workflow: CaseWorkflowService,
    @Optional() @Inject(AGENT_MODEL) model?: MastraModelConfig,
    @Optional() board?: JobViewService,
    @Optional() apartments?: ApartmentsService,
    @Optional() documents?: DocumentsService,
    @Optional() access?: AccessService,
    @Optional() assistantFacts?: AssistantFactsService,
    @Optional() files?: ApartmentFilesService,
    @Optional() floorPlans?: FloorPlanViewService,
    @Optional() knowledge?: KnowledgeService,
    @Optional() outside?: OutsideWorldService,
    @Optional() visits?: VisitsService,
    @Optional() conversations?: ConversationsService,
    @Optional() stayTimes?: StayTimesService,
  ) {
    const need = <T>(x: T | undefined): T => {
      if (!x) throw new Error("Not available here");
      return x;
    };
    const within = (v: { managers?: readonly string[] } | undefined, manager: string | undefined) => !v?.managers || (!!manager && v.managers.includes(manager));
    const sameManager = async (bound: { conversationId: string } | undefined, kind: "reservation" | "case" | "unit", id: string) => {
      if (!bound || !access) return;
      const [mine, theirs] = await Promise.all([access.managersOf("conversation", [bound.conversationId]), access.managersOf(kind, [id])]);
      if (!theirs.has(id) || theirs.get(id) !== mine.get(bound.conversationId)) throw new NotFoundException(`No ${kind === "unit" ? "apartment" : kind === "reservation" ? "stay" : kind} ${id}`);
    };
    const matches = (q: string | undefined, ...values: (string | null | undefined)[]) =>
      !q || values.some((v) => v?.toLowerCase().includes(q.toLowerCase()));
    const openCaseOf = async (conversationId: string) => {
      // The case the guest's message answers, when two are open (a danger beside another).
      const c = await workflow.answeringCaseOf(conversationId);
      if (!c) throw new Error("No open case in this conversation. Call open_case first.");
      return c;
    };
    this.deps = {
      concierge: {
        stayContext: (scope) => workflow.guestContext(scope),
        openCase: async (scope, { confirmedInNewApartment, ...input }) => {
          // A prompt is not a guarantee: after a move because of this very problem, it is opened
          // again for the new apartment only on the guest's confirmation. Every other case opens as
          // before. Said as a result the model can act on.
          const moved = await workflow.afterMove(scope.conversationId);
          if (moved && refusedAfterMove(moved.playbookId, { ...input, confirmedInNewApartment })) return { opened: false as const, reason: NOT_OPENED_AFTER_MOVE };
          // The flag on a thank-you is no confirmation: the guest's latest message must say more than thanks.
          if (moved && confirmedInNewApartment && input.playbookId === moved.playbookId && moved.lastGuestText !== null && onlyThanks(moved.lastGuestText)) {
            return { opened: false as const, reason: NOT_OPENED_ON_THANKS };
          }
          const answerOnly = getPlaybook(input.playbookId)?.answerOnly;
          if (answerOnly) return { opened: false as const, reason: answerOnly.how };
          // A short title, the problem only: the rest of what was written goes into the team note.
          // Only a case without a playbook title shows the summary as its title.
          const titled = !!getPlaybook(input.playbookId) && input.playbookId !== FALLBACK_PLAYBOOK_ID;
          const title = titled ? input.summary : shortTitle(input.summary);
          const before = await cases.openCaseOf(scope.conversationId);
          const opened = await cases.open({ conversationId: scope.conversationId, ...input, summary: title }, concierge);
          const rest = input.summary.replace(/\s+/g, " ").trim();
          // A case opened beside another (a danger) gets its own note too.
          if ((!before || before.id !== opened.id) && rest !== title && rest.length > title.length + 3) await workflow.noteOnOpenCase(scope.conversationId, rest, concierge);
          // A danger escalates on the server when it is opened, whoever opens it, and its safety message
          // is the playbook's own text, posted by rule.
          // The model's own words in this turn are replaced by the rule's messages (ChatService, takeRaised).
          if (isDanger(opened.playbookId) && (opened.status === "triage" || opened.status === "self_serve")) {
            await workflow.raiseDanger(opened.id, await workflow.lastGuestText(scope.conversationId), concierge);
          }
          return workflow.guestCaseView(opened.id);
        },
        // What the guest hears back is true: nobody is "coming" before someone accepted.
        reportProgress: async (scope, input) => {
          const r = await workflow.reportProgress(scope, input, concierge);
          return r.guestMessage ? { ...r, guestMessage: truthful(r.guestMessage, r.case).text } : r;
        },
        callPerson: async (scope, input) => {
          const r = await workflow.callPerson(scope, input, concierge);
          return r.guestMessage ? { ...r, guestMessage: truthful(r.guestMessage, r.case).text } : r;
        },
        markStepsHanded: async (scope) => {
          const c = await cases.openCaseOf(scope.conversationId);
          if (c) await cases.markStepsHanded(c.id, concierge);
        },
        // The case whose "is it fixed?" the guest answers; only at its own confirm stage, or while they try
        // the steps alone; a danger only once it was asked.
        confirmFixed: (scope) => workflow.confirmByGuest(scope.conversationId, concierge),
        // The apartment of the run's stay, its files a person switched on for Fixie only.
        ...(files
          ? {
              lookUpApartmentFile: async (scope: { conversationId: string; reservationId: string }, { question }: { question: string }) => {
                // Only files about the case's subject: getting in never reads a manual; a boiler case reads the boiler's.
                const open = await workflow.answeringCaseOf(scope.conversationId);
                const only = filesFor(open ? getPlaybook(open.playbookId) : undefined, question);
                if (!only) return [];
                const hits = await files.search((await workflow.reservationContext(scope.reservationId)).unit.id, question, { guestSafe: true, only });
                this.fileHits.set(scope.conversationId, [...(this.fileHits.get(scope.conversationId) ?? []), ...hits]);
                return hits;
              },
            }
          : {}),
        ...(knowledge ? { lookUpKnowledge: (scope: { reservationId: string }, { question }: { question: string }) => knowledge.forStay(scope.reservationId, question) } : {}),
        visit: async (scope) => (visits ? visits.talkState(scope.conversationId) : null),
        visitAction: async (scope, action) => {
          const say = visits ? await visits.act(scope.conversationId, action, concierge) : null;
          return say ? { guestMessage: say.text, ...(say.replies ? { replies: say.replies } : {}) } : null;
        },
        whereIs: (scope, input) => need(floorPlans).whereIs(scope.reservationId, input),
        ...(stayTimes
          ? {
              stayTimes: (scope) => stayTimes.now(scope.conversationId),
              changeStayTimes: (scope, input) => stayTimes.change(scope.conversationId, input, concierge),
            }
          : {}),
        requestDocument: async (scope, input) => {
          const { doc, outcome } = await need(documents).requestForConversation(scope.conversationId, input.kind, concierge);
          const what = input.kind === "stay_confirmation" ? "confirmation of your stay" : "landlord's confirmation for the registration office";
          const on = doc.sentAt ? ` on ${new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "Europe/Berlin" }).format(new Date(doc.sentAt))}` : "";
          const guestMessage =
            outcome === "already_sent"
              ? `The ${what} was already sent to you here${on}.`
              : outcome === "asked_again"
                ? `A colleague had decided the ${what} was not needed. I've asked them to look at it again.`
                : `A colleague checks the ${what} and sends it to you here.`;
          return { status: outcome, guestMessage };
        },
      },
      // Bound to the run's conversation: the copilot reads only its apartment's manager's.
      staff: {
        reservationContext: async (reservationId, bound) => {
          await sameManager(bound, "reservation", reservationId);
          return workflow.reservationContext(reservationId);
        },
        listTickets: async (filter, bound) => {
          if (filter.caseId) await sameManager(bound, "case", filter.caseId);
          if (filter.unitId) await sameManager(bound, "unit", filter.unitId);
          return tickets.list(filter);
        },
      },
      ops: {
        // A partner's person (viewer.managers) reads only those managers' apartments.
        findTickets: async (f, v) =>
          (await need(board).list({ scope: f.includeClosed ? "all" : "open" })).filter(
            (t) =>
              within(v, t.manager?.id) &&
              (!f.unitCode || t.place.unitCodes.includes(f.unitCode.toUpperCase())) &&
              matches(f.city, t.place.city) &&
              matches(f.team, t.team, t.owner?.name) &&
              matches(f.assignee, t.assignee),
          ),
        ticket: async (key, v) => {
          const d = await need(board).detail(key);
          if (!within(v, d.manager?.id)) throw new NotFoundException(`No ticket ${key}`);
          return d;
        },
        apartment: async (code, v) => {
          const a = await need(apartments).detail(code);
          if (!within(v, a.manager.id)) throw new NotFoundException(`No apartment ${code}`);
          return a;
        },
        apartments: async (f, v) => (await need(apartments).list()).filter((a) => within(v, a.manager.id) && matches(f.city, a.city) && (!f.freeTonight || !a.tonight)),
        // Guests' cases, the board and open promises, from the caller's board and scope.
        cases: (search, asker) => need(assistantFacts).cases(search, asker),
        openPromises: (asker) => need(assistantFacts).openPromises(asker),
        knowledge: (search) => need(knowledge).search(search),
        mail: (search) => need(knowledge).mail(search),
        waiting: (asker) => need(assistantFacts).waiting(asker),
        // Bound by the learning module; where it is not loaded the tools say so, as an answer, not an error.
        playbookStats: async (id, asker) => (this.playbookTools ? this.playbookTools.playbookStats(id, asker) : NO_PLAYBOOK_TOOLS),
        draftPlaybookChange: async (id, change, asker) => (this.playbookTools ? this.playbookTools.draftPlaybookChange(id, change, asker) : NO_PLAYBOOK_TOOLS),
        // Ask Fixie names guests and apartments: the reservation codes stay out of what it reads.
        present: (value, city) => withLocalTimes(value, { city, drop: ["reservationCode"] }),
      },
      ...(outside
        ? {
            outsideWorld: {
              client: outside.client,
              place: (scope) => outside.place(scope.reservationId),
              record: (scope, entry, agent) => outside.record(scope.conversationId, entry, { type: "agent", agentId: agent }),
            },
          }
        : {}),
    };
    // What the models' tools return: every time also as local text in the apartment's zone (a model
    // reads ISO in UTC, an hour off in Berlin in winter). The rules concierge keeps `deps`.
    const cityOf = async (reservationId: string) => (await workflow.reservationContext(reservationId)).unit.city;
    const local = async <T>(value: Promise<T>, reservationId: string): Promise<T> => withLocalTimes(await value, { city: await cityOf(reservationId) });
    const c = this.deps.concierge;
    const forModels: AgentDeps = {
      ...this.deps,
      concierge: {
        ...c,
        stayContext: async (scope) => {
          const stay = await c.stayContext(scope);
          // The clock as `now` in plain words, never a "localTime" label a model copies into a note.
          return withLocalTimes(withPlainNow(stay, stay.unit.city), { city: stay.unit.city });
        },
        openCase: (scope, input) => local(c.openCase(scope, input), scope.reservationId),
        reportProgress: (scope, input) => local(c.reportProgress(scope, input), scope.reservationId),
        callPerson: (scope, input) => local(c.callPerson(scope, input), scope.reservationId),
        confirmFixed: (scope) => local(c.confirmFixed(scope), scope.reservationId),
        markStepsHanded: (scope) => c.markStepsHanded!(scope),
        // A model's reply carries no buttons: Fixie's line with them is posted here, and the model adds nothing about it.
        visitAction: async (scope, action) => {
          const r = await c.visitAction!(scope, action);
          if (!r?.replies?.length || !conversations) return r;
          await conversations.post(scope.conversationId, { role: "agent", text: r.guestMessage, audience: "everyone", ruleLine: true, replies: r.replies }, concierge);
          return { guestMessage: "Fixie's message about the visit, with the buttons, is posted in the chat already: add nothing about the visit." };
        },
      },
      staff: {
        reservationContext: async (reservationId, bound) => {
          const ctx = await this.deps.staff.reservationContext(reservationId, bound);
          return withLocalTimes(withPlainNow(ctx, ctx.unit.city), { city: ctx.unit.city });
        },
        listTickets: (filter, bound) => this.deps.staff.listTickets(filter, bound).then((ts) => withLocalTimes(ts)),
      },
    };
    this.modelDeps = forModels;
    // A test's mock model plays the translator too; otherwise the translator has its own fast model.
    this.mastra = createStayfixMastra(forModels, { model: model ?? env.model, ...(model ? {} : { translateModel: env.translateModel, phoneModel: env.phoneModel }) });
    this.hasModel = !!model || !env.model.startsWith("anthropic/") || !!env.anthropicKey;
    this.hasTranslator = !!model || env.providerHasKey(env.translateModel);
  }
}
