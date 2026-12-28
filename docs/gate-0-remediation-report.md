# DuoVerse — Gate 0 Remediation & Infrastructure Baseline Report

**Date:** 2026-12-28  
**Scope:** Gate 0 Pre-M13 Baseline & Infrastructure Gate (`F-01`, `F-03`, `F-04`, `F-06`, `F-08`, `F-11`, `F-14`, `F-17`).  
**M13 Status:** **NOT STARTED** (zero M13.1, messaging, or LiveKit code/migrations/SDKs added).  
**Authoritative M13 Docs:** Unmodified (`docs/m13-risk-closure-and-final-decisions.md` untouched).

---

## Gate 0 Verdict: **BLOCKED** *(Live Infrastructure Verification Pending)*

All **8** Gate 0 findings have been remediated in code, schema reconciliation, regression tests, `.gitignore`, GitHub Actions CI (`.github/workflows/ci.yml`), and local Git baseline commit. Every local check (Prisma validate/generate, workspace builds, unit tests, strict integration-spec typecheck, ESLint, Next.js production build) passed with exit code `0`.

However, Gate 0 **cannot** be declared **PASS** yet because **Docker Desktop (`docker`), PostgreSQL (`psql`), and Redis (`redis-server`/`redis-cli`) are NOT installed on this Windows host**, preventing local execution of:
- `docker build -f apps/api/Dockerfile -t duoverse-api .`
- API container startup against PostgreSQL 16 and Redis 7 (`--appendonly yes --maxmemory-policy noeviction`)
- Live `/api/v1/health` and `/api/v1/health/ready` HTTP checks
- Live `prisma migrate deploy` + `social.postgres.integration.spec.ts` + `realtime.infra.integration.spec.ts`
- Running `.github/workflows/ci.yml` on GitHub Actions (no remote push requested/performed)

---

## 1. Findings Fixed & Exact Changed Files

