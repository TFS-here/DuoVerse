# Milestone 13 — Messaging REST API Contracts (`/api/v1`)

**Status:** Architecture Planning — Finalized Decisions Applied (NO endpoints or contract changes implemented)  
**Date:** 2026-12-27  
**Shared Contract Package:** `@duoverse/contracts` (`packages/contracts/src/messaging/index.ts`)  
**Global Guards:** `CsrfOriginGuard` + `AuthGuard` + `AccountStatusGuard` (plus `EmailVerifiedGuard` and new `ScopeRestrictionGuard("chat")` on mutations).

---

## 1. Existing Implementation

- `packages/contracts/src/messaging/index.ts` already defines `MessageBodySchema`, `MessageSchema`, `ConversationSummarySchema`, `OpenConversationRequestSchema`, `SendMessageRequestSchema`, `MarkConversationReadRequestSchema`, `ConversationsPageSchema`, `MessagesPageSchema`.
- `apps/api/src/auth/auth.guards.ts` implements `CsrfOriginGuard`, `AuthGuard`, `AccountStatusGuard`, `EmailVerifiedGuard`, `OnboardingCompleteGuard`, `RolesGuard`.
- `apps/api/src/common/global-exception.filter.ts` maps `ApiException` into `ApiErrorEnvelopeDTO` with `X-Request-Id` correlation.

---

## 2. Missing Implementation

- No `apps/api/src/messaging/` controller/service/repository module.
- No `ScopeRestrictionGuard` for `restrictedScope === "chat"` or `"voice"`.
- Contract additions needed in `@duoverse/contracts/src/messaging/index.ts`:
  - `MessageKindSchema` (`z.enum(["text"])` in R1 — extensible discriminated union later; stickers deferred per Decision 1).
  - `MessageDeliveryStatusSchema` (`"sent" | "delivered" | "read"` — computed per message from `messages.delivered_at` and mutual-privacy-gated `last_read_seq`).
  - Extended `MessageBodySchema` adding **all three Decision 4 bounds** after NFKC + bidi/control stripping: `1..500` graphemes, `<= 2,000` Unicode code points, `<= 8,000` UTF-8 bytes.
  - Extended `MessageSchema` adding `seq` (`z.number().int().positive()`), `kind`, `deliveredAtIso` (`nullable`), and `deliveryStatus`.
  - `ConversationDetailSchema` (includes `id`, `peer`, `lastMessage`, `unreadCount`, `readOnly`, `peerLastReadSeq?` [omitted if either user disables `readReceipts`], `peerLastDeliveredSeq` [strictly contiguous prefix — Decision 3], `mutedUntilIso`).
  - `UnreadMessagesSummarySchema` (`{ totalUnread: number }`).
  - `UpdateConversationPrefsRequestSchema` (`{ hidden?: boolean, muted?: boolean }` `.strict()`).

---

## 3. Proposed Design — Endpoints under `/api/v1`

> **Cookie & CSRF Rule:** All mutating endpoints (`POST`, `PATCH`, `DELETE`) require valid `dv_session` HttpOnly cookie, allowed `Origin`, and HMAC-bound `X-CSRF-Token`. All responses return `ApiErrorEnvelopeDTO` on error (`400`, `401`, `403`, `404`, `409`, `429`, `503`).

