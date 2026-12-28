# Milestone 12 — Critical Atomicity & Distributed-State Remediation Report

**Date:** 2026-12-26  
**Audit Reference:** `docs/m12-game-action-atomicity-audit.md`  
**Status:** All P0/P1/P2 code remediations implemented and unit-tested locally. Stopped before M13.

---

## 1. Exact Files Changed

| File | Summary |
| --- | --- |
| `packages/contracts/src/realtime/index.ts` | Added optional stable `eventId` to `MatchEndedEventSchema`. |
| `apps/api/src/realtime/realtime.constants.ts` | Added scoped idempotency key builder, timer/outbox Redis keys, `computeActionFingerprint()` (`v1` SHA-256), `buildMatchEndedEventId()`, lease/poll/scan constants. |
| `apps/api/src/realtime/realtime.types.ts` | Added `CasSaveRoomInput`, `CasSaveRoomResult`, `IdempotencyCommitSpec`, `DistributedTimerJob`, `MatchEndedOutboxEntry`, expanded `RealtimeKvStore`. |
| `apps/api/src/realtime/redis-realtime.store.ts` | Replaced unconditional room writes with `CAS_SAVE_ROOM_LUA` & `createRoomIfAbsent()` (`SET NX EX`); added `SCHEDULE_TIMER_LUA`, `CLAIM_DUE_TIMERS_LUA`, `completeTimer`, expanded `ENQUEUE_OR_MATCH_LUA` (`ZRANGE 0 49` + `excludeUids`), `requeueWaitingPlayer()`, and match-ended outbox ops. |
| `apps/api/src/realtime/rooms.service.ts` | Refactored all 11 room mutations to commit via `casSaveRoom()` (zero unconditional `saveRoom()` calls), atomic scoped idempotency inside Lua, `finalized.alreadyFinalized` suppression, and retryable outbox writes. |
| `apps/api/src/realtime/matchmaking.service.ts` | Updated queue pairing to exclude blocked candidates via Lua loop and restore skipped waiting opponents with original queue timestamps (`requeueWaitingPlayer`). |
| `apps/api/src/realtime/distributed-timer.service.ts` | New Redis sorted-set delayed timer worker with 10s atomic lease claims and `expectedVersion` CAS execution. |
| `apps/api/src/realtime/realtime.gateway.ts` | Removed `roomTimers`, `mismatchTimers`, and `graceTimers` Maps; wired `DistributedTimerService`; skipped duplicate broadcasts on `res.replayed`; replayed pending `match:ended` outbox entries on connect/reconnect. |
| `apps/api/src/realtime/realtime.module.ts` | Registered & exported `DistributedTimerService`. |
| `src/stores/use-realtime-store.ts` | Added `seenMatchEndedEventIds` client-side deduplication by stable `eventId`. |
| `apps/api/src/realtime/realtime.security.spec.ts` | Upgraded `InMemoryKvStore` to mirror exact Lua CAS / scoped idempotency / timer lease / outbox semantics; expanded to 23 total API tests. |
| `apps/api/test/realtime.infra.integration.spec.ts` | Added real Redis Lua CAS, concurrent `expectedVersion`, scoped idempotency, single-worker timer lease, outbox retry, and stale queue sweep CI tests. |

---

## 2. Remediation Verification Matrix

| Finding | Implemented | Unit-Tested | Live Redis | Multi-Pod API | Live PostgreSQL |
| --- | --- | --- | --- | --- | --- |
| Atomic Lua CAS room mutations (P0) | Yes | Yes | **NOT RUN** | Simulated (2 `RoomsService` instances) | N/A |
| Two distinct actions sharing `expectedVersion` (P0) | Yes | Yes | **NOT RUN** | Simulated | N/A |
| Scoped atomic idempotency (`matchId:actorUid:key` + SHA-256) (P0) | Yes | Yes | **NOT RUN** | Simulated | N/A |
| Pre-commit idempotency burn eliminated (P0) | Yes | Yes | **NOT RUN** | Simulated | N/A |
| Distributed timers replacing local Maps (P1) | Yes | Yes | **NOT RUN** | Simulated (2 `DistributedTimerService` workers) | N/A |
| Reconnect-vs-move CAS safety (P1) | Yes | Yes | **NOT RUN** | Simulated | N/A |
| Duplicate `match:ended` suppression + outbox (P1) | Yes | Yes | **NOT RUN** | Simulated | **NOT RUN** |
| Matchmaking `ZRANGE 0 49` + blocked-player priority restore (P2) | Yes | Yes | **NOT RUN** | Simulated | N/A |

---

## 3. Exact Local Command Results

| Command | Result | Exit Code |
| --- | --- | --- |
| `pnpm contracts:build` / `pnpm contracts:test` | **5 / 5 passed** | `0` |
| `pnpm engines:build` / `pnpm engines:test` | **20 / 20 passed** | `0` |
| `pnpm api:build` | Clean `nest build` | `0` |
| `pnpm api:test` | **23 / 23 passed** (includes 6 M12 tests covering CAS, scoped idempotency, dual-worker timer leases, reconnect-vs-move, outbox dedupe, matchmaking block-skip) | `0` |
| `tsc --noEmit` on `apps/api/test/realtime.infra.integration.spec.ts` | Clean strict typecheck (with `--experimentalDecorators --emitDecoratorMetadata`) | `0` |
| `pnpm test` (root) | **34 / 34 passed** | `0` |
| `pnpm typecheck:all` | Clean across all 4 workspace packages | `0` |
| `pnpm lint` | Clean (0 errors, 0 warnings) | `0` |
| `pnpm build` | Production Next.js build succeeded (**39 routes**) | `0` |

---

## 4. Not Tested Locally & Environment Blockers

Docker Desktop, Redis (port `6379`), PostgreSQL (port `5432`), and Playwright are **not installed** on this Windows host. Therefore:
- **Live Redis integration suite** (`RUN_REDIS_TESTS=1`): **NOT RUN**.
- **Live PostgreSQL integration suites** (`RUN_DB_TESTS=1` for both M11 `social.postgres.integration.spec.ts` and M12 `realtime.infra.integration.spec.ts`): **NOT RUN**.
- **Real multi-pod NestJS + Socket.IO cluster test**: **NOT RUN** (only in-process dual-instance service tests ran).
- **Playwright multi-browser E2E tests**: **NOT RUN**.

---

## 5. Remaining Risks

1. **In-memory doubles do not prove Redis Lua runtime execution:** `CAS_SAVE_ROOM_LUA`, `SCHEDULE_TIMER_LUA`, `CLAIM_DUE_TIMERS_LUA`, and `ENQUEUE_OR_MATCH_LUA` must be executed against real Redis 7 in Docker-enabled CI (`cjson` parsing, key slot behavior on Redis Cluster — note: if migrating to Redis Cluster, wrap related keys in hash tags like `{roomCode}`!).
2. **Redis Cluster hash-tag caveat:** `CAS_SAVE_ROOM_LUA` touches `dv:room:<code>` and `dv:match:idem:<matchId>:...` (plus `dv:user:room:<uid>` on leave). That is fully atomic on standalone Redis and Sentinel primary-replica topologies, but would require hash tags (`{room:<code>}`) if deployed on sharded Redis Cluster.
3. **Redis durability:** Active matches still require Redis `appendonly yes` (`appendfsync everysec`) and managed failover; unpersisted restarts intentionally return `404 ROOM_NOT_FOUND` (Policy B — never fake completion).
4. **M11 & M12 CI release gates:** Both PostgreSQL and Redis CI suites must pass before production launch.
