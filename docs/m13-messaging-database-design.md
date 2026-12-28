# Milestone 13 — Messaging Database Design (PostgreSQL + Prisma)

**Status:** Architecture Planning — Finalized Decisions Applied (NO Prisma schema edits or migrations created)  
**Date:** 2026-12-27  
**Approved Database:** PostgreSQL 13+ with Prisma 6.19.x (`onDelete: Restrict` for historical/moderation-sensitive data).

---

## 1. Existing Implementation

- `users` (`uid` `VARCHAR(12)` immutable PK-like unique key, `restrictedScope`, `restrictedUntil`, `birthDate`, `suspendedAt`).
- `friendships`, `duo_relationships`, `block_relationships`, `user_privacy_settings`, `reports` (`moderatorNote`, `assignedToUid`), `notifications` (`NotificationKind.message`, `dedupeKey`).
- `match_ended_outbox` (established M12 pattern: `event_id`, `status`, `attempts`, `next_attempt_at`, `locked_until`, `lease_token UUID`, `delivery_attempt_id UUID`, `ON DELETE RESTRICT`).

---

## 2. Missing Implementation

- No `conversations`, `conversation_participants`, `messages`, `message_delivery_outbox`, or `report_message_refs` tables exist yet.
- No monotonic per-conversation sequence generator (`last_seq`) or per-participant read/delivery cursors exist yet.
- No `ScopeRestriction` check helper indexed for messaging enforcement.

---

## 3. Proposed Design

### A. `Conversation` (`conversations`)

Represents one canonical 1:1 thread between two immutable player UIDs.

| Column | PostgreSQL Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `UUID` | `PK`, `DEFAULT gen_random_uuid()` |
| `user_low_uid` | `VARCHAR(12)` | `NOT NULL`, `FK → users(uid) ON DELETE RESTRICT` |
| `user_high_uid` | `VARCHAR(12)` | `NOT NULL`, `FK → users(uid) ON DELETE RESTRICT` |
| `last_seq` | `BIGINT` | `NOT NULL DEFAULT 0` — monotonic sequence incremented atomically inside `SELECT ... FOR UPDATE` on every message insert |
| `last_message_id` | `UUID` | `NULL` (denormalized pointer for fast inbox listing; FK to `messages(id) ON DELETE SET NULL` or updated transactionally) |
| `last_message_at` | `TIMESTAMPTZ(3)` | `NULL` (indexed for deterministic inbox sorting) |
| `created_at` | `TIMESTAMPTZ(3)` | `NOT NULL DEFAULT now()` |
| `updated_at` | `TIMESTAMPTZ(3)` | `NOT NULL` |

- **Unique & Check Constraints:**
  - `UNIQUE (user_low_uid, user_high_uid)` — guarantees **at most one** 1:1 conversation per pair, even under concurrent opens.
  - `CHECK (user_low_uid < user_high_uid)` — canonical ordering prevents `(A,B)` + `(B,A)` duplicates.
- **Indexes:**
  - `UNIQUE (user_low_uid, user_high_uid)`
  - `(last_message_at DESC, id DESC)` (admin/diagnostic scans; user inbox reads through `conversation_participants`).

---

### B. `ConversationParticipant` (`conversation_participants`)

Explicit membership, inbox ordering, archive/hide state, and **authoritative delivery/read cursors** per user. Using per-participant `BIGINT` sequence cursors avoids creating millions of redundant per-message receipt rows for 1:1 chats while still supporting exact unread counts and deterministic delivery/read states.