| Method & Path | Auth & Guards | Authorization Rules | Request Schema | Response Schema | Key Errors | Rate Limit (Redis) | Idempotency |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /api/v1/conversations` | Session, Active | Authenticated owner; excludes hidden & blocked threads | `?cursor&limit` (`1..50`, default `20`) | `200 ConversationsPageSchema` + `totalUnread` | `401 UNAUTHENTICATED`, `400 VALIDATION_ERROR` | 60 / min / user | Safe (read-only) |
| `POST /api/v1/conversations` | Session, Active, Verified, NotChatRestricted | `peerUid` must exist, not self, not suspended, not blocked either way, AND accepted friend/Duo | `OpenConversationRequestSchema` (`{ peerUid }`, `.strict()`) | `200 ConversationDetailSchema` (existing or newly created) | `400 CANNOT_SELF_TARGET`, `403 EMAIL_UNVERIFIED`, `403 CHAT_RESTRICTED`, `403 NOT_FRIENDS`, `404 PLAYER_NOT_FOUND` | 30 / min / user | **Naturally idempotent** via `UNIQUE (user_low_uid, user_high_uid)` |
| `GET /api/v1/conversations/unread-count` | Session, Active | Authenticated owner; sums `unread_count` over visible non-blocked threads | — | `200 { totalUnread: number }` | `401` | 60 / min / user | Safe |
| `GET /api/v1/conversations/:id` | Session, Active | Strict participant check; valid UUID `:id`; blocked check returns `404` | `:id` UUID param | `200 ConversationDetailSchema` | `400 VALIDATION_ERROR`, `404 CONVERSATION_NOT_FOUND` | 60 / min / user | Safe |
| `GET /api/v1/conversations/:id/messages` | Session, Active | Strict participant check; blocked check returns `404` | `?cursor&limit` (`1..50`, default `30`); cursor encodes `{ seq, convId }` | `200 MessagesPageSchema` (newest-first or chronological per documented convention; **recommend newest-first `ORDER BY seq DESC`**, client reverses for display) | `400 VALIDATION_ERROR`, `404 CONVERSATION_NOT_FOUND` | 60 / min / user | Safe |
| `POST /api/v1/conversations/:id/messages` | Session, Active, Verified, NotChatRestricted | Participant, accepted friend/Duo, not blocked (re-verified under `lockUidPair`!) | `SendMessageRequestSchema` (`{ kind: "text", body, idempotencyKey }`, `.strict()`) | `201 MessageDTO` (or `200 MessageDTO` on idempotent replay) | `403 CHAT_RESTRICTED`, `403 NOT_FRIENDS`, `404 CONVERSATION_NOT_FOUND`, `400 MESSAGE_TOO_LONG`, `409 VERSION_CONFLICT` *(same key, different payload)*, `429 RATE_LIMITED` | 30 / min / user + 5 / 3s burst | **Required** UUID `idempotencyKey` (`UNIQUE (conv_id, sender_uid, key)`) |
| `POST /api/v1/conversations/:id/read` | Session, Active | Strict participant check; `lastReadMessageId` must belong to `:id` | `MarkConversationReadRequestSchema` (`{ lastReadMessageId }`, `.strict()`) | `200 { conversationId, lastReadMessageId, lastReadSeq, unreadCount, totalUnread }` | `404 CONVERSATION_NOT_FOUND`, `404 NOT_FOUND` | 60 / min / user | **Idempotent** monotonic `GREATEST(last_read_seq, targetSeq)` |
| `PATCH /api/v1/conversations/:id/preferences` | Session, Active | Strict participant check | `UpdateConversationPrefsRequestSchema` (`{ hidden?, muted? }`, `.strict()`) | `200 { conversationId, hidden, mutedUntilIso }` | `404 CONVERSATION_NOT_FOUND` | 30 / min / user | Idempotent |

### Pagination Rules
- **Inbox cursor (`GET /conversations`):** Base64url-encoded JSON `{ t: lastActivityAtIso, id: conversationId }` (strictly validated on server; invalid cursor → `400 VALIDATION_ERROR`). Returns `limit + 1` query sliced to `limit` with `nextCursor` or `null`.
- **Messages cursor (`GET /conversations/:id/messages`):** Base64url-encoded JSON `{ s: seq, c: conversationId }`. Rejects any cursor whose `c` does not match `:id`! Fetches `WHERE conversation_id = $id AND seq < $s ORDER BY seq DESC LIMIT $limit + 1`.
- **Reconnect catch-up:** Optional `?afterSeq=<n>` query param (strictly non-negative integer, max `limit: 50` per call) allows `GET /conversations/:id/messages?afterSeq=42` for REST fallback sync.

### Idempotency Semantics for `POST /conversations/:id/messages`
- `idempotencyKey` MUST be a valid UUIDv4 generated client-side per composer submission (reused across automatic retries).
- Server compares `kind` + sanitized `body` on replay:
  - Same `(conversationId, senderUid, idempotencyKey)` + matching content → returns existing `MessageDTO` (`200 OK`) **without** inserting a duplicate row, bumping `seq`, incrementing `unreadCount`, or emitting a duplicate outbox event.
  - Same key + **different** content → returns `409 VERSION_CONFLICT` (never silently overwrites).
- `X-Request-Id` remains correlation/logging only (consistent with M11/M12).

### Report Extension (Reuses Existing `POST /api/v1/reports`)
- Extend `CreateReportRequestSchema` with optional `messageIds: z.array(z.string().uuid()).max(5).optional()`.
- Server verifies caller is a participant of the conversation containing each `messageId` before snapshotting into `report_message_refs` (never reveals whether arbitrary message UUIDs exist → `404 NOT_FOUND`).

---

## 4. Security Considerations

- **No enumeration:** Non-participants, nonexistent conversation IDs, and blocked threads all return identical `404 CONVERSATION_NOT_FOUND`.
- **No mass assignment:** Every mutation schema uses `.strict()` (rejects `senderUid`, `seq`, `createdAt`, `role`, `unreadCount`, `redactedAt`).
- **Rate limits fail closed (`503`):** Uses existing `RedisRateLimiterService` (same M10 guarantee).
- **Unicode normalization & bounds (Decision 4):** Server applies `text.normalize("NFKC")`, strips ASCII/Unicode bidi-override and invisible control chars (`U+0000..U+001F` except `\n`, `U+007F`, `U+202A..U+202E`, `U+2066..U+2069`), then enforces `1..500` graphemes, `<= 2,000` Unicode code points, and `<= 8,000` UTF-8 bytes — matching PostgreSQL `VARCHAR(2000)` + `CHECK (octet_length(body) <= 8000)`.
- **Privacy-filtered DTOs:** `peerLastReadSeq` and `deliveryStatus === "read"` are **never** populated if **either** the reader or sender has `readReceipts === false`.

---

## 5. Dependencies

- `@duoverse/contracts` updates (single source of truth for frontend & backend).
- New `ScopeRestrictionGuard("chat")` in `apps/api/src/auth/auth.guards.ts`.
- M13 messaging Prisma migration and `apps/api/src/messaging/` module.

---

## 6. Acceptance Criteria

- [ ] Every endpoint specifies method, route, guards, authorization, schemas, errors, rate limits, idempotency, and pagination.
- [ ] All DTOs live exclusively in `@duoverse/contracts` with zero duplicate frontend definitions.
- [ ] `POST /conversations/:id/messages` handles retry idempotency cleanly and rejects mismatched payload reuse.
- [ ] Invalid cursors and cross-conversation cursors return `400 VALIDATION_ERROR`.
- [ ] Non-member and blocked access uniformly return `404 CONVERSATION_NOT_FOUND`.
