#!/usr/bin/env bash
# Builds the api image on Cloud Build from the current commit and rolls it out on Cloud Run.
#   deploy/gcp-deploy.sh            build and deploy HEAD
#   deploy/gcp-deploy.sh --no-build deploy the image already built for HEAD
# DEPLOY_SHA=<short sha> names the commit instead of git (Cloud Build checks out without .git).
set -euo pipefail

PROJECT=${GCP_PROJECT:?set GCP_PROJECT to the Google Cloud project id}
REGION=${GCP_REGION:-europe-west3}
SERVICE=stayfix-api
SQL_INSTANCE=stayfix-db

if [ -n "${DEPLOY_SHA:-}" ]; then
  SHA=$DEPLOY_SHA
else
  cd "$(git rev-parse --show-toplevel)"
  if [ -n "$(git status --porcelain)" ]; then
    echo "Working tree has uncommitted changes: commit first, the image is tagged with the commit." >&2
    exit 1
  fi
  SHA=$(git rev-parse --short=7 HEAD)
fi
IMAGE="${REGION}-docker.pkg.dev/${PROJECT}/stayfix/${SERVICE}:${SHA}"

if [ "${1:-}" != "--no-build" ]; then
  gcloud builds submit --project "$PROJECT" --region "$REGION" \
    --config deploy/cloudbuild.yaml --substitutions "_REGION=${REGION},_GIT_SHA=${SHA}" .
fi

MODEL=${STAYFIX_MODEL:-google/gemini-4-neon}
TRANSLATE_MODEL=${STAYFIX_TRANSLATE_MODEL:-google/gemini-3.8-flash}
secrets="DATABASE_URL=stayfix-database-url:latest,STAYFIX_SECRET_KEY=stayfix-secret-key:latest,GOOGLE_GENERATIVE_AI_API_KEY=stayfix-gemini-key:latest,DEMO_RESET_TOKEN=stayfix-demo-reset-token:latest,GRADIUM_API_KEY=stayfix-gradium-key:latest,TAVILY_API_KEY=stayfix-tavily-key:latest"

# One instance with CPU always on: the api keeps its event channel, SSE clients and sweepers in process.
# The console's stream check compares /health's boot id with its stream's, so it needs one instance per revision.
gcloud run deploy "$SERVICE" --project "$PROJECT" --region "$REGION" --image "$IMAGE" \
  --port 3000 --cpu 1 --memory 1Gi --min-instances 1 --max-instances 1 --no-cpu-throttling \
  --concurrency 200 --timeout 3600 \
  --add-cloudsql-instances "${PROJECT}:${REGION}:${SQL_INSTANCE}" --allow-unauthenticated \
  --update-env-vars "API_PORT=3000,DEMO_RESET=on,STAYFIX_MODEL=${MODEL},STAYFIX_TRANSLATE_MODEL=${TRANSLATE_MODEL},GIT_SHA=${SHA}" \
  --update-secrets "$secrets" \
  --startup-probe "httpGet.path=/health,initialDelaySeconds=10,periodSeconds=10,timeoutSeconds=5,failureThreshold=30"

URL=$(gcloud run services describe "$SERVICE" --project "$PROJECT" --region "$REGION" --format "value(status.url)")
for _ in $(seq 1 30); do
  HEALTH=$(curl -fsS "$URL/health" || true)
  if printf '%s' "$HEALTH" | grep -q "\"version\":\"${SHA}\""; then
    echo "$HEALTH"
    exit 0
  fi
  sleep 10
done
echo "The service does not report version ${SHA}: ${HEALTH:-no answer}" >&2
exit 1
