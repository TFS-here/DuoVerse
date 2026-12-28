# Milestone 12 — Redis State Transition & Idempotency Contract

## 1. Atomic Room CAS (`CAS_SAVE_ROOM_LUA`)
Location: `apps/api/src/realtime/redis-realtime.store.ts`

- **Room allocation:** `createRoomIfAbsent()` uses `SET dv:room:<code> <json> EX 7200 NX`.
- **Every authoritative room mutation** (`joinRoom`, `selectGame`, `setReady`, `startMatchFromCountdown`, `applyMatchAction`, `resolveMismatch`, `triggerTurnTimeout`, `voteRematch`, `leaveRoom`, `markDisconnected`, `expireDisconnectGrace`) commits exclusively via `CAS_SAVE_ROOM_LUA`. Zero unconditional `SET` calls remain.

### Lua Execution Order (Single-Threaded, Atomic)
1. If idempotency key `KEYS[2]` is provided and already exists:
   - Matching `fingerprint` → return `{"idempotent_hit", responseJson}` (room untouched).
   - Mismatched `fingerprint` → return `{"idempotency_conflict"}` (room untouched).
2. Read `KEYS[1]` (`dv:room:<code>`):
   - Missing → return `{"not_found"}`.
   - `cjson.decode(raw).version ~= expectedVersion` → return `{"version_conflict", rawCurrent}` (room untouched).
3. Apply mutation:
   - `DEL KEYS[1]` if `deleteRoom == "1"`, else `SET KEYS[1] nextRoomJson EX roomTtlSeconds`.
   - If `KEYS[2]` provided, store `{"fingerprint": ..., "responseJson": ...}` with `EX 300`.
   - Delete any `clearActiveRoomUids` keys (`dv:user:room:<uid>`).
   - Return `{"ok"}`.

## 2. Scoped Idempotency Specification
- **Redis Key:** `dv:match:idem:<matchId>:<actorUid>:<idempotencyKey>` (`EX 300s`).
- **Actor Source:** Derived strictly from authenticated Socket.IO session (`socket.data.uid`).
- **Canonical Fingerprint (`v1`):** SHA-256 hex of:
  ```text
  v1|<matchId>|<actorUid>|<gameId>|<expectedVersion>|<sortedActionJson>
  ```
- **Contract Guarantees:**
  - Invalid actions fail before Lua commit and never burn the key.
  - Crash before Lua commit leaves the key free for safe retry.
  - Cross-player reuse of the same UUID key never collides.
  - Identical retry returns cached `{ version }` with `replayed: true` (no duplicate broadcast).
  - Conflicting payload reuse returns `VERSION_CONFLICT`.

## 3. Verification Status
- **Implemented:** Yes (all 11 room mutations + scoped idempotency).
- **Unit-tested (in-memory Lua-semantic double):** Verified via `realtime.security.spec.ts`.
- **Tested with live Redis:** **NOT RUN** (no Redis/Docker on this Windows host).
