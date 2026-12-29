# Render image: Caddy + NestJS + Redis 7 (loopback only). Next.js stays on Vercel.
# Build context = monorepo root. Render "Dockerfile Path": deploy/render/Dockerfile
# Your apps/api/Dockerfile stays untouched.

FROM node:22-alpine AS base
WORKDIR /app
RUN corepack enable && apk add --no-cache openssl

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/contracts/package.json ./packages/contracts/package.json
COPY packages/game-engines/package.json ./packages/game-engines/package.json
COPY apps/api/package.json ./apps/api/package.json
RUN pnpm install --frozen-lockfile --filter @duoverse/api...

FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/packages/contracts/node_modules ./packages/contracts/node_modules
COPY --from=deps /app/packages/game-engines/node_modules ./packages/game-engines/node_modules
COPY --from=deps /app/apps/api/node_modules ./apps/api/node_modules
COPY package.json pnpm-workspace.yaml ./
COPY packages/contracts ./packages/contracts
COPY packages/game-engines ./packages/game-engines
COPY apps/api ./apps/api
RUN pnpm --filter @duoverse/contracts build \
  && pnpm --filter @duoverse/game-engines build \
  && pnpm --filter @duoverse/api prisma:generate \
  && pnpm --filter @duoverse/api build

FROM base AS runner
ENV NODE_ENV=production
RUN apk add --no-cache caddy
COPY --from=redis:7-alpine /usr/local/bin/redis-server /usr/local/bin/redis-cli /usr/local/bin/
# Fail at build time, not at boot, if a binary cannot run on this base image
RUN redis-server --version && redis-cli --version && caddy version
RUN addgroup -S duoverse && adduser -S duoverse -G duoverse

COPY --from=build --chown=duoverse:duoverse /app/node_modules ./node_modules
COPY --from=build --chown=duoverse:duoverse /app/packages/contracts/package.json ./packages/contracts/package.json
COPY --from=build --chown=duoverse:duoverse /app/packages/contracts/node_modules ./packages/contracts/node_modules
COPY --from=build --chown=duoverse:duoverse /app/packages/contracts/dist ./packages/contracts/dist
COPY --from=build --chown=duoverse:duoverse /app/packages/game-engines/package.json ./packages/game-engines/package.json
COPY --from=build --chown=duoverse:duoverse /app/packages/game-engines/node_modules ./packages/game-engines/node_modules
COPY --from=build --chown=duoverse:duoverse /app/packages/game-engines/dist ./packages/game-engines/dist
COPY --from=build --chown=duoverse:duoverse /app/apps/api/package.json ./apps/api/package.json
COPY --from=build --chown=duoverse:duoverse /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=build --chown=duoverse:duoverse /app/apps/api/dist ./apps/api/dist
COPY --from=build --chown=duoverse:duoverse /app/apps/api/prisma ./apps/api/prisma

COPY deploy/render/Caddyfile /etc/caddy/Caddyfile
COPY deploy/render/start.sh /app/start.sh
# Windows checkouts may add CRLF line endings, which break sh
RUN sed -i 's/\r$//' /app/start.sh

USER duoverse
EXPOSE 10000

HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/api/v1/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["sh", "/app/start.sh"]
