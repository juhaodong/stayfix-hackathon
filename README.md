# StayFix

From guest problem to fixed. Built for Arbio's hackathon challenge.

- **Guest app** — chat with an agent that actually fixes the problem, or gets the right people moving.
- **Ops console** — cases as group chats and a board of jobs that keep themselves up to date, with an assistant for the person who takes over.
- **Owner portal** — owners see their apartments and decide on repairs above their limit.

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

Without a model key the guest concierge runs on rules and the whole demo works offline.

The guest app and the playbooks speak English, German, French, Spanish and Italian; guests may write in
any language. The danger safety net (gas, water coming through) recognises English and German, plus
common French, Spanish and Italian words.

Tests: `pnpm db:test:init && pnpm test`. Checks: `pnpm typecheck`, `pnpm build`.

Reset a running api to the demo's starting point (needs `DEMO_RESET` on):

```bash
DEMO_API_URL=http://localhost:3000 pnpm demo:reset
```

An api with `DEMO_RESET_TOKEN` set accepts the reset only with that token; pass it the same way:

```bash
DEMO_API_URL=https://api.example.com DEMO_RESET_TOKEN=<token> pnpm demo:reset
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

### Front ends

Build each of `apps/guest`, `apps/ops`, `apps/owner` with `VITE_API_URL` set to the api's public
URL (no trailing slash) and serve `dist/` with a fallback to `index.html`. Add the front ends'
origins to the api's `CORS_ORIGINS`.
