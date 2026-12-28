# Milestone 13 — Socket.IO Messaging Events & Delivery Ack Architecture

**Status:** Architecture Planning — Finalized Decisions Applied (NO gateway changes implemented)  
**Date:** 2026-12-27  
**Namespace:** Existing authenticated `/realtime` gateway (`@socket.io/redis-adapter`).  
**Precedent:** Reuses M12's `match:ended` / `match:ended_ack` durable outbox pattern (`lease_token` + `delivery_attempt_id`).

---

## 1. Existing Implementation

- `apps/api/src/realtime/realtime.gateway.ts` already implements:
  - Handshake authentication (`HttpOnly dv_session`, `ALLOWED_ORIGINS`, `contractVersion: "v1"`, suspension check).
  - Personal user room `user:<uid>` (joined strictly server-side).
  - `runSafeCommand()` wrapper enforcing session auth, optional `emailVerified`, Redis rate limiting, strict Zod parsing, and safe `SocketAck<T>` errors.
  - `OutboxRelayService` unified dispatch pattern with `delivery_attempt_id` + `lease_token` fencing and client receipt acknowledgement (`match:ended_ack`).
- `docs/m8-socket-events.md` reserves `message:send`, `message:new`, `message:read`, and `message:read_receipt`.

---

## 2. Missing Implementation

- No `message:*` or `conversation:*` handlers exist in `RealtimeGateway`.
- No `MessageOutboxRelayService` exists for durable `message:new` delivery attempts.
- No `conversation:updated` or `conversation:resync` contracts exist in `packages/contracts/src/realtime/index.ts`.
- No `message:delivered` / `message:delivered_ack` protocol exists.
- No server-verified `conv:<conversationId>` room subscription lifecycle (note: **we explicitly recommend targeting `user:<recipientUid>` rather than arbitrary `conv:*` rooms** — see Section 3!).

---

## 3. Proposed Design

### Why Emit to `user:<uid>` (NOT `conv:<id>`)
- Clients **never** send a room-join event for conversations (eliminating unauthorized subscription vectors entirely!).
- M12 already authenticates and joins every user socket strictly into `user:<uid>` on handshake.
- Works automatically across multiple devices/tabs belonging to the same user and across pods via `@socket.io/redis-adapter`.
- Zero risk of forgetting to evict a blocked or unfriended socket from a `conv:<id>` room!

### Event Catalog (`/realtime`, `contractVersion: "v1"`)

| Event | Direction | Strict Payload Schema | Ack / Response | Auth & Safety Rules |
| --- | --- | --- | --- | --- |
| `message:send` | C → S | `{ conversationId, kind: "text", body, idempotencyKey }` (`.strict()`) | `SocketAck<{ message: MessageDTO, deduped: boolean }>` | Session + `emailVerified` + not chat-restricted + rate-limited (`30/min` + `5/3s`) + `lockUidPair` friend/block check. Derives `senderUid` strictly from `socket.data.uid`. **Persists to PostgreSQL + outbox BEFORE emitting anything.** |
| `message:new` | S → C | `MessageDeliveryEnvelopeDTO`: `{ eventId, deliveryAttemptId, conversationId, message: MessageDTO, unreadCount }` | Client must send `message:delivered_ack` | Sent strictly to `user:<recipientUid>` (never leaks `lease_token`!). Sender's other devices receive sync via `conversation:updated` / `message:new` (non-blocking). |
| `message:delivered_ack` | C → S | `{ eventId, deliveryAttemptId }` (`.strict()`) | `SocketAck<{ status: "delivered" \| "already_delivered" }>` | Derives `recipientUid` from `socket.data.uid`. Verifies `status = 'processing'`, `lease_token`, `delivery_attempt_id`, `locked_until > now`. Marks outbox `delivered`, sets `messages.delivered_at`, and advances `last_delivered_seq` **strictly over the contiguous delivered prefix** (Decision 3)! |
| `message:delivered` | S → C | `{ conversationId, messageId, messageSeq, recipientUid, lastDeliveredSeq, deliveredAtIso }` | — | Emitted to `user:<senderUid>` only **after** `message:delivered_ack` commits in PostgreSQL. Distinguishes this specific `messageSeq` being delivered from the contiguous `lastDeliveredSeq` watermark (Decision 3)! |
| `message:read` | C → S | `{ conversationId, lastReadMessageId }` (`.strict()`) | `SocketAck<{ lastReadSeq, unreadCount, totalUnread }>` | Verifies participant membership and message belongs to `conversationId`. Advances `last_read_seq` monotonically. Emits `conversation:updated` to reader's own devices; emits `message:read_receipt` to peer **ONLY IF both users have `readReceipts === true` and are not blocked**. |
| `message:read_receipt` | S → C | `{ conversationId, readerUid, lastReadSeq, readAtIso }` | — | Strictly suppressed if either participant disabled `readReceipts` or blocked. |
| `conversation:updated` | S → C | `{ conversationId, lastMessage, lastSeq, unreadCount, totalUnread, readOnly?, updatedAtIso }` | — | Sent to `user:<uid>` for multi-tab/multi-device badge & inbox sync. Never leaks peer's private `readReceipts` setting or block direction. |
| `conversation:resync` | C → S | `{ conversationId, afterSeq }` (`afterSeq >= 0`, `.strict()`) | `SocketAck<{ messages: MessageDTO[], hasMore, lastReadSeq, peerLastDeliveredSeq, peerLastReadSeq?, readOnly }>` | Verifies membership & non-blocked status. Returns up to 50 messages with `seq > afterSeq` (`ORDER BY seq ASC`) so clients seamlessly recover missed messages after disconnect or `seq` gap! |

