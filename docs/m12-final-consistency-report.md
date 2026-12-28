# Milestone 12 — Final Cross-System Consistency Remediation Report

**Date:** 2026-12-27  
**Scope:** Resolved both remaining P0 cross-system consistency gaps before M12 approval:
1. Atomic Room State + Distributed Timer Scheduling inside Redis Lua.
2. Durable Transactional PostgreSQL Match Completion Outbox (`match_ended_outbox`) replacing the separate Redis-only outbox.

No M13 features, messaging, LiveKit, Coins, Shop, Wallet, Inventory, or Admin UI were started.

---

## 1. Exact Files Changed

| File | Change Summary |
| --- | --- |
| `apps/api/prisma/schema.prisma` | Added `OutboxEventStatus` enum and `MatchEndedOutbox` model + relations on `User` and `Match`. |
| `apps/api/prisma/migrations/20261227000000_m12_match_ended_outbox/migration.sql` | SQL migration creating `match_ended_outbox` with unique `event_id`, FKs (`match_id ON DELETE CASCADE`, `recipient_uid ON DELETE RESTRICT`), CHECK `attempts >= 0`, and relay/retention indexes. |
| `apps/api/src/games/games.types.ts` | Added `outcome` to `FinalizeMatchInput`, `MatchEndedOutboxItem`, `outboxEvents` on `FinalizeMatchResult`, and durable outbox repository methods. |
| `apps/api/src/games/prisma-games.repository.ts` | Writes `match_ended_outbox` rows inside `finalizeMatchAtomic()`'s `$transaction`; returns `outboxEvents: []` on duplicate finalization; implements `FOR UPDATE SKIP LOCKED` `claimDueOutboxEvents()`, `listPendingOutboxForRecipient()`, `markOutboxDelivered()`, `markOutboxRetry()`, `pruneOutboxEvents()`. |
| `apps/api/src/games/games.service.ts` | Exposed durable outbox methods to `RealtimeModule`. |
| `apps/api/src/realtime/realtime.constants.ts` | Replaced Redis outbox keys/TTL with `OUTBOX_POLL_INTERVAL_MS`, `OUTBOX_LEASE_MS`, `OUTBOX_MAX_ATTEMPTS`, `OUTBOX_DELIVERED_RETENTION_DAYS`, `OUTBOX_PENDING_RETENTION_DAYS`. |
| `apps/api/src/realtime/realtime.types.ts` | Added `CasTimerOp`, extended `createRoomIfAbsent()` and `casSaveRoom()` with `timerOps`, removed non-durable Redis outbox methods from `RealtimeKvStore`. |
| `apps/api/src/realtime/redis-realtime.store.ts` | Embedded `APPLY_TIMER_OPS_SNIPPET` into `CREATE_ROOM_IF_ABSENT_LUA` and `CAS_SAVE_ROOM_LUA` so room creation/CAS, scoped idempotency, and timer schedule/cancel execute in ONE atomic Lua script; removed Redis outbox methods. |
| `apps/api/src/realtime/rooms.service.ts` | Updated every room transition (matchmaking room creation, reconnect, game selection, ready/unready, countdown start, match action, mismatch resolve, turn timeout, rematch, leave, disconnect grace, grace expiry) to pass `timerOps` inside `createRoomIfAbsent` / `casSaveRoom`; removed all separate post-CAS timer calls; `finalizeRoomMatch()` returns `finalized.outboxEvents` straight from PostgreSQL. |
| `apps/api/src/realtime/outbox-relay.service.ts` | New durable multi-instance PostgreSQL outbox relay worker with `FOR UPDATE SKIP LOCKED` leasing, capped exponential backoff, terminal `failed` cap, and `delivered`-only-on-success semantics. |
| `apps/api/src/realtime/realtime.gateway.ts` | Started `OutboxRelayService`; switched fast-path & reconnect replay to PostgreSQL outbox with cluster-aware `fetchSockets()` delivery confirmation. |
| `apps/api/src/realtime/realtime.module.ts` | Registered & exported `OutboxRelayService`. |
| `apps/api/src/realtime/realtime.security.spec.ts` | Added atomic `timerOps` Lua simulation and durable PostgreSQL outbox simulation; added 2 dedicated tests covering crash-before-worker timer recovery, failed CAS preserving timers, move superseding timer, crash-before-emit outbox recovery, retry backoff, delivered-only-on-success, and retention pruning (**25 / 25 API tests**). |
| `apps/api/test/realtime.infra.integration.spec.ts` | Expanded CI tests for real PostgreSQL `match_ended_outbox` + `FOR UPDATE SKIP LOCKED` disjoint multi-worker claims and real Redis Lua `timerOps` atomicity (gated on `RUN_DB_TESTS=1` / `RUN_REDIS_TESTS=1`). |
| `docs/m12-outbox-delivery-contract.md` | Full transactional outbox delivery, retry, retention, and monitoring contract. |
| `docs/m12-final-consistency-report.md` | This report. |

