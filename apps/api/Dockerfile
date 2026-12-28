# Multi-stage production Dockerfile for @duoverse/api (NestJS + Prisma + @duoverse/contracts + @duoverse/game-engines)
# Build from monorepo root: docker build -f apps/api/Dockerfile -t duoverse-api .

FROM node:22-alpine AS base
WORKDIR /app
RUN corepack enable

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

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup -S duoverse && adduser -S duoverse -G duoverse

COPY --from=build --chown=duoverse:duoverse /app/node_modules ./node_modules
COPY --from=build --chown=duoverse:duoverse /app/packages/contracts/package.json ./packages/contracts/package.json
COPY --from=build --chown=duoverse:duoverse /app/packages/contracts/dist ./packages/contracts/dist
COPY --from=build --chown=duoverse:duoverse /app/packages/game-engines/package.json ./packages/game-engines/package.json
COPY --from=build --chown=duoverse:duoverse /app/packages/game-engines/dist ./packages/game-engines/dist
COPY --from=build --chown=duoverse:duoverse /app/apps/api/package.json ./apps/api/package.json
COPY --from=build --chown=duoverse:duoverse /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=build --chown=duoverse:duoverse /app/apps/api/dist ./apps/api/dist
COPY --from=build --chown=duoverse:duoverse /app/apps/api/prisma ./apps/api/prisma

USER duoverse
EXPOSE 4000

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/api/v1/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "apps/api/dist/main.js"]
