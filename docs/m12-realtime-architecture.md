# Milestone 12 — Realtime Architecture

## Stack & Module Layout
- **Frontend:** Next.js App Router + React + TypeScript, `socket.io-client` (`src/lib/socket/client.ts`), Zustand (`src/stores/use-realtime-store.ts`), TanStack Query (`src/features/realtime/hooks/use-games-queries.ts`).
- **Shared Packages:**
  - `packages/contracts` (`@duoverse/contracts`) — Zod v4 schemas, DTOs, `SocketAck<T>`, preset phrase IDs.
  - `packages/game-engines` (`@duoverse/game-engines`) — pure canonical Tic Tac Toe, Four in a Row, Memory Match engines + centralized `level × 100` progression math.
- **Backend:** NestJS 11 (`apps/api/src/`):
  - `games/` — PostgreSQL persistence for durable match results, stats, UTC daily quests, match history, and friends leaderboard.
  - `realtime/` — Socket.IO `/realtime` gateway, `@socket.io/redis-adapter`, Redis presence, atomic Lua matchmaking, room/invite lifecycle, server-authoritative game engine coordinator.

## Data Ownership Split
| Layer | Responsibility |
| --- | --- |
| **PostgreSQL (Prisma)** | Durable `matches`, `match_players`, `player_game_stats`, `daily_quest_progress`, `room_invites`, `users.level`/`xp`, sessions, social graph. |
| **Redis** | Ephemeral multi-session presence sets/TTLs, active room JSON state & monotonic `version`, active-room guards, match-action idempotency keys, atomic matchmaking queues (`ZSET`), Socket.IO pub/sub adapter, `dv:control:disconnect` revocation channel. |
| **TanStack Query** | Persistent server data: `["auth-session"]`, `["match-history"]`, `["quests"]`, `["rankings"]`. |
| **Zustand (`useRealtimeStore`)** | Live ephemeral state: connection status, privacy-filtered presence map, active room snapshot, `lastSeenVersion`, incoming invite, matchmaking queue status. |

## Authentication & Revocation
- Socket.IO `/realtime` handshake validates: exact `Origin ∈ ALLOWED_ORIGINS`, `auth.contractVersion === "v1"`, opaque `dv_session` HttpOnly cookie (SHA-256 hash lookup in `sessions`), and non-suspended account status.
- Identity (`socket.data.uid`) is derived solely from the server session — never from client payloads.
- Redis channel `dv:control:disconnect` pushes `system:session_revoked` and forcefully disconnects affected sockets on logout, password reset, suspension, or revocation.
- Mock mode (`NEXT_PUBLIC_API_MODE=mock`) keeps `createMockSocketAdapter()` active with zero network sockets opened.
