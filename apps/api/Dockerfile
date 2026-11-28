# The api image. Build with the repo root as context:
#   docker build -f apps/api/Dockerfile --build-arg GIT_SHA=$(git rev-parse --short HEAD) .
# deploy/compose.yaml does this for the server; see README.md.
FROM node:26-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5

ENV TURBO_TELEMETRY_DISABLED=1
WORKDIR /app
RUN chown node:node /app

COPY package.json ./
RUN npm install -g "$(node -p "require('./package.json').packageManager")"

# Migrations and the seed run through tsx and the MikroORM CLI at start-up, so dev dependencies stay.
COPY --chown=node:node . .
USER node
RUN pnpm install --frozen-lockfile --filter "@stayfix/api..." --filter stayfix && pnpm turbo run build --filter=@stayfix/api...

ARG GIT_SHA=dev
ENV GIT_SHA=$GIT_SHA \
    NODE_ENV=production \
    API_PORT=3000

WORKDIR /app/apps/api
EXPOSE 3000
ENTRYPOINT ["sh", "/app/deploy/entrypoint.sh"]
