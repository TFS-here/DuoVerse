# Milestone 12 — Final Integrity Audit (Read-Only)

**Date:** 2026-12-27  
**Scope:** Strictly read-only review of:
- `apps/api/src/realtime/redis-realtime.store.ts`
- `apps/api/src/realtime/rooms.service.ts`
- `apps/api/src/games/prisma-games.repository.ts`
- `apps/api/src/realtime/outbox-relay.service.ts`
- `apps/api/prisma/schema.prisma` & `apps/api/prisma/migrations/20261227000000_m12_match_ended_outbox/migration.sql`

**Source files modified:** None.  
**Dependencies added:** None.

> **Verification Boundary:** All findings come strictly from **static code inspection**. No live Redis OOM/runtime-error injection, live Lua execution, or live PostgreSQL cascade/cleanup tests were run (Docker, Redis, and PostgreSQL are not installed on this Windows host).

---

## Summary Table

| # | Check | Finding | Severity |
| --- | --- | --- | --- |
| A1 | Redis Lua validation | Zero pre-write validation of `timerOpsJson`, field types, TTL bounds, or Redis key types | **High** |
| A2 | Redis Lua write ordering | Room state (`SET`/`DEL`) and `idemKey` are written **before** `apply_timer_ops()` executes | **High** |
| A3 | Redis Lua OOM & partial state | Redis Lua does **not** roll back prior writes on runtime error or `OOM`; `DEL`/`ZREM` still succeed under `OOM` | **High** |
| A4 | Active-room cleanup ordering | `clearActiveRoomUids` `DEL` executes last; mid-script error leaves stale `dv:user:room:<uid>` keys | **Medium** |
| A5 | Atomicity vs. rollback wording | Docs state "atomic" Lua execution without explicitly warning that Lua lacks rollback on error/OOM | **Medium** |
| B1 | `match_id ON DELETE CASCADE` | No current code deletes `matches`, **but** cascade will silently drop `pending`/`processing`/`failed` outbox rows if future archival/deletion runs | **Medium** *(latent High if match deletion is added)* |
| B2 | `pruneOutboxEvents()` filter | `status: { not: "delivered" }` deletes aged `failed` (operator-review) and actively leased `processing` rows indiscriminately | **Medium** |
| B3 | Missing lease-owner guard on ack/retry | `markOutboxDelivered` / `markOutboxRetry` do not verify lease ownership (`locked_until` / worker token) | **Low** |
| B4 | `recipient_uid ON DELETE RESTRICT` | Prevents accidental user purge while outbox rows exist; document ordering for future 14-day deletion purge | **No issue found** *(note for purge job)* |

---

## Check A — Redis Lua Failure Safety

### A1. Missing Pre-Write Argument, JSON, and Key-Type Validation — **High**
- **Location:** `apps/api/src/realtime/redis-realtime.store.ts` — `APPLY_TIMER_OPS_SNIPPET` (`L36-62`), `CREATE_ROOM_IF_ABSENT_LUA` (`L69-85`), `CAS_SAVE_ROOM_LUA` (`L96-159`).
- **Actual Code Behavior:**
  - `cjson.decode(opsJson)` runs **inside** `apply_timer_ops()` with no `pcall` and no validation before writes start.
  - None of `item.op`, `item.type`, `item.job.jobId`, `item.job.dueAtMs`, `item.ttlSeconds`, `roomTtlSeconds`, `idemTtlSeconds`, or `expectedVersion` are type- or range-checked prior to mutating Redis.
  - Key types (`TYPE dv:timers:due` = `zset`/`none`, `TYPE pointerKey` = `string`/`none`, `TYPE dv:room:<code>` = `string`/`none`) are never verified before the first write.
- **Note:** Currently `RoomsService.buildScheduleOp()` (`rooms.service.ts:94-114`) constructs well-formed JSON with `ttlSeconds >= 60`, which lowers likelihood — **unless** a corrupted key type, future caller bug, or malformed input reaches `casSaveRoom()` / `createRoomIfAbsent()`.

