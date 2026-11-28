import { Agent } from "@mastra/core/agent";
import type { MastraModelConfig } from "@mastra/core/llm";

const INSTRUCTIONS = `You write the team's note after a phone call between a guest of a short-term rental and our
service (Fixie, our assistant, and maybe a colleague). You get the call's transcript, one line per turn.
- Write two to four short English sentences: the problem, what was tried and with what result, how the
  call ended (solved, handed to a colleague, a visit needed), and what is still open.
- Facts from the transcript only. Name the guest by first name and colleagues by first name.
- Never write a door code, a Wi-Fi password or any other code.
- Output only the note: no heading, no list, no quotes.`;

export function createCallSummarizer(model: MastraModelConfig) {
  return new Agent({ id: "call-summarizer", name: "call-summarizer", instructions: INSTRUCTIONS, model });
}
