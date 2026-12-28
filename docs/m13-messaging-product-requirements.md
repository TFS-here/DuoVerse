# Milestone 13 — Messaging Product Requirements (Release 1)

**Status:** Architecture Planning — Finalized Decisions Applied (NO code implemented)  
**Date:** 2026-12-27  
**Approved Stack:** Next.js App Router, NestJS 11, PostgreSQL + Prisma, Redis, Socket.IO (`/realtime`), `@duoverse/contracts`, TanStack Query + Zustand, Zod.

---

## 1. Existing Implementation

- **Shared validation:** `packages/contracts/src/messaging/index.ts` already defines:
  - `MessageBodySchema` (trimmed, 1–500 Unicode grapheme clusters via `countGraphemeClusters` supporting Bangla + English + emoji).
  - `MessageSchema`, `ConversationSummarySchema`, `OpenConversationRequestSchema`, `SendMessageRequestSchema`, `MarkConversationReadRequestSchema`, `ConversationsPageSchema`, `MessagesPageSchema`.
- **Error codes:** `packages/contracts/src/common/index.ts` already reserves `CONVERSATION_NOT_FOUND`, `CHAT_RESTRICTED`, `NOT_FRIENDS`, `MESSAGE_TOO_LONG`, `RATE_LIMITED`.
- **Settings & Notifications schema:** `apps/api/prisma/schema.prisma` already includes `UserPrivacySettings.readReceipts`, `UserPrivacySettings.notifyMessages`, `UserPrivacySettings.showOnlineStatus`, and `NotificationKind.message`.
- **Route scaffolding:** `src/app/(app)/messages/page.tsx` exists as a stub `StatusView` (`code="M8"`); `src/lib/constants/routes.ts` defines `ROUTES.messages` and `ROUTES.conversation(id)` and hides the right-hand Friends panel on `/messages` via `ROUTES_WITHOUT_FRIENDS_PANEL`.
- **Social & Realtime foundations:** M11 bidirectional block checks (`isBlockedEitherWay`), friendships (`areFriends`), canonical advisory locks (`lockUidPair`), and M12 authenticated `/realtime` Socket.IO gateway + `PresenceService` + outbox acknowledgement pattern (`delivery_attempt_id` + `lease_token`) exist.

---

## 2. Missing Implementation

- No Prisma models for conversations, participants, messages, receipts, or message delivery outbox.
- No `apps/api/src/messaging/` NestJS module or REST/Socket.IO message handlers.
- No `/messages` inbox UI or `/messages/[conversationId]` route page.
- No `MessageKind` / `MessageDeliveryStatus` / `MessageDeliveryEnvelope` / `ConversationResync` extensions in `@duoverse/contracts`.
- No unread-count aggregation endpoint wired to `TopBar` / `DesktopRail` / `MobileTabBar` (`badges.chat` currently reads mock dashboard data).
- No `ScopeRestrictionGuard` enforcing `User.restrictedScope === "chat"`.

---

## 3. Proposed Design (Release 1 Scope)

### Core Capabilities (In Scope)
1. **1:1 Friends-Only Conversations:** Only accepted friends (including active Duo partner) can open a thread or send messages.
   - **Unfriend (Decision 2):** Both participants retain `readOnly: true` access to historical conversation; neither can send new messages; re-friending restores sending eligibility after server validation.
   - **Block (Decision 2):** Conversation is **hidden from both participants' inboxes**; direct read/send endpoints return identical `404 CONVERSATION_NOT_FOUND`; no block direction is disclosed; history remains retained per policy; moderator/report evidence remains accessible only via authorized moderation workflows; pending outbox deliveries are suppressed transactionally.
