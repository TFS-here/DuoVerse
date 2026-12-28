# Milestone 12 — Redis Failure-Safety, OOM Policy & Operational Runbook

**Date:** 2026-12-27  
**Reference audit:** `docs/m12-final-integrity-audit.md` (Findings A1–A5)  
**Primary implementation:**
- `apps/api/src/realtime/redis-realtime.store.ts`
- `apps/api/src/realtime/rooms.service.ts`
- `apps/api/src/realtime/distributed-timer.service.ts`
- `apps/api/src/realtime/realtime.constants.ts`

---

## 1. Fundamental Redis Lua Constraint (Atomicity ≠ Rollback)

Redis Lua scripts execute single-threadedly **without interleaving** with other clients. However, **Redis does NOT automatically roll back earlier writes** if a later command inside the same Lua script throws a runtime error, hits `WRONGTYPE`, or fails with `OOM`.

> **`maxmemory-policy noeviction` does NOT provide script rollback.**  
> Under `noeviction`, Redis rejects memory-growing commands (`SET`, `ZADD`) with `OOM`, while **continuing to allow `DEL` and `ZREM`**. Any prior `DEL`/`ZREM` in the same script remains applied when the script aborts.

Because of this guarantee boundary, DuoVerse **never** treats a multi-key Lua script as an ACID rollback transaction.

---

## 2. Single-Key Authoritative Room Record Design

All authoritative room data is consolidated inside **one Redis JSON key** (`dv:room:<code>`), bounded to `MAX_ROOM_RECORD_BYTES = 65_536` (64 KiB):

- Current room state (`status`, `slots`, `match`, `deadlineIso`)
- Monotonic `version`
- Authoritative `timerIntents` map (`countdown`, `turn_timeout`, `memory_mismatch`, `disconnect_grace`)
- Bounded `idempotencyRecords` map (`MAX_IDEMPOTENCY_RECORDS = 64` entries per room, keyed by `matchId:actorUid:idempotencyKey`, storing `{ fingerprint, responseJson, expiresAtMs }`)

### Execution Order in `CREATE_ROOM_IF_ABSENT_LUA` and `CAS_SAVE_ROOM_LUA`
1. **Pre-write validation (zero Redis writes if any check fails):**
   - Range/type check on `expectedVersion`, `roomTtlSeconds > 0`, `maxBytes > 0`.
   - Byte-length check against `MAX_ROOM_RECORD_BYTES` (`65_536` bytes), performed in both Node.js (`Buffer.byteLength`) and Lua (`#nextRoomJson > maxBytes`).
   - `TYPE dv:room:<code>` must be `none` or `string` (`wrong_type` otherwise).
   - `pcall(cjson.decode, nextRoomJson)` validates payload syntax.
   - `validate_timer_ops_json()` validates `timerOps` JSON, allowed timer types, `jobId`, numeric `dueAtMs`, and `ttlSeconds > 0`.
2. **Read & validate current authoritative state:**
   - Missing key → `not_found`.
   - Corrupted JSON or non-numeric `version` → `corrupted_room` (no overwrite).
   - Embedded `idempotencyRecords[key]` checked against logical `expiresAtMs > nowMs` **before** `version` comparison:
     - Same fingerprint → `idempotent_hit` (returns cached `responseJson`).
     - Different fingerprint → `idempotency_conflict`.
   - `current.version ~= expectedVersion` → `version_conflict` (returns latest raw JSON).
3. **Single authoritative write:**
   - Exactly **one** `SET dv:room:<code> <json> EX <ttl>` (or `DEL` on close) commits room state, monotonic `version`, `timerIntents`, and `idempotencyRecords` together.
   - Either the single `SET` succeeds in full or fails before mutating the room key.
