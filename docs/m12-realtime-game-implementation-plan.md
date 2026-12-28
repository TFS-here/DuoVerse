# Milestone 12 — Real-time & Server-Authoritative Game Backend Plan

**Status:** Phase 0 preflight complete — approved to execute M12 scope only.  
**Stack:** Next.js App Router + React + TypeScript · NestJS 11 · PostgreSQL + Prisma · Redis · Socket.IO (`@socket.io/redis-adapter`) · `@duoverse/contracts` · `@duoverse/game-engines` · TanStack Query + Zustand.

---

## 1. Preflight Audit Summary

### Existing Foundations (M0–M11)
- **Auth & Sessions (`apps/api/src/auth/`):** Opaque CSPRNG HttpOnly cookie `dv_session` stored as SHA-256 hash in PostgreSQL `sessions`, Origin allowlist (`ALLOWED_ORIGINS`), atomic Redis Lua rate limiter (`RedisRateLimiterService`, fail-closed `503`), suspension checks (`isUserCurrentlySuspended`).
- **Social & Privacy (`apps/api/src/social/`):** `SocialService` and `PrismaSocialRepository` with `isBlockedEitherWay()`, `areFriends()`, `listFriendUids()`, `getPrivacySettings()` (`showOnlineStatus`, `notifyInvites`), canonical `lockUidPair()` advisory locks, and persistent notifications.
- **Redis (`apps/api/src/cache/redis.service.ts`):** Single `ioredis` client (lazy-connect) with health ping. Socket.IO adapter requires dedicated pub/sub duplicate connections.
- **Contracts (`packages/contracts/`):** `v1` Zod schemas already define `RoomStateSchema`, `MatchStateSchema`, `PublicMemoryCardSchema` (`face: null`), `MatchActionCommandSchema`, `RoomInviteSchema`, `DailyQuestsResponseSchema`, `LeaderboardResponseSchema`, and `ApiErrorCodeSchema`.
- **Frontend Engines (`src/games/`):** Pure TypeScript engines for Tic Tac Toe, Four in a Row, and Memory Match already exist and have passing unit tests, with zero React imports.
- **Frontend Mock Layer:** `src/lib/socket/client.ts` exposes a no-op mock adapter; `src/stores/use-room-session-store.ts` drives local/simulated preview play; `src/lib/utils/progression.ts` centralizes `level × 100` XP rules (`win: 30`, `draw: 20`, `loss: 10`, `leave: 0`).

### Gaps & Contract Alignment Notes
1. **No shared game engine package yet:** NestJS cannot import `src/games/*` directly. Solution: extract pure engines into `packages/game-engines` (`@duoverse/game-engines`) and keep backward-compatible re-exports in `src/games/*/engine.ts`.
2. **Missing Socket.IO envelope/event Zod schemas in `@duoverse/contracts`:** `docs/m8-socket-events.md` specifies `SocketAck<T>`, `room:join`, `room:leave`, `room:ready`, `room:select_game`, `room:resync`, `room:chat_send` (preset phrase IDs only), `match:rematch_vote`, `matchmaking:*`, and `presence:update`. We will add **additive** schemas without modifying existing approved DTOs.
3. **Missing Prisma models for durable matches & progression:** `schema.prisma` currently stops at M11 social tables. We will add `Match`, `MatchPlayer`, `PlayerGameStats`, `DailyQuestProgress`, and `RoomInvite` (strictly excluding Coins, Shop, Wallet, Inventory, Messaging, and Admin dashboard tables).
4. **Preset room phrase IDs:** Existing `ROOM_PRESET_PHRASES` contains 5 strings; we will map them to stable IDs (`good_luck`, `nice_move`, `good_game`, `one_more`, `give_me_a_second`) so Socket.IO accepts only server-approved preset IDs (no free-text chat).
5. **Minor existing mismatch noted:** `docs/m8-socket-events.md` lists `match:ended` with `{ code, matchId, outcome, xpAwardedForYou, newLevel, newXp }`; `ApiErrorCodeSchema` already covers `VERSION_CONFLICT`, `NOT_YOUR_TURN`, `INVALID_MOVE`, `MATCH_ALREADY_ENDED`, `RESOLVING_MISMATCH`, `ROOM_FULL`, `ROOM_NOT_FOUND`, `ALREADY_IN_ROOM`, `ALREADY_IN_MATCH`, `HOST_ONLY`, `RATE_LIMITED`, `CHAT_RESTRICTED`. No breaking changes required; we will add `INVITE_NOT_FOUND` / `INVITE_EXPIRED` / `QUEUE_TIMEOUT` / `GAME_DISABLED` only as additive codes if needed.
6. **Fruit Slicer:** Remains `coming_soon` and rejected with `GAME_NOT_SUPPORTED` on rooms/matchmaking until separate anti-cheat approval.
7. **M11 Release Gate:** Real PostgreSQL tests (`apps/api/test/social.postgres.integration.spec.ts`) remain **NOT RUN** locally (no Docker/PostgreSQL/Redis/Playwright on this host) and remain a required CI release gate.

