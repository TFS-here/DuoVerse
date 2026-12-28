# DuoVerse — Gate 0 Remediation & Infrastructure Baseline Report

**Date:** 2026-12-28  
**Scope:** Gate 0 Pre-M13 Baseline & Infrastructure Gate (`F-01`, `F-03`, `F-04`, `F-06`, `F-08`, `F-11`, `F-14`, `F-17`).  
**M13 Status:** **M13.1 AUTHORIZED ONLY** (M13.2, M13.3 realtime delivery, M13.5 LiveKit voice, and M13.6 voice client remain NOT STARTED).  
**Authoritative M13 Docs:** Unmodified (`docs/m13-risk-closure-and-final-decisions.md` untouched).

---

## Gate 0 Status Update: **ACCEPTED WITH DOCUMENTED NON-BLOCKING TEST GAPS**

- **Verified baseline commit:** `4cf8235ca2312c8bbb38212d1b7d69045e1f19ed` (`4cf8235`)
- **GitHub Actions run:** `52312305611` (`https://github.com/TFS-here/DuoVerse/actions/runs/52312305611`) — **all 3 jobs passed** (`quality-and-build`, `integration-tests`, `docker-api-smoke`).
- **Verified live executions:**
  - `docker build -f apps/api/Dockerfile -t duoverse-api:ci .` succeeded; API container started in `NODE_ENV=production` against PostgreSQL 16 and Redis 7 (`--appendonly yes --maxmemory-policy noeviction`); `/api/v1/health` returned `200 ok` and `/api/v1/health/ready` returned `200 ready` (`database`, `redis`, `socketioAdapter`, `controlChannel` all `ok: true`).
  - `prisma migrate deploy` applied all 7 committed migrations cleanly; all 9 raw SQL partial-index / CHECK / FK `RESTRICT` assertions passed.
  - Real integration suites passed: **11 / 11** (`0 failed`, `0 skipped` — `social.postgres.integration.spec.js`: 7/7; `realtime.infra.integration.spec.js`: 4/4 incl. live 620-room cursor-complete `SCAN` and PG `refundAttempt`).
  - Unit & build checks passed: `contracts` 6/6, `game-engines` 20/20, `api` unit 33/33, frontend root unit 35/35, Next.js build 34/34 static pages.
- **Note on historical section below:** The initial `BLOCKED` section below preserves the pre-push local Windows snapshot prior to remote CI verification on `TFS-here/DuoVerse`.
- **Important:** Do **NOT** claim that all F-04, F-06, F-08, and F-14 acceptance clauses are fully proven.

### Documented Missing Acceptance Tests (Exact Evidence-Check List)

1. **F-04 — Socket Session Revocation:**
   - Missing end-to-end `RedisSessionRevocationPublisher` → Redis Pub/Sub `CONTROL_DISCONNECT_CHANNEL` → `RealtimeGateway.forceDisconnectUser()` test disconnecting an idle active Socket.IO session on logout.
   - Missing multi-session DB revocation assertion (`findActiveSessionByTokenHash(...) === null`) after `logoutAll` in `auth.security.spec.ts` (`ok 4` checks the published event only).
   - Missing auth-DB-error assertion in `realtime.security.spec.ts` `ok 23` (title references `auth DB errors`, body does not throw from `findActiveSessionByTokenHash`).
2. **F-06 — Offline Outbox Retry:**
   - Missing actual Socket.IO connect-event-triggered delivery replay test (`ok 21`/`ok 24` invoke `relay.dispatchForRecipient()` directly).
   - Live PostgreSQL integration test `ok 1` exercises a single terminal `markOutboxRetry` call rather than a 12-attempt `ACK_TIMEOUT_EXHAUSTED` exhaustion loop (the 12-attempt loop currently runs against `InMemoryGamesRepo` in `ok 21`).
3. **F-08 — Production Redis Adapter:**
   - Missing test invoking `main.ts` `bootstrap()` or `RedisIoAdapter.connectToRedis()` against an unreachable Redis URL in `NODE_ENV=production` (`ok 10` tests the `createIOServer()` guard only).
   - Missing test proving `controlSub` disconnect sets `controlChannel` unhealthy (`setControlSubscribed(false)`) and Redis reconnect restores subscription (`subscribeControlChannel()`).
4. **F-14 — Lua `invalid_input`:**
   - Missing live Redis 7 Lua test verifying invalid input (e.g., `ttlSeconds <= 0` or invalid JSON) returns and maps to `{ status: "invalid_input" }` in both `RedisRealtimeKvStore.createRoomIfAbsent()` and `RedisRealtimeKvStore.casSaveRoom()` (`ok 25` stubs `kv.casSaveRoom` directly).
   - Missing explicit no-retry call-count assertion (`calls === 1`) on retrying `RoomsService` callers (`rooms.service.ts` lines 479, 912, 1012); `ok 25` tests non-retrying `selectGame` only.

### Mandatory Regression Gates (Closure Tasks — Not Waived)

- **Required before M13.3:**
  - **F-04:** Real Redis Pub/Sub publisher-to-active-Socket.IO-disconnect integration test.
  - **F-06:** Actual Socket.IO reconnect-triggered delivery replay test.
  - **F-08:** Redis control subscription disconnect and reconnect/resubscription test.
- **Required before relevant M12 room changes and M13.5:**
  - **F-14:** Real Redis 7 Lua `invalid_input`-to-TypeScript mapping test, including no-retry behavior for retrying callers.

---

## Initial Pre-Push Snapshot — Gate 0 Verdict: **BLOCKED** *(Superseded by Remote CI Run `52312305611` Above)*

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