2. **Deterministic Conversation Lookup / Creation:** Opening a 1:1 thread with the same friend always resolves to the single canonical conversation (`user_low_uid`, `user_high_uid`).
3. **Send & Receive Messages:** Server-persisted first, then delivered via `/realtime` Socket.IO with explicit delivery attempt IDs and client receipt acknowledgements (matching M12's `match:ended_ack` pattern).
4. **Message History & Cursor Pagination:** Reverse-chronological keyset pagination (`createdAt`, `seq`/`id`) returning deterministic, gap-free, duplicate-free pages.
5. **Delivery & Read State Distinction:**
   - **Persisted (`sent`):** Committed to PostgreSQL (`serverTimeUtc`).
   - **Delivered (`delivered`):** Confirmed by authenticated `message:delivered_ack` from at least one recipient device (`messages.delivered_at` per message; `last_delivered_seq` tracks the highest **contiguous** delivered prefix only — Decision 3).
   - **Read (`read`):** Explicitly advanced via `markConversationRead` (`lastReadSeq` / `lastReadMessageId`). Peer visibility strictly respects **both** users' `readReceipts` privacy preference.
6. **Unread Counts & Last-Message Preview:** Server-computed per participant (`unreadCount`, `lastMessage` truncated/safe preview) aggregated into `GET /conversations`, `GET /home`, and `conversation:updated` events.
7. **Privacy-Filtered Online Indicators:** Reuses M12 `PresenceService` (`online` / `offline` / `in_match` / `in_voice`), omitted when `showOnlineStatus === false` or blocked.
8. **Access & Membership Validation:** Strict participant checks on every HTTP request and Socket.IO command.

### Supported Message Types (Release 1 — Decision 1)
| Type | Format | Limits | Rationale |
| --- | --- | --- | --- |
| `text` *(ONLY R1 type)* | Plain Unicode (NFKC-normalized, control/bidi chars stripped, no HTML/Markdown execution) | **1–500 grapheme clusters**, **≤ 2,000 Unicode code points**, **≤ 8,000 UTF-8 bytes** | Full Bangla + English + emoji ZWJ support; prevents combining-mark bombs and guarantees client/Zod/PostgreSQL parity. |

Contracts and DB `MessageKind` enum remain extensible for future message kinds (`enum MessageKind { text }`, extensible discriminator) **without implementing** any other kind in Release 1.

### Explicitly Deferred Out of Release 1
- **Stickers / emotes:** **Deferred** (Release 1 is strictly text-only).
- **Group messaging (3+ users):** **Deferred.** DuoVerse R1 centers on 1:1 friends and Duo pairs; group chat adds moderation blast radius, fan-out read-receipt complexity, partial-block edge cases, and owner lifecycle overhead.
- **Arbitrary file uploads / images / voice notes / link-preview scraping:** **Deferred.** Requires private object storage, malware scanning, content-type sniffing protection, EXIF stripping, CSAM hashing policy, SSRF-safe unfurlers, and signed CDN delivery.
- **Message editing / deletion-for-everyone / reactions / typing indicators:** Deferred to preserve immutable moderation evidence and keep R1 minimal.

### Conversation Visibility & Archive State
- **Archive / Hide (Release 1 minimal):** Per-participant `hiddenAt` (optional soft-hide from inbox until a new message arrives, never deletes server history). **Permanent deletion of message history by a single user is NOT allowed in R1** because the peer retains their copy and moderation evidence integrity must hold.

---

## 4. Security Considerations

- Strictly enforce `EmailVerifiedGuard`, `AccountStatusGuard`, and new `ScopeRestrictionGuard("chat")` on sends and conversation opens.
- Never trust client-supplied `senderUid`, `createdAt`, `seq`, or `unreadCount`.
- Never allow non-friends, strangers, or blocked pairs to initiate or enumerate conversations (`404 PLAYER_NOT_FOUND` / `404 CONVERSATION_NOT_FOUND` avoiding block disclosure).
- Never log raw message bodies in server logs, error payloads, or audit events.

---

## 5. Dependencies

- M10 Authentication (`AuthGuard`, `CsrfOriginGuard`, `AccountStatusGuard`, `EmailVerifiedGuard`, `Session`).
- M11 Social graph (`Friendship`, `BlockRelationship`, `UserPrivacySettings`, `Report`, `Notification`, `lockUidPair`).
- M12 Realtime (`RealtimeGateway`, `PresenceService`, `RedisIoAdapter`, `delivery_attempt_id` + `lease_token` outbox acknowledgement pattern).
- Final privacy/legal review of provisional retention policies (18-month message retention, legal hold duration).
- Resolved: Release 1 is strictly text-only (stickers deferred — see `docs/m13-final-architecture-decisions.md`).

---

## 6. Acceptance Criteria

- [ ] Release 1 scope explicitly documents text-only 1:1 friends-only messaging and defers stickers, group chat, reactions, edits, and file attachments.
- [ ] Bangla/English mixed Unicode text obeys `1..500` graphemes, `<= 2,000` code points, and `<= 8,000` UTF-8 bytes identically on frontend, Zod, and PostgreSQL.
- [ ] Clear separation exists between `sent` (persisted), `delivered` (per-message ACK + contiguous `last_delivered_seq` prefix), and `read` (mutual privacy-gated).
- [ ] Unfriending sets threads to `readOnly: true` for both users; blocking hides threads from both inboxes and returns identical `404 CONVERSATION_NOT_FOUND` while preserving evidence and suppressing pending outbox rows.
- [ ] Moderation reports can attach immutable message IDs safely without leaking content to unauthorized roles.
