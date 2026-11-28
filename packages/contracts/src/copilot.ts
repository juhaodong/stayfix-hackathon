import { z } from "zod";
import { Priority } from "./ticket.js";

/** One click in the copilot panel. The ops console maps each kind to an api call. */
export const CopilotAction = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("escalate"), label: z.string() }),
  z.object({ kind: z.literal("priority"), label: z.string(), ticketKey: z.string(), to: Priority }),
  z.object({ kind: z.literal("resolve"), label: z.string() }),
  z.object({ kind: z.literal("hand_back"), label: z.string() }),
  /** Move the guest to a free apartment. */
  z.object({ kind: z.literal("relocate"), label: z.string(), unitId: z.string(), unitCode: z.string() }),
]);
export type CopilotAction = z.infer<typeof CopilotAction>;

/** What the copilot tells the person who took over. Not stored: recomputed per new message. */
export const CopilotSuggestion = z.object({
  conversationId: z.string(),
  /** The newest message this suggestion considered. */
  basedOnMessageId: z.string().nullable(),
  /** Ready to send, in the guest's language. */
  suggestedReply: z.string(),
  /** What `suggestedReply` says in English, when it is in another language. */
  suggestedReplyEnglish: z.string().optional(),
  /** The language the reply is written in (the conversation's). */
  replyLanguage: z.string().optional(),
  nextStep: z.object({ label: z.string(), why: z.string() }),
  /** Things not to miss (next arrival, open tickets, night, staff tips). */
  watchOuts: z.array(z.string()),
  actions: z.array(CopilotAction),
  /** "rules" = from the playbook only; "model" = the copilot agent refined it. */
  source: z.enum(["rules", "model"]),
  /**
   * Only on `?source=rules`: a model is configured and has not written its draft for the room as it
   * is now. The console then says Fixie is writing instead of showing this rules draft.
   */
  refining: z.boolean().optional(),
});
export type CopilotSuggestion = z.infer<typeof CopilotSuggestion>;

/** The question that asks a guest whether they want to move (the move suggestion's "Ask … first"), from facts. */
export const MoveQuestion = z.object({ text: z.string() });
export type MoveQuestion = z.infer<typeof MoveQuestion>;
