# CLAUDE.md — StayFix

A guest reports a problem → an agent handles it or hands it over → the right teams get jobs → jobs
keep themselves up to date → the guest always knows what is happening.

Setup and deploy: `README.md`. UI rules: `DESIGN.md` (wins over anything else about the front ends).

## Layout

| Path | What | Stack |
|------|------|-------|
| `apps/guest` | Guest app. Only the chat agent is real; the rest is mock. Port 5173 | React 19, Vite, TanStack Router + Query, Tailwind v4 |
| `apps/ops` | Ops console: Cases (group list + one case), Board (jobs as lanes or on a map), Apartments, Playbooks, Teams. Port 5174 | same |
| `apps/owner` | Owner portal: their apartments, repairs waiting for their OK. Mock sign-in (`?owner=<owner person id>`). Port 5175 | same |
| `apps/field` | Field app (phone) for employees, cleaners and technicians: my jobs, "on my way", report a problem, the case's group, my day. Mock sign-in (`GET /people`, `?staff=<person id>`). Port 5176 | same |
| `apps/simulator` | AI-played guests run the pack's situations through the guest app, a judge scores each run; kept runs in `apps/simulator/results/` | Node, Playwright |
| `apps/api` | The only backend: domain, event log, REST + SSE, agents' tools (`src/agents`). Port 3000 | NestJS, MikroORM (`defineEntity`), Postgres 17 |
| `packages/contracts` | Zod schemas and domain event types shared by everything | zod 4 |
| `packages/playbook` | The ontology: one playbook per kind of problem (intake, self-help steps, escalation, job templates, guest wording, staff tips) | TypeScript data |
| `packages/agents` | Mastra agents: `concierge` (guest), `copilot` (staff), `dispatcher` (events → job changes). Tools call `AgentDeps`, which the api implements | Mastra, Claude |
| `packages/ui` | Shared kit: `core/` (shadcn), `compound/`, `ai-elements/`, `styles/globals.css` (theme), `brand/` (logo and Fixie avatar) | shadcn, Base UI, Tailwind v4 |
| `data/` | The challenge data pack, unchanged (`*.json`, see `data/README.md`), and our additions in `data/stayfix/` (team kinds and leads, shifts, owners' terms, floor plans) | — |

## Parties and projections

Guest (guest app), owner (owner portal), manager (ops console and its teams; the first-party manager
or a partner with its own teams) and the platform in between (api, playbooks, agents, one event log).
Each party sees its own projection: guests never see teams or internal notes; owners never see guests'
names or contacts.

## Domain

- The world follows the data pack's schema and names: places by layer (city, property, building, unit;
  `domain/places.ts` resolves what a unit inherits, the unit's own values win), smart locks and each
  reservation's codes, reservations (`lifecycleState`, `channelName`, `guest.composition`, `pricing`),
  people of every type (`person`; teams and owners have their settings in `team` and `owner`), knowledge
  entries, the shared mailbox, the conversations' history. Ids are the pack's: a three-letter prefix and
  12 hex characters (`unt-a80ad179fd0b`); ours use the same scheme (`cas-`, `job-`, `dec-`). People keep
  the pack's ObjectIds, which `x-staff-id` sends.
- A **Case** is one guest problem (from a conversation), following one playbook. It spawns **jobs**
  (tickets, `job-…` or `SF-123`): work for one team, scoped to a reservation, a unit or a building; the
  pack's cleaning and repair plan is imported as jobs (`department`: housekeeping or maintenance).
- **Decisions** (`domain/decisions.ts`) hold an ask and its answer: the owner on a repair above their
  limit; a refund (`domain/refunds.service.ts`, `POST /cases/:id/refunds`), decided by the team within
  the manager's limit for the stay and by a lead above it.
- Nothing changes a case or job except a **DomainEvent** (`packages/contracts/src/events.ts`), stored
  append-only in `domain_event`. Timelines, the room's team lines and the guest's status line read that log.
- Ticket status moves follow `TICKET_TRANSITIONS`, case status moves `CASE_TRANSITIONS` (both in
  `@stayfix/contracts`); `CasesService.setStatus` refuses any other with 409. A person closes, closes
  without the guest's answer or reopens a case through `CaseClosingService`: the refund-undecided
  guard runs inside that transaction, under the stay's and the case's locks (`domain/case-lock.ts`).
- Every surface names a job by `jobPhase` (`contracts/job-phase.ts`); a hold carries what it waits for
  (`Hold`: part, job, owner, other).
- Every domain event type has a row in `EVENT_SUBJECT` (`http/access.ts`); a test checks the table.
- **What Fixie may do** on its own (`contracts/fixie-permissions.ts`: permissions, a refund ceiling,
  devices) is set per layer (the `fixie` column, the unit's own wins) and read for a stay by the agents'
  tools (`FixieRulesService.ofStay`); a lead of one of the manager's teams changes it
  (`unit.fixie_changed`).
- Smart locks report through `POST /devices/events` (a vendor's event, idempotent by its id) as
  `lock.*` events; `reactions/lock-events.reaction.ts` does what `LOCK_EVENTS` in the playbook says
  (check-in and welcome, failed codes, battery and offline jobs). A code's value never passes through.

## api conventions

- `EventBus.run(work)` is one transaction: services write and `emit()`; events are stored in the same
  transaction and published on the in-process channel `domain` after commit. Services take an optional
  `uow` to join a caller's transaction.
- The domain services in `apps/api/src/domain` write (`TicketsService`, `CasesService`,
  `ConversationsService`, `CaseWorkflowService`, `CaseClosingService`, `RefundsService`, `OwnersService`,
  `RelocationService`, `StayTimesService`, `DevicesService`, …), always through `EventBus.run` or a
  caller's `uow`. Every command takes an `Actor`. Writes lock the row (`PESSIMISTIC_WRITE`); where a
  command locks both, the stay comes before the case.
- Reactions live in `apps/api/src/reactions` (`@OnEvent(DOMAIN_EVENT, { async: true })`), derive from
  current state (re-read under a lock, in one transaction), and never trigger themselves. A few
  listeners sit with their module instead (chat, assistant, translation, the dispatcher agent); the
  dispatcher agent never schedules a run on its own events.
- HTTP controllers (`apps/api/src/http`) are thin: `parse(schema, body)` + one service call. The caller
  is `@CurrentActor()`.
- Errors have one body: `{ error: { code, message, issues? } }` with codes (`ApiErrorCode`)
  `invalid_input` 400, `unauthorized` 401, `forbidden` 403, `not_found` 404, `conflict` 409,
  `too_large` 413, `refused` 422, `idempotency_mismatch` 422, `too_many_requests` 429, `internal` 500,
  `unavailable` 502/503.
- The read side (`apps/api/src/read`) is queries only: `facts` → pure case views (`read/case-view/`,
  every sentence a template in `sentences.ts`) → thin services.
- Live updates are SSE (`apps/api/src/stream`): `/stream/ops` (every event with its refs) and
  `/stream/conversations/:id?audience=guest|staff`. The guest audience gets `GuestStreamEvent` only.
- Entities are one file per aggregate in `apps/api/src/entities/`, imported through `entities/index.ts`
  (the learning tables are defined in `learning/entities.ts` and re-exported there).
  Change a table → edit the entity → `pnpm db:migration` → commit the migration. Never edit an applied
  migration.
- `apps/api/src/env.ts` is the only place that reads `process.env` in the api. Front ends use `VITE_*`.
- NestJS is ESM: relative imports in `apps/api` need `.js` extensions.

## Access model

Sign-in is mocked: the console sends `x-staff-id` / `x-staff-name`, the owner portal `x-owner-id`.

- `AccessGuard` (`http/access.ts`) denies by default. A request without a staff id reaches only routes
  marked `Access.guest` (the guest app's) or `Access.public`; an owner only `Access.owner` or public
  routes; everything else is 401. A staff id that is not on file is 401.
- `?staff=` is accepted on GET/HEAD only (an EventSource or `<img>` cannot send headers).
- A partner manager's person sees only that manager's apartments and what hangs off them. Routes carry
  `Access` decorators (`owns` → 404 like a missing id, `manager`, `keep`, `platform`, `handler`,
  `none`, `external`). A test walks every route of `AppModule`.
- Cleaners and technicians sign in too but are external partners: only routes marked `Access.external`
  answer them, and only for their own jobs, those jobs' cases and apartments; a door code only while
  their job there is on. Everything else is 404.
- Who may decide (`domain/deciders.ts`): a lead of a team of the manager, within that manager. Guest
  Communication refunds within the manager's limit; above it only leads of Guest Experience and FinOps decide.
- Messages carry `audience`: `everyone`, `team` or `private` (with `privateTo`). Only `everyone` ever
  reaches the guest. Write `audience`, never `internal`. Ticket comments are another thing: they carry
  `internal` (team only) and never reach the guest; a comment that is not internal reaches the job's
  assignee (an owner's note on a decision is one).
- Door codes and Wi-Fi passwords live only in `access_code` (an apartment's own) and `lock_access_code`
  (a reservation's code on a smart lock), sealed with AES-256-GCM (`domain/secret-box.ts`, key
  `STAYFIX_SECRET_KEY`), read and written only via `domain/access-codes.ts`; never in an event, log or
  JSON column. The layers' team notes (`operationalInfo.notes`) are kept as the team wrote them and never
  reach a guest, the concierge or an owner; imported messages have their codes masked.

## Agents

- Agent tools never take ids: each run is bound to a conversation via `requestContext`; tools read it
  with `scopeOf(context)`.
- The concierge gets guest-safe data only (`GuestSafeContext`, `GuestCaseView`). Staff-side agents use
  `StaffDeps`. Guest-facing wording names roles ("a technician"), never teams; a playbook test enforces it.
- Tool traffic never reaches the guest: `tool-*` chunks are dropped, a `data-activity` label is sent.
- Agents never touch the database: tools call `AgentDeps`, which the api implements with its services.
- What to do lives in `packages/playbook`, not in prompts. Prompts say how to talk.
- There is no rules concierge. Without a model, or when the model fails before a word, the guest gets
  one fixed line ("a colleague will reply here, in an emergency call 112") and a colleague is called in.
  The danger check's playbook safety text is still sent as written.
- Default model `anthropic/claude-opus-5-5` (`STAYFIX_MODEL`); translation `STAYFIX_TRANSLATE_MODEL`
  (default `anthropic/claude-haiku-5-5`).
- Tests drive the real Mastra loop with `apps/api/test/mock-model.ts`.

## UI conventions

- Shared console pieces in `apps/ops/src/components/shell/`: `PrimaryButton`, `QuietButton`, `LINK`,
  `Row`, `Table`, `Status`, `TeamOnly`, `PanelTitle`, the panel split.
- Icons: Reicon through `@stayfix/ui/compound/icon` (add a named export there). No lucide.
- New shadcn components go into `packages/ui` (`pnpm dlx shadcn@latest add <name>` from there).
  App-specific components live in `apps/<app>/src/components` and import via `@/`.
- `VITE_FIXTURES=1` makes the console answer from `src/fixtures`; `?fixture=calm|empty|loading|offline`
  picks a scenario, `?fixture=design-<screen>` a design's sample data.
- The console follows `/stream/ops` once (`useOpsStream`); each event invalidates queries by
  `apps/ops/src/lib/invalidation.ts`.

## Commands

```bash
pnpm install
pnpm db:up && pnpm db:migrate && pnpm db:seed   # local Postgres, schema, mock data + demo work (no replayed situations)
pnpm dev                                        # all apps + package watchers
pnpm typecheck
pnpm db:test:init && pnpm test                  # api tests use a separate stayfix_test database (TEST_DB_NAME overrides)
pnpm build
pnpm audit:clickable                            # the console's controls in a real browser (DESIGN.md §3.6)
pnpm db:migration                               # after changing entities
```

pnpm 10, Node ≥ 22.17. One lockfile at the root.

## Gotchas

- Workspace packages export `@stayfix/source` → `src/*.ts` for the Vite apps and `dist/` for Node.
  Turbo builds packages before `dev`/`typecheck` of the api.
- The MikroORM CLI loads `src/mikro-orm.config.ts` through `tsx`.
- `routeTree.gen.ts` is generated by the TanStack Router plugin and committed so `tsc` works first.
- The seed moves every time by whole weeks so the pack's snapshot (`data/_meta.json`, a Saturday) lands in the current week.
- `STAYFIX_CLOCK` (`2026-11-28T09:55`, local to the pack's zone) starts the api's clock there and lets it
  run on (`clock.ts`); refused on the live service.
- Demo-only behaviour sits behind `DEMO_RESET` (on unless `off`): `POST /demo/*` (reset to the story,
  import the frozen situations from `data/stayfix/replays`, lock scenes), the console's Demo submenu
  in the person menu, and the guest app's demo door. Every demo world has one repair waiting for an
  owner's OK (`seed/owner-ask.ts`).
- Secrets never touch git. `.env` at the repo root (copy `.env.example`).