---

## 2. Target Architecture

```text
packages/
  contracts/            # Additive Socket.IO v1 event schemas, SocketAck, preset phrase IDs, matchmaking DTOs
  game-engines/         # Pure TS canonical engines (tic-tac-toe, four-in-a-row, memory-match)
apps/api/
  prisma/schema.prisma  # + Match, MatchPlayer, PlayerGameStats, DailyQuestProgress, RoomInvite
  src/
    games/              # Durable match persistence, XP/level/quest progression, match history & leaderboard REST
    realtime/
      presence.service.ts       # Redis multi-session presence (TTL, heartbeat, privacy & block filtering)
      rooms.service.ts          # Redis rooms, server codes, invites (M11 policies), presets, countdown/grace timers
      matchmaking.service.ts    # Atomic Redis Lua queue, duplicate/active-match guards, cancellation, timeout
      match-engine.service.ts   # Server-authoritative game sessions, hidden Memory Match state, monotonic versions
      realtime.gateway.ts       # /realtime Socket.IO gateway (cookie auth, Origin, Zod, rate limits, SocketAck)
      redis-io.adapter.ts       # @socket.io/redis-adapter wiring + control:disconnect forced revocation
      realtime.types.ts         # Repository/Redis store interfaces for live & deterministic unit tests
src/
  games/*/engine.ts     # Backward-compatible re-exports from @duoverse/game-engines
  lib/socket/           # Real Socket.IO client adapter (preserving mock mode) + event bindings
  stores/               # Ephemeral live room/presence/matchmaking Zustand state
  features/             # Progressive wiring preserving existing UI & mock mode
```

---

## 3. Security & Concurrency Invariants

- **WebSocket Auth:** Parse `dv_session` HttpOnly cookie on handshake, validate active DB session (not expired/revoked), verify `Origin ∈ ALLOWED_ORIGINS`, check `auth.contractVersion === "v1"`, reject suspended accounts, derive identity strictly from server session (never client-supplied UID).
- **Forced Revocation:** Redis pub/sub channel `dv:control:disconnect` terminates sockets on logout, password reset, suspension, or block.
- **Privacy & Blocking:** Presence broadcasts only to accepted friends/Duo when `showOnlineStatus === true` and neither side is blocked; `offline` only emitted when the user's last active session closes/expires.
- **Rooms & Invites:** Server generates 6-char room codes omitting `0/O/1/I`; every join and invite checks bidirectional blocks, account status, and relationship policy.
- **Atomic Matchmaking:** Redis Lua scripts atomically enqueue, dequeue, prevent duplicate/multi-match entries, clear stale TTL members, and pair compatible players.
- **Memory Match Secrecy:** Deck order and unrevealed faces stay strictly server-side in Redis; every outbound `match:state` / `room:state` passes through `projectPublicCards()`.
- **Idempotent Progression:** Match finalization runs inside a single PostgreSQL transaction keyed by unique `matchId` with `xpAwarded` guard preventing duplicate XP grants, quest increments, or leaderboard inflation. UTC date anchors daily quests.

---

## 4. Explicit Out-of-Scope (Deferred)

- 1:1 free-text messaging (`message:*`)
- Voice chat / LiveKit token issuance & media
- Coins, Shop, Wallet, Inventory, payments
- Admin dashboard UI
- Fruit Slicer playable/ranked implementation
