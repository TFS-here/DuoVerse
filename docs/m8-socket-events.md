# Milestone 8 — Socket.IO Realtime Events Contract (`v1`)

**Status:** Contract-first specification only (no Socket.IO server or client connection implemented).  
**Namespace:** `/realtime` (behind NestJS WebSocket Gateway + `@socket.io/redis-adapter`).  
**Handshake Auth:** HttpOnly Secure session cookie + `Origin` header allowlist + `auth: { contractVersion: "v1" }`.

---

## 1. Envelope, Acknowledgements & Monotonic Versioning

Every client-to-server command returns a typed acknowledgement (`SocketAck<T>`):

```ts
type SocketAck<T> =
  | { ok: true; data: T; serverTimeIso: string }
  | {
      ok: false;
      error: {
        code: string;
        message: string;
        requestId: string;
        retryAfterSeconds?: number;
      };
    };
```

### Monotonic Room & Match Versioning
- Every room owns a strictly increasing integer `version` stored in Redis/PostgreSQL (starts at `1` on creation).
- Every authoritative state mutation increments `version` by `+1` before emitting `room:state` or `match:state`.
- Clients track `lastSeenVersion`:
  - Ignore any event with `event.version <= lastSeenVersion` (prevents out-of-order overwrites).
  - If `event.version > lastSeenVersion + 1` (missed packet), emit `room:resync { code, lastSeenVersion }` to fetch the authoritative snapshot.
  - All `match:action` commands include `expectedVersion`. Stale actions return `{ ok: false, error: { code: "VERSION_CONFLICT" } }` alongside the latest snapshot.

---

## 2. Authentication, Authorization & Privacy Rules

1. **Connection handshake:** Reject immediately if session cookie is missing/expired, account is suspended, `Origin` is not in `ALLOWED_ORIGINS`, or `contractVersion` is unsupported.
2. **Server-owned room membership:** Clients can only receive broadcasts for `user:<selfUid>`, `room:<code>` (validated member), `party:<partyId>` (validated member), and `conv:<conversationId>` (validated friend participant). Arbitrary room subscriptions are never accepted.
3. **Forced revocation:** On logout, password change, suspension, restriction, or block, Redis publishes `control:disconnect` to terminate affected sockets immediately and calls LiveKit `removeParticipant()` if in voice.
4. **Strict privacy projection:**
   - Presence events are sent **only** to accepted friends/Duo and omitted when `showOnlineStatus === false`.
   - Read receipts are emitted **only** when `readReceipts === true`.
   - Memory Match broadcasts **always** pass through `projectPublicCards()`: unrevealed, unmatched cards transmit `face: null`.
   - Declined friend requests emit **no** event to the sender.

---

## 3. Event Catalog

### A. Presence Events
| Event | Direction | Payload | Auth / Privacy | Notes |
| --- | --- | --- | --- | --- |
| `presence:update` | S → C | `{ uid, presence: "online"\|"offline"\|"in_match"\|"in_voice", updatedAtIso }` | Friends/Duo only; respects `showOnlineStatus` & blocks | Throttled server-side (grace period on quick tab refresh) |

### B. Friend, Duo & Notification Events
| Event | Direction | Payload | Auth / Privacy | Notes |
| --- | --- | --- | --- | --- |
| `friend:request_received` | S → C | `{ request: FriendRequestDTO }` | Recipient `user:<uid>` | Triggers TopBar + Friends badge refresh |
| `friend:request_accepted` | S → C | `{ friend: FriendSummaryDTO }` | Original sender | Invalidates `["friends"]`, `["friend-requests"]` |
| `friend:removed` | S → C | `{ uid }` | Affected friend | Also emitted on block (without disclosing block reason) |
| `duo:updated` | S → C | `{ duo: DuoOverviewDTO }` | Both Duo partners | Streak/request/end state sync |
| `notification:new` | S → C | `{ notification: NotificationDTO, unreadCount: number }` | Recipient `user:<uid>` | Single source of truth for bell badge |
| `notification:read_sync` | S → C | `{ notificationId?: string, unreadCount: number }` | Same user across tabs | Keeps multi-tab unread counts identical |