| Finding | Remediation Summary | Exact Files Changed / Added |
| --- | --- | --- |
| **F-01** | Added `packages/game-engines` across all three Dockerfile stages (`deps`, `build`, `runner`), installing its workspace manifest, compiling `dist/`, and copying `package.json` + `dist/` into the final runtime image. | `apps/api/Dockerfile` |
| **F-03** | Replaced the 500-room truncation cap with bounded cursor-based `scanRoomCodesBatch(cursor, count = 100)` (`SCAN MATCH dv:room:* COUNT <count>`, zero `KEYS`). Updated `listAllRoomCodes()` to iterate to cursor `"0"` unless an explicit cap is supplied, and updated `DistributedTimerService.reconcileOnce(batchSize = 100)` to iterate all rooms in bounded batches (also healing missing `dv:user:room:<uid>` pointers). Added unit test with **650** rooms and live Redis CI test with **620** rooms. | `apps/api/src/realtime/realtime.types.ts`, `apps/api/src/realtime/redis-realtime.store.ts`, `apps/api/src/realtime/distributed-timer.service.ts`, `apps/api/src/realtime/realtime.security.spec.ts`, `apps/api/test/realtime.infra.integration.spec.ts` |
| **F-04** | Extracted shared `CONTROL_DISCONNECT_CHANNEL` & `SessionRevocationPublisher` into `AuthModule` (zero circular imports) via `RedisSessionRevocationPublisher`, wired into `logout()`, `logoutAll()`, and `resetPassword()`. Added server-memory-only `sessionTokenHash` to `AuthedSocketData` and fail-closed active session + suspension re-validation inside `RealtimeGateway.validateActiveSocketSession()` on every command (including `presence:heartbeat` and `matchmaking:cancel`) so revoked/suspended sockets disconnect even if Pub/Sub drops. | `apps/api/src/auth/auth.constants.ts`, `apps/api/src/auth/auth.types.ts`, `apps/api/src/auth/auth.module.ts`, `apps/api/src/auth/auth.service.ts`, `apps/api/src/auth/redis-session-revocation-publisher.service.ts` *(new)*, `apps/api/src/realtime/realtime.constants.ts`, `apps/api/src/realtime/realtime.gateway.ts`, `apps/api/src/auth/auth.security.spec.ts`, `apps/api/src/realtime/realtime.security.spec.ts` |
| **F-06** | Added `refundAttempt = false` to `markOutboxRetry()` (using fenced SQL `GREATEST(0, "attempts" - 1)`) and `OUTBOX_OFFLINE_RETRY_MS = 60_000`. When a recipient has zero sockets online (`RECIPIENT_OFFLINE`), `OutboxRelayService` sets `terminal: false` and refunds the claim attempt so offline time never exhausts the 12-attempt connected-delivery ACK budget; reconnect replay still claims immediately. Added 15-poll offline regression test + live PG test assertion. | `apps/api/src/realtime/realtime.constants.ts`, `apps/api/src/games/games.types.ts`, `apps/api/src/games/games.service.ts`, `apps/api/src/games/prisma-games.repository.ts`, `apps/api/src/realtime/outbox-relay.service.ts`, `apps/api/src/realtime/realtime.security.spec.ts`, `apps/api/test/realtime.infra.integration.spec.ts` |
| **F-08** | Added global `RealtimeInfraStatusService` (zero circular deps) tracking live `adapterReady` and `controlSubscribed`. Removed silent production fallback to in-memory Socket.IO adapter in `main.ts` and `RedisIoAdapter.createIOServer()` (checked **before** `super.createIOServer()` so no listener handle leaks). Added bounded reconnection/auto-resubscription on `controlSub` and `RedisIoAdapter`. Updated `HealthController.getReadiness()` to report `socketioAdapter` and `controlChannel` and return `503 degraded` in production when either is unavailable. | `apps/api/src/cache/realtime-infra-status.service.ts` *(new)*, `apps/api/src/cache/cache.module.ts`, `apps/api/src/realtime/redis-io.adapter.ts`, `apps/api/src/main.ts`, `apps/api/src/realtime/realtime.gateway.ts`, `apps/api/src/health/health.controller.ts`, `apps/api/src/health/health.controller.spec.ts` |
| **F-11** | Reconciled `apps/api/prisma/schema.prisma` with existing SQL migrations without altering migration history or running uncontrolled `prisma migrate dev`: added missing `reports_reporter_cursor_idx`, `notifications_recipient_cursor_idx`, and `match_ended_outbox` `[status, createdAt]` indexes; aligned `dbgenerated("gen_random_uuid()")` defaults on `MatchPlayer`, `DailyQuestProgress`, `RoomInvite`, and `MatchEndedOutbox`; documented all raw SQL `CHECK` constraints and partial unique indexes directly in schema header comments. CI verifies raw SQL constraints/indexes after `prisma migrate deploy`. | `apps/api/prisma/schema.prisma` |
| **F-14** | Added `{ status: "invalid_input" }` to `CasSaveRoomResult` and explicit mapping in `RedisRealtimeKvStore.casSaveRoom()` (no longer falling through to `version_conflict`). Added exhaustive `throwForUnexpectedCasFailure()` / `assertCasWriteSucceeded()` helpers across `RoomsService` write paths. Hardened `createRoom()` to clear stale `dv:user:room:<uid>` pointers when the user is no longer seated in the referenced room, and added missing-pointer healing inside `reconcileOnce()`. Added unit tests. | `apps/api/src/realtime/realtime.types.ts`, `apps/api/src/realtime/redis-realtime.store.ts`, `apps/api/src/realtime/rooms.service.ts`, `apps/api/src/realtime/distributed-timer.service.ts`, `apps/api/src/realtime/realtime.security.spec.ts` |
| **F-17** | Hardened `.gitignore` to exclude `dist/`, `dist-test/`, `.next/`, `.env`, `.env.*` (keeping `.env.example` & `apps/api/.env.example`), `*.pem`, `*.key`, `*.p12`, `*.crt`, `*.dump`. Created GitHub Actions CI (`.github/workflows/ci.yml`) with 3 jobs (`quality-and-build`, `integration-tests` with PG 16 + Redis 7 `--appendonly yes --maxmemory-policy noeviction` + SQL invariant checks, and `docker-api-smoke` building `apps/api/Dockerfile` and verifying `/api/v1/health` + `/api/v1/health/ready`). Created clean initial Git baseline commit on `main`. | `.gitignore`, `.github/workflows/ci.yml` *(new)*, `docs/gate-0-remediation-report.md` *(new)* |

