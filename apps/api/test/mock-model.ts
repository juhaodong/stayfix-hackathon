import { MockLanguageModelV3, simulateReadableStream } from "ai/test";

/**
 * One model call: optional text, then optional tool calls; or a failure. `gate`: the answer comes only
 * once it resolves (a model that hangs until the test lets it answer); an abort ends the wait.
 */
type Step =
  | {
      text?: string | ((prompt: unknown) => string);
      tools?: { name: string; input: object }[];
      delayMs?: number;
      /** A promise, or one per prompt (a translator that hangs on one sentence only). */
      gate?: Promise<unknown> | ((prompt: unknown) => Promise<unknown> | undefined);
    }
  | { fail: string };

/** The sentence a translator was asked and the language, from the prompt the scripted model receives. */
export function askedToTranslate(prompt: unknown): { text: string; to: string } {
  const j = JSON.stringify(prompt);
  const to = /Target language: (\w+)/.exec(j)?.[1] ?? "";
  const raw = /Text:\\n(.*?)(?<!\\)"/.exec(j)?.[1] ?? "";
  return { text: JSON.parse(`"${raw}"`) as string, to };
}

/**
 * A scripted translator that answers by the sentence in its prompt, never by the order of calls (two
 * sentences translated at once reach the model in either order). `fallback` for any other sentence.
 */
export const translatesBy =
  (answers: Record<string, string>, fallback = "") =>
  (prompt: unknown): string =>
    answers[askedToTranslate(prompt).text] ?? fallback;

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};

/**
 * A scripted model: each call plays the next step. Lets tests run the real Mastra loop, tools
 * included, without an API key.
 */
export function scriptedModel(steps: Step[]) {
  const prompts: unknown[] = [];
  let i = 0;
  const next = (prompt: unknown) => {
    prompts.push(prompt);
    const step = steps[Math.min(i++, steps.length - 1)]!;
    if ("fail" in step) throw new Error(step.fail);
    // Text can be computed when the call happens (e.g. it needs a ticket key made earlier in the test).
    // Or from the prompt (a translator that answers the sentence it was asked).
    return { ...step, text: typeof step.text === "function" ? step.text(prompt) : step.text, gate: typeof step.gate === "function" ? step.gate(prompt) : step.gate };
  };
  const model = new MockLanguageModelV3({
    doGenerate: async (options) => {
      const step = next(options.prompt);
      // A slow model (a timeout test): the answer waits, and an abort ends the wait.
      if (step.delayMs || step.gate) {
        await new Promise<void>((resolve, reject) => {
          const t = step.delayMs ? setTimeout(resolve, step.delayMs) : undefined;
          void step.gate?.then(() => resolve());
          options.abortSignal?.addEventListener("abort", () => {
            clearTimeout(t);
            reject(new Error("aborted"));
          });
        });
      }
      const content = [
        ...(step.text ? [{ type: "text", text: step.text }] : []),
        ...(step.tools ?? []).map((t, n) => ({ type: "tool-call", toolCallId: `call_${i}_${n}`, toolName: t.name, input: JSON.stringify(t.input) })),
      ];
      const tools = !!step.tools?.length;
      return { content, finishReason: { unified: tools ? "tool-calls" : "stop", raw: tools ? "tool_use" : "stop" }, usage, warnings: [] } as never;
    },
    doStream: async (options) => {
      const step = next(options.prompt);
      // A model that answers only once the test lets it (a reply that is running while the test acts).
      if (step.gate) {
        await new Promise<void>((resolve, reject) => {
          void step.gate!.then(() => resolve());
          options.abortSignal?.addEventListener("abort", () => reject(new Error("aborted")));
        });
      }
      const chunks: unknown[] = [{ type: "stream-start", warnings: [] }];
      if (step.text) {
        chunks.push({ type: "text-start", id: `t${i}` });
        for (const word of step.text.split(/(?<= )/)) chunks.push({ type: "text-delta", id: `t${i}`, delta: word });
        chunks.push({ type: "text-end", id: `t${i}` });
      }
      (step.tools ?? []).forEach((t, n) => chunks.push({ type: "tool-call", toolCallId: `call_${i}_${n}`, toolName: t.name, input: JSON.stringify(t.input) }));
      const tools = !!step.tools?.length;
      chunks.push({ type: "finish", finishReason: { unified: tools ? "tool-calls" : "stop", raw: tools ? "tool_use" : "stop" }, usage });
      return { stream: simulateReadableStream({ chunks: chunks as never[], chunkDelayInMs: step.delayMs ?? 0 }) };
    },
  });
  return { model, prompts };
}
