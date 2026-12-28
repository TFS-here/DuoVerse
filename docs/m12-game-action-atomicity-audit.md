# Milestone 12 — Game Action Atomicity & Distributed-State Audit (Read-Only)

**Date:** 2026-12-26  
**Scope:** Strictly read-only inspection of actual M12 implementation (`match-engine.service.ts`, `redis-realtime.store.ts`, `rooms.service.ts`, `matchmaking.service.ts`, `realtime.gateway.ts`, `prisma-games.repository.ts`, `use-realtime-store.ts`, and M12 test suites).  
**Source files modified:** None.  
**Dependencies added:** None.

> **Verification Boundary Note:** All findings below are derived strictly from **static code inspection**. Docker Desktop, PostgreSQL, and Redis are **not installed** on this host, so **zero** live Redis Lua, multi-instance Socket.IO, failover, or PostgreSQL MVCC tests have been executed yet.

---

## Summary Table

| # | Area | Severity | Short Verdict |
| --- | --- | --- | --- |
| 1 | Non-atomic `GET` → validate → `SET` room mutations | **Critical** | Unconditional `saveRoom()` allows lost updates across concurrent actions |
| 2 | Two distinct actions sharing the same `expectedVersion` | **Critical** | Both can pass `expectedVersion === room.version` and commit (`version+1`) |
| 3 | `SET NX EX` idempotency scope & timing | **High** | Reserves key *before* validation/write, burns invalid/crashed keys, not scoped by `actorUid` or action hash |
| 4 | Crash between idempotency reservation & room save | **Medium** | Retry with same key fails for 300s even though move never committed |
| 5 | Multi-instance room coordination | **Critical** | Zero distributed lock / Redis Lua CAS / `WATCH` across NestJS instances |
| 6 | Process-local timers (`roomTimers`, `mismatchTimers`, `graceTimers`) | **High** | Single-process `Map<string, Timeout>` drops timers on restart & cannot cancel timers on peer instances |
| 7 | Redis restart / failover durability | **Medium** | Active matches vanish from Redis (`ROOM_NOT_FOUND`); finalized DB results stay durable |
| 8 | Duplicate `match:ended` emission | **Medium** | PostgreSQL prevents double XP, but `finalizeRoomMatch` ignores `alreadyFinalized` before emitting |
| 9 | Reconnect (`joinRoom`) stale overwrite risk | **High** | `joinRoom` uses same unlocked `GET` → `SET`; client `useRealtimeStore` ignores stale versions correctly |
| 10 | Matchmaking Lua block re-enqueue & head-of-line cap | **Low** | Re-enqueue after block check runs outside Lua; `ZRANGE 0 5` inspects only 6 oldest entries |

---

## Detailed Findings

### 1. Game Action Validation and Room Version Updates Are Not Atomic — **Critical**
- **Files & Functions:**
  - `apps/api/src/realtime/rooms.service.ts` — `applyMatchAction()` (`L390-436`), `joinRoom()`, `setReady()`, `selectGame()`, `startMatchFromCountdown()`, `resolveMismatch()`, `triggerTurnTimeout()`, `voteRematch()`, `leaveRoom()`, `markDisconnected()`, `expireDisconnectGrace()`.
  - `apps/api/src/realtime/redis-realtime.store.ts` — `getRoom()` (`L123-128`), `saveRoom()` (`L130-133`).
- **Actual Code Behavior:**
  - `getRoom()` executes a plain `redis.GET`.
  - Validation and state mutation run in Node.js memory.
  - `saveRoom()` executes an unconditional `redis.SET key json EX ttl` without checking that the stored `version` still equals the read `version`.
- **Race-Condition Scenario:**
  - Request A (`GET` returns `version: 5`) and Request B (`GET` returns `version: 5`) execute concurrently (either on two NestJS instances **or** on a single instance because `await this.kv.recordIdempotencyKey(...)` at `L396` yields the event loop between `getRoom` and `saveRoom`). Both mutate their local copy to `version: 6` and overwrite Redis; whichever `SET` arrives last silently erases the earlier write.
- **Existing Protection:** In-memory monotonic `room.version += 1` (`bump()`); per-player rate limiting.
- **Missing Protection:** Redis Lua Compare-And-Swap (`saveRoomIfVersionMatches(code, expectedVersion, nextRoom)`), `WATCH/MULTI/EXEC`, or a per-room distributed lock/serialization queue.