4. **Best-effort derived index updates (`pcall`):**
   - `sync_timer_index()` updates `dv:timers:due`, `dv:timers:room:<code>:<type>`, and `dv:timers:job:<jobId>` inside `pcall` **after** checking `TYPE` of every touched key.
   - If `sync_timer_index()` fails (`OOM`, `WRONGTYPE`, etc.), the script returns `ok_index_degraded` / `created_index_degraded` instead of aborting silently.
   - The authoritative `dv:room:<code>` record (including `timerIntents` and `idempotencyRecords`) remains **100% intact**.
   - `clearActiveRoomUids` `DEL` commands are each wrapped in `pcall` so an index issue never skips cleanup of user room pointers.

---

## 3. Derived Indexes & Recovery Behavior

| Redis Key Pattern | Role | Recovery Mechanism |
| --- | --- | --- |
| `dv:room:<code>` | **Authoritative** room state + `version` + `timerIntents` + bounded `idempotencyRecords` | Single `SET` with `EX 7200` (2h). Requires Redis AOF + replication for failover durability. |
| `dv:timers:due` (ZSET) | **Derived** scheduling index | `DistributedTimerService.reconcileOnce()` runs on startup and every `TIMER_RECONCILE_INTERVAL_MS` (`10s`), scanning `dv:room:*` and re-adding missing jobs from `room.timerIntents`. Skips jobs already present in ZSET + job key so active leases are never clobbered. |
| `dv:timers:room:<code>:<type>` | **Derived** pointer for replacing old job IDs | Rebuilt by `syncTimerIndexForRoom()`. Stale pointers become harmless because every timer handler validates `expectedVersion` via CAS. |
| `dv:timers:job:<jobId>` | **Derived** serialized timer job payload | Rebuilt by `syncTimerIndexForRoom()`; missing payload entries are pruned by `CLAIM_DUE_TIMERS_LUA`. |
| `dv:user:room:<uid>` | **Derived** active-room guard pointer | If orphaned by crash/error, `createRoom()` detects `getRoom(code) === null` and clears it automatically; TTL expires after 2h. |

---

## 4. Behavior Under Failure Modes

| Failure Mode | Observed Behavior | Recoverability |
| --- | --- | --- |
| **Redis OOM (`maxmemory` reached)** | Oversized payloads rejected pre-write (`record_too_large`). If `SET dv:room:<code>` fails with `OOM`, Node receives an error and **nothing in the room mutated**. If `SET dv:room:<code>` succeeds (e.g., same-size overwrite or smaller) and a subsequent `ZADD`/`SET` in `sync_timer_index()` hits `OOM`, `pcall` catches it and returns `ok_index_degraded`; authoritative `timerIntents` stay intact. | Operator must free memory / restore headroom; `reconcileOnce()` automatically restores missing ZSET entries on subsequent ticks once memory clears. **Residual gap:** `DEL` on `clearActiveRoomUids` or old timer `ZREM`/`DEL` can execute before an `OOM` inside `sync_timer_index()`; timer intent still heals via `reconcileOnce()`, and stale `dv:user:room:<uid>` heals on next `createRoom()`. |
| **`WRONGTYPE` on `dv:room:<code>`** | Caught pre-write by `key_type_is()` → returns `wrong_type`; mapped to HTTP/Socket `500 INTERNAL_ERROR`. | Zero writes executed. Operator inspects/deletes bad key. |
| **`WRONGTYPE` on `dv:timers:due` / pointer / job key** | Caught by `key_type_is()` inside `sync_timer_index()` → returns `ok_index_degraded`; authoritative room + `timerIntents` remain intact. | Once bad key is repaired/deleted, `reconcileOnce()` rebuilds all missing index entries idempotently. |
| **Malformed / corrupted room JSON** | Caught by `pcall(cjson.decode, rawCurrent)` → returns `corrupted_room`; `getRoom()` returns `null`. Never silently overwritten. | Alert on `corrupted_room`; manual inspection or room expiration (void match policy). |
| **Redis disconnection** | `ioredis` returns connection error; `casSaveRoom()` throws; gateway returns safe error ACK without emitting false room state. | Transient blips recover automatically; active rooms survive if primary remains up or Sentinel promotes synced replica. |
| **NestJS worker crash** | Committed room state & `timerIntents` remain in Redis; active timer leases expire after `TIMER_LEASE_MS = 10s` and another pod reclaims. | `reconcileOnce()` also runs immediately on pod startup/restart. |
| **Redis primary failover** | Supported with Redis Sentinel primary-replica + `appendonly yes` (`appendfsync everysec`). Small async-replication loss window (<1s) remains possible on ungraceful primary kill. | Unrecoverable active rooms are handled via explicit void/reconnect policy (see `docs/m12-recovery-and-finalization.md`). |

