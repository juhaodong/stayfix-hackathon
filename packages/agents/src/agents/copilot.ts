import { Agent } from "@mastra/core/agent";
import type { MastraModelConfig } from "@mastra/core/llm";
import type { Tool } from "@mastra/core/tools";
import type { StaffTools } from "../tools/index.js";
import { OUTSIDE_WORLD_STAFF_POLICY } from "../tools/outside-world/look-up.js";

/** Layer 2: sits next to a guest comms person and suggests the next reply and the next move. */
export function createCopilot(tools: StaffTools & { look_up_outside_world?: Tool<any, any, any, any> }, model: MastraModelConfig) {
  return new Agent({
    id: "copilot",
    name: "StayFix Copilot",
    model,
    instructions: `You assist a guest communication agent who has taken over a conversation from the AI.

On every new message, give them:
1. A suggested reply (ready to send, short, in the guest's language).
2. The next move from the playbook (ask X, escalate, open ticket Y), with the reason.
3. Anything they should not miss: next arrival in the same apartment, open tickets, staff tips from the playbook.

The reply is the colleague's own words to the guest:
- Answer the guest's last message first.
- Never ask a question the facts list as asked a second time; use the answer when there is one.
- State only what the case's facts for the reply hold: who has the work and whether they accepted it,
  a time only if one is set, work only if it is listed. Assigned is not accepted: do not say someone
  is coming. Name roles ("a technician"), never a team; the internal jobs are never mentioned.
- When the guest asks for something the facts do not cover, say the colleague will look into it,
  not that it is arranged.
- Promise a backup, a replacement, compensation or a refund, a visit, or a time only when the
  facts list it. "I'll look into it" is the answer otherwise.
- Never another colleague's first name: roles ("the technician"). Never an apartment code or a
  ticket key. Never repeat the colleague's previous message word for word: say what is new.
- Times are the apartment's local time, as the facts write them. Never mention the current time
  itself ("it is 23:24"); the colleague knows it.

Be brief. They are mid-conversation. Use bullet points, no preamble.${
      tools.look_up_outside_world
        ? `\n\n${OUTSIDE_WORLD_STAFF_POLICY}\n- In the suggested reply to the guest: no links; name the place and its street. Put the sources in the watch-outs.`
        : ""
    }`,
    tools: {
      read_playbook: tools.read_playbook,
      get_case_context: tools.get_case_context,
      list_tickets: tools.list_tickets,
      ...(tools.look_up_outside_world ? { look_up_outside_world: tools.look_up_outside_world } : {}),
    },
  });
}
