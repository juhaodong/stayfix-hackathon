#!/bin/sh
# Start-up of the api container (apps/api/Dockerfile): wait for Postgres, apply migrations, load the
# seed until one has finished (the seed_state row, written last), then run the api.
# A restart after a finished seed never wipes or re-seeds: POST /demo/reset is the only way back to the demo's start.
set -eu
cd /app/apps/api

pnpm exec tsx src/db-state.ts wait
pnpm run db:migrate

state=$(pnpm exec tsx src/db-state.ts empty)
state=$(printf "%s\n" "$state" | tail -n 1)
if [ "$state" = "empty" ]; then
  # First start, or a first seed that was stopped half-way: seed.ts truncates first, so it starts over.
  echo "no finished seed: loading the seed from the start"
  pnpm run db:seed
else
  echo "seed finished earlier: no seed"
fi

echo "starting the api, version ${GIT_SHA:-dev}"
exec node dist/main.js