### A2. Room State and Idempotency Are Written Before Timer Operations — **High**
- **Location:** `redis-realtime.store.ts`:
  - `CREATE_ROOM_IF_ABSENT_LUA`: `SET roomKey ... NX` (`L78`) runs **before** `apply_timer_ops()` (`L83`).
  - `CAS_SAVE_ROOM_LUA`: `DEL`/`SET roomKey` (`L134-138`) and `SET idemKey` (`L141-144`) run **before** `apply_timer_ops()` (`L146`).
- **Failure Scenario:** If `apply_timer_ops()` throws a runtime error (bad JSON, `nil` concatenation on `item.type`, non-numeric `dueAtMs` in `ZADD`, `ttlSeconds <= 0` in `SET EX`, or `WRONGTYPE`), Redis aborts the Lua script **without rolling back**. Consequences:
  1. The room state is **already committed** at `version + 1` (or deleted on close).
  2. The scoped `idempotencyKey` is **already committed**.
  3. The timer update never ran (or only ops `1..k-1` ran).
  4. Retrying the client action with the same `idempotencyKey` returns `idempotent_hit` (`{ version }`) — **silently hiding the lost timer** until TTL expiry!
- **Why validating before the first write helps (still not full rollback):** Parsing `cjson.decode(opsJson)`, checking every op field/type/TTL, and checking key types **before** `L134` prevents all malformed-input and wrong-type failures from occurring after writes.

### A3. Partial Updates Under Redis OOM and Command Errors — **High**
- **Location:** `APPLY_TIMER_OPS_SNIPPET` (`L46-59`) and `CAS_SAVE_ROOM_LUA` (`L134-154`).
- **Actual Code Behavior:**
  - `schedule` executes `ZREM` → `DEL oldJob` → `SET pointerKey` → `SET jobKey` → `ZADD dueZset`.
  - **Under Redis OOM (`maxmemory` exceeded):** Redis rejects memory-growing writes (`SET`, `ZADD`) with an `OOM` error, **while still allowing `DEL` and `ZREM`**. Even if every argument is valid:
    - `DEL roomKey` (room leave/close) or `ZREM`/`DEL` of the old timer can succeed,
    - then `SET pointerKey`, `SET jobKey`, or `ZADD dueZset` fails with `OOM`!
    - The script aborts with partial state: room mutated (or old timer deleted) and new timer missing (or orphaned in `dv:timers:due` without `jobKey`, which `CLAIM_DUE_TIMERS_LUA` later silently removes at `L270`).
  - **Note on `noeviction`:** Even with `maxmemory-policy noeviction`, Redis rejects `SET`/`ZADD` once full and does **not** roll back prior writes in the same Lua script. (Operational mitigation requires sufficient memory headroom + alerting + monitoring Redis `used_memory / maxmemory`.)

### A4. `clearActiveRoomUids` Executes Last — **Medium**
- **Location:** `redis-realtime.store.ts:148-154`.
- **Failure Scenario:** On `leaveRoom()` closing the room, `DEL roomKey` runs at `L135`, `apply_timer_ops()` runs at `L146`, and `DEL dv:user:room:<uid>` runs at `L151`. Any error in `apply_timer_ops()` leaves `dv:user:room:<uid>` pointing at the deleted room (partially mitigated by `createRoom()` clearing stale pointers when `getRoom()` returns `null`, but matchmaking `ENQUEUE_OR_MATCH_LUA` still rejects with `already_in_room` until cleared or expired!).

### A5. Documentation Distinction: Atomicity vs. Rollback — **Medium**
- **Location:** `docs/m12-redis-state-transition-contract.md`, `docs/m12-final-consistency-report.md`, and docstrings in `redis-realtime.store.ts`.
- **Actual Code Behavior:** Existing docs correctly describe single-threaded **atomic execution** (no interleaving with other Redis clients), **but never explicitly clarify** that Redis Lua does **not** provide ACID rollback if a script errors or hits `OOM` after its first write command executes.

---

## Check B — PostgreSQL Outbox Retention & Foreign Keys

### B1. `match_id ON DELETE CASCADE` — **Medium (Latent High on Future Match Deletion)**
- **Location:**
  - `apps/api/prisma/migrations/20261227000000_m12_match_ended_outbox/migration.sql:19`
  - `apps/api/prisma/schema.prisma:544`