### Delivery State Separation (Persist ≠ Emit ≠ Delivered ≠ Read)

```text
1. Client sends `message:send` (or POST /messages) with UUID idempotencyKey
2. Server validates auth/block/friends under lockUidPair, inserts Message (seq = N)
   + increments recipient unread_count + inserts MessageDeliveryOutbox (status='pending')
   in ONE PostgreSQL transaction.
3. Server returns Ack<{ message }> to sender  →  UI shows "Sent" (persisted).
4. Unified MessageOutboxRelayService claims row (FOR UPDATE SKIP LOCKED), rotates
   independent `lease_token` + `delivery_attempt_id`, emits `message:new` envelope
   to `user:<recipientUid>`.
   → Does NOT mark delivered! Row stays `processing` (15s lease).
5. Recipient client strictly validates envelope, merges message by `(conversationId, seq)`
   (dedupes if already present), updates inbox/unread count, then sends `message:delivered_ack`.
6. Server verifies recipientUid + lease_token + delivery_attempt_id + non-expired lease:
   → marks outbox `delivered`, sets `messages.delivered_at = COALESCE(..., now)`,
     advances `last_delivered_seq` strictly to the highest CONTIGUOUS delivered prefix
     (an ACK for seq N NEVER marks unacked seq < N as delivered!),
     and emits `message:delivered { messageId, messageSeq, lastDeliveredSeq }` to `user:<senderUid>`.
     Per-device ACK completes per-user delivery: subsequent valid ACKs from another device
     of the same user return harmless `already_delivered`.
7. Recipient views thread and triggers `message:read` (or POST /read):
   → advances `last_read_seq` + recomputes `unread_count`.
   → If BOTH users allow `readReceipts`, emits `message:read_receipt`  →  UI shows "Read".
```

### Retry, Deduplication & Reconnect Recovery
- **Offline recipient or dropped emit:** Outbox row stays `pending` (backoff) or expires from `processing` after `15s` and retries with a brand-new `delivery_attempt_id` (capped at `12` attempts → `failed` with `ACK_TIMEOUT_EXHAUSTED`, matching M12).
- **Duplicate `message:new` delivery:** Client deduplicates by `message.id` / `seq` (and `eventId`), **still sends `message:delivered_ack`** to recover any lost prior ACK, and never increments unread count twice (authoritative `unreadCount` comes from the envelope/REST).
- **Lost connection / `seq` gap:** Whenever client detects `message.seq > localLastSeq + 1` or reconnects while viewing a conversation, it sends `conversation:resync { conversationId, afterSeq: localLastSeq }` and loops while `hasMore === true`.
- **Multi-device sender sync:** Sender's second tab receives `conversation:updated` immediately on send completion so all tabs stay consistent.
- **Forced disconnect on block/suspension:** Existing Redis `CONTROL_DISCONNECT_CHANNEL` (`dv:control:disconnect`) disconnects suspended/revoked sockets; on block, pending `message_delivery_outbox` rows from blocked sender are suppressed immediately inside the block transaction.

### Rate Limits (Redis)
| Bucket | Limit | Window |
| --- | --- | --- |
| `ws:msgSend` | `30` (plus `5 / 3s` burst) | `60s` |
| `ws:msgAck` | `120` | `15s` |
| `ws:msgRead` | `60` | `15s` |
| `ws:convResync` | `30` | `30s` |

---

## 4. Security Considerations

- Zero client-requested room subscriptions (`socket.join` for `conv:*` is prohibited).
- Strict Zod parsing on every inbound event; internal `lease_token` never leaves the backend.
- Server derives `senderUid` / `recipientUid` / `readerUid` exclusively from `socket.data.uid`.
- Unverified accounts and chat-restricted accounts rejected on `message:send` (`EMAIL_UNVERIFIED`, `CHAT_RESTRICTED`).
- No message body written to structured logs, error messages, or Redis adapter debug dumps.

---

## 5. Dependencies

- Existing `RealtimeGateway`, `RedisIoAdapter`, `RedisRateLimiterService`, `CONTROL_DISCONNECT_CHANNEL`.
- New `MessageOutboxRelayService` (or generic parameterized base shared with M12 `OutboxRelayService`).
- Updated `@duoverse/contracts/src/realtime/index.ts`.

---

## 6. Acceptance Criteria

- [ ] Every event defines direction, strict Zod payload, ack contract, auth rules, and rate limit.
- [ ] Messages are persisted before any Socket.IO emission occurs.
- [ ] `message:new` is never marked delivered on `emit()` — strictly on valid `message:delivered_ack`.
- [ ] Reconnect recovery uses `conversation:resync` backed by PostgreSQL `seq`.
- [ ] `last_delivered_seq` advances strictly over the contiguous delivered prefix; out-of-order ACKs never mark earlier unacked messages as delivered.
- [ ] `message:send` accepts `kind: "text"` only in R1 and enforces Decision 4 Unicode/byte limits.
- [ ] Zero arbitrary conversation room subscriptions exist; `user:<uid>` enforces strict isolation.
- [ ] `message:read_receipt` is suppressed server-side when either party disables `readReceipts`.
