# Milestone 12 — Socket.IO Event Implementation (`/realtime`)

All events follow `docs/m8-socket-events.md` and `packages/contracts/src/realtime/index.ts`. Every client-to-server command returns `SocketAck<T>` (`{ ok: true, data, serverTimeIso }` or `{ ok: false, error: { code, message, requestId, retryAfterSeconds? } }`), validates payloads via strict Zod schemas, and applies per-event Redis rate limiting.

## Client → Server Commands
| Event | Schema | Auth / Rate Bucket | Server Behavior |
| --- | --- | --- | --- |
| `presence:heartbeat` | — | Session | Refreshes Redis session set & status TTL (`90s`). |
| `room:create` | `RoomCreateCommandSchema` | Verified · `roomCreate` (15/60s) | Generates unambiguous 6-char room code, guards `ALREADY_IN_ROOM`. |
| `room:join` | `RoomJoinCommandSchema` | Verified · `roomJoin` (30/60s) | Checks bidirectional blocks, reconnects existing seat, or fills open slot. |
| `room:leave` | `RoomLeaveCommandSchema` | Session · `roomAction` (30/60s) | Forfeits active match, promotes remaining host, clears active room. |
| `room:ready` | `RoomReadyCommandSchema` | Verified · `roomAction` | Checks `expectedVersion`; starts 3s server countdown when both ready. |
| `room:select_game` | `RoomSelectGameCommandSchema` | Verified · Host only | Checks `expectedVersion`, resets ready flags. |
| `room:resync` | `RoomResyncCommandSchema` | Session · `roomAction` | Returns authoritative `RoomStateDTO` snapshot and re-joins socket room. |
| `room:chat_send` | `RoomChatSendCommandSchema` | Verified · `roomChat` (10/15s) | **Preset phrase IDs only** (`good_luck`, `nice_move`, `good_game`, `one_more`, `give_me_a_second`). |
| `room:invite_send` | `RoomInviteSendCommandSchema` | Verified · `roomInvite` (20/60s) | Enforces M11 friend, suspension, bidirectional block, and dedupe policies. |
| `room:invite_accept` | `RoomInviteRespondCommandSchema` | Verified · `roomJoin` | Validates expiry & block status before seating. |
| `room:invite_decline` | `RoomInviteRespondCommandSchema` | Session · `roomAction` | Marks pending invite declined. |
| `match:action` | `MatchActionCommandSchema` | Verified · `matchAction` (60/15s) | Enforces seat, turn, `expectedVersion`, `idempotencyKey`, timer deadline, engine legality. |
| `match:rematch_vote` | `MatchRematchVoteCommandSchema` | Verified · `roomAction` | Starts alternating-starter countdown when both vote `true`. |
| `matchmaking:join` | `MatchmakingJoinCommandSchema` | Verified · `matchmaking` (10/60s) | Atomic Redis Lua enqueue/pair; rejects active-room or duplicate queue entries. |
| `matchmaking:cancel` | — | Session | Removes caller from Redis queue atomically. |

## Server → Client Events
- `presence:snapshot` / `presence:update` — privacy-filtered (`showOnlineStatus` + bidirectional block exclusion).
- `room:state` — monotonic `version`, projected `MatchStateDTO` (Memory Match always uses `projectPublicCards()`).
- `room:chat_message` — preset phrase broadcasts only.
- `room:invite_received` / `room:invite_expired`.
- `match:state` — projected board, `turnUid`, `deadlineIso`, `outcome`.
- `match:ended` — sent **individually** per player (`xpAwardedForYou`, `newLevel`, `newXp`).
- `matchmaking:matched` — delivers server-allocated `roomCode` & opponent card.
- `system:session_revoked` / `system:error`.

## Out of Scope (Deferred)
- `message:*` 1:1 free-text messaging.
- LiveKit voice tokens & media signaling.