---

## 2. Transaction & Atomicity Boundaries

| Operation | Atomic Boundary | Failure Scenario Covered |
| --- | --- | --- |
| Matchmaking room creation + countdown | `CREATE_ROOM_IF_ABSENT_LUA` | Crash after room write cannot lose countdown timer. |
| Room ready/unready/select_game/rematch | `CAS_SAVE_ROOM_LUA` (+ `timerOps`) | Stale CAS rejects cleanly and never cancels/replaces active timer. |
| Countdown start → `playing` + `turn_timeout` | `CAS_SAVE_ROOM_LUA` (+ `timerOps`) | Countdown cancelled & turn timer scheduled in one atomic step. |
| Match action (move / mismatch / end) | `CAS_SAVE_ROOM_LUA` (+ idempotency + `timerOps`) | Move supersedes old timer atomically; crash before CAS leaves room/key/timer untouched; failed CAS leaves timers untouched. |
| Disconnect → `reconnecting` + grace timer | `CAS_SAVE_ROOM_LUA` (+ `timerOps`) | Grace timer always created with `reconnecting` state. |
| Reconnect → `playing` (cancel grace) | `CAS_SAVE_ROOM_LUA` (+ `timerOps`) | Reconnect cancels grace atomically without overwriting newer moves. |
| Leave / grace expiry | `CAS_SAVE_ROOM_LUA` (+ cancel all timers) | Zero orphaned timers remain after room closure/forfeit. |
| Match finalization + XP + stats + quests + `match:ended` event | PostgreSQL `$transaction` (`matches`, `match_players`, `player_game_stats`, `daily_quest_progress`, `users`, `match_ended_outbox`) | Process crash between DB commit and Socket.IO emit never loses `match:ended`; duplicate finalization creates 0 duplicate rewards and 0 duplicate outbox rows. |

---

## 3. Redis Deployment Constraints & Hash-Slot Audit

**Supported Topologies (Atomic as Implemented):**
- Standalone Redis 7+ with persistence enabled.
- Redis Primary + Replica + Sentinel automatic failover (or managed single-shard HA Redis).

**Required Redis Persistence Settings:**
- `appendonly yes`
- `appendfsync everysec`
- `no-appendfsync-on-rewrite no`
- Dedicated replication + automated failover. (Unpersisted Redis restarts still follow Policy B: lost live rooms return `404 ROOM_NOT_FOUND` and are never falsely marked completed.)

