# Milestone 12 — Presence & Matchmaking Design

## Multi-Session Presence (`PresenceService`)
- **Redis Keys:**
  - `dv:presence:sessions:<uid>` — Redis `SET` of active socket IDs (TTL `90s`, refreshed every `30s` heartbeat).
  - `dv:presence:status:<uid>` — `online` | `in_match` | `in_voice` (TTL `90s`).
- **Multi-Tab Safety:** Closing one socket removes only that socket ID from the set. The user transitions to `offline` **only** when `SCARD === 0`.
- **Privacy & Blocking:**
  - Viewers only receive presence if they are accepted friends, not bidirectionally blocked, and target has `showOnlineStatus === true`.
  - No full user record is ever emitted on presence events.
  - Presence is never fabricated when Redis has no active session.

## Atomic Matchmaking (`MatchmakingService` + Redis Lua)
- **Keys:**
  - `dv:mm:queue:<gameId>` — Redis `ZSET` scored by UTC enqueue millisecond timestamp (`member = "<uid>:<ticketId>"`).
  - `dv:mm:user:<uid>` — string guard preventing duplicate queue membership across games.
  - `dv:user:room:<uid>` — active-room guard preventing simultaneous match entry.
- **Atomicity (`ENQUEUE_OR_MATCH_LUA`):** Single Redis Lua script checks active room, checks duplicate ticket, prunes stale entries older than `60s`, pairs with oldest compatible waiting opponent (re-checked for bidirectional blocks before room creation), or enqueues atomically.
- **Cancellation & Timeout:** `matchmaking:cancel` / `DELETE /api/v1/matchmaking/queue` removes the ticket atomically; `sweepTimeouts()` cleans expired queue entries.
- **Supported Games:** `tic-tac-toe`, `four-in-a-row`, `memory-match`. `fruit-slicer` is rejected (`GAME_NOT_SUPPORTED`).