### 2. Two Different Actions With the Same `expectedVersion` Can Both Be Accepted — **Critical**
- **Files & Functions:** `apps/api/src/realtime/match-engine.service.ts` — `applyAction()` (`L193-218`); `apps/api/src/realtime/rooms.service.ts` — `applyMatchAction()` (`L390-436`).
- **Actual Code Behavior:** `applyAction()` checks `cmd.expectedVersion !== room.version` (`L207`) strictly against the stale snapshot read before `recordIdempotencyKey()`.
- **Race-Condition Scenario:** Two different legal commands carrying distinct `idempotencyKey`s and the same `expectedVersion: 5` (e.g., player clicking cell `0` and cell `4` simultaneously, or a move racing with `triggerTurnTimeout()` / `leaveRoom()`) both pass validation against `version: 5` and both return `{ ok: true, data: { version: 6 } }`.
- **Existing Protection:** None against concurrent execution; `applyAction()` check is effective only when actions execute strictly serially against the latest Redis state.
- **Missing Protection:** Atomic version CAS inside Redis Lua on commit (rejecting the second writer with `VERSION_CONFLICT` and re-emitting the winner's state).

### 3. `SET NX EX` Does Not Protect Against Concurrent Distinct Requests — **High**
- **Files & Functions:** `apps/api/src/realtime/redis-realtime.store.ts` — `recordIdempotencyKey()` (`L154-158`); `apps/api/src/realtime/rooms.service.ts` — `applyMatchAction()` (`L395-403`).
- **Actual Code Behavior:** Executes `SET dv:match:idem:<matchId>:<key> "1" EX 300 NX`.
- **Race-Condition Scenario:** Any two concurrent requests carrying **different** UUIDs pass `SET NX EX` simultaneously and enter the unlocked read-modify-write section.
- **Existing Protection:** Blocks exact replay of an identical `idempotencyKey` within `300s`.
- **Missing Protection:** Atomic commit coupling idempotency recording with version CAS (idempotency alone never serializes distinct commands).

### 4. Server Crash / Failure After Reserving Idempotency Key Before Committing State — **Medium**
- **Files & Functions:** `apps/api/src/realtime/rooms.service.ts` — `applyMatchAction()` (`L395-430`).
- **Actual Code Behavior:** `recordIdempotencyKey()` executes **before** `matchEngine.applyAction()` (`L405`) and **before** `saveRoom()` (`L429`).
- **Race-Condition Scenario:**
  - If `matchEngine.applyAction()` returns an error (`NOT_YOUR_TURN`, `INVALID_MOVE`, `RESOLVING_MISMATCH`), the key is already burned for `300s`.
  - If the Node.js process crashes or Redis `saveRoom()` fails between `L396` and `L429`, the move is never committed, yet a client retry with the same `idempotencyKey` is rejected with `VERSION_CONFLICT: "Duplicate action ignored."` for 5 minutes.
- **Existing Protection:** None (no rollback/delete of key on validation error, no cached ack payload).
- **Missing Protection:** Record the idempotency key **inside the same Redis Lua CAS script** that commits the updated room state (or delete key on pre-commit failure / store final status + response).

### 5. Idempotency Keys Are Not Scoped by Authenticated Player or Action — **High**
- **Files & Functions:** `apps/api/src/realtime/realtime.constants.ts` — `REDIS_KEYS.matchIdempotency` (`L41`); `apps/api/src/realtime/redis-realtime.store.ts` — `recordIdempotencyKey()` (`L154-158`).
- **Actual Code Behavior:** Key is `dv:match:idem:${matchId}:${key}` — omits `actorUid` and any hash of the action payload.
- **Race-Condition / Abuse Scenario:**
  - Player B submitting a command with Player A's `idempotencyKey` collides with (and can preemptively burn/poison) Player A's key. (Our own M12 test 13 actually showed Bob being rejected when reusing Alice's `dupKey`!)
  - Reusing the same key with a different move payload silently returns `"Duplicate action ignored."` rather than detecting payload mismatch.
- **Existing Protection:** Scoped by `matchId` (prevents cross-match collisions) and UUID format validation in `MatchActionCommandSchema`.
- **Missing Protection:** Scope key as `dv:match:idem:${matchId}:${actorUid}:${key}` and store a SHA-256 fingerprint of `{ expectedVersion, action }` to distinguish genuine retries from conflicting reuse.

### 6. Two NestJS Instances Can Process Actions for the Same Room Simultaneously — **Critical**
- **Files & Functions:** `apps/api/src/realtime/rooms.service.ts`; `apps/api/src/realtime/redis-realtime.store.ts`; `apps/api/src/realtime/redis-io.adapter.ts`.
- **Actual Code Behavior:** `@socket.io/redis-adapter` distributes outbound broadcasts across instances, **but does not route or serialize inbound room commands** to a single owner instance, and `RedisRealtimeKvStore` provides no lock or Lua CAS.
- **Race-Condition Scenario:** Player 1 connected to Instance A and Player 2 connected to Instance B (or rapid reconnect landing on Instance B) mutate the same `dv:room:<code>` concurrently. Both read old state, compute independent `version + 1` snapshots, overwrite Redis, and broadcast divergent `room:state` / `match:state` payloads.
- **Existing Protection:** Redis adapter ensures broadcasts reach sockets on both instances; PostgreSQL protects durable finalization (`matches.id` PK + advisory locks).
- **Missing Protection:** Atomic Redis Lua version-checked writes (CAS) or a per-room distributed lock/lease, plus conditional pub/sub broadcast only after CAS succeeds.

### 7. Countdown, Turn, Mismatch, and Grace Timers Are Not Safe Across Multiple Instances — **High**
- **Files & Functions:** `apps/api/src/realtime/realtime.gateway.ts` — `roomTimers`, `mismatchTimers`, `graceTimers` (`L99-101`, `L275-336`).
- **Actual Code Behavior:** All timers are in-memory `Map<string, ReturnType<typeof setTimeout>>` on each `RealtimeGateway` instance.
- **Race-Condition / Failure Scenario:**
  - **Instance crash/restart:** All pending countdowns, turn timeouts, Memory Match 1s mismatch flips, and 30s disconnect forfeits disappear permanently; rooms freeze until the 2-hour Redis TTL expires.
  - **Cross-instance cancellation failure:** Instance A schedules a turn timeout; player moves on Instance B. `B.clearTimer()` only clears B's empty map. When A's timer fires 30s later, if the turn happened to return to the same deadline window (or if Redis CAS is absent), A runs `triggerTurnTimeout()`.
  - **Disconnect on different instance:** `handleDisconnect()` on Instance B may schedule a grace timer that `onRoomJoin()` on Instance A cannot clear.
- **Existing Protection:** Each handler re-reads `room` from Redis and verifies `status` and `deadlineIso <= now` before acting (`startMatchFromCountdown`, `triggerTurnTimeout`, `expireDisconnectGrace`).
- **Missing Protection:** Distributed timer scheduling (e.g., Redis delayed queue / sorted set polled with atomic claim, or BullMQ delayed jobs) combined with CAS version checks on state mutation.

### 8. Active Room State After Redis Restart or Failover — **Medium**
- **Files & Functions:** `apps/api/src/realtime/redis-realtime.store.ts`; `apps/api/src/realtime/rooms.service.ts`.
- **Actual Code Behavior:** Live `ServerRoomRecord` (including Memory Match's unrevealed deck), `dv:user:room:<uid>`, `dv:mm:queue:*`, `dv:presence:*`, and `dv:match:idem:*` reside exclusively in Redis with `EX` TTLs. There is no active-match write-through to PostgreSQL.
- **Failure Scenario:** An unpersisted Redis restart/flush drops all in-progress matches (`ROOM_NOT_FOUND`), clears queue tickets, resets presence to `offline`, and clears `dv:match:idem:*` (note: durable completed matches, `matches.id`, XP, stats, and quests in PostgreSQL remain completely intact).
- **Existing Protection:** Durable match outcomes persist in PostgreSQL; clients handle `ROOM_NOT_FOUND` cleanly.
- **Missing Protection:** Operational requirement for Redis persistence (AOF `appendonly yes` / managed replication with failover), plus documented graceful void/restart UX if an ephemeral match is lost.

### 9. Duplicate Match Finalization vs. Duplicate Completion Events — **Medium**
- **Files & Functions:** `apps/api/src/games/prisma-games.repository.ts` — `finalizeMatchAtomic()` (`L39-195`); `apps/api/src/realtime/rooms.service.ts` — `finalizeRoomMatch()` (`L770-840`).
- **Actual Code Behavior:**
  - **Database finalization:** Strongly protected. `finalizeMatchAtomic()` acquires canonical advisory locks (`progression:<low>`, `progression:<high>`), checks `matches.id`, throws `MatchAlreadyFinalizedSentinel` if already present, and catches `P2002` — returning `{ alreadyFinalized: true, players }`. Double XP, double stats, and double quest increments are prevented.
  - **Socket.IO `match:ended` broadcast:** `finalizeRoomMatch()` ignores `finalized.alreadyFinalized` (`L822-830`) and always returns `endedEvents` to emit!
- **Race-Condition Scenario:** Concurrent `leaveRoom()` and `applyMatchAction()` (or `triggerTurnTimeout()`) on two instances both see `match.finalized === false` in Redis, both call `finalizeMatchAtomic()` (DB awards XP **once**), and **both emit `match:ended`**.
- **Existing Protection:** PostgreSQL transaction + `matches.id` PK + advisory locks guarantee idempotent XP/stats/quest state.
- **Missing Protection:** Return `[]` from `finalizeRoomMatch()` when `finalized.alreadyFinalized === true` so duplicate `match:ended` broadcasts are suppressed (and commit room state via CAS so `finalized: true` is atomic).

### 10. Stale Socket Reconnect Overwriting Newer Room State — **High (Server) / No Issue Found (Client)**
- **Files & Functions:** `apps/api/src/realtime/rooms.service.ts` — `joinRoom()` (`L246-260`); `apps/api/src/realtime/realtime.gateway.ts` — `onResync()` (`L457-470`); `src/stores/use-realtime-store.ts` — `applyRoomState()` (`L74-86`).
- **Actual Code Behavior:**
  - **Server `joinRoom()`:** Preserves existing match data and flips only `slot.connected = true`, `disconnectedAtIso = null`, and `reconnecting → playing`. However, because it uses unlocked `GET` → `SET`, a move committed concurrently on another socket between `getRoom()` and `saveRoom()` can be silently overwritten by `joinRoom()`'s stale room snapshot.
  - **Server `onResync()`:** Read-only (`getRoomForPlayer()`), cannot overwrite Redis state.
  - **Client `useRealtimeStore.applyRoomState()`:** Ignores any event with `room.version <= current.lastSeenVersion` for the same room code, and flags `needsResync` if `room.version > current.lastSeenVersion + 1`. Client `use-realtime-session.ts` listens to `room:state` (not `match:state`), avoiding duplicate state writes.
- **Existing Protection:** Client monotonic guard + read-only `room:resync`.
- **Missing Protection:** Atomic Redis CAS inside `joinRoom()` (and `markDisconnected()` / `leaveRoom()`).

---

## Additional Low-Severity Observation

- **Matchmaking Block Re-Enqueue & Head-of-Line Scan (`matchmaking.service.ts:62-71`, `redis-realtime.store.ts:51-65`):**
  - `ENQUEUE_OR_MATCH_LUA` atomically dequeues the opponent, then `MatchmakingService` checks `socialRepo.isBlockedEitherWay()` outside Lua. If blocked, re-enqueueing runs as a separate call (small window where process crash drops the waiting opponent from the queue).
  - `ZRANGE queueKey 0 5` inspects only the 6 oldest candidates; if all 6 are blocked or already in rooms, compatible candidate #7 will not be paired until stale entries expire.

---

## Verification Matrix

| Check | Static Code Inspection | Live Redis / PostgreSQL |
| --- | --- | --- |
| Room `GET`→`SET` race & `expectedVersion` CAS | Verified (**Missing — Critical**) | **NOT RUN** (no Redis/Docker) |
| Idempotency key scoping & pre-write burn | Verified (**Incomplete — High/Medium**) | **NOT RUN** |
| Multi-instance timers (`Map<string, Timeout>`) | Verified (**Local-only — High**) | **NOT RUN** |
| PostgreSQL `finalizeMatchAtomic` XP idempotency | Verified (**Strong**) | **NOT RUN** (no PostgreSQL/Docker) |
| `finalizeRoomMatch` duplicate `match:ended` emission | Verified (**Missing `alreadyFinalized` guard — Medium**) | **NOT RUN** |
| Client monotonic `lastSeenVersion` guard | Verified (**No issue found**) | **NOT RUN** (no Playwright E2E) |
