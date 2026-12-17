# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS build

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
RUN npm install --global pnpm@12.9.1

WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY tsconfig.json ./
COPY apps ./apps
COPY packages ./packages
RUN pnpm build \
  && pnpm prune --prod --ignore-scripts

FROM node:24-bookworm-slim AS runtime

ARG CODEX_VERSION=0.178.0
ARG PUID=1000
ARG PGID=1000

ENV HOME=/home/node \
  CODEX_HOME=/home/node/.codex \
  NODE_ENV=production \
  PORT=43101 \
  WEBUI_HOST=0.0.0.0 \
  LANG=C.UTF-8

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    bash \
    bubblewrap \
    ca-certificates \
    curl \
    git \
    less \
    openssh-client \
    procps \
    python3 \
    ripgrep \
    tar \
    tini \
    tzdata \
    util-linux \
  && rm -rf /var/lib/apt/lists/*
RUN npm install --global "@openai/codex@${CODEX_VERSION}" \
  && npm cache clean --force

# Keep the image usable with host bind mounts whose owner is not UID/GID 1000.
RUN set -eux; \
  if [ "${PGID}" != "1000" ]; then groupmod --gid "${PGID}" node; fi; \
  if [ "${PUID}" != "1000" ]; then usermod --uid "${PUID}" node; fi; \
  usermod --gid "${PGID}" node; \
  chown -R node:node /home/node; \
  install -d -o node -g node -m 0700 /home/node/.codex; \
  install -d -o node -g node -m 0755 /home/node/workspace; \
  rm -rf /home/node/.npm

WORKDIR /app
COPY --from=build /app /app
COPY deploy/docker-healthcheck.mjs /usr/local/bin/codex-webui-healthcheck.mjs
RUN chmod 0755 /usr/local/bin/codex-webui-healthcheck.mjs

USER node
EXPOSE 43101
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "/usr/local/bin/codex-webui-healthcheck.mjs"]

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "apps/bff/main.mts"]
