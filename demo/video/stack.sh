#!/usr/bin/env bash
# A local stack of its own for recording: own database and ports, keys from the repo's .env.
#   demo/video/stack.sh up      build packages, migrate, seed, start api + four front ends
#   demo/video/stack.sh down    stop them
set -euo pipefail
cd "$(dirname "$0")/../.."
ROOT=$PWD
WORK=$ROOT/demo/video/.work
mkdir -p "$WORK/logs"

ENV_FILE=${ENV_FILE:-$(git rev-parse --path-format=absolute --git-common-dir)/../.env}
VIDEO_DB=${VIDEO_DB:-stayfix_video}
V_API=${VIDEO_API_PORT:-3500}
V_GUEST=${VIDEO_GUEST_PORT:-5573}
V_OPS=${VIDEO_OPS_PORT:-5574}
V_OWNER=${VIDEO_OWNER_PORT:-5575}
V_FIELD=${VIDEO_FIELD_PORT:-5576}

load_env() {
  set -a
  # shellcheck disable=SC1090
  [ -f "$ENV_FILE" ] && . "$ENV_FILE"
  set +a
  local base=${DATABASE_URL:-postgres://stayfix:stayfix@localhost:5441/stayfix}
  export DATABASE_URL=${base%/*}/$VIDEO_DB
  export API_PORT=$V_API VITE_API_URL=http://localhost:$V_API DEMO_RESET=on CORS_ORIGINS=
  unset DEMO_RESET_TOKEN
}

down() {
  for p in "$V_API" "$V_GUEST" "$V_OPS" "$V_OWNER" "$V_FIELD"; do
    for pid in $(lsof -tiTCP:"$p" -sTCP:LISTEN || true); do
      case "$(lsof -a -p "$pid" -d cwd -Fn | sed -n 's/^n//p')" in "$ROOT"/*) kill "$pid" 2>/dev/null || true ;; esac
    done
  done
  [ -f "$WORK/pids" ] && xargs kill 2>/dev/null < "$WORK/pids" || true
  rm -f "$WORK/pids"
}

wait_for() {
  for _ in $(seq 1 120); do curl -fs -o /dev/null "$1" && return 0; sleep 1; done
  echo "not up: $1" >&2; return 1
}

up() {
  load_env
  down
  local container
  container=$(docker compose ps -q db 2>/dev/null || true)
  [ -n "$container" ] || { pnpm db:up; container=$(docker compose ps -q db); }
  docker exec "$container" sh -c "psql -U stayfix -tc \"select 1 from pg_database where datname='$VIDEO_DB'\" | grep -q 1 || createdb -U stayfix $VIDEO_DB"
  pnpm turbo run build --filter="./packages/*" > "$WORK/logs/build.log" 2>&1
  pnpm db:migrate > "$WORK/logs/migrate.log" 2>&1
  pnpm db:seed > "$WORK/logs/seed.log" 2>&1
  (cd apps/api && nohup pnpm exec nest start > "$WORK/logs/api.log" 2>&1 & echo $! >> "$WORK/pids")
  for app in guest:$V_GUEST ops:$V_OPS owner:$V_OWNER field:$V_FIELD; do
    name=${app%%:*} port=${app##*:}
    (cd "apps/$name" && nohup pnpm exec vite --port "$port" --strictPort > "$WORK/logs/$name.log" 2>&1 & echo $! >> "$WORK/pids")
  done
  wait_for "http://localhost:$V_API/health"
  for p in "$V_GUEST" "$V_OPS" "$V_OWNER" "$V_FIELD"; do wait_for "http://localhost:$p/"; done
  echo "stack up: api :$V_API guest :$V_GUEST ops :$V_OPS owner :$V_OWNER field :$V_FIELD db $VIDEO_DB"
}

case "${1:-up}" in
  up) up ;;
  down) load_env; down ;;
  *) echo "usage: $0 up|down" >&2; exit 1 ;;
esac