---

## 5. Production Operational Requirements

1. **Memory policy:** Set `maxmemory-policy noeviction` on the real-time Redis instance so active room records and timer keys are **never** silently evicted under pressure. *(Reminder: `noeviction` prevents silent eviction; it does NOT make multi-command Lua scripts rollback on `OOM`.)*
2. **Memory headroom & alerts:**
   - Provision at least **40% memory headroom** above peak concurrent room/presence usage.
   - Alert (warning) at **70%** `used_memory / maxmemory`; page (critical) at **85%**.
   - Monitor `rejected_connections`, `evicted_keys` (must remain `0`), and `oom` command errors.
3. **Persistence:** Enable `appendonly yes` with `appendfsync everysec` and periodic RDB snapshots (`save 900 1`, `save 300 10`) on durable disk storage.
4. **Replication & failover:** Deploy standalone Redis (single-node dev/small prod) or **Redis Sentinel** primary + ≥1 replica with automatic failover.
5. **Topology caveat (Redis Cluster):** Multi-key Lua scripts touch keys in different hash slots (`dv:room:<code>`, `dv:timers:due`, `dv:user:room:<uid>`). **NOT Redis Cluster compatible** as written. Moving to Redis Cluster requires hash-tag sharding (e.g. `{shard}:...`) and per-shard timer queues.
6. **Monitoring & runbook signals:**
   - Log and alert on `ok_index_degraded` / `created_index_degraded` events.
   - Alert if `timer_index_reconcile_error` repeats for >3 consecutive ticks (`30s`).
   - Alert immediately on any `corrupted_room`, `wrong_type`, or repeated `record_too_large` error.
   - Track `reconcileOnce().synced > 0` spikes — sustained non-zero `synced` indicates timer-index write degradation or Redis memory pressure.

---

## 6. Verification Status

| Area | Status | Notes |
| --- | --- | --- |
| Single-key authoritative record + pre-write validation + `pcall` index | **Implemented** | `redis-realtime.store.ts`, `rooms.service.ts`, `distributed-timer.service.ts` |
| Oversized record (`> 65_536`), `wrong_type`, `corrupted_room` rejection | **Unit-tested** | `realtime.security.spec.ts` (`InMemoryKvStore`) |
| Simulated ZSET write failure preserving `timerIntents` + idempotent `reconcileOnce()` | **Unit-tested** | `realtime.security.spec.ts` |
| Embedded `idempotencyRecords` recovery, logical expiry, `MAX_IDEMPOTENCY_RECORDS = 64` cap | **Unit-tested** | `realtime.security.spec.ts` |
| Live Redis Lua `CAS_SAVE_ROOM_LUA` & `WRONGTYPE` ZSET degradation | **NOT RUN** | Ready in `apps/api/test/realtime.infra.integration.spec.ts` (`RUN_REDIS_TESTS=1`); Redis/Docker not installed locally |
| Live Redis actual `OOM` memory-limit injection | **NOT TESTED** | Not safe/available without dedicated containerized Redis with small `maxmemory`; requires staging chaos test before GA |
| Live Sentinel failover & AOF recovery drill | **NOT TESTED** | Deployment-environment verification required before production launch |