### C. Room Lifecycle & Invitations
| Event | Direction | Payload | Ack / Error Codes | Notes |
| --- | --- | --- | --- | --- |
| `room:invite_received` | S → C | `{ invite: RoomInviteDTO }` | — | Server-issued `expiresAtIso` |
| `room:invite_expired` | S → C | `{ inviteId, roomCode }` | — | Dismisses banner cleanly |
| `room:join` | C → S | `{ code, lastSeenVersion? }` | `Ack<{ room: RoomStateDTO }>` / `ROOM_NOT_FOUND`, `ROOM_FULL`, `FORBIDDEN` | Verifies slot & bidirectional blocks |
| `room:leave` | C → S | `{ code }` | `Ack<{ ok: true }>` | Forfeits active match if playing |
| `room:ready` | C → S | `{ code, ready: boolean, expectedVersion }` | `Ack<{ version }>` / `VERSION_CONFLICT` | Starts 3s server countdown when both ready |
| `room:select_game` | C → S | `{ code, gameId, expectedVersion }` | `Ack<{ version }>` / `HOST_ONLY`, `VERSION_CONFLICT` | Host only while `waiting` |
| `room:resync` | C → S | `{ code, lastSeenVersion }` | `Ack<{ room: RoomStateDTO }>` | Reconnection snapshot recovery |
| `room:state` | S → C | `{ room: RoomStateDTO }` (`version`, `deadlineIso`) | — | Broadcast to `room:<code>` |
| `room:chat_send` | C → S | `{ code, phraseId }` (R1 presets) | `Ack<{ message }>` / `CHAT_RESTRICTED`, `RATE_LIMITED` | Allowlisted preset IDs only in R1 |
| `room:chat_message` | S → C | `{ code, message: RoomChatMessageDTO }` | — | Broadcast to `room:<code>` |

### D. Match State & Authoritative Actions
| Event | Direction | Payload | Ack / Error Codes | Notes |
| --- | --- | --- | --- | --- |
| `match:action` | C → S | `{ code, matchId, gameId, expectedVersion, idempotencyKey, action }` | `Ack<{ version }>` / `NOT_YOUR_TURN`, `INVALID_MOVE`, `VERSION_CONFLICT`, `RESOLVING_MISMATCH`, `MATCH_ALREADY_ENDED` | `action` validated by discriminated Zod union (`{ type: "ttt_place", cell }`, `{ type: "four_drop", col }`, `{ type: "memory_flip", index }`) |
| `match:state` | S → C | `{ code, matchId, version, gameId, turnUid, deadlineIso, board, scores?, pendingMismatch?, outcome }` | — | **Memory Match `board` uses `PublicMemoryCard[]` (`face: null` when hidden)** |
| `match:rematch_vote` | C → S | `{ code, matchId, wantsRematch: boolean }` | `Ack<{ ok: true }>` | Starts new alternating-starter round when both accept |
| `match:ended` | S → C | `{ code, matchId, outcome, xpAwardedForYou, newLevel, newXp }` | — | Sent individually per player (never exposes opponent XP internals) |

### E. Reconnection & State Recovery
- Client emits `room:resync` automatically on Socket.IO `connect` after disconnect if `activeRoom.code` is set.
- Redis retains active room state and disconnect grace timer (`30s` reconnect window before forfeit/void).
- If the grace timer expires while a player is offline, server emits `match:ended { outcome: { type: "forfeit" } }`.
- Server pushes `system:session_revoked { reason }` prior to disconnecting revoked/suspended sockets.

### F. Messaging Events (M8+ Wire Contract)
| Event | Direction | Payload | Ack / Error Codes | Notes |
| --- | --- | --- | --- | --- |
| `message:send` | C → S | `{ conversationId, body, idempotencyKey }` | `Ack<{ message: MessageDTO }>` / `CHAT_RESTRICTED`, `NOT_FRIENDS`, `RATE_LIMITED` | Unicode NFKC sanitized server-side; grapheme limit enforced |
| `message:new` | S → C | `{ message: MessageDTO }` | — | Sent to participants only (blocked excluded) |
| `message:read` | C → S | `{ conversationId, lastReadMessageId }` | `Ack<{ ok: true }>` | Server broadcasts `message:read_receipt` **only** if `readReceipts` enabled |
| `message:read_receipt` | S → C | `{ conversationId, readerUid, lastReadMessageId }` | — | Suppressed when disabled in privacy settings |

### G. Voice Boundary (LiveKit — Not Socket.IO Audio)
- **No raw WebRTC mesh signaling events (`voice:signal`) exist.**
- Clients obtain short-lived audio-only JWTs via `POST /api/v1/parties/:partyId/voice-token` and connect directly to LiveKit Cloud / self-hosted LiveKit.
- Socket.IO carries only lightweight UI metadata (`presence:update` with `"in_voice"`) — zero media packets or credentials.

---

## 4. Acceptance Criteria

- [ ] Every event name, payload schema, ack shape, and error code matches `packages/contracts`.
- [ ] Reconnection (`room:resync`) cleanly recovers state for any missed version gap without trusting client state.
- [ ] Memory Match `match:state` never leaks unrevealed card `face` values under any event or ack.
- [ ] All presence, read-receipt, and block rules are filtered server-side before broadcast.
- [ ] Zero raw WebRTC signaling events exist; LiveKit owns all media transport.