| Column | PostgreSQL Type | Constraints / Notes |
| --- | --- | --- |
| `conversation_id` | `UUID` | `PK` part 1, `FK → conversations(id) ON DELETE RESTRICT` |
| `user_uid` | `VARCHAR(12)` | `PK` part 2, `FK → users(uid) ON DELETE RESTRICT` |
| `last_delivered_seq` | `BIGINT` | `NOT NULL DEFAULT 0` — **highest CONTIGUOUS recipient sequence** for which ALL preceding recipient-bound messages (`sender_uid <> user_uid`) have `messages.delivered_at IS NOT NULL` (Decision 3). Never jumps ahead over an unacked gap! |
| `last_delivered_at` | `TIMESTAMPTZ(3)` | `NULL` |
| `last_read_seq` | `BIGINT` | `NOT NULL DEFAULT 0` — highest message `seq` explicitly read by this user |
| `last_read_at` | `TIMESTAMPTZ(3)` | `NULL` |
| `unread_count` | `INT` | `NOT NULL DEFAULT 0` (`CHECK (unread_count >= 0)`) — incremented inside message insert tx; recomputed atomically on `markRead` as `COUNT(*)` / `GREATEST(0, last_seq - last_read_seq)` (Wait: since `seq` counts *both* users' messages, exact unread count MUST count only `sender_uid != user_uid AND seq > last_read_seq`!) |
| `muted_until` | `TIMESTAMPTZ(3)` | `NULL` (suppresses message push notifications until UTC timestamp) |
| `hidden_at` | `TIMESTAMPTZ(3)` | `NULL` (soft-hide from inbox until next incoming message clears `hidden_at = NULL`) |
| `last_activity_at` | `TIMESTAMPTZ(3)` | `NOT NULL DEFAULT now()` (mirrors conversation `last_message_at` for single-table inbox cursor scan) |
| `joined_at` | `TIMESTAMPTZ(3)` | `NOT NULL DEFAULT now()` |

- **Indexes:**
  - `PRIMARY KEY (conversation_id, user_uid)`
  - `(user_uid, hidden_at, last_activity_at DESC, conversation_id DESC)` — fast inbox cursor pagination!
- **Contiguous `last_delivered_seq` advancement algorithm (Decision 3 — inside `conversations FOR UPDATE` tx on `message:delivered_ack`):**
  1. Conditionally mark the matching `message_delivery_outbox` row `delivered` (fenced by `recipient_uid`, `lease_token`, `delivery_attempt_id`, `locked_until > now`).
  2. Set `messages.delivered_at = COALESCE(messages.delivered_at, $now)` where `id = $messageId` (accurately records per-message delivery even when an earlier message `N-1` is still unacked).
  3. Find the earliest unacked recipient message after current `last_delivered_seq`:
     ```sql
     SELECT MIN(seq) AS first_gap
     FROM messages
     WHERE conversation_id = $c
       AND sender_uid <> $u
       AND seq > $currentLastDeliveredSeq
       AND delivered_at IS NULL;
     ```
  4. Advance strictly up to the contiguous prefix below `first_gap` (zero false advancement over gaps!):
     ```sql
     SELECT COALESCE(MAX(seq), $currentLastDeliveredSeq) AS next_contiguous
     FROM messages
     WHERE conversation_id = $c
       AND sender_uid <> $u
       AND delivered_at IS NOT NULL
       AND ($first_gap IS NULL OR seq < $first_gap);
     ```
  5. Update `conversation_participants.last_delivered_seq = GREATEST(last_delivered_seq, $next_contiguous)`.
  *(Per-device ACKs complete per-user delivery: first valid device ACK sets `delivered_at` and advances the contiguous cursor; subsequent ACKs from other devices return harmless `already_delivered`.)*
- **Why `unread_count` is guaranteed consistent:**
  - On `sendMessage`: row lock on `conversations` (`SELECT ... FOR UPDATE`) serializes `seq` assignment, inserts `messages`, and increments **only** recipient's `unread_count = unread_count + 1` in the **same PostgreSQL transaction**.
  - On `markRead(lastReadMessageId)`: resolves `targetSeq` strictly within `conversation_id`, advances `last_read_seq = GREATEST(last_read_seq, targetSeq)` only when moving forward, and recomputes `unread_count = (SELECT COUNT(*) FROM messages WHERE conversation_id = $c AND sender_uid <> $u AND seq > $newLastReadSeq)` inside the same transaction. Zero drift even under concurrent send + read!

---

### C. `Message` (`messages`)

Immutable message ledger (no hard edits or single-user deletes in Release 1).

| Column | PostgreSQL Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `UUID` | `PK`, `DEFAULT gen_random_uuid()` |
| `conversation_id` | `UUID` | `NOT NULL`, `FK → conversations(id) ON DELETE RESTRICT` |
| `seq` | `BIGINT` | `NOT NULL` — strictly monotonic per `conversation_id` (`1, 2, 3, ...`) |
| `sender_uid` | `VARCHAR(12)` | `NOT NULL`, `FK → users(uid) ON DELETE RESTRICT` |
| `kind` | `MessageKind` enum | `NOT NULL DEFAULT 'text'` — **`enum MessageKind { text }`** in R1 (extensible later; stickers deferred — Decision 1) |
| `body` | `VARCHAR(2000)` | `NOT NULL` — UTF-8 NFKC-normalized text. Bounds match Decision 4: `1..500` graphemes (Zod), `<= 2,000` Unicode code points (`char_length(body) <= 2000`), `<= 8,000` UTF-8 bytes (`octet_length(body) <= 8000`) |
| `client_idempotency_key` | `UUID` | `NOT NULL` — scoped uniquely per `(conversation_id, sender_uid, client_idempotency_key)` |
| `delivered_at` | `TIMESTAMPTZ(3)` | `NULL` — set on first valid recipient `message:delivered_ack` (authoritative per-message delivery timestamp enabling gap-safe contiguous `last_delivered_seq` calculation — Decision 3) |
| `created_at` | `TIMESTAMPTZ(3)` | `NOT NULL DEFAULT now()` — authoritative server UTC time |
| `redacted_at` | `TIMESTAMPTZ(3)` | `NULL` — reserved for **moderator-only** redaction (keeps `seq` gap-free & audit intact) |
| `redaction_reason` | `VARCHAR(120)` | `NULL` — moderator-only internal field, never exposed in player DTO |

- **Unique & Check Constraints:**
  - `UNIQUE (conversation_id, seq)` — guarantees deterministic, collision-free total ordering inside a thread.
  - `UNIQUE (conversation_id, sender_uid, client_idempotency_key)` — database-enforced idempotency; concurrent retries return the existing committed message row instead of inserting duplicates!
  - `CHECK (char_length(body) >= 1 AND char_length(body) <= 2000 AND octet_length(body) <= 8000)` — enforces Decision 4 code-point and UTF-8 byte bounds directly in PostgreSQL.
- **Indexes:**
  - `UNIQUE (conversation_id, seq)` — powers **exact keyset cursor pagination** (`WHERE conversation_id = $c AND seq < $beforeSeq ORDER BY seq DESC LIMIT $limit + 1`) with zero duplicate or skipped rows even when two messages share the exact same millisecond `created_at`!
  - `(conversation_id, sender_uid, seq) WHERE delivered_at IS NULL` — partial index making contiguous `first_gap` lookup O(log n) instant!
  - `(conversation_id, sender_uid, seq)` — accelerates unread count recomputation.
  - `(created_at)` — supports scheduled retention/archival queries.

> **Why `seq` cursor beats `(created_at, id)` here:** `seq` is strictly increasing within each conversation under `conversations FOR UPDATE` lock (matching `lockUidPair` discipline), completely immune to clock skew between app servers and guaranteed contiguous.

---

### D. `MessageDeliveryOutbox` (`message_delivery_outbox`)

Reuses the **exact M12 durable outbox & client-ACK architecture** for reliable real-time push without assuming `socket.emit()` equals receipt.

| Column | PostgreSQL Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `UUID` | `PK`, `DEFAULT gen_random_uuid()` |
| `event_id` | `VARCHAR(160)` | `UNIQUE NOT NULL` — `msg-new:<messageId>:<recipientUid>` |
| `conversation_id` | `UUID` | `NOT NULL`, `FK → conversations(id) ON DELETE RESTRICT` |
| `message_id` | `UUID` | `NOT NULL`, `FK → messages(id) ON DELETE RESTRICT` |
| `message_seq` | `BIGINT` | `NOT NULL` — denormalized `messages.seq` for fast diagnostics and correlation |
| `recipient_uid` | `VARCHAR(12)` | `NOT NULL`, `FK → users(uid) ON DELETE RESTRICT` |
| `status` | `OutboxEventStatus` | `pending \| processing \| delivered \| failed` |
| `attempts` | `INT` | `NOT NULL DEFAULT 0` |
| `next_attempt_at` | `TIMESTAMPTZ(3)` | `NOT NULL DEFAULT now()` |
| `locked_until` | `TIMESTAMPTZ(3)` | `NULL` |
| `lease_token` | `UUID` | `NULL` — internal worker fencing token (never sent to client) |
| `delivery_attempt_id` | `UUID` | `NULL` — wire-facing UUID for `message:delivered_ack` |
| `last_error` | `VARCHAR(240)` | `NULL` |
| `created_at` | `TIMESTAMPTZ(3)` | `NOT NULL DEFAULT now()` |
| `delivered_at` | `TIMESTAMPTZ(3)` | `NULL` |

- **Indexes:**
  - `(status, next_attempt_at, locked_until)` — worker claim scan (`FOR UPDATE SKIP LOCKED`).
  - `(recipient_uid, status, created_at)` — reconnect replay claim scan.
  - `(message_id)` — FK lookup.
  - `(status, delivered_at)` — retention pruning (`7d` delivered, `30d` pending, `processing` never pruned, `failed` opt-in `90d`).

> **Note:** Storing `message_seq` on `message_delivery_outbox` aids diagnostics and correlation; `message:delivered_ack` sets `messages.delivered_at` and advances `conversation_participants.last_delivered_seq` **strictly over the contiguous prefix** (never `GREATEST(last_delivered_seq, msg.seq)`!) inside the exact same transaction.

---

### E. `ReportMessageRef` (`report_message_refs`)

Safely links moderation reports to specific immutable message snapshots without exposing unrelated conversation history or duplicating message bodies into client-visible tables.

| Column | PostgreSQL Type | Constraints / Notes |
| --- | --- | --- |
| `id` | `UUID` | `PK` |
| `report_id` | `UUID` | `NOT NULL`, `FK → reports(id) ON DELETE RESTRICT` |
| `message_id` | `UUID` | `NOT NULL`, `FK → messages(id) ON DELETE RESTRICT` |
| `conversation_id` | `UUID` | `NOT NULL`, `FK → conversations(id) ON DELETE RESTRICT` |
| `body_snapshot` | `VARCHAR(2000)` | `NOT NULL` — **moderator-only** immutable copy so retention pruning of old messages cannot destroy active evidence |
| `created_at` | `TIMESTAMPTZ(3)` | `NOT NULL DEFAULT now()` |

- **Access Control:** **Zero** player endpoints read `report_message_refs`. Strictly `moderator`/`admin` + MFA + audited read log!

---

### F. Relationship Cleanup, Blocking & Retention Policies

1. **Blocking (`POST /blocks` — Decision 2):**
   - Executed under canonical `lockUidPair(a, b)` inside the same transaction as `sendMessage`!
   - **Does NOT delete** `conversations` or `messages` (historical messages remain retained per policy; moderator/report evidence remains accessible only through authorized moderation workflows).
   - Suppresses any undelivered `message_delivery_outbox` rows between the blocked pair (`status = 'failed'`, `last_error = 'SUPPRESSED_BY_BLOCK'`, clearing `lease_token`, `delivery_attempt_id`, `locked_until`), immediately halting in-flight retries!
   - In `GET /conversations`, threads with a blocked peer are **hidden from BOTH participants' inboxes**. Direct conversation read/send endpoints return identical `404 CONVERSATION_NOT_FOUND`, disclosing no block direction.
2. **Unfriending (`DELETE /friends/:uid` — Decision 2):**
   - Both participants retain `readOnly: true` access to historical messages. Neither participant can send new messages (`403 NOT_FRIENDS`). Re-friending restores sending eligibility after server validation.
3. **Account Deletion (14-day purge job — Decision 8):**
   - All FKs use `ON DELETE RESTRICT` — historical messages **never** silently vanish!
   - Final purge job anonymizes the deleted user's profile (`"Deleted Player"`), replaces/redacts `body` only per finalized legal/privacy retention policy while preserving non-deleted peer's thread structure and any active `report_message_refs` evidence under legal hold.
4. **Data Retention (PROVISIONAL Planning Values — Decision 8):**
   - **Messages:** **18 months (PROVISIONAL planning value only — requires privacy/legal review before production approval).**
   - **Message redaction:** Moderator-only soft redaction (`redacted_at`, `redaction_reason`) preserving contiguous `seq` ordering and audit trail.
   - **`message_delivery_outbox`:** `delivered`: `7d`, `pending`: `30d`, `processing`: **never pruned**, `failed`: `90d` opt-in only (matching M12).
   - **`report_message_refs` (legal hold):** Overrides standard message retention until moderation case closure + finalized hold window (provisional **1 year**).

### G. Concurrency Guarantees
- `sendMessage()` acquires canonical `pg_advisory_xact_lock` via existing `lockUidPair(senderUid, recipientUid)` **before** reading block status, friendship status, or `conversations` — guaranteeing concurrent `block` / `unfriend` vs. `sendMessage` serializes cleanly with zero post-block message leaks!
- Locking the `conversations` row (`FOR UPDATE`) serializes `last_seq` increment + `messages` insert + `unread_count` increment + `message_delivery_outbox` insert in **one ACID transaction**.

---

## 4. Security Considerations

- All FKs to `users`, `conversations`, and `messages` use `ON DELETE RESTRICT` (zero accidental cascade destruction of evidence or peer history).
- `client_idempotency_key` unique constraint enforces database-level deduplication even across concurrent multi-pod retries.
- `report_message_refs.body_snapshot` strictly isolated behind RBAC + MFA moderator queries.
- No plaintext message contents stored in `social_audit_events`, `authentication_audit_events`, or `notifications.subtitle` (generic `"Sent you a message"` only!).

---

## 5. Dependencies

- Existing `users`, `friendships`, `block_relationships`, `user_privacy_settings`, `reports`, `notifications`, and `OutboxEventStatus` enum.
- Existing `lockUidPair()` helper in `apps/api/src/social/`.
- Prisma migration (NOT created yet — awaiting approval).

---

## 6. Acceptance Criteria

- [ ] Every table documents types, PK/FK, unique/check constraints, indexes, deletion policies, and retention rules.
- [ ] `UNIQUE (user_low_uid, user_high_uid)` + `CHECK (user_low_uid < user_high_uid)` prevents duplicate 1:1 conversations.
- [ ] `UNIQUE (conversation_id, seq)` guarantees deterministic, skew-free cursor pagination.
- [ ] `UNIQUE (conversation_id, sender_uid, client_idempotency_key)` prevents duplicate sends under retries/concurrency.
- [ ] `lockUidPair` serializes `sendMessage` against concurrent `block` and `unfriend` transactions.
- [ ] `Message.delivered_at` + partial gap index powers exact contiguous `last_delivered_seq` advancement (never skips over unacked earlier messages).
- [ ] `CHECK (char_length(body) <= 2000 AND octet_length(body) <= 8000)` matches frontend and Zod bounds (Decision 4).
- [ ] `MessageKind` R1 enum contains `text` only (extensible later without implementing stickers now).
- [ ] Blocking hides threads from both inboxes and suppresses pending outbox rows without silently cascading history.