**Redis Cluster (Sharded Multi-Slot) Compatibility — NOT Compatible As Written:**
Multi-key Lua scripts currently touch keys that hash to **different slots** on Redis Cluster:
- `CREATE_ROOM_IF_ABSENT_LUA` / `CAS_SAVE_ROOM_LUA` touch: `dv:room:<code>`, `dv:timers:due`, `dv:timers:room:<code>:<type>`, `dv:timers:job:<jobId>`, `dv:match:idem:<matchId>:<uid>:<key>`, and `dv:user:room:<uid>`.
- `ENQUEUE_OR_MATCH_LUA` touches: `dv:mm:queue:<gameId>`, `dv:mm:user:<uid>`, `dv:user:room:<uid>`, and per-candidate `dv:mm:user:<oppUid>` / `dv:user:room:<oppUid>`.
- `SCHEDULE_TIMER_LUA` / `CLAIM_DUE_TIMERS_LUA` touch: `dv:timers:due`, `dv:timers:room:<code>:<type>`, and `dv:timers:job:<jobId>`.

Do **not** deploy against sharded Redis Cluster without first introducing same-slot `{hash_tags}` for room-scoped keys and sharded per-slot timer queues / matchmaking partitions.

**Required PostgreSQL Migration & Worker Deployment:**
- Apply `20261227000000_m12_match_ended_outbox` after M10, M11, and M12 base migrations (`prisma migrate deploy`).
- Every API instance safely runs both `DistributedTimerService` (`250ms` Redis lease poll) and `OutboxRelayService` (`1s` PostgreSQL `FOR UPDATE SKIP LOCKED` poll).
- Schedule a periodic cleanup job invoking `GamesService.pruneOutboxEvents({ deliveredBefore: now - 7d, undeliveredBefore: now - 30d })`.

---

## 4. Verification Results

### Executed Locally (Passed)
| Command | Result | Exit Code |
| --- | --- | --- |
| `prisma validate` / `prisma generate` (`v6.19.3`) | Valid & generated | `0` |
| `pnpm contracts:build` / `pnpm contracts:test` | **5 / 5 passed** | `0` |
| `pnpm engines:build` / `pnpm engines:test` | **20 / 20 passed** | `0` |
| `pnpm api:build` | Clean `nest build` (after removing duplicate `outcome` field accidentally placed on `StoredMatchRecord`) | `0` |
| `pnpm api:test` | **25 / 25 passed** (includes 2 new tests for atomic timer consistency & durable outbox relay) | `0` |
| `pnpm test` (root) | **34 / 34 passed** | `0` |
| `pnpm typecheck:all` | Clean across all 4 packages | `0` |
| `tsc --noEmit` on `apps/api/test/realtime.infra.integration.spec.ts` | Clean strict typecheck (`--experimentalDecorators --emitDecoratorMetadata`) | `0` |
| `pnpm lint` | Clean (`eslint .`, 0 errors, 0 warnings) | `0` |
| `pnpm build` | Production Next.js build succeeded (**39 routes**) | `0` |

### **NOT RUN** Locally (Environment Blockers)
Docker Desktop, PostgreSQL (`psql`/port `5432`), Redis (port `6379`), and Playwright are **not installed** on this Windows host. Therefore:
- Live PostgreSQL `match_ended_outbox` & `FOR UPDATE SKIP LOCKED` tests (`RUN_DB_TESTS=1`): **NOT RUN**.
- Live Redis `CREATE_ROOM_IF_ABSENT_LUA` / `CAS_SAVE_ROOM_LUA` `timerOps` tests (`RUN_REDIS_TESTS=1`): **NOT RUN**.
- M11 live PostgreSQL advisory-lock suite (`social.postgres.integration.spec.ts`): **NOT RUN**.
- Multi-pod Socket.IO + Playwright browser E2E tests: **NOT RUN**.

---

## 5. Remaining Limitations
1. **Live CI validation required before production launch:** In-memory doubles verify control flow and invariants, not actual Redis Lua runtime parsing (`cjson`), PostgreSQL `FOR UPDATE SKIP LOCKED` lock behavior, or Redis Sentinel failover.
2. **Global Redis Cluster scaling:** Deferred until sharded `{hash_tag}` redesign is justified by load.
3. **Outbox relay backoff observability:** `OutboxRelayService` logs structured `outbox_delivery_failed` warnings; wire Prometheus/OpenTelemetry counters and a `/health` metric check in the production deployment phase.
