# syntax=docker/dockerfile:1
#
# Self-hosted Day One Partner: one image for every part. compose.yaml runs it
# four times with a different command each:
#
#   setup   creates any missing secrets, then applies database migrations
#   api     the HTTP API (port 3001)
#   worker  the background jobs, polling the Postgres job queue
#   web     the dashboard (port 3000), which forwards API paths to the API
#
# The API and worker run their TypeScript source on Node, exactly as in local
# development; production on Cloudflare uses the same code through each app's
# src/cloudflare.ts. Nothing here changes that deploy.

ARG NODE_VERSION=24

# ---------------------------------------------------------------------------
FROM node:${NODE_VERSION}-slim AS base

# No usage reports from Next.js or Turborepo, at build time or at runtime.
ENV CI=true \
    NEXT_TELEMETRY_DISABLED=1 \
    TURBO_TELEMETRY_DISABLED=1 \
    DO_NOT_TRACK=1

WORKDIR /app

# The pnpm version the repo pins (package.json's packageManager).
COPY package.json ./
RUN npm install --global --no-audit --no-fund --no-update-notifier \
      "pnpm@$(node -p "require('./package.json').packageManager.split('@')[1]")" \
    && npm cache clean --force

# ---------------------------------------------------------------------------
FROM base AS build

COPY . .

# The dashboard's rewrites to the API are fixed at build time. "api" is the
# API's service name in compose.yaml; build with another value to run the
# API somewhere else.
ARG API_INTERNAL_URL=http://api:3001

# One step, so the image never holds the package store or dev dependencies:
# install only the three apps and what they use (no deploy or end-to-end
# tooling), build the dashboard without the hosted service's pricing lines,
# then keep only what runs.
RUN set -eux; \
    apps="--filter @dop/api... --filter @dop/worker... --filter @dop/web..."; \
    pnpm install --frozen-lockfile $apps; \
    API_INTERNAL_URL="${API_INTERNAL_URL}" NEXT_PUBLIC_SELF_HOSTED=true \
      pnpm --filter @dop/web build; \
    pnpm install --prod --frozen-lockfile --offline $apps; \
    rm -rf "$(pnpm store path)" /root/.cache apps/web/.next/cache \
      tooling/e2e tooling/manual tooling/deploy

# ---------------------------------------------------------------------------
FROM node:${NODE_VERSION}-slim AS runtime

ENV NODE_ENV=production \
    SELF_HOSTED=true \
    NEXT_TELEMETRY_DISABLED=1 \
    DO_NOT_TRACK=1 \
    SECRETS_FILE=/var/lib/dop/secrets.env

WORKDIR /app

COPY --from=build --chown=node:node /app /app
COPY --chmod=755 docker/entrypoint.sh /usr/local/bin/dop

# Generated secrets live here (see docker/entrypoint.sh). Mount a volume.
RUN mkdir -p /var/lib/dop && chown node:node /var/lib/dop
VOLUME ["/var/lib/dop"]

USER node
EXPOSE 3000 3001

ENTRYPOINT ["dop"]
CMD ["api"]
