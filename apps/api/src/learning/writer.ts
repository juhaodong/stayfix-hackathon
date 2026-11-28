import { Agent } from "@mastra/core/agent";
import { turnOptions } from "../agents/turn-options.js";
import type { MastraModelConfig } from "@mastra/core/llm";
import type { Playbook } from "@stayfix/playbook";
import { z } from "zod";
import type { Draft } from "./drafts.js";
import type { ClosedCase } from "./finders.js";
import { redact } from "../domain/privacy.js";

/**
 * With a model, Fixie rewords the body of a new playbook (questions, steps, tips) from the grouped
 * cases. Everything else stays as the rules wrote it: ids, conditions, teams and tickets, the title,
 * and headline, finding and summary (counts are facts, written by templates). A change to a playbook
 * is never reworded. The model reads the cases redacted: no team-only notes, guests' names replaced
 * by "the guest", no contact details. Its output passes the same validation and privacy check as
 * any draft (learner.ts); anything invalid falls back to the template.
 */
const Body = z.object({
  intakeQuestions: z.array(z.string()).nullable().describe("The questions in the draft, same number and order, reworded for the guest"),
  steps: z.array(z.string()).nullable().describe("The self-serve steps, same number and order, reworded for the guest"),
  staffTips: z.array(z.string()).nullable().describe("Hints for the people who take over, at most 3"),
});
export type Body = z.infer<typeof Body>;

const INSTRUCTIONS = `You are Fixie, the AI concierge of a short-stay apartment operator. You read closed guest cases and
word playbooks: what to ask the guest, what the guest can try alone, hints for the people who take over. You get
a draft written by rules and the cases it came from. Keep the meaning of each question and step; plain, short
sentences. Guests hear roles ("a technician"), never team names. Never name a guest, never copy what a guest
wrote, never invent facts the cases don't show.`;

export class PlaybookWriter {
  private readonly agent: Agent;

  constructor(model: MastraModelConfig) {
    this.agent = new Agent({ id: "playbook-writer", name: "Fixie, playbook writer", instructions: INSTRUCTIONS, model });
  }

  /** A new playbook's draft with the model's wording; the template's own draft when the answer doesn't fit. */
  async write(template: Draft, cases: ClosedCase[]): Promise<Draft> {
    const names = cases.flatMap((c) => c.guestNames);
    const brief = [
      `What the rules found: ${template.finding}`,
      `Draft (JSON): ${JSON.stringify({ intake: template.draft.intake.map((q) => q.question), steps: template.draft.selfServe?.fallbackSteps ?? [], staffTips: template.draft.staffTips })}`,
      ``,
      `Cases (${cases.length}):`,
      ...cases.map(
        (c) =>
          `- guest: ${redact(c.guestText, names).replace(/\s+/g, " ").slice(0, 300)} | answer: ${redact(c.staffText, names).replace(/\s+/g, " ").slice(0, 300)} | ${c.teams.some((t) => t !== "guest_communication") ? "needed a visit" : "solved in the chat"}`,
      ),
    ].join("\n");
    const out = await this.agent.generate([{ role: "user", content: brief }], { structuredOutput: { schema: Body }, abortSignal: AbortSignal.timeout(60_000), ...turnOptions() });
    return merge(template, Body.parse(out.object));
  }
}

/** The model's wording on the template's frame; lists that don't match the draft's shape are ignored. */
export function merge(t: Draft, w: Body): Draft {
  const sameLength = <T>(xs: T[] | null | undefined, n: number) => (xs && n > 0 && xs.length === n ? xs : null);
  const questions = sameLength(w.intakeQuestions, t.draft.intake.length);
  const steps = t.draft.selfServe ? sameLength(w.steps, t.draft.selfServe.fallbackSteps.length) : null;
  const draft: Playbook = {
    ...t.draft,
    intake: questions ? t.draft.intake.map((q, i) => ({ ...q, question: questions[i]! })) : t.draft.intake,
    selfServe: t.draft.selfServe && steps ? { ...t.draft.selfServe, fallbackSteps: steps } : t.draft.selfServe,
    staffTips: w.staffTips?.length ? w.staffTips.slice(0, 3) : t.draft.staffTips,
  };
  return { ...t, draft };
}
