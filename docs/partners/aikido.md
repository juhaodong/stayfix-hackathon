# Aikido Security in StayFix

StayFix holds door codes, guests' contacts and several companies' data side by side, and it gives
AI agents tools that act on them. Aikido reviews every pull request for security problems. We triage
every finding it raises: we fix it, with a regression test where it matters, or we ignore it with a
stated reason.

## What we use

| Aikido | How it runs here |
|--------|------------------|
| **PR checks** (GitHub App `aikido-pr-checks`) | Two check runs on each pull request: `Aikido Security: check code` and `Aikido Security: Deep Review`. Findings come as review threads on the diff's lines. |
| **Repository scan** | The whole repository is scanned, not only the diff. Most findings fixed in [#130](https://github.com/juhaodong/stayfix-hackathon/pull/130) came from it. |
| **Public REST API** | `pnpm security:issues` ([`scripts/aikido-issues.mjs`](../../scripts/aikido-issues.mjs)) lists open issues by severity with file and line (`--status`, `--severity`, `--repo`, `--json`). It needs `AIKIDO_CLIENT_ID` and `AIKIDO_CLIENT_SECRET`. |

Aikido runs as a GitHub App beside our own CI (`.github/workflows/ci.yml`: changes, check, api-test in
3 shards, api-image), not as a step in it. Its checks are advisory: `main` has no required checks.
Dependabot (`.github/dependabot.yml`) handles dependency updates.

## Why

- **The risky parts are our own logic.** Most of our risks are not library CVEs. They are who may see
  which apartment, whether a code leaks into a log or a model prompt, and whether a tool can reach
  across companies. Aikido's code review flags exactly those lines on the diff.
- **Agents widen the attack surface.** Every tool Fixie or the copilot can call is an entry point.
  Aikido reviewed each new tool as it landed.

## How we triage

```mermaid
flowchart LR
  PR["pull request"] --> AK["Aikido check<br/>+ review threads"]
  AK --> T{"real?"}
  T -->|yes| FIX["fix in the PR<br/>or a batch-fix PR"]
  FIX --> RT["regression test<br/>apps/api/test/aikido-*.test.ts"]
  FIX --> RE["Aikido re-checks:<br/>'Partially fixed in commit …'"]
  T -->|no| IG["'Ignored this finding'<br/>with the reason"]
  RE --> RS["thread resolved"]
  IG --> RS
```

**The record**, counted from the review threads of merged PRs [#8](https://github.com/juhaodong/stayfix-hackathon/pull/8)
to [#182](https://github.com/juhaodong/stayfix-hackathon/pull/182):

- **198 findings across 53 PRs**: 16 high, 137 medium, 42 low (3 without a parsable severity).
- **All 198 threads are resolved.**
- **37 times** Aikido re-checked a pushed fix and replied "Partially fixed in commit …" with what was
  still open.
- **8 findings were ignored explicitly** with "Ignored this finding" (in #27, #57, #69, #111, #182).
- **At least 45 findings were fixed in four batch PRs**, each with a table of finding and fix, and
  many more in single-fix PRs. A resolved thread does not link every finding to its fix, so we do
  not claim an exact fixed/ignored split beyond these numbers.

| Batch PR | Findings | Area |
|----------|----------|------|
| [#128](https://github.com/juhaodong/stayfix-hackathon/pull/128) | 9 | front ends, call socket, simulator |
| [#130](https://github.com/juhaodong/stayfix-hackathon/pull/130) | 13 | secrets masking and privacy |
| [#131](https://github.com/juhaodong/stayfix-hackathon/pull/131) | 8 (4 high) | access scoping |
| [#133](https://github.com/juhaodong/stayfix-hackathon/pull/133) | 15 (1 high) | job and case workflow |
| [#147](https://github.com/juhaodong/stayfix-hackathon/pull/147) | the findings held back as risky | hardening |

## Examples of fixes

### Sealed codes ([#130](https://github.com/juhaodong/stayfix-hackathon/pull/130), [#147](https://github.com/juhaodong/stayfix-hackathon/pull/147))

- Door codes and Wi-Fi passwords are stored only sealed (AES-256-GCM, `domain/secret-box.ts`).
- A stored message holds a slot such as `[door code]` (`domain/code-slots.ts`). The slot is filled only
  when the message reaches the guest, and only within the stay's window.
- A code split by dots or spaces no longer gets past the floor-plan filter (high).
- A new code that the floor plan already mentions is refused.
- Call transcripts mask codes read out digit by digit (`domain/mask.ts`).

### Access scoping ([#131](https://github.com/juhaodong/stayfix-hackathon/pull/131), [#136](https://github.com/juhaodong/stayfix-hackathon/pull/136))

- These agent tools no longer reach across managers: the copilot's empty filter, knowledge and
  mailbox search, `playbook_stats` and related jobs. Several of these were high.
- The order in which the access headers are read no longer lets a request mix two identities.
- A moved stay's old apartment stays in its job's scope.

### Rate limits and caps ([#147](https://github.com/juhaodong/stayfix-hackathon/pull/147))

- At most 60 new stays per 10 minutes per caller.
- At most 30 chat turns a minute per conversation.
- Call sockets: 200 in all, 12 per conversation (429 beyond), and a call ends after 60 minutes.
- Idempotency keys are scoped to their caller.

### Workflow races ([#133](https://github.com/juhaodong/stayfix-hackathon/pull/133))

- A missed visit can no longer be started under the row lock (high).
- A stale owner-decision id gets 409.
- External partners cannot cancel or reopen their jobs.

### Privacy and prompt injection ([#130](https://github.com/juhaodong/stayfix-hackathon/pull/130), [#16](https://github.com/juhaodong/stayfix-hackathon/pull/16), [#19](https://github.com/juhaodong/stayfix-hackathon/pull/19), [#24](https://github.com/juhaodong/stayfix-hackathon/pull/24))

- The dispatcher's brief to the model has no guest names or access details.
- The owner portal masks guests' contacts.
- Passages from apartment files reach the model framed as untrusted text.
- Web lookups refuse queries with an address, a colleague's name, a full name written as one word,
  or a code, so no personal data reaches Tavily (see [tavily.md](tavily.md)).

### Sockets ([#128](https://github.com/juhaodong/stayfix-hackathon/pull/128))

- A WebSocket upgrade to any path other than `/calls/socket` gets 404.

**Regression tests**, one file per batch, in [`apps/api/test/`](../../apps/api/test/):
- `aikido-access.test.ts`
- `aikido-secrets.unit.test.ts`
- `aikido-workflow.test.ts`
- `aikido-moved-scope.test.ts`
- `aikido-hardening.test.ts`
- `aikido-call-socket.unit.test.ts`

## Accepted or left open

These were left as is in [#147](https://github.com/juhaodong/stayfix-hackathon/pull/147):

- A partner's post after a case is closed can switch the chat to a person answering.
- The keybox code is not in the check-in guide.
- Still open: Fixie's own chat reply can quote a door code it gave the guest, and that reply is stored
  as written.

## Try it

- Open any merged PR, for example [#131](https://github.com/juhaodong/stayfix-hackathon/pull/131), and
  look at its checks and resolved Aikido threads.
- Locally: `pnpm db:test:init && pnpm test` runs the Aikido regression tests with the rest. With Aikido
  API credentials, `pnpm security:issues --severity high` lists what is open.

## Limits and known gaps

- The checks are not required to merge; triage is our discipline, not a gate.
- `Aikido Security: Deep Review` ran on early PRs and shows as skipped on later ones.
- There is no Aikido step inside our CI workflow and no container image scan in CI.
