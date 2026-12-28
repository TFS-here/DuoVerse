# Milestone 9 — Backend Foundation & Local Setup Guide

This document describes the DuoVerse pnpm workspace, `@duoverse/contracts`, `@duoverse/api` (NestJS), PostgreSQL/Prisma, Redis, security/observability foundations, and local Docker setup established in **Milestone 9**.

> **Scope note:** M9 contains infrastructure only — no authentication, password handling, social features, game logic, Socket.IO business events, LiveKit connections, Coin economy, or admin features.

---

## 1. Monorepo Layout

```text
DuoVerse/
├── src/                  # Next.js 16 App Router frontend (M0–M6 intact)
├── packages/
│   └── contracts/        # @duoverse/contracts (pure Zod v4 schemas + TS DTOs, compiled to dist/)
├── apps/
│   └── api/              # @duoverse/api (NestJS 11 + Prisma 6 + ioredis + Helmet)
│       ├── prisma/
│       │   └── schema.prisma
│       └── src/
│           ├── config/        # Zod env validation (fail-fast, secret-safe errors)
│           ├── observability/ # Structured JSON logger with automatic secret redaction
│           ├── common/        # X-Request-Id middleware + global ApiErrorEnvelope filter
│           ├── database/      # PrismaService + lazy ping() health check
│           ├── cache/         # RedisService + lazy ping() health check
│           └── health/        # GET /api/v1/health & GET /api/v1/health/ready
├── docker-compose.yml    # Local PostgreSQL 16 + Redis 7 with healthchecks
└── docs/                 # Specifications & readiness docs
```

---

## 2. Database & Migration Conventions (PostgreSQL + Prisma)

- **Development:** Start PostgreSQL via `docker compose up -d postgres redis`. Run future schema migrations with `pnpm --filter @duoverse/api exec prisma migrate dev --name <snake_case_description>`.
- **Production:** Always apply committed migrations via `prisma migrate deploy` (never `db push` or `migrate dev`).
- **Connection settings:** Use TLS (`?sslmode=require`) and connection pooling (PgBouncer / Prisma Accelerate / managed pool) in production. Store `DATABASE_URL` exclusively in the backend secrets manager — never `NEXT_PUBLIC_*`.
- **Current schema:** `apps/api/prisma/schema.prisma` defines only `SystemMetadata` so Prisma generates cleanly without prematurely creating unreviewed business tables.

---

## 3. Redis Architecture Preparation

`apps/api/src/cache/redis.service.ts` establishes the single Redis dependency prepared for:
1. **Rate limiting** (sliding-window keys per IP and per user ID).
2. **Socket.IO scaling** (`@socket.io/redis-adapter` Pub/Sub across horizontal NestJS replicas).
3. **BullMQ queues** (async data exports, 14-day account deletion purge jobs, notification cleanup).
4. **Ephemeral room state** (monotonic `version`, authoritative turn timers, reconnect grace windows).

No rate limiters, queues, or matchmaking logic are active yet in M9.

---

## 4. Security & Observability Foundation + M10 Auth Boundary

Implemented in M9:
- **Helmet security headers** (`crossOriginResourcePolicy: "same-site"`; HTML CSP stays owned by Next.js).
- **Strict CORS `Origin` allowlist** from `ALLOWED_ORIGINS` with `credentials: true` and `allowedHeaders: ["Content-Type", "X-Request-Id", "X-CSRF-Token"]`.
- **Request ID propagation** (`X-Request-Id` validated/generated on every request) + single-line structured JSON logs with automatic secret/token/cookie redaction.
- **Global exception filter** outputting canonical `@duoverse/contracts` `ApiErrorEnvelope` with zero leaked stack traces or DB internals.
- **Health probes:** `GET /api/v1/health` (liveness + `@duoverse/contracts` version) and `GET /api/v1/health/ready` (PostgreSQL + Redis `200`/`503`).

**Boundary deferred to M10 (Authentication Milestone):**
- HttpOnly Secure cookie session store (opaque hashed session IDs in Redis/Postgres).
- `GET /api/v1/auth/csrf` token issuance and CSRF verification middleware on mutating cookie endpoints.
- Argon2id password hashing, registration age verification, email/reset tokens, re-auth window, and session revocation.

---

## 5. Local Development Commands

```powershell
# 1. Start local PostgreSQL & Redis (requires Docker Desktop)
docker compose up -d

# 2. Copy server-only env template (never commit .env!)
Copy-Item apps/api/.env.example apps/api/.env

# 3. Build shared contracts & generate Prisma client
pnpm contracts:build
pnpm prisma:generate

# 4. Run API in watch mode (http://localhost:4000/api/v1/health)
pnpm api:dev

# 5. Workspace checks
pnpm test
pnpm contracts:test
pnpm api:test
pnpm typecheck:all
pnpm lint
pnpm build
pnpm api:build
```
