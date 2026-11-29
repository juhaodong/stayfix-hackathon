# StayFix

From guest problem to fixed. Built for Arbio's hackathon challenge.

- **Guest app** — chat with an agent that actually fixes the problem, or gets the right people moving.
- **Ops console** — cases as group chats and a board of jobs that keep themselves up to date, with an assistant for the person who takes over.
- **Owner portal** — owners see their apartments and decide on repairs above their limit.
- **Field app** — a phone app for the people on site (employees, cleaners, technicians): my jobs, "on my way", report a problem, the case's group chat, my day.

All of them read one **playbook**: what to do in each kind of case.

## Setup

Requires Node ≥ 22.17, pnpm 10 and Docker.

```bash
pnpm install
cp .env.example .env        # optional: a model key (ANTHROPIC_API_KEY or GOOGLE_GENERATIVE_AI_API_KEY)
pnpm secret:key             # writes STAYFIX_SECRET_KEY into .env
pnpm db:up                  # Postgres in Docker
pnpm db:migrate && pnpm db:seed
pnpm dev
```

| App | Port |
|---|---|
| api (`apps/api`) | 3000 |
| guest app (`apps/guest`) | 5173 |
| ops console (`apps/ops`) | 5174 |
| owner portal (`apps/owner`) | 5175 |
| field app (`apps/field`) | 5176 |

Fixie needs a model key: without one, a guest's message gets a fixed line and a colleague is called in.

The guest app and the playbooks speak English, German, French, Spanish and Italian; guests may write in
any language. The danger safety net (gas, water coming through) recognises English and German, plus
common French, Spanish and Italian words.

The guest app's booking-channel looks are a demo for a hackathon, not affiliated with or endorsed by
Airbnb, Booking.com, Expedia or WhatsApp; their names and colours belong to their owners.

Tests: `pnpm db:test:init && pnpm test`. Checks: `pnpm typecheck`, `pnpm build`.

The seed and the demo reset start with no guest situations under way. With `DEMO_RESET` on, the
console's Demo menu (bottom left) resets to a clean world, or resets and adds the frozen situations
(`data/stayfix/replays`) as if they happened in the last two hours; Loft 31 stays clean for the story.

Reset a running api to the demo's starting point (needs `DEMO_RESET` on):

```bash
DEMO_API_URL=http://localhost:3000 pnpm demo:reset
```

An api with `DEMO_RESET_TOKEN` set accepts a reset without a person only with that token; pass it the same way
(the console's reset needs no token: it resets as the colleague signed in):

```bash
DEMO_API_URL=https://api.example.com DEMO_RESET_TOKEN=<token> pnpm demo:reset
```

To run on a given day (a situation at its own time, for the simulator), start the api with
`STAYFIX_CLOCK`: its now starts there and runs on in real time, the seed and the demo reset included.
A local time is in the pack's zone. Never set it on the live service; the api refuses it there.

```bash
STAYFIX_CLOCK=2026-11-28T09:55 pnpm --filter @stayfix/api dev
```

`CLAUDE.md` describes the layout and conventions; `DESIGN.md` the UI rules.

## Deploy

The api and its Postgres run on one server with Docker Compose; the three front ends are static
builds (any static host, e.g. Vercel; each app has a `vercel.json`).

### api

```bash
cp deploy/.env.example deploy/.env && chmod 600 deploy/.env
# edit deploy/.env: STAYFIX_SECRET_KEY (openssl rand -hex 32), CORS_ORIGINS, optional keys
GIT_SHA=$(git rev-parse --short HEAD) docker compose -f deploy/compose.yaml up -d --build
curl -s http://127.0.0.1:4320/health
```

The first start applies the migrations and loads the seed; later starts only apply new migrations.
Put a reverse proxy or tunnel with HTTPS in front of `127.0.0.1:4320`. After changing `deploy/.env`,
run `docker compose -f deploy/compose.yaml up -d` again.

- There is no real sign-in: the personas are mock sign-ins. Set `DEMO_RESET=off` on anything that
  is not a demo.

### api on Cloud Run

`deploy/gcp-deploy.sh` builds the api image on Cloud Build and runs it on Cloud Run with Cloud SQL:
one instance with CPU always on (the event channel, SSE and the sweepers live in the process).

```bash
GCP_PROJECT=<project-id> deploy/gcp-deploy.sh   # GCP_REGION defaults to europe-west3
```

Every push to `main` that touches the api deploys by itself: the Cloud Build trigger
`stayfix-api-main` (global, connected through the Cloud Build GitHub App) runs
`deploy/cloudbuild-deploy.yaml` as the Compute Engine default service account. It builds the image,
runs `deploy/gcp-deploy.sh --no-build`, and fails unless `/health` reports the commit. Deploys run
one at a time in push order. Its build log is in Cloud Build → History.

It expects, in that project and region:

- an Artifact Registry Docker repository `stayfix`;
- a Cloud SQL Postgres 17 instance `stayfix-db` with a database and user `stayfix`;
- Secret Manager secrets, readable by the Cloud Run service account:
  `stayfix-database-url` (`postgres://stayfix:<password>@%2Fcloudsql%2F<project>%3A<region>%3Astayfix-db/stayfix`),
  `stayfix-secret-key` (`openssl rand -hex 32`), `stayfix-gemini-key` (a Gemini API key),
  `stayfix-demo-reset-token` (`openssl rand -hex 24`), `stayfix-gradium-key` (a Gradium API key, for phone calls) and `stayfix-tavily-key` (a Tavily API key, for Fixie's
  look-ups of places and outages near the apartment).

Set `CORS_ORIGINS` on the service once the front ends have their URLs
(`gcloud run services update stayfix-api --update-env-vars ...`).

### Front ends

Build each of `apps/guest`, `apps/ops`, `apps/owner` with `VITE_API_URL` set to the api's public
URL (no trailing slash) and serve `dist/` with a fallback to `index.html`. Add the front ends'
origins to the api's `CORS_ORIGINS`.
