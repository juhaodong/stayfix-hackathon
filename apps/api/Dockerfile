# The api image. Build with the repo root as context:
#   docker build -f apps/api/Dockerfile --build-arg GIT_SHA=$(git rev-parse --short HEAD) .
# deploy/compose.yaml does this for the server; see README.md.
FROM node:24-slim

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    TURBO_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /app

# The pnpm version from package.json#packageManager, fetched once at build time, not on every start.
COPY package.json ./
RUN corepack install

# The whole workspace (see .dockerignore): one lockfile, and the api's packages are built from source.
COPY . .
# Dev dependencies stay: migrations and the seed run through tsx and the MikroORM CLI.
RUN pnpm install --frozen-lockfile
RUN pnpm turbo run build --filter=@stayfix/api...

ARG GIT_SHA=dev
ENV GIT_SHA=$GIT_SHA \
    NODE_ENV=production \
    API_PORT=3000

WORKDIR /app/apps/api
EXPOSE 3000
ENTRYPOINT ["sh", "/app/deploy/entrypoint.sh"]
