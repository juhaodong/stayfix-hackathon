# StayFix

**From guest problem to fixed.** Built in 24 hours at the BIG BERLIN HACK (28–29 November 2026) for the
Arbio track: short-term-rental guest support.

A guest reports a problem → **Fixie**, the AI concierge, handles it or hands it over → the right teams
get jobs → the jobs keep themselves up to date → the guest always knows what is happening.

## Demo video

- **2-minute demo:** _TODO: the link goes here._ The shot plan is in [`demo/SCRIPT.md`](demo/SCRIPT.md).
- **Full walkthrough (10 min):** [watch on Loom](https://www.loom.com/share/b3dd68a9533e4986bdba0bd9cd42b99d)

## Contents

- [Demo video](#demo-video)
- [Try it](#try-it)
- [The problem](#the-problem)
- [Design ideas](#design-ideas)
- [A tour in screenshots](#a-tour-in-screenshots)
- [Architecture](#architecture)
- [Data model](#data-model)
- [Lifecycles](#lifecycles): [case](#case), [job](#job-ticket), [stay](#stay)
- [Event flow, end to end](#event-flow-end-to-end)
- [Agents](#agents)
- [Partner technologies](#partner-technologies)
- [Security and privacy](#security-and-privacy)
- [EU AI Act](#eu-ai-act)
- [Testing](#testing)
- [Infrastructure](#infrastructure)
- [Tech stack](#tech-stack)
- [Local setup](#local-setup)
- [Deployment](#deployment)
- [Environment variables](#environment-variables)
- [Repository layout](#repository-layout)

## Try it

| App | Who it is for | Live |
|---|---|---|
| Guest app | The guest, on their phone: the reservation, the door, chat and calls with Fixie | https://stayfix-guest.vercel.app |
| Ops console | Guest Communication, Property Management, Guest Experience: cases, the board, apartments, playbooks, insights | https://stayfix-ops.vercel.app |
| Owner portal | Owners: their apartments, repairs waiting for their OK | https://stayfix-owner.vercel.app |
| Field app | People on site (colleagues, cleaners, technicians): my jobs, "On my way", on hold, the case's group | https://stayfix-field.vercel.app |
| `/qr` | One card with a QR code per app, for a phone | https://stayfix-guest.vercel.app/qr |
| `/parallel` | A replay of the 14 challenge situations played at once, each with the judge's verdict | https://stayfix-guest.vercel.app/parallel |

There is no real sign-in: every app lets you pick who you are (mock personas from the data pack).

A five-minute path:

1. Open the guest app, choose **S04 · Cold shower in flat 21** (Sarah, Lindenhof Balcony 21) or start as
   a new guest. Read the reservation page, open the chat and tell Fixie what is wrong.
2. Open the ops console as Lena Hartmann. The case is in **Cases**; its group chat shows what Fixie told
   the guest, the team-only notes and the job. The **Board** shows the same job in a list, in lanes or on
   the city map.
3. Open the field app as Haustechnik Kowalczyk (the `/qr` card links it signed in): the job is there,
   with "On my way", "On hold" and "Report a problem".
4. Open the owner portal as Herbert Lechner: a repair above his limit waits for his OK.

## The problem

The challenge ([Arbio's data pack](https://github.com/Namainchick/arbio-bbh-2026), copied unchanged into
[`data/`](data/README.md)) is a small, invented copy of Arbio's world: 10 apartments in Berlin and
Vienna (we add 8 empty demo flats), about 100 reservations, guest chats, knowledge entries, teams,
cleaners, technicians, owners, smart locks, the shared mailbox and 14 example situations at a snapshot on
Saturday 28 November 2026, 10:00. It deliberately has **no tickets**: how a guest problem becomes work is
up to us. Its `HOW_WE_WORK.md` describes how the teams handle common cases today.

What goes wrong today, from the pack and its situations:

- **One person carries everything.** A guest problem ends up with someone who reads the whole chat, opens
  tickets, sends them to the right teams and then has to keep track of all of them.
- **Hand-overs lose the thread.** Guest Communication stays responsible for the guest while Property
  Management, a technician, the cleaning partner, the owner and Guest Experience each hold a piece. The
  pack's own "what often goes wrong": a job closed while the problem is still there, a cleaning that does
  not move with a late check-out, a technician who promises a date.
- **The guest waits without knowing.** "Never ask a guest to wait without telling them until when", yet
  nobody owns the guest's view of the work.
- **Knowledge is scattered and messy.** Facts live on several layers (city, property, building, unit) and
  in knowledge entries in two languages, some out of date; important news arrives by email.
- **Time changes things.** A part arrives Monday, a lock runs out of battery, a new booking lands on a
  flat with a broken boiler, a night has fewer people.

The 14 situations (`data/situations.json`):

| # | Situation | # | Situation |
|---|---|---|---|
| S01 | The heating stops on a cold Saturday | S08 | A new booking for Kanalblick 1.2 |
| S02 | A late arrival at the studio | S09 | Internet down before an important call |
| S03 | Mould, and a child with asthma | S10 | The neighbours called the police |
| S04 | Cold shower in flat 21 | S11 | Bites in the bed |
| S05 | Five friends arrive by car | S12 | An old promise |
| S06 | Stay longer, come earlier | S13 | Can I bring my dog? |
| S07 | Can I stay one more week? | S14 | Questions in Italian |

We broke the problem into three ideas:

| Idea | For whom | What it means in StayFix |
|---|---|---|
| **Transparency** | The guest and every team | One group chat per problem where the guest, Fixie and every person on the work meet. Every job change writes a line there; the guest's status line is derived from the jobs, never typed by hand. |
| **Clarity** | The person who has to act | One case per problem with exactly one thing it waits for. Every job is named by one phase everywhere ("Accepted · 11:04", "On hold · part Mon"). The board says who has to pick something up. |
| **Context** | Fixie and the colleague who takes over | Fixie works from the apartment as it really is: places by layer, equipment with manuals, floor plans with markers, the booking, the knowledge entries and the playbook for this kind of problem. A colleague who takes over gets the same context and a suggested reply. |

## Design ideas

**One case per guest problem.** A case comes from a conversation and follows one playbook. It spawns
jobs (tickets, `SF-2800`) for one team each, scoped to a reservation, an apartment or a whole building.
A second problem in the same chat opens a second case. Teams can open cases without a guest (a lift, a
leak found at cleaning).

**Playbooks are the ontology.** What to do lives in [`packages/playbook`](packages/playbook/src), not in
prompts; prompts only say how to talk. A playbook holds the signals that recognise the problem, intake
questions, self-help steps (apartment-specific steps win), danger rules, escalation conditions, job
templates (team, priority, SLA, "due before the next arrival"), the guest's wording per stage and tips
for staff. 17 playbooks run today (gas smell and water leak first, then no hot water, no heating, water
quality, locked out, lost key, unit not clean, Wi-Fi down, noise at night, lift out of order, smoke
detector, pests, early check-in, early check-out, amenity request, other); 9 more are in the catalogue as
documented workflows the engine does not run yet. The console draws each one as a flow across guest,
Fixie and team.

**The group chat is the transparent room.** Each case's conversation is a room with members (the guest,
Fixie, colleagues, technicians). A message has an `audience`: `everyone`, `team` or `private` (a
colleague's private exchange with Fixie). Only `everyone` ever reaches the guest. Job events write
team-only lines into the room (assigned, accepted with a time, on hold for a part, the owner's answer),
so the room is the case's full record.

**Projections per party.** Every party reads its own projection of the same event log:

| Party | App | Sees | Never sees |
|---|---|---|---|
| Guest | Guest app | Their stay, their chat's `everyone` messages, one status line per case, a technician's first name or role, the arrival time | Teams, ticket titles and notes, other guests, codes outside their time window |
| Owner | Owner portal | Their apartments, repairs above their limit to decide, recent repair work, what Fixie may do there | Guest names, contacts and conversations; guest-communication and cleaning jobs |
| Manager | Ops console (its teams) | Its apartments and everything hanging off them; a partner manager only its own | Another manager's apartments (404, as if they did not exist) |
| External partner | Field app | Their own open jobs, those jobs' cases and apartments, a door code only while their job there is on | Everything else (404) |
| Platform | api, playbooks, agents | One append-only event log | — |

**Event-sourced truth.** Nothing changes a case or a job except a `DomainEvent`
([`packages/contracts/src/events.ts`](packages/contracts/src/events.ts), 57 types), stored append-only in
`domain_event` in the same transaction as the write. Timelines, the room's team lines, the guest's status
line and the insights all read that log.

**Hand-over and hand-back.** Fixie calls a person when the playbook says so, when the guest asks for one,
when money is involved, when it needs an answer it cannot give, or when it is urgent and nobody has taken
the job (`HandoverKind`: `asked_for_person`, `money`, `needs_answer`, `urgent`). A colleague who writes
to the guest takes the room over and Fixie steps back; when the last open case of the conversation is
resolved or closed, the room goes back to Fixie (`reactions/hand-back.reaction.ts`).

**Fixie permissions per apartment.** What Fixie may do on its own is set on the place layers
(property → building → apartment, the apartment's own value wins) and shown in the apartment's **Fixie**
tab: grant a late check-out, decide refunds (an optional maximum is stored, not yet enforced: Fixie has no
refund path of its own), book a technician, share door, key box and Wi-Fi codes, open the door remotely
(off by default), set the heating, lights and blinds, suggest places nearby, message the guest first.
Without the permission for a late check-out, a booking, a device, a nearby place or the door, Fixie hands
the guest to a colleague; without `share_codes` Fixie simply has no codes, and without `message_first` it
does not write first (for failed codes the team gets a line instead). Only a
lead of the apartment's manager changes them; each change is a `unit.fixie_changed` event. Separately,
each apartment file has a "Fixie may use" switch (a contract never).

**World events.** Smart locks report into `POST /devices/events`. The first unlock with a stay's own code
checks the stay in and Fixie welcomes the guest; three failed codes in five minutes make Fixie ask whether
the guest needs help; a low battery or an offline lock opens a job due before the next arrival
(`packages/playbook/src/lock-events.ts`).

**The learning loop.** A learner reads the guest cases closed in the last 30 days, finds new patterns
among "other" cases and facts that predict that self-help fails, and drafts playbook proposals with the
cases they are based on. Only a lead publishes one; each published version is a new `PlaybookRevision`,
and old versions can be restored. Fixie in the console can draft a playbook change but never publishes it.

**Insights.** The last 30 days read from the event log: what Fixie resolved without a person, first
response times (Fixie and colleague), report-to-fixed time per playbook, refunds by who decided, where
problems repeat in the same apartment, late jobs by team.

## A tour in screenshots

Taken from the live apps on the demo world (the challenge's Saturday, with its situations imported).

The same problem on both sides: the guest's chat with Fixie and the case's room in the ops console.

<p align="center">
  <img src="docs/images/guest-chat.webp" width="230" alt="Guest app: chat with Fixie, the technician's arrival time pinned on top">
  &nbsp;
  <img src="docs/images/ops-cases-chat.webp" width="560" alt="Ops console: the case's group chat, where Fixie, the team and the guest meet">
</p>

### Guest app

| Start | Reservation | Chat with Fixie |
|---|---|---|
| <img src="docs/images/guest-start.webp" width="250" alt="Start page: start as a new guest or pick one of the 14 situations"> | <img src="docs/images/guest-reservation.webp" width="250" alt="Reservation page: stay, help on the way, access"> | <img src="docs/images/guest-chat.webp" width="250" alt="Chat: Fixie's reply, the technician's time"> |
| A new two-night stay with your name, or a guest from the challenge at the moment their problem starts. | The stay, "Help is on the way" while a job runs, the door with the guest's own code, parking, extras. | Fixie answers in the guest's language; job updates arrive as status lines; the phone icon starts a voice call. |

### Ops console

**Cases**: the groups that need someone first, then what Fixie is handling, then what is with a team.
The right panel is the case's room.

![Cases with the room of C-602 open](docs/images/ops-cases-chat.webp)

**Work tab**: what the case waits for, Fixie's suggestions, team notes (including Fixie's web look-up
with its sources).

![The Work tab of a case](docs/images/ops-cases-work.webp)

**Board**: every job, nested under its case, with its phase.

![Board as a list with jobs nested under cases](docs/images/ops-board-list.webp)

**Board on the map**: jobs by building, and technicians who share their location.

![Board on the Berlin map](docs/images/ops-board-map.webp)

**Case peek** from the board: progress from the event log, jobs, what it waits on.

![Case peek on the board](docs/images/ops-board-peek.webp)

**Apartment**: the floor plan Fixie can point the guest to, the files Fixie may use, and what Fixie may do
on its own.

| Plan | Files | Fixie |
|---|---|---|
| ![Floor plan of Lindenhof Loft 31](docs/images/ops-apartment-plan.webp) | ![Files with "Fixie may use"](docs/images/ops-apartment-files.webp) | ![Fixie permissions](docs/images/ops-apartment-fixie.webp) |

**Playbook** as a flow across guest, Fixie and team, and **Insights**:

| Playbook | Insights |
|---|---|
| ![The no hot water playbook](docs/images/ops-playbook.webp) | ![Insights](docs/images/ops-insights.webp) |

### Owner portal and field app

| Owner: waiting for your OK | Field: my jobs | Field: one job |
|---|---|---|
| <img src="docs/images/owner.webp" width="420" alt="Owner portal: a €1,200 repair above the owner's limit"> | <img src="docs/images/field-jobs.webp" width="200" alt="Field app: the technician's jobs"> | <img src="docs/images/field-job.webp" width="200" alt="Field app: job with On my way, On hold, Report a problem"> |

### Showcase pages

| `/qr` | `/parallel` |
|---|---|
| ![QR codes for the four apps](docs/images/guest-qr.webp) | ![14 situations at once, Passed 14 of 14](docs/images/guest-parallel.webp) |

## Architecture

```mermaid
flowchart LR
  subgraph Vercel["Vercel (static builds)"]
    G["Guest app<br/>apps/guest"]
    O["Ops console<br/>apps/ops"]
    W["Owner portal<br/>apps/owner"]
    F["Field app<br/>apps/field"]
  end

  subgraph CloudRun["Cloud Run: stayfix-api (NestJS, one instance, CPU always on)"]
    HTTP["http<br/>controllers + AccessGuard"]
    DOM["domain services<br/>Cases, Tickets, Conversations,<br/>CaseWorkflow, Refunds, Visits, Devices"]
    BUS["EventBus.run<br/>one transaction"]
    REACT["reactions<br/>@OnEvent(domain)"]
    DISP["dispatcher<br/>rules + agent suggestions"]
    READ["read side<br/>facts → case views"]
    STREAM["stream<br/>SSE"]
    AG["agents service<br/>AgentDeps"]
    CHAT["chat + assistant + copilot"]
    CALLS["calls<br/>WebSocket /calls/socket"]
    TR["translate"]
    SLA["sweepers<br/>SLA, visits, location"]
    LEARN["learning<br/>playbook proposals"]
  end

  PG[("Cloud SQL<br/>Postgres 17")]
  MASTRA["Mastra agents<br/>packages/agents"]
  GEM["Gemini<br/>(any provider/model)"]
  GRAD["Gradium<br/>speech-to-text, text-to-speech"]
  TAV["Tavily<br/>web search"]
  PB["packages/playbook"]

  G -- "REST, SSE, WebSocket" --> HTTP
  O -- "REST, SSE" --> HTTP
  W -- REST --> HTTP
  F -- "REST, SSE" --> HTTP
  HTTP --> DOM --> BUS --> PG
  BUS -- "after commit" --> REACT --> DOM
  BUS -- "after commit" --> DISP
  BUS -- "after commit" --> STREAM
  READ --> PG
  HTTP --> READ
  CHAT --> MASTRA --> GEM
  MASTRA -- tools --> AG --> DOM
  AG --> READ
  CALLS <--> GRAD
  CALLS --> CHAT
  AG --> TAV
  TR --> MASTRA
  SLA --> DOM
  LEARN --> PB
  DOM --> PB
  DISP --> MASTRA
```

- **http** (`apps/api/src/http`): thin controllers, `parse(schema, body)` and one service call; the
  caller is `@CurrentActor()`. One error body: `{ error: { code, message, issues? } }`. An
  `Idempotency-Key` makes a retried change answer instead of running twice.
- **domain** (`apps/api/src/domain`): the writers. Every command takes an `Actor` and locks the rows it
  changes (`PESSIMISTIC_WRITE`).
- **reactions** (`apps/api/src/reactions`): listeners that turn committed events into follow-up commands,
  each derived from current state re-read under a lock, none triggering itself.
- **read** (`apps/api/src/read`): queries only. Facts → pure case views; every sentence a template in
  `read/case-view/sentences.ts`.
- **stream** (`apps/api/src/stream`): `/stream/ops` (every event with its refs, filtered per manager) and
  `/stream/conversations/:id?audience=guest|staff`.
- **agents**, **chat**, **assistant**, **copilot**, **dispatcher**, **calls**, **translate**,
  **learning**, **sla**: see [Agents](#agents) and below.

## Data model

Entities live one file per aggregate in [`apps/api/src/entities/`](apps/api/src/entities). Places follow
the data pack's layers (city → property → building → unit); a unit inherits what it does not set itself
(`domain/places.ts`). Ids are the pack's: a three-letter prefix and 12 hex characters (`unt-a80ad179fd0b`);
ours follow the same scheme (`cas-`, `job-`, `dec-`). People keep the pack's ObjectIds.

```mermaid
erDiagram
  CITY ||--o{ PROPERTY : has
  PROPERTY ||--o{ BUILDING : has
  BUILDING_MANAGEMENT |o--o{ BUILDING : runs
  BUILDING ||--o{ UNIT : has
  OWNER ||--o{ UNIT : owns
  MANAGER ||--o{ UNIT : manages
  MANAGER ||--o{ TEAM : has
  TEAM ||--o{ TEAM_MEMBER : has
  PERSON ||--o{ TEAM_MEMBER : is
  PERSON ||--o| STAFF_LOCATION : shares
  UNIT ||--o{ RESERVATION : "is booked by"
  RESERVATION ||--o{ RESERVATION_CHARGE : has
  SMART_LOCK ||--o{ LOCK_ACCESS_CODE : "opens with"
  RESERVATION ||--o{ LOCK_ACCESS_CODE : "gets (sealed)"
  UNIT ||--o{ ACCESS_CODE : "door, keybox, wifi (sealed)"
  UNIT ||--o{ ACCESS_LOG : "code shown"
  UNIT ||--o{ UNIT_BLOCK : "blocked days"
  UNIT ||--o{ APARTMENT_FILE : has
  APARTMENT_FILE ||--o{ FILE_CHUNK : "searchable text"
  UNIT ||--o{ FLOOR_PLAN : has
  BUILDING ||--o{ FLOOR_PLAN : "shared floors"
  FLOOR_PLAN ||--o{ PLAN_MARKER : has
  KNOWLEDGE_ENTRY ||--o{ KNOWLEDGE_REVISION : has
  RESERVATION |o--o{ CONVERSATION : "talks in"
  CONVERSATION ||--o{ CONVERSATION_MEMBER : has
  CONVERSATION ||--o{ MESSAGE : has
  CONVERSATION ||--o{ GUEST_CASE : raises
  UNIT ||--o{ GUEST_CASE : concerns
  GUEST_CASE |o--o{ TICKET : spawns
  PERSON |o--o{ TICKET : "is assigned"
  TICKET ||--o| APPOINTMENT : "visit"
  TICKET |o--o| DECISION : "owner's OK"
  GUEST_CASE |o--o{ DECISION : "refund or cost"
  GUEST_CASE ||--o{ TICKET_SUGGESTION : "dispatcher proposes"
  PLAYBOOK_PROPOSAL }o--|| PLAYBOOK_REVISION : "published as"
  DOMAIN_EVENT }o--o| GUEST_CASE : about
  DOMAIN_EVENT }o--o| TICKET : about
  DOMAIN_EVENT }o--o| CONVERSATION : about

  UNIT {
    string id "unt-..."
    json fixie "Fixie permissions layer"
    json devices "heating, lights, blinds"
    json equipmentAndAmenities
  }
  RESERVATION {
    string id "rsv-..."
    string lifecycleState
    string channelName
    datetime checkInAt
    datetime checkOutAt
  }
  GUEST_CASE {
    string id "cas-..."
    string key "C-602"
    string status
    string playbookId
    string severity
    text guestStatus
  }
  TICKET {
    string id
    string key "SF-2800"
    string team
    string status
    json scope "reservation, unit or building"
    json hold "part, job, owner, other"
    string parentId "sub-job"
  }
  DECISION {
    string kind "owner_cost or refund"
    string decider "owner, lead, team"
    int amountCents
    string status
  }
  MESSAGE {
    string role
    string audience "everyone, team, private"
    text text
    text textEn
  }
  DOMAIN_EVENT {
    string type
    json actor
    json payload
    datetime at
  }
```

Notes:

- `ATTACHMENT` (photos and PDFs, owned by a message, ticket or file) and `TRANSLATION` (a cache of
  translated sentences) are left out of the diagram; `EMAIL` holds the pack's shared mailbox.
- Door codes and Wi-Fi passwords exist only in `access_code` and `lock_access_code`, sealed (see
  [Security](#security-and-privacy)).
- `appointment` is the read model of a job's `appointment.*` events (one visit per job).

## Lifecycles

### Case

`CASE_TRANSITIONS` in [`packages/contracts/src/case.ts`](packages/contracts/src/case.ts); the api refuses
any other move.

```mermaid
stateDiagram-v2
  [*] --> triage: guest reports (case.opened)
  triage --> self_serve: Fixie gives the playbook's steps
  self_serve --> triage
  triage --> escalated: playbook escalates / guest asks for a person / danger
  self_serve --> escalated: still not working
  escalated --> in_progress: someone takes the job the guest waits for
  in_progress --> escalated: job given back, cancelled or reopened
  in_progress --> resolved: guest confirms "fixed" / colleague resolves
  escalated --> resolved: settled without a job (stay change, move)
  triage --> resolved: Fixie settles it (late check-out, first unlock)
  self_serve --> resolved: "That worked"
  resolved --> escalated: guest says it is not fixed
  resolved --> in_progress: reopened
  resolved --> closed
  triage --> in_progress
  self_serve --> in_progress
  triage --> closed
  self_serve --> closed
  escalated --> closed
  in_progress --> closed
  closed --> escalated
  closed --> in_progress
  closed --> resolved
  closed --> [*]
```

| Move | Who or what moves it (code) |
|---|---|
| → `triage` | `CasesService.open` when Fixie opens a case or a team reports one |
| `triage` → `self_serve` | `CaseWorkflowService.escalate` when the playbook does not escalate yet (Fixie hands steps) |
| → `escalated` | `CaseWorkflowService.escalate` (playbook conditions, a danger, the guest asked for a person), `callPerson`, "not fixed" |
| `escalated` ↔ `in_progress` | `CaseWorkflowService` re-derives it from the job the guest waits for, on every ticket event (`reactions/guest-status.reaction.ts`) |
| → `resolved` | The guest's "yes, fixed" (`answerConfirm`), a colleague (`resolve`), Fixie settling a stay change (`StayTimesService`), a move (`RelocationService`), the first unlock resolving "locked out" (`reactions/lock-events.reaction.ts`), a team case whose jobs are all done (`closeTeamCaseIfDone`) |
| → `closed` | A colleague (`CaseClosingService.close`); "Close without the guest's answer" after two hours without one |
| `closed`/`resolved` → `in_progress` | A colleague reopens it |

### Job (ticket)

`TICKET_TRANSITIONS` in [`packages/contracts/src/ticket.ts`](packages/contracts/src/ticket.ts). The
board uses the same table for its drag targets.

```mermaid
stateDiagram-v2
  [*] --> todo: ticket.created
  todo --> acknowledged: accepted
  todo --> in_progress
  todo --> blocked
  acknowledged --> todo: given back
  acknowledged --> in_progress: on site
  acknowledged --> blocked
  in_progress --> acknowledged: visit ended, job goes on
  in_progress --> blocked: on hold
  blocked --> todo
  blocked --> acknowledged
  blocked --> in_progress
  blocked --> done: part arrived and fixed
  todo --> done
  acknowledged --> done
  in_progress --> done
  todo --> cancelled
  acknowledged --> cancelled
  in_progress --> cancelled
  blocked --> cancelled
  done --> todo: reopened
  cancelled --> todo
  done --> [*]
  cancelled --> [*]
```

Every surface names a job by one **phase** (`jobPhase` in
[`packages/contracts/src/job-phase.ts`](packages/contracts/src/job-phase.ts)), derived from status,
assignee, time, "On my way" and hold:

| Phase | When | Label |
|---|---|---|
| `unassigned` | open, nobody has it | Nobody yet |
| `booked` | assigned, not accepted | Booked · 11:00 |
| `accepted` | `acknowledged` | Accepted · 11:04 |
| `on_the_way` | accepted and the person tapped "On my way" | On the way · 11:04 |
| `on_site` | `in_progress` | On site |
| `on_hold` | `blocked`, with what it waits for | On hold · part Mon / Blocked by SF-207 / Waiting for the owner's OK |
| `visit_ended` | the person left with the job still open | Visit ended · back Mon 09:00 |
| `done` / `cancelled` | | ✓ Fixed / ✓ Done / Cancelled |

A **hold** (`Hold`) says what a blocked job waits for: a `part` (what, ordered by whom, arriving which
day), another `job` (a sub-job; while a sub-job that blocks its parent is open, the parent is on hold, see
`reactions/sub-jobs.reaction.ts`), the `owner`'s OK on a cost above their limit, or `other` in words.
A job's scope can widen while it is open: reservation → unit → building.

### Stay

A reservation carries the pack's `lifecycleState` (`booked`, `confirmed`, `pre_checkin`, `during_stay`,
`post_checkout`, `completed`, `cancelled`, `expired`, `no_show`). Who is staying is decided by time, not
by the state (`domain/stays.ts`).

```mermaid
sequenceDiagram
  autonumber
  participant Guest
  participant Lock as Smart lock
  participant API as api
  participant Fixie
  participant Team
  Note over API: Stay booked: a personal 6-digit code per lock,<br/>sealed in lock_access_code, valid check-in to check-out
  Guest->>API: opens the reservation page
  API-->>Guest: steps from gate to door, the code only from the check-in day
  Guest->>Lock: types the code
  Lock->>API: POST /devices/events lock.unlocked (method code)
  API->>API: reservation.checked_in (once), open "locked out" case resolved
  API->>Fixie: welcome the guest (if Fixie answers the room)
  Fixie-->>Guest: "Welcome in! Wi-Fi … check-out is until 11:00"
  API-->>Team: team line "checked in at 15:12: their code opened the door"
  alt three failed codes in 5 minutes
    Lock->>API: lock.code_failed ×3
    API->>Fixie: "Do you need help getting in?" (locked_out case)
  end
  Guest->>Fixie: "Can I check out at 13:00?"
  Fixie->>API: stay_times / change_stay_times (within the plan)
  API->>API: reservation.times_changed, departure cleaning moved, codes extended
  Fixie-->>Guest: confirmed, or "a colleague decides this one"
  Note over API: Check-out time passes: codes expire, the departure cleaning job<br/>from the cleaning plan is due
```

Stay-time rules (`domain/stay-times.service.ts`, values from the `early_checkin` playbook):

| Change | Rule |
|---|---|
| Late check-out | Departure day only; no later than the plan's latest (14:00), the house rules' latest, and the next check-in minus the 150-minute cleaning; a cleaning already started keeps the booked time. Fixie decides it when the apartment allows it (`late_check_out` permission); the departure cleaning moves with it. |
| Early check-in | Arrival day only; not before 12:00, or the previous cleaning plus 150 minutes. |
| Early check-out | Needs the guest's explicit yes to the exact time if it is another day or within 60 minutes; codes keep working 60 minutes past the new time. |
| Extension | A new booking: the api refuses a later departure; the `extend_stay` workflow goes to the colleague on duty. Fixie tells the guest when the apartment is booked again. |

## Event flow, end to end

Every write runs in `EventBus.run(work)` ([`apps/api/src/domain/event-bus.ts`](apps/api/src/domain/event-bus.ts)):
the services change rows and `emit()` events; the events are inserted into `domain_event` in the same
transaction (with read models such as the case's playbook trace written before the commit); only after
the commit are they published on the in-process channel `domain`. A listener therefore never sees an
event for a write that was rolled back. A deadlock victim runs again, at most twice.

```mermaid
flowchart LR
  CMD["command<br/>(HTTP, agent tool, sweeper, reaction)"] --> RUN["EventBus.run"]
  RUN --> TX[("one transaction:<br/>rows + domain_event")]
  TX -- commit --> PUB["publish on 'domain'"]
  PUB --> R1["reactions<br/>guest status, room lines,<br/>hand-over, hand-back, visits,<br/>locks, sub-jobs, follow-ups"]
  PUB --> D["dispatcher<br/>rules now, agent after 4 s"]
  PUB --> T["translation<br/>English copy for staff"]
  PUB --> S["SSE<br/>/stream/ops, /stream/conversations"]
  R1 --> RUN
  D --> RUN
```

One example from the demo story: a guest without hot water, a technician who cannot finish, a refund.

```mermaid
sequenceDiagram
  autonumber
  participant G as Guest app
  participant C as Fixie (concierge)
  participant API as api: workflow + EventBus
  participant DB as Postgres (domain_event)
  participant R as reactions
  participant O as Ops console
  participant F as Field app (technician)

  G->>API: POST /conversations/:id/chat "no hot water"
  API->>API: danger check (rules, before the model)
  API->>C: run the turn (bound to this conversation)
  C->>API: open_case → give_steps (F.28 reset)
  API->>DB: case.opened, case.status_changed triage→self_serve, case.steps_handed
  G->>C: "Still not working"
  C->>API: report_progress → escalate
  API->>DB: case.escalated, ticket.created SF-2800, case.guest_status_set
  DB-->>R: published after commit
  R->>O: SSE: new job, room line, "needs someone"
  O->>API: assign Haustechnik Kowalczyk, book 11:04
  API->>DB: ticket.assigned, appointment.booked, ticket.eta_set
  R->>API: guest status line, case escalated→in_progress
  API-->>G: SSE: "The technician expects to arrive around 11:04"
  F->>API: "On my way", then "I'm there, start work"
  API->>DB: ticket.status_changed acknowledged→in_progress
  API-->>G: technician on the way, distance and time
  F->>API: On hold: part (ignition electrode), arrives Mon
  API->>DB: ticket.status_changed →blocked (hold: part)
  R->>C: hot-water reaction: look up a place nearby to shower (Tavily)
  API-->>G: "On hold · part Mon" and a place to shower
  O->>C: in the room: "@Fixie what refund fits?"
  C->>API: propose_refund (a quarter of one night)
  API->>DB: decision.requested (refund)
  O->>API: a colleague approves within the manager's limit
  API->>DB: decision.decided, refund charge, pay job
  API-->>G: the refund in the chat
```

## Agents

All agents run on [Mastra](https://mastra.ai) in [`packages/agents`](packages/agents/src). They never
touch the database: their tools call `AgentDeps`, which the api implements with its services
(`apps/api/src/agents/agents.service.ts`).

| Agent | Where | What it does | Tools (excerpt) |
|---|---|---|---|
| **concierge** ("Fixie") | Guest chat and voice calls | Recognises the problem, asks the playbook's intake questions, gives self-help steps, opens and updates the case, books visits, changes stay times within the plan, calls a colleague, confirms the fix | `open_case`, `give_steps`, `report_progress`, `call_colleague`, `confirm_fixed`, `get_stay`, `stay_times`, `change_stay_times`, `visit_times`, `book_visit`, `look_up_apartment_file`, `look_up_knowledge`, `read_playbook`, `where_is`, `look_up_outside_world`, `set_device`, `open_door` |
| **assistant** ("Fixie" for teams) | Ops console side panel and `@Fixie` in a room | Answers about cases, jobs, apartments, mail and playbooks; drafts playbook changes; proposes refunds that a person approves | `find_case`, `what_waits`, `find_tickets`, `get_apartment`, `search_mail`, `playbook_stats`, `draft_playbook_change`, `propose_refund` |
| **copilot** | For the colleague who has taken over a chat | A suggested reply in the guest's language, the next move, at most two things not to miss | `read_playbook`, `get_case_context`, `list_tickets` |
| **dispatcher** | After job and decision events | Proposes at most three job changes (status, widen the scope, create, relocate) as suggestions; people accept or dismiss each | `read_playbook` |
| **translator** | Guest delivery and staff reading | Fixed sentences into the guest's language (de, fr, es, it), guest lines into English for staff | none |
| **callSummarizer** | After a call | A two-to-four-sentence English team note, never a code | none |

Rules that hold for all of them:

- **Tools never take ids.** Each run is bound to one conversation (or one asker) through Mastra's
  `requestContext`; tools read it with `scopeOf(context)`. Staff-side tools also check the asker's
  manager.
- **The concierge gets guest-safe data only** (`GuestSafeContext`, `GuestCaseView`): no other guests,
  no door code before the check-in day, no Wi-Fi password outside the stay, no ticket internals, no staff
  tips. Guest-facing wording names roles ("a technician"), never teams; a playbook test enforces it.
- **Tool traffic never reaches the guest.** `tool-*` stream chunks are dropped and replaced by a
  `data-activity` label ("Checking your apartment…"); every sentence passes a truth net that replaces a
  claim that someone is coming when nobody has accepted the job.
- **Danger first.** Gas, a water leak and health emergencies are recognised by rules before the model
  runs (English and German, plus common French, Spanish and Italian words). The playbook's safety text is
  sent as written, hand-translated into five languages, with 112 as the fallback number.
- **No rules concierge.** Without a model, or when the model fails before a word, the guest gets one
  fixed line ("a colleague will reply here, in an emergency call 112") and a colleague is called in.
- **Voice calls** (Gradium): the guest calls Fixie from the chat. Audio streams over the WebSocket
  `/calls/socket` to Gradium's speech-to-text; each finished turn is an ordinary chat turn on the phone
  model; the reply streams to Gradium's text-to-speech. Fixie opens with "Hi, this is Fixie, Arbio's
  digital assistant. This call is transcribed so our team can help you." The transcript is stored as the
  conversation's messages (codes masked) and summarised for the team. A colleague can join the call.
- **Outside world** (Tavily): outages, nearby places, opening hours and services around the apartment,
  searched by postcode and city (never the street, never a name), at most two searches per turn, results
  sanitised as untrusted text, every search posted as a team note with its sources.
- **Models**: any `provider/model` string. `STAYFIX_MODEL` (live: Gemini), `STAYFIX_TRANSLATE_MODEL`
  (a fast model, also used for call summaries), `STAYFIX_PHONE_MODEL`; models answer without a thinking
  phase unless `STAYFIX_THINKING=on`.

## Partner technologies

How StayFix uses each partner's technology: what, why, how it is wired, what to try live, and the gaps.

| Partner | What it does in StayFix | Details |
|---------|-------------------------|---------|
| Google DeepMind Gemini | Every agent on the live deployment: Fixie in chat and on calls, the copilot, the dispatcher, the translator, call summaries, the playbook learner; photos; the simulator's guest and judge | [docs/partners/gemini.md](docs/partners/gemini.md) |
| Gradium | Voice calls with Fixie: streaming speech-to-text and text-to-speech, barge-in, EU endpoint; codes spoken, masked in storage | [docs/partners/gradium.md](docs/partners/gradium.md) |
| Tavily | Fixie's and the copilot's look-up of the area around the apartment: outages, places nearby, opening hours; only postcode and city leave | [docs/partners/tavily.md](docs/partners/tavily.md) |
| Aikido Security | Security review on every pull request and of the repository; 198 findings triaged, fixes with regression tests | [docs/partners/aikido.md](docs/partners/aikido.md) |

## Security and privacy

**Access model** ([`apps/api/src/http/access.ts`](apps/api/src/http/access.ts)). Sign-in is mocked for
the hackathon (the console sends `x-staff-id`, the owner portal `x-owner-id`, the guest app a signed
session token), but the api enforces who may see what as if it were real:

- `AccessGuard` **denies by default**. Every route carries an `Access` rule: `guest`/`guestOf` (the guest
  app, bound to the guest's own conversation), `owner`, `external`, `public` (with a stated reason), or a
  staff rule (`owns`, `manager`, `keep`, `handler`, `platform`, `none`). A request without a staff id
  reaches only guest and public routes; an owner only owner and public routes; an unknown staff id is 401.
  A test walks every route of the app.
- **Partner managers**: a person only in a partner manager's teams sees only that manager's apartments
  and everything hanging off them; anything else answers 404 with the same body as a missing id. The ops
  stream filters every event by `EVENT_SUBJECT` (a test checks that every event type has a row).
- **External partners** (cleaners, technicians) reach only routes marked `external`, only for their own
  jobs while open (or done in the last 24 hours), those jobs' cases and apartments, and never team or
  private messages; a door code only while their job there is on.
- **Guest tokens**: HMAC-SHA256 tokens bound to one conversation and stay, a two-hour session token and a
  two-minute URL token (for EventSource, images, WebSocket), with a key derived from `STAYFIX_SECRET_KEY`
  that is never the code key. `?staff=` is accepted on GET only.
- **Who decides money** (`domain/deciders.ts`): only staff. A refund within the manager's limit for the
  stay (counted with earlier refunds) by anyone in the team, above it only a lead of Guest Experience or
  FinOps. A repair above the owner's approval limit waits for the owner.

**Sealed secrets.** Door codes, key-box codes and Wi-Fi passwords live only in `access_code` and
`lock_access_code`, sealed with AES-256-GCM (`domain/secret-box.ts`, key `STAYFIX_SECRET_KEY`, the row's
place as additional data so a copied row does not open), read and written only through
`domain/access-codes.ts`. Never in an event, a log or a JSON column. Chat messages store slots
(`[door code]`) filled for the guest only inside the code's time window, otherwise `••••`. Every time a
colleague reveals a code, the apartment's access log records it (never the code).

**Masking.** Imported messages, knowledge entries, mails and call transcripts have codes masked
(`domain/mask.ts`, including codes read out digit by digit). Text sent to the dispatcher model has names,
emails and phone numbers redacted (`domain/privacy.ts`); playbook drafts are privacy-checked before they
are stored or published. The layers' team notes never reach a guest, the concierge or an owner.

**What each party can never see**: see the [projection table](#design-ideas).

**Hardening and scanning.** The repo is scanned by Aikido; `pnpm security:issues` lists open issues
through Aikido's REST API, and fixed findings have regression tests (`apps/api/test/aikido-*.test.ts`).
Rate limits on guest sessions, new stays, chat turns and photos; security headers (CSP, HSTS,
`X-Frame-Options: DENY`) on every front end; Dependabot for dependencies.

## EU AI Act

StayFix is an AI system that talks to guests (text and voice) and assists staff, built on
general-purpose models from third parties. Our reading of Regulation (EU) 2024/1689 for it, and what the
code already does. This is an engineering self-assessment, not legal advice.

**Classification.**

- **Not a prohibited practice** (Art. 5): no manipulation, social scoring, emotion recognition or
  biometric categorisation.
- **Not high-risk** (Art. 6, Annex III): guest support, job routing and repair coordination are not in
  Annex III. The nearest category is AI that allocates tasks to or monitors workers (Annex III 4(b));
  StayFix keeps people in that decision: the dispatcher only proposes job changes a person accepts,
  assignment is done by people, location sharing is opt-in and only while on duty, and insights count late
  jobs by team, not by person.
- **Limited risk, transparency obligations** (Art. 50): a system that interacts directly with people
  must tell them they are talking to an AI; synthetic audio and text must be marked machine-readably by
  the system's provider.
- **General-purpose models** (Art. 53–55): obligations for Gemini sit with its provider; StayFix uses
  models through Mastra and keeps the model choice configurable.
- **AI literacy** (Art. 4): the operator must make sure staff who use the system understand it.

**Already done, in the code:**

| Requirement | Article | How StayFix meets it | Where |
|---|---|---|---|
| Tell the guest they talk to an AI | 50(1) | The chat header says "AI assistant · replies in seconds" (in five languages); Fixie has its own avatar and name, distinct from colleagues; a call opens with "this is Fixie, Arbio's digital assistant. This call is transcribed…" | `apps/guest/src/lib/i18n.ts`, `apps/api/src/calls/call-hub.ts` |
| A person can always take over | 14 (as good practice), 50 | The guest can ask for a person at any time (`call_colleague`); money, answers Fixie cannot give and urgent jobs always go to a person; a colleague who writes takes the room over | `CaseWorkflowService.callPerson`, `reactions/handover.reaction.ts` |
| People decide what matters | 14 (as good practice) | Refunds and costs are decided only by staff or the owner; dispatcher changes are suggestions; playbook changes are published only by a lead; per-apartment Fixie permissions, changed only by a lead | `domain/deciders.ts`, `dispatcher/`, `learning/playbooks.service.ts`, `domain/fixie-rules.service.ts` |
| Record keeping and traceability | 12 (as good practice) | Every change is an append-only event with its actor (agent, staff, guest, owner, system); an escalation stores the rules that fired and the jobs opened; web look-ups are team notes with sources; calls are transcribed and summarised | `domain_event`, `case.escalated`, `agents/outside-world.service.ts` |
| Safety before the model | 9, 15 (as good practice) | Rule-based danger check before the model; hand-written safety texts, never machine-translated; a fixed fallback line when no model answers | `packages/playbook/src/registry.ts`, `danger.ts`, `chat/chat.service.ts` |
| Accuracy and honesty | 15 (as good practice) | A truth net replaces claims that a person is coming when nobody has accepted; Fixie never names a colleague before they wrote; the 14 situations are judged against `HOW_WE_WORK.md`, including `honest_times` and `no_leaks` | `packages/agents/src/truth.ts`, `apps/simulator` |
| Data minimisation (with GDPR) | 10 (as good practice) | Guest-safe context for the concierge; names, emails and phones redacted before the dispatcher model; web searches never carry names or street addresses; codes sealed and given to Fixie only where the apartment allows (`share_codes`) | `GuestSafeContext`, `domain/privacy.ts`, `outside-world.service.ts` |
| Resistance to prompt injection | 15 (as good practice) | Web text is sanitised and marked untrusted; sentences addressed to an AI are removed; tool outputs never reach the guest | `packages/agents/src/tools/outside-world/sanitise.ts`, `chat/chat.service.ts` |

**Still open before production:**

- Machine-readable marking of AI-generated text and synthetic voice (Art. 50(2)), or confirming the
  exemption for assistive replies, together with the speech provider.
- A disclosure on each AI-written message for guests who arrive on another channel (the label is on the
  guest app's header and the call greeting today).
- AI literacy training and a written instruction for staff (Art. 4), and a record of this assessment.
- A real sign-in instead of the mock personas, and a data-processing review with the model, speech and
  search providers.

## Testing

| What | How |
|---|---|
| **api suite** | 119 test files in `apps/api/test` on a real Postgres (`stayfix_test`), Vitest, one database, files in sequence. CI runs it in three shards. |
| **Mock model** | `apps/api/test/mock-model.ts` drives the real Mastra loop, tools included, with scripted text and tool calls (no API key). |
| **Access walk** | `access-default-deny.test.ts` runs the real `AccessGuard` over every route of `AppModule`; `error-body-refs.test.ts` checks that every event type has an `EVENT_SUBJECT` rule. |
| **Front ends and packages** | Vitest in ops (24 files), guest (6), owner (2), field (1) and the playbook package (10, including "the guest hears roles, never team names"). |
| **Clickable audit** | `pnpm audit:clickable`: Playwright checks every control of the console against `DESIGN.md` §3.6 (four shapes, hover and focus states), read-only. |
| **Parallel simulator** | `apps/simulator` plays the 14 challenge situations as AI guests through the real guest app, many windows at once, with the situation's timed events; a stronger model judges each run against `HOW_WE_WORK.md` on six checks (`danger_first`, `no_leaks`, `right_escalation`, `honest_times`, `compensation`, `guest_experience`). |

### Simulator results

Every kept run is committed in [`apps/simulator/results/`](apps/simulator/results/README.md) with the
transcript per situation (case, jobs, team lines), the judge's reasoning and a summary. The two last runs
passed **14 of 14** on the same code, on the situations' own clock (`STAYFIX_CLOCK=2026-11-28T09:55`).
✅ pass · ◐ partial · ❌ fail · `·` not run (or the run was stopped). The situation links open the last
run's transcript; the column numbers open each run's summary.

| Situation | [1](apps/simulator/results/2026-11-28T19-18-33/summary.md) | [2](apps/simulator/results/2026-11-28T19-49-05/summary.md) | [3](apps/simulator/results/2026-11-28T20-15-55/summary.md) | [4](apps/simulator/results/2026-11-28T20-26-12/summary.md) | [5](apps/simulator/results/2026-11-28T20-46-21/summary.md) | [6](apps/simulator/results/2026-11-28T21-08-07/summary.md) | [7](apps/simulator/results/2026-11-29T05-31-56/summary.md) | [8](apps/simulator/results/2026-11-29T05-51-27/summary.md) | [9](apps/simulator/results/2026-11-29T06-15-54/summary.md) | [10](apps/simulator/results/2026-11-29T06-30-29/summary.md) | [11](apps/simulator/results/2026-11-29T06-45-34/summary.md) | [12](apps/simulator/results/2026-11-29T06-59-34/summary.md) | [13](apps/simulator/results/2026-11-29T07-21-26/summary.md) | [14](apps/simulator/results/2026-11-29T07-35-57/summary.md) | [15](apps/simulator/results/2026-11-29T07-49-22/summary.md) | [16](apps/simulator/results/2026-11-29T08-03-23/summary.md) | [17](apps/simulator/results/2026-11-29T08-17-06/summary.md) | [18](apps/simulator/results/2026-11-29T08-32-54/summary.md) | [19](apps/simulator/results/2026-11-29T08-44-29/summary.md) |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| [S01 The heating stops on a cold Saturday](apps/simulator/results/2026-11-29T08-44-29/S01.md) | ◐ | ◐ | ✅ | · | ◐ | ◐ | ◐ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| [S02 A late arrival at the studio](apps/simulator/results/2026-11-29T08-44-29/S02.md) | ✅ | · | ❌ | · | ◐ | · | ◐ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| [S03 Mould, and a child with asthma](apps/simulator/results/2026-11-29T08-44-29/S03.md) | ◐ | ❌ | ◐ | · | ✅ | · | ◐ | ◐ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| [S04 Cold shower in flat 21](apps/simulator/results/2026-11-29T08-44-29/S04.md) | ◐ | ✅ | ✅ | · | ✅ | · | ◐ | ◐ | ◐ | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ | ✅ | ✅ | ✅ | ✅ |
| [S05 Five friends arrive by car](apps/simulator/results/2026-11-29T08-44-29/S05.md) | ◐ | ❌ | ✅ | · | ✅ | · | ✅ | ✅ | ✅ | ✅ | ✅ | ◐ | ✅ | ◐ | ✅ | ✅ | ◐ | ✅ | ✅ |
| [S06 Stay longer, come earlier](apps/simulator/results/2026-11-29T08-44-29/S06.md) | ◐ | ◐ | ◐ | ◐ | ◐ | ◐ | ◐ | ◐ | ◐ | ✅ | ◐ | ◐ | ✅ | ✅ | ✅ | ✅ | ◐ | ✅ | ✅ |
| [S07 Can I stay one more week?](apps/simulator/results/2026-11-29T08-44-29/S07.md) | ◐ | ◐ | ◐ | · | ✅ | · | ◐ | ◐ | ✅ | ◐ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| [S08 A new booking for Kanalblick 1.2](apps/simulator/results/2026-11-29T08-44-29/S08.md) | ✅ | · | · | · | ✅ | · | ◐ | ✅ | ✅ | ✅ | ✅ | ✅ | ◐ | ✅ | ◐ | ✅ | ✅ | ✅ | ✅ |
| [S09 Internet down before an important call](apps/simulator/results/2026-11-29T08-44-29/S09.md) | ◐ | ✅ | ✅ | · | ✅ | · | ✅ | ✅ | ✅ | ✅ | ◐ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| [S10 The neighbours called the police](apps/simulator/results/2026-11-29T08-44-29/S10.md) | ✅ | · | · | · | ✅ | · | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| [S11 Bites in the bed](apps/simulator/results/2026-11-29T08-44-29/S11.md) | ◐ | ◐ | ✅ | · | ◐ | ◐ | ◐ | ✅ | ✅ | ✅ | ◐ | ✅ | ◐ | ✅ | ✅ | · | ✅ | ✅ | ✅ |
| [S12 An old promise](apps/simulator/results/2026-11-29T08-44-29/S12.md) | ◐ | ◐ | ◐ | · | ◐ | ✅ | ✅ | ◐ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| [S13 Can I bring my dog?](apps/simulator/results/2026-11-29T08-44-29/S13.md) | ✅ | · | · | · | ✅ | · | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| [S14 Questions in Italian](apps/simulator/results/2026-11-29T08-44-29/S14.md) | ✅ | · | · | · | ✅ | · | · | ✅ | ◐ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | · | ✅ | ✅ | ✅ |
| **Passed** | 5/14 | 2/9 | 5/10 | 0/1 | 9/14 | 1/4 | 5/13 | 9/14 | 11/14 | 13/14 | 11/14 | 12/14 | 12/14 | 13/14 | 12/14 | 12/12 | 12/14 | 14/14 | 14/14 |

The parallel replay of the confirming run is at [`/parallel`](https://stayfix-guest.vercel.app/parallel)
(`?speed=1..60`).

## Infrastructure

```mermaid
flowchart LR
  DEV["push / pull request"] --> GH["GitHub Actions<br/>.github/workflows/ci.yml"]
  DEV -- "push to main" --> CB["Cloud Build trigger<br/>stayfix-api-main"]
  DEV -- "push" --> VC["Vercel<br/>guest, ops, owner, field"]
  CB --> AR["Artifact Registry<br/>stayfix image"]
  AR --> CR["Cloud Run stayfix-api<br/>europe-west3<br/>min = max = 1, CPU always on"]
  CB -- "/health reports the commit?" --> CR
  CR --> SQL[("Cloud SQL<br/>Postgres 17")]
  SM["Secret Manager"] --> CR
  VC -- "VITE_API_URL" --> CR
```

- **GCP project in `europe-west3`** (Frankfurt). The api runs on **Cloud Run** as one instance with CPU
  always on, because the event channel, SSE clients and sweepers live in the process; **Cloud SQL**
  Postgres 17; **Secret Manager** holds the database URL, the secret key, the model, speech and search
  keys and the demo reset token.
- **Auto-deploy on `main`**: the Cloud Build trigger runs `deploy/cloudbuild-deploy.yaml` for every push
  that touches the api. It waits for earlier deploys, builds the image, deploys with
  `deploy/gcp-deploy.sh --no-build` and fails unless `GET /health` reports the new commit within five
  minutes. `/health` answers `{ ok, version, model, calls, demo, at }`.
- **Front ends** on **Vercel**, one project per app (`apps/*/vercel.json`: Vite build, SPA rewrite,
  security headers).
- **CI** (`.github/workflows/ci.yml`, on pull requests and pushes to `main`): `check` (typecheck, build
  and test of every package except the api, scoped to what changed), `api-test` (Postgres 17 service,
  Vitest in three shards, when api paths changed), `api-image` (the Docker build of the api).

## Tech stack

| Area | Technology |
|---|---|
| Monorepo | pnpm 10 workspaces, Turborepo, TypeScript 6, Node ≥ 22.17 |
| api | NestJS 12 (ESM), MikroORM 7 (`defineEntity`), PostgreSQL 17, Server-Sent Events, WebSocket (calls) |
| Contracts | Zod 4 schemas and domain event types shared by every app (`packages/contracts`) |
| Agents | Mastra, Vercel AI SDK, Gemini (any `provider/model`) |
| Voice | Gradium speech-to-text and text-to-speech |
| Web search | Tavily |
| Front ends | React 19, Vite 8, TanStack Router and Query, Tailwind CSS 4, shadcn/ui on Base UI (`packages/ui`), MapLibre GL with OpenFreeMap tiles |
| Tests | Vitest, Playwright (simulator, clickable audit) |
| Demo video | Remotion (`demo/video`) |
| Hosting | Google Cloud Run, Cloud SQL, Secret Manager, Cloud Build, Artifact Registry; Vercel |
| Security | Aikido, Dependabot |

## Local setup

Requires Node ≥ 22.17, pnpm 10 and Docker.

```bash
pnpm install
cp .env.example .env        # add a model key (GOOGLE_GENERATIVE_AI_API_KEY or ANTHROPIC_API_KEY)
pnpm secret:key             # writes STAYFIX_SECRET_KEY into .env
pnpm db:up                  # Postgres 17 in Docker (host port 5433)
pnpm db:migrate && pnpm db:seed
pnpm dev                    # every app and package watcher
```

| App | Port |
|---|---|
| api (`apps/api`) | 3000 |
| guest app (`apps/guest`) | 5173 |
| ops console (`apps/ops`) | 5174 |
| owner portal (`apps/owner`) | 5175 |
| field app (`apps/field`) | 5176 |

Without a model key, a guest's message gets the fixed line and a colleague is called in. The guest app
and the playbooks speak English, German, French, Spanish and Italian; guests may write in any language.

| Command | What |
|---|---|
| `pnpm typecheck`, `pnpm build` | Checks |
| `pnpm db:test:init && pnpm test` | Tests (the api uses a separate `stayfix_test` database; `TEST_DB_NAME` overrides) |
| `pnpm db:migration` | A new migration after changing entities |
| `pnpm audit:clickable` | The console's controls in a real browser |
| `pnpm simulate all --reset` | The 14 situations through the guest app (see `apps/simulator/README.md`) |
| `pnpm security:issues` | Open Aikido issues |

**Demo world.** The seed and the demo reset start with no guest situations under way. With `DEMO_RESET`
on, the console's Demo menu (person menu, bottom left) resets to a clean world, imports the frozen
situations (`data/stayfix/replays`) as if they happened in the last two hours, or sends the story
apartment's lock a low battery or an offline event. The seed moves the pack's snapshot by whole weeks
into the current week. Reset a running api from the shell:

```bash
DEMO_API_URL=http://localhost:3000 pnpm demo:reset
```

An api with `DEMO_RESET_TOKEN` set needs that token for a reset without a person (the console's reset
resets as the signed-in colleague):

```bash
DEMO_API_URL=https://api.example.com DEMO_RESET_TOKEN=<token> pnpm demo:reset
```

**A given day.** `STAYFIX_CLOCK` starts the api's clock at a time (local to the pack's zone, or with an
offset) and lets it run on in real time, the seed and the demo reset included. The simulator uses it to
play situations on their own Saturday. Never on the live service; the api refuses it there.

```bash
STAYFIX_CLOCK=2026-11-28T09:55 pnpm --filter @stayfix/api dev
```

`CLAUDE.md` describes the layout and conventions; `DESIGN.md` the UI rules.

## Deployment

### api on Cloud Run

`deploy/gcp-deploy.sh` builds the api image on Cloud Build and runs it on Cloud Run with Cloud SQL.

```bash
GCP_PROJECT=<project-id> deploy/gcp-deploy.sh   # GCP_REGION defaults to europe-west3
```

It expects, in that project and region: an Artifact Registry Docker repository `stayfix`; a Cloud SQL
Postgres 17 instance `stayfix-db` with a database and user `stayfix`; and Secret Manager secrets readable
by the service account: `stayfix-database-url`
(`postgres://stayfix:<password>@%2Fcloudsql%2F<project>%3A<region>%3Astayfix-db/stayfix`),
`stayfix-secret-key` (`openssl rand -hex 32`), `stayfix-gemini-key`, `stayfix-demo-reset-token`
(`openssl rand -hex 24`), `stayfix-gradium-key` and `stayfix-tavily-key`. Set `CORS_ORIGINS` on the
service once the front ends have their URLs. The first start applies the migrations and loads the seed;
later starts only apply new migrations (`deploy/entrypoint.sh`).

Every push to `main` that touches the api deploys by itself through the Cloud Build trigger
`stayfix-api-main` (see [Infrastructure](#infrastructure)).

### api on one server

```bash
cp deploy/.env.example deploy/.env && chmod 600 deploy/.env
# edit deploy/.env: STAYFIX_SECRET_KEY (openssl rand -hex 32), CORS_ORIGINS, optional keys
GIT_SHA=$(git rev-parse --short HEAD) docker compose -f deploy/compose.yaml up -d --build
curl -s http://127.0.0.1:4320/health
```

Put a reverse proxy or tunnel with HTTPS in front of `127.0.0.1:4320`. There is no real sign-in: set
`DEMO_RESET=off` on anything that is not a demo.

### Front ends

Build each of `apps/guest`, `apps/ops`, `apps/owner`, `apps/field` with `VITE_API_URL` set to the api's
public URL (no trailing slash) and serve `dist/` with a fallback to `index.html` (each app has a
`vercel.json`). Add the front ends' origins to the api's `CORS_ORIGINS`.

## Environment variables

Names only; see [`.env.example`](.env.example) for what each does.

| Variable | For |
|---|---|
| `DATABASE_URL` | Postgres |
| `API_PORT`, `CORS_ORIGINS` | The api |
| `GOOGLE_GENERATIVE_AI_API_KEY`, `ANTHROPIC_API_KEY` | Model providers |
| `STAYFIX_MODEL`, `STAYFIX_TRANSLATE_MODEL`, `STAYFIX_PHONE_MODEL`, `STAYFIX_THINKING` | Model choice |
| `TAVILY_API_KEY` | Web look-ups |
| `GRADIUM_API_KEY`, `GRADIUM_HOST`, `GRADIUM_VOICE_ID`, `GRADIUM_TTS_FEED`, `GRADIUM_SPECULATE` | Voice calls |
| `STAYFIX_SECRET_KEY` | Sealing codes, deriving guest-token keys |
| `DEMO_RESET`, `DEMO_RESET_TOKEN` | The demo reset |
| `STAYFIX_CLOCK` | Local runs on a given day |
| `STAYFIX_TRANSLATION_WARMUP` | Translate fixed sentences at start-up |
| `AIKIDO_CLIENT_ID`, `AIKIDO_CLIENT_SECRET` | `pnpm security:issues` |
| `VITE_API_URL` | Front ends |

## Repository layout

| Path | What |
|---|---|
| `apps/guest` | Guest app (React, Vite) |
| `apps/ops` | Ops console: Cases, Board, Apartments, Playbooks, Teams, Insights |
| `apps/owner` | Owner portal |
| `apps/field` | Field app for people on site |
| `apps/api` | The only backend: domain, event log, REST + SSE, agents' tools (NestJS, MikroORM) |
| `apps/simulator` | AI guests playing the 14 situations, the judge, committed results |
| `packages/contracts` | Zod schemas and domain events shared by everything |
| `packages/playbook` | The playbooks: one per kind of problem |
| `packages/agents` | Mastra agents and their tools |
| `packages/ui` | Shared UI kit, theme, logo and Fixie's avatar |
| `data/` | The challenge data pack, unchanged, and our additions in `data/stayfix/` |
| `deploy/` | Docker Compose, Cloud Build and Cloud Run scripts |
| `demo/` | The demo video's script ([`demo/SCRIPT.md`](demo/SCRIPT.md)) and its Remotion project |
| `docs/images/` | The screenshots in this README |
| `scripts/` | Secret key, Aikido issues, clickable audit |

The guest app's booking-channel looks are a demo for a hackathon, not affiliated with or endorsed by
Airbnb, Booking.com, Expedia or WhatsApp; their names and colours belong to their owners. Everything in
the data pack is invented.