- **Actual Code Behavior:**
  ```sql
  CONSTRAINT "match_ended_outbox_match_id_fkey"
    FOREIGN KEY ("match_id") REFERENCES "matches"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
  ```
- **Repo-wide deletion path audit (`Select-String` across `apps/api/src/**` and `migrations/**`):**
  - **Zero** code paths currently call `match.delete`, `match.deleteMany`, or `DELETE FROM "matches"`.
  - **Zero** archival jobs currently exist.
- **Risk Assessment:** Today, no runtime path triggers cascade deletion. However, if a future match archival/retention job or manual DBA script deletes a `matches` row while its `match_ended_outbox` rows are still `pending`, `processing`, or `failed`, PostgreSQL will **silently cascade-delete those rows** — permanently losing undelivered notifications, retry attempts, and active lease state.
- **Recommendation (not implemented — read-only):** Change `match_ended_outbox.match_id` FK to `ON DELETE RESTRICT` (matching `recipient_uid`) or detach archival from deletion so outbox rows must be explicitly verified `delivered`/expired before any parent `matches` purge.

### B2. `pruneOutboxEvents()` Can Delete Aged `processing` or `failed` Rows — **Medium**
- **Location:** `apps/api/src/games/prisma-games.repository.ts:540-554`.
- **Actual Code Behavior:**
  ```ts
  this.prisma.matchEndedOutbox.deleteMany({
    where: { status: { not: "delivered" }, createdAt: { lt: input.undeliveredBefore } },
  })
  ```
- **Issues Identified:**
  1. Matches `processing` rows even if a worker holds an active `lockedUntil` lease (should guard `OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }]`).
  2. Deletes terminal `failed` rows without separating operator-investigation retention from offline-`pending` expiration.
  3. No cron/worker currently calls `pruneOutboxEvents()` in production (exists as repository/service API + unit test only).
- **Positive check:** Fresh `pending`/`processing`/`failed` events (`createdAt >= undeliveredBefore`) are never touched, and recent `delivered` rows (`deliveredAt >= deliveredBefore`) are preserved.

### B3. Missing Lease-Ownership Guard on `markOutboxDelivered` / `markOutboxRetry` — **Low**
- **Location:** `apps/api/src/games/prisma-games.repository.ts:510-538`.
- **Actual Code Behavior:** Updates rows matching `{ eventId, status: { not: "delivered" } }` without checking whether `lockedUntil` still belongs to the claiming worker.
- **Scenario:** Worker A claims a row (`15s` lease), stalls past `15s`, Worker B re-claims it, then Worker A finishes and calls `markOutboxRetry()` — clearing Worker B's `lockedUntil` and allowing an extra overlapping delivery attempt. (Durable rewards are unaffected, and client `seenMatchEndedEventIds` deduplicates `match:ended`.)

### B4. `recipient_uid ON DELETE RESTRICT` — **No Issue Found**
- **Location:** `migration.sql:20`, `schema.prisma:545`.
- **Behavior:** Prevents silent loss of outbox records when deleting a user account. (Future account-purge workflows will need to explicitly prune/anonymize outbox rows prior to deleting `users`.)

---

## Static Inspection vs. Executed Verification

| Area | Static Inspection | Live Execution |
| --- | --- | --- |
| Redis Lua pre-write validation & write order | Inspected verbatim (**High gaps found**) | **NOT RUN** (no Redis/Docker) |
| Redis OOM partial-write behavior | Inspected verbatim (**High risk found**) | **NOT RUN** |
| `match_ended_outbox` FK & deletion paths | Inspected verbatim + repo-wide `Select-String` (**0 match-delete callers today; latent `CASCADE` risk**) | **NOT RUN** (no PostgreSQL/Docker) |
| `pruneOutboxEvents()` filter | Inspected verbatim (**Medium filter gap found**) | Unit-tested in-memory only (`realtime.security.spec.ts`); **NOT RUN** on PostgreSQL |
| M10–M12 prior local unit test runs | Earlier session: `contracts` 5/5, `engines` 20/20, `api` 25/25, root 34/34 | Not re-run here (strictly read-only review) |
