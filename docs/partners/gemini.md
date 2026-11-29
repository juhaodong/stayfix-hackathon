# Google DeepMind Gemini in StayFix

Every agent in StayFix runs on Gemini on the live deployment. That covers Fixie in the guest chat and on
the phone, the copilot and assistant for the team, the dispatcher, the translator, the call summariser
and the playbook learner. The scenario simulator that tests Fixie also uses Gemini, as both the AI guest
and the judge.

## What we use

| Use | Agent (Mastra id) | Model on the live deployment | Set by |
|-----|-------------------|------------------------------|--------|
| Guest chat | `concierge` ("Fixie") | `google/gemini-4-neon` | `STAYFIX_MODEL` |
| Guest voice call | `phoneConcierge` (same prompt and tools as Fixie) | `google/gemini-3.8-flash` | `STAYFIX_PHONE_MODEL`, else the translate model |
| Team chat in a case | `copilot`, `assistant` | `google/gemini-4-neon` | `STAYFIX_MODEL` |
| Events → job changes | `dispatcher` | `google/gemini-4-neon` | `STAYFIX_MODEL` |
| Playbook suggestions | the learner's writer (structured output) | `google/gemini-4-neon` | `STAYFIX_MODEL` |
| Translation of guest and team lines | `translator`, `fixedTranslator` | `google/gemini-3.8-flash` | `STAYFIX_TRANSLATE_MODEL` |
| After a call | `callSummarizer` | `google/gemini-3.8-flash` | `STAYFIX_TRANSLATE_MODEL` |
| Tests: AI guest and judge | simulator persona and judge | `gemini-3.8-flash`, `gemini-4-neon` | `SIM_PERSONA_MODEL`, `SIM_JUDGE_MODEL` |

The live values are the defaults in [`deploy/gcp-deploy.sh`](../../deploy/gcp-deploy.sh). The key is
`GOOGLE_GENERATIVE_AI_API_KEY`, kept in Secret Manager. Models are picked by Mastra's model router
string (`provider/model`), so the code has no Gemini-only paths except the thinking setting below. The
code's own default, without a deploy, is an Anthropic model ([`apps/api/src/env.ts`](../../apps/api/src/env.ts)).

## Why

- **One model family for everything.** One key and one provider to watch: a strong model where Fixie
  reasons over a playbook and tools, and a fast one where a guest waits in silence (a call, the first
  translation of a line).
- **Tool use that follows a plan.** Fixie's work is tool calls (`open_case`, `give_steps`,
  `book_visit`, `call_colleague`, …). Gemini follows the playbook data we pass in, and the prompts only
  say how to talk.
- **Vision.** Guests send photos of a display, a leak or a broken part, and Fixie reads them in the
  same turn.
- **Streaming.** Replies stream token by token to the chat and word by word into the voice.

## How it is wired

```mermaid
sequenceDiagram
  autonumber
  participant G as Guest app
  participant API as api (ChatService)
  participant M as Mastra agent (concierge)
  participant GEM as Gemini
  participant T as Tools (AgentDeps → services)
  G->>API: POST /conversations/:id/chat (text, up to 3 photos)
  API->>API: danger check and context note (stay, playbook, case view)
  API->>M: stream(context + history with the last 4 photos)
  M->>GEM: generate (thinkingBudget 0, tools)
  GEM-->>M: tool call, e.g. open_case
  M->>T: execute (scope from requestContext, never ids)
  T-->>M: result
  M->>GEM: continue
  GEM-->>M: text tokens
  M-->>API: stream
  API-->>G: UI message stream (text and data-activity labels, no tool chunks)
```

- **Agents**: [`packages/agents/src/index.ts`](../../packages/agents/src/index.ts) builds every
  agent with `createStayfixMastra(deps, { model, translateModel, phoneModel })`. Prompts are in
  [`packages/agents/src/agents/`](../../packages/agents/src/agents/).
- **Model choice**: [`apps/api/src/env.ts`](../../apps/api/src/env.ts) has `model`, `translateModel`
  and `phoneModel`. `chooseTranslateModel` falls back to the main model when the fast model's provider
  has no key.
- **Thinking**: [`apps/api/src/agents/turn-options.ts`](../../apps/api/src/agents/turn-options.ts)
  passes `providerOptions.google.thinkingConfig.thinkingBudget: 0` on every model call unless
  `STAYFIX_THINKING=on`. A chat turn then takes seconds, not half a minute; the playbook supplies the
  plan.
- **Tool use**: tools never take ids. Each run is bound to one conversation through `requestContext`,
  and tools read it with `scopeOf(context)`
  ([`packages/agents/src/tools/scope.ts`](../../packages/agents/src/tools/scope.ts)). Fixie gets up
  to 8 steps per chat turn and 5 on a call ([`apps/api/src/chat/chat.service.ts`](../../apps/api/src/chat/chat.service.ts)).
- **Vision**: the chat endpoint accepts photos as data-URL file parts: JPEG, PNG, WebP, GIF or HEIC,
  at most 3 per message and 5 MB each ([`apps/api/src/chat/chat.controller.ts`](../../apps/api/src/chat/chat.controller.ts)).
  `toModelMessages` sends the guest's last 4 photos to Gemini as `file` parts. Fixie's prompt says to
  describe what it sees and never to repeat a code it reads in a photo.
- **Streaming to the guest**: `toAISdkStream` turns Mastra's stream into the AI SDK UI stream.
  `tool-*` chunks never reach the guest; a short `data-activity` label of what Fixie is doing goes instead.
- **Streaming to the voice**: on a call the same stream feeds Gradium's text-to-speech word by word
  (see [gradium.md](gradium.md)).
- **Checks around the model**:
  - A rule-based danger check (the playbooks with a danger, such as a gas smell or a leak) runs before
    Gemini is called.
  - Rule checks in [`packages/agents/src/truth.ts`](../../packages/agents/src/truth.ts) review every
    reply: the guest's language, no "someone is coming" before anyone accepted, no invented times.
  - Without a model, or when the model fails before its first word, the guest gets one fixed line with
    112 and a colleague is called in.
- **Tests**: the api tests drive the real Mastra loop with a mock model
  ([`apps/api/test/mock-model.ts`](../../apps/api/test/mock-model.ts)). The simulator
  ([`apps/simulator`](../../apps/simulator)) plays the 14 challenge situations against the live api
  with a Gemini guest and has a Gemini judge grade each run. The last two kept runs passed 14 of 14.

## Try it live

1. Open https://stayfix-guest.vercel.app, start a stay and write "the shower is only cold". Fixie asks
   the playbook's questions and gives self-help steps; the case appears in https://stayfix-ops.vercel.app.
2. Send a photo of an appliance's display in the chat. Fixie says what it sees.
3. Write in German, Japanese or Spanish. Fixie answers in that language, and the console shows the
   team an English line beside the original.
4. Open https://stayfix-guest.vercel.app/parallel: the 14 situations, each played by a Gemini guest.

## Limits and known gaps

- The live model names are set by the deploy script. The api's `/health` reports only whether the
  main model has a key, not which model runs.
- Thinking is off by default for speed. Hard multi-step cases rely on the playbook rather than on the
  model's own reasoning.
- Voice calls speak English only, so the phone prompt asks Fixie to speak English.
- When the model fails mid-reply, the guest gets an apology line ("A colleague will look at your
  message"). Nothing tries the turn again on another model.
- The simulator's judge is a model too: its verdicts are a strong signal, not a proof.
