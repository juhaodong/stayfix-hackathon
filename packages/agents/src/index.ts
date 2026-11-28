import type { MastraModelConfig } from "@mastra/core/llm";
import { Mastra } from "@mastra/core/mastra";
import { createAssistant } from "./agents/assistant.js";
import { createConcierge } from "./agents/concierge.js";
import { createCopilot } from "./agents/copilot.js";
import { createDispatcher } from "./agents/dispatcher.js";
import { createFixedTranslator, createTranslator } from "./agents/translator.js";
import type { AgentDeps } from "./deps.js";
import { createConciergeTools, createStaffTools } from "./tools/index.js";
import { createOpsTools } from "./tools/ops.js";

export type { AgentDeps, AssistantAsker, AssistantCase, AssistantCases, CaseNotOpened, ConciergeDeps, ConversationScope, DraftChangeResult, KnowledgeHit, MailHit, NotAvailable, OpenPromise, OpenPromises, OpsDeps, PlaybookStats, StaffDeps, WaitingCase } from "./deps.js";
export { askerContext, conversationContext, viewerContext, type OpsViewer } from "./tools/scope.js";
export { fixedSentenceForms } from "./agents/translator.js";
export { CONCIERGE_ACTIVITY } from "./tools/index.js";
export { createOpsTools } from "./tools/ops.js";
export { hasPageMark, PAGE_MARK, withoutPageMarks } from "./page-marks.js";
export { DispatcherProposals } from "./agents/dispatcher.js";
export { CHIP_MEANING, answerOf, answerToMovedQuestion, classify, MOVED_QUESTION, NOT_OPENED_AFTER_MOVE, NOT_OPENED_ON_THANKS, onlyThanks, paperAsked, paperRequested, refusedAfterMove, scriptedTurn, type ScriptedTurn } from "./scripted.js";
export * from "./truth.js";
export { followedRules } from "./rules-followed.js";
export { guestWordsForCase } from "./case-words.js";
export * from "./tools/outside-world/index.js";
export { intakeState, nextIntakeQuestion, type IntakeState, type Said } from "./intake.js";

export const DEFAULT_MODEL = "anthropic/claude-opus-5-5";

/** `model` is a router id ("anthropic/claude-opus-5-5") or a model object (tests pass a mock). */
export function createStayfixMastra(deps: AgentDeps, opts: { model?: MastraModelConfig; translateModel?: MastraModelConfig } = {}) {
  const model = opts.model ?? DEFAULT_MODEL;
  const staff = createStaffTools(deps.staff);
  return new Mastra({
    agents: {
      concierge: createConcierge(createConciergeTools(deps.concierge), model),
      copilot: createCopilot(staff, model),
      dispatcher: createDispatcher(staff, model),
      assistant: createAssistant(createOpsTools(deps.ops), model),
      // Its own, fast model when given: the guest waits for the first translation of a line.
      translator: createTranslator(opts.translateModel ?? model),
      fixedTranslator: createFixedTranslator(opts.translateModel ?? model),
    },
  });
}

export type StayfixMastra = ReturnType<typeof createStayfixMastra>;
