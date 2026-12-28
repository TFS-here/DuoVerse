# Milestone 12 — Distributed Timer Design

## Architecture (`DistributedTimerService`)
Location: `apps/api/src/realtime/distributed-timer.service.ts` + `apps/api/src/realtime/redis-realtime.store.ts`

Replaces process-local `roomTimers`, `mismatchTimers`, and `graceTimers` `Map<string, Timeout>` authority with a Redis sorted-set delayed scheduler shared across all NestJS API instances.

### Redis Data Structures
- `dv:timers:due` (`ZSET`): score = UTC epoch ms due time (or lease expiry), member = `<jobId>`.
- `dv:timers:job:<jobId>` (`STRING` JSON): `{ jobId, type, roomCode, matchId, expectedVersion, deadlineIso, dueAtMs }`.
- `dv:timers:room:<roomCode>:<type>` (`STRING`): active `<jobId>` pointer for clean superseding/cancellation.

### Supported Timer Types
- `countdown` (`3s` lobby/rematch start)
- `turn_timeout` (`30s` Tic Tac Toe / Four in a Row, `20s` Memory Match + `250ms` grace)
- `memory_mismatch` (`1s` flip-back lock)
- `disconnect_grace` (`30s` reconnect window before forfeit)

### Lua Scripts
1. **`SCHEDULE_TIMER_LUA`**: Removes any prior job referenced by `dv:timers:room:<code>:<type>` and inserts the new job atomically.
2. **`CLAIM_DUE_TIMERS_LUA`**: Selects up to `limit` jobs with `score <= nowMs` and pushes their score forward by `TIMER_LEASE_MS` (`10_000ms`), guaranteeing **only one worker instance** executes each job at a time.
3. **`completeTimer`**: Removes finished job from `dv:timers:due` and clears the room pointer only if it still points to that job ID.

### Safety & Crash Recovery
- Every timer handler invokes `RoomsService` passing `job.expectedVersion`.
- If a player moved, reconnected, left, or another worker already transitioned the room, CAS rejects the stale job harmlessly.
- If a worker crashes mid-execution, its `10s` lease expires and another instance re-claims and executes (or discards as stale) automatically.
- `pollOnce()` runs every `250ms` (disabled during `NODE_ENV=test` so unit tests drive ticks deterministically).

## Verification Status
- **Implemented:** Yes (zero process-local authoritative timer Maps remain).
- **Unit-tested:** Verified with dual `DistributedTimerService` instances against in-memory double.
- **Tested with live Redis / multiple API pods:** **NOT RUN** (no Redis/Docker on this Windows host).
