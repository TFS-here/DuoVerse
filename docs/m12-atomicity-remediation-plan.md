# Milestone 12 — Critical Atomicity & Distributed-State Remediation Plan

**Date:** 2026-12-26  
**Audit Reference:** `docs/m12-game-action-atomicity-audit.md`  
**Scope:** P0/P1/P2 correctness, concurrency safety, distributed coordination, and recovery. No M13 work.

---

## 1. Atomic Room State Transition (Phase 1 — P0)

Replace every unconditional `GET` → mutate → `SET` room write with a single Redis Lua Compare-And-Swap (`CAS_SAVE_ROOM_LUA`):

- **Inputs:**
  - `KEYS[1]` = `dv:room:<code>`
  - `KEYS[2]` = optional `dv:match:idem:<matchId>:<actorUid>:<idempotencyKey>`
  - `ARGV`: `expectedVersion`, `nextRoomJson`, `roomTtlSeconds`, `deleteIfClosed` (`"1"`/`"0"`), optional `idemFingerprint`, `idemResponseJson`, `idemTtlSeconds`, optional `clearUserKey1`, `clearUserKey2`.
- **Atomic checks inside Redis Lua (single-threaded, zero interleaving):**
  1. If `KEYS[2]` exists:
     - Compare stored `fingerprint` with `idemFingerprint`.
     - Same fingerprint → return `{"idempotent_hit", stored.ackJson}` (room untouched).
     - Different fingerprint → return `{"idempotency_conflict"}` (room untouched).
  2. Read `KEYS[1]`:
     - Missing → return `{"not_found"}`.
     - Decode JSON (`cjson.decode`) and compare `current.version == expectedVersion`.
     - Mismatch → return `{"version_conflict", rawCurrent}` (room untouched).
  3. Commit:
     - Write `nextRoomJson` with `EX roomTtlSeconds` (or `DEL` if `deleteIfClosed == "1"`).
     - If `KEYS[2]` provided, store `{ fingerprint, ackJson }` with `EX idemTtlSeconds`.
     - Optionally remove cleared user active-room keys.
     - Return `{"ok"}`.
- **Mutation coverage:** `joinRoom`, `selectGame`, `setReady`, `startMatchFromCountdown`, `applyMatchAction`, `resolveMismatch`, `triggerTurnTimeout`, `voteRematch`, `leaveRoom`, `markDisconnected`, `expireDisconnectGrace`, and `markRoomFinalized`.

---

## 2. Scoped Idempotency Lifecycle (Phase 2 — P0)

- **Key format:** `dv:match:idem:<matchId>:<actorUid>:<idempotencyKey>` (TTL `300s`).
- **Canonical fingerprint (`v1`):** SHA-256 hex of `v1|${matchId}|${actorUid}|${expectedVersion}|${gameId}|${canonicalActionJson}` (keys sorted deterministically).
- **Lifecycle rules:**
  - Never reserved prior to validation or state commit.
  - Validation errors (`INVALID_MOVE`, `NOT_YOUR_TURN`, `RESOLVING_MISMATCH`, `VERSION_CONFLICT`) never burn the key.
  - Crash before Lua CAS commit leaves the key free for safe retry.
  - Same player + match + key + identical fingerprint → returns stored prior `SocketAck` payload (`{ version }`).
  - Same player + match + key + different fingerprint → explicit `VERSION_CONFLICT` ("Idempotency key reused with a different action payload.").
  - Different players using the same UUID key → isolated namespaces, zero collision.

---

## 3. Distributed Timer Strategy (Phase 4 — P1)

Replace process-local `roomTimers`, `mismatchTimers`, and `graceTimers` `Map<string, Timeout>` authority with a **Redis sorted-set delayed scheduler (`DistributedTimerService`)**:

- **Keys:**
  - `dv:timers:due` (`ZSET`, score = UTC due epoch ms, member = `<jobId>`)
  - `dv:timers:job:<jobId>` (JSON payload: `{ jobId, type, roomCode, matchId, expectedVersion, deadlineIso }`)
  - `dv:timers:room:<roomCode>:<type>` (active job ID pointer so new moves/reconnects replace obsolete job IDs cleanly).
- **Atomic claim (`CLAIM_DUE_TIMERS_LUA`):**
  - Fetches jobs with `score <= nowMs` (bounded batch, default `20`).
  - Immediately leases each claimed job by pushing its score forward to `nowMs + leaseMs` (`10_000ms`), so **only one NestJS instance** processes a given job at a time.
  - If a worker crashes mid-execution, the lease expires and another instance re-claims it automatically.
- **Safety guarantee:** Every timer job carries `expectedVersion` and commits via `CAS_SAVE_ROOM_LUA`. Stale jobs (superseded by a move, reconnect, or another worker) harmlessly return `version_conflict` / `not_found` and are acked/deleted.

---

## 4. Recovery & Finalization Policy (Phases 5 & 6 — P1)

- **Redis Failure / Restart Policy — Explicit Policy B + AOF Requirement:**
  - Production deployment MUST run Redis with `appendonly yes` (`appendfsync everysec`), replication, and automatic failover.
  - If Redis restarts without persisted state and an active match key disappears, `GET /rooms/:code` / `room:resync` returns explicit `ROOM_NOT_FOUND` (the match is treated as **lost/void**, NEVER silently marked completed, and zero XP is awarded).
- **Exactly-Once DB Finalization vs. Retryable Network Broadcast:**
  - PostgreSQL `finalizeMatchAtomic()` remains the single source of truth for XP, stats, and UTC daily quests.
  - `finalizeRoomMatch()` suppresses duplicate emissions whenever `finalized.alreadyFinalized === true`.
  - Before broadcasting `match:ended`, server stores an outbox entry keyed by stable `eventId = match-ended:<matchId>:<uid>` in Redis (`dv:outbox:match_ended`). Delivery removes/marks it sent; crashes before emit allow retry on reconnect/sweep.
  - Client `useRealtimeStore` tracks `seenMatchEndedEventIds` to deduplicate retries safely.

---

## 5. Matchmaking Improvements (Phase 7 — P2)

- Increase candidate scan window in `ENQUEUE_OR_MATCH_LUA` from `ZRANGE 0 5` to `ZRANGE 0 49` to prevent head-of-line blocking when oldest entries are in rooms or blocked.
- Add atomic `requeueWaitingPlayer()` (preserves original enqueue timestamp!) if a post-Lua bidirectional block check rejects a candidate pair, and prevent pairing blocked users via an optional `excludeUids` retry loop without dropping waiting players.

---

## 6. Testing Plan (Phase 8)

- **Local automated unit/security tests** (deterministic `InMemoryKvStore` implementing exact CAS, scoped idempotency, timer lease, and outbox semantics — explicitly **NOT** claiming to prove real Redis Lua atomicity).
- **Docker/CI integration tests** (`apps/api/test/realtime.infra.integration.spec.ts` gated on `RUN_DB_TESTS=1` / `RUN_REDIS_TESTS=1`): concurrent real Redis Lua CAS, multi-instance simulation, scoped idempotency, timer lease single-worker claim, reconnect-vs-move, failover/void behavior, and PostgreSQL concurrent `finalizeMatchAtomic`.