---

## 2. Tests & Checks Actually Executed Locally (All Exit `0`)

| Check | Result | Details |
| --- | --- | --- |
| `pnpm --filter @duoverse/api prisma:validate` | **PASS** | Valid schema (dummy `DATABASE_URL`) |
| `pnpm --filter @duoverse/api prisma:generate` | **PASS** | Prisma Client `v6.19.3` generated |
| `pnpm contracts:build` & `pnpm contracts:test` | **PASS** | **6 / 6** passed |
| `pnpm engines:build` & `pnpm engines:test` | **PASS** | **20 / 20** passed |
| `pnpm api:build` | **PASS** | `nest build` clean |
| `pnpm api:test` | **PASS** | **33 / 33** passed (incl. new F-03, F-04, F-06, F-08, F-14 tests; 0 failed, 0 skipped) |
| `pnpm test` (root frontend/engine/store tests) | **PASS** | **35 / 35** passed (0 failed, 0 skipped) |
| `pnpm typecheck:all` | **PASS** | Root, `contracts`, `game-engines`, `api` clean |
| `pnpm --filter @duoverse/api exec tsc -p tsconfig.test.json --noEmit` | **PASS** | Integration specs strictly typechecked (**not executed**) |
| `pnpm lint` | **PASS** | ESLint clean |
| `pnpm build` | **PASS** | Next.js `16.5.3` Turbopack build clean (34 static + 5 dynamic = 39 routes) |

---

## 3. Checks NOT Executed Locally (Environment Blocker)

Unavailable on this Windows host (`docker`, `psql`, `redis-server`, `redis-cli` missing):
- `docker build -f apps/api/Dockerfile -t duoverse-api .`
- Running the API container against live PostgreSQL 16 and Redis 7 (`--appendonly yes --maxmemory-policy noeviction`)
- Live HTTP verification of `/api/v1/health` and `/api/v1/health/ready`
- `prisma migrate deploy` + SQL invariant assertion block
- `apps/api/test/social.postgres.integration.spec.ts` (`RUN_DB_TESTS=1`)
- `apps/api/test/realtime.infra.integration.spec.ts` (`RUN_DB_TESTS=1 RUN_REDIS_TESTS=1`, incl. live 620-room `SCAN` and `refundAttempt`)
- GitHub Actions workflow execution (`.github/workflows/ci.yml` committed locally; no push performed)

---

## 4. Remaining Risks & Pre-M13 Action Required

1. **Unverified Docker & Live Infra (Blocker for Gate 0 PASS):** Push the baseline commit to GitHub (or install Docker locally) and verify all 3 CI jobs in `.github/workflows/ci.yml` turn green (`quality-and-build`, `integration-tests`, `docker-api-smoke`).
2. **Pre-existing non-blocking notices:** Node prints `MODULE_TYPELESS_PACKAGE_JSON` warnings on `--experimental-strip-types` test runs.
3. **Offline retry backlog note:** With `OUTBOX_OFFLINE_RETRY_MS = 60_000`, permanently absent users stay `pending` until reconnect or the `30d` `pruneOutboxEvents()` cutoff; a scheduled cleanup cron remains an operational task before GA.
4. **Control Pub/Sub & active room pointer mismatch:** `reconcileOnce()` logs `active_room_pointer_mismatch` if a user appears seated in two live rooms simultaneously; monitoring alerts should watch this event in staging/production.
5. **Redis Cluster note:** Multi-key Lua scripts remain standalone/Sentinel only (not Redis Cluster compatible).
6. **Staged minor cleanup:** `apps/api/package.json` description & `redis.service.ts` comments still carry historical M9 wording; left untouched to keep Gate 0 diff focused.

**Stopped after Gate 0. Do not start M13.1 until Docker/CI passes and explicit approval is given.**
