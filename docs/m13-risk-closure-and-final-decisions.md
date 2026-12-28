# DuoVerse M13 — Architecture Risk Closure & Final Decisions (Authoritative Addendum)

**Status:** Consolidated Architecture Baseline — Awaiting Explicit M13.1 Approval (NO code, schema, migrations, or SDKs modified)  
**Date:** 2026-12-27  
**Supersedes:** Specific conflicting or underspecified clauses in the original M13 specification documents (Section 11).  
**Preserves:** All eight baseline M13 decisions (Decisions 1–8), all six risk closures, and all M0–M12 approved stack decisions.

---

## 1. Purpose and Authority

This single file is the sole authoritative addendum for Milestone 13 (Messaging & LiveKit Voice).

- **Precedence:** Where any earlier `docs/m13-*.md` document conflicts with this file, **this file takes precedence**.
- **Single-File Scope:** Only this file was updated. None of the original 10 M13 docs, `docs/m13-final-architecture-decisions.md`, source code, Prisma schema, migrations, or dependencies were modified.
- **Verification Boundary:** Documentation does **NOT** prove runtime safety. **No distributed ACID guarantee is claimed** across PostgreSQL, Redis, and LiveKit, and **no multi-key Redis Lua rollback on runtime error/OOM is claimed**. Every rule below specifies **planned implementation behavior**, not executed runtime tests.

---

## 2. Final Architecture Decisions & Risk-Closure Matrix

### A. Preserved Baseline Decisions (Decisions 1–8)
1. **R1 Message Types:** Text-only (`kind: "text"`). Stickers, groups, attachments, images, voice notes, reactions, and edits deferred.
2. **Block vs. Unfriend:** Unfriend keeps `readOnly: true` history for both parties (re-friending restores send eligibility **only** after committed friendship validation). Block hides the thread from **both** inboxes, returns uniform `404 CONVERSATION_NOT_FOUND`, discloses zero block direction, retains evidence/history per policy, and suppresses pending outbox deliveries transactionally.
3. **Delivery Cursor Correctness:** `last_delivered_seq` advances strictly to the highest **contiguous** delivered prefix via `messages.delivered_at`.
4. **Unicode & DB Bounds:** `1..500` graphemes, `<= 2,000` Unicode code points, `<= 8,000` UTF-8 bytes consistently across client, Zod/sanitizer, and PostgreSQL.
5. **Voice Party Scope:** Active Duo pairs + eligible 2-player game rooms only (`maxParticipants = 2`). Ephemeral room/voice/epoch/reservation/intent state lives in Redis (standalone/Sentinel, M12 single-key JSON model); durable revocation queue & security audit metadata live in PostgreSQL (`voice_revocation_outbox`, `voice_audit_events`, zero audio).
6. **LiveKit:** LiveKit Cloud, `300s` (5-minute) **initial** JWT TTL *(not a guaranteed max lifetime once connected — see Section 7B)*, audio-only microphone publishing, explicit user join starting `muted: true`.
7. **Ages 13–17 Privacy Defaults:** `findableByNickname = false`, `showOnlineStatus = false`, `readReceipts = false`, `friendRequestPolicy = "no_one"`, no stranger messaging, no automatic voice join, zero exposure of `birthDate` or derived age.
8. **Retention & E2EE:** `18`-month message retention is **provisional** pending legal/privacy review. No E2EE in R1 (disclosed transparently in `/privacy`).

### B. Six-Risk Closure Matrix

| # | Risk Closed | Final Decision | Required Test Coverage | Affected Milestones | Risk If Unresolved |
| --- | --- | --- | --- | --- | --- |
| **1** | Minor privacy & two-minor deadlock (`13–17`) | Server derives `isMinor` from `birthDate` (UTC). `findableByNickname = false` & `friendRequestPolicy = "no_one"` capped while `< 18` (**planned `403 PRIVACY_POLICY_RESTRICTED`**). `showOnlineStatus` & `readReceipts` default `false` (toggleable). Two-minor mutual-friendship flow remains **PENDING PRODUCT DECISION**. | Minor settings rejection (`403 PRIVACY_POLICY_RESTRICTED`), turning-18 transition, DTO leak check, two-minor consent test. | M13.1, M13.2 | Unwanted stranger contact, misleading RBAC errors, or blocked teen-to-teen friending. |
| **2** | Pair-level lock ordering & `mintVoiceToken` race | One global hierarchy across **all 11 operations**: **L1 `lockUidPair` → L2 `conversations` → L3 `conversation_participants` (UID asc) → L4 `messages` (`seq` asc) → `message_delivery_outbox` (`event_id` asc)**. `mintVoiceToken` uses one canonical 3-phase flow with Redis issuance reservation/fencing and local JWT signing inside L1 (Section 7C). | All-11-op PG concurrency suite; close-before-reservation, close-during-signing, and close-after-commit tests. | M13.1, M13.2, M13.3, M13.5 | Lock inversions, drifting `unread_count`, or JWTs issued across room closure/revocation. |
| **3** | In-flight block vs. delivery race | Relay holds **L1 `lockUidPair`** across auth check + synchronous non-blocking `socket.emit()` enqueue (`lock_timeout`/`statement_timeout`). Already-enqueued packets handled via `conversation:removed`, client tombstone, ACK rejection, and REST `404`. | Two-barrier interleaving test (Relay-first & Block-first) + late ACK rejection. | M13.3, M13.4 | Blocked sender's message emitted after block committed. |
| **4** | Failed delivery recovery & batch ACK | Contiguous `last_delivered_seq` never skips unacked gaps. After 12 attempts → `failed` / `ACK_TIMEOUT_EXHAUSTED`. Recover via `conversation:resync` + atomic **`message:delivered_ack_batch`** (`404 NOT_FOUND` non-enumerating; `500` rollback if undelivered message lacks outbox row) or MFA admin replay. `pending > 30d` → `RECIPIENT_LONG_OFFLINE_PULL_ONLY`. | 12-timeout exhaustion, gap preservation, wrong-owner `404`, missing-outbox `500`, pruned-outbox ack, replay refusal on blocked rows. | M13.1, M13.2, M13.3 | Stuck cursor, enumeration leaks, masked missing outbox rows, or lost recovery path. |
| **5** | LiveKit permissions, M12-safe Redis bridge, `all_active` idempotency, Duo epoch authority, admission serialization & intent serialization | Canonical `livekit-server-sdk` **v2.x** grant allowlist (9 required + 10 denied/omitted; upstream `revokeTokenTs: bigint`, pinned-patch verified in M13.5). `RESERVE_VOICE_ISSUANCE_LUA` runs 6 guards **before** `createRoom()`. Embedded `voiceRevocationIntent` keeps `dv:room:<code>` **non-expiring** (`TTL = -1`); reconciler uses **`SCAN`** (never `KEYS`). Conflicting room intents **never overwrite** (`needsCloseRevocation` on close). Block during active game revokes **voice only**; `player_blocked` links its Duo child to `parent_event_id`. Durable **`all_active`** fan-out enforces **`UNIQUE(parent_event_id, room_type, room_ref)`**, lookup-before-mutate, **per-UID `social:<uid>` advisory-lock admission serialization** (planned M13.5; `SCAN` is not a snapshot!), and exact **`target_uids <@ resultingSeatUids`** pair matching for `player_blocked`. Planned **`duo_relationships.voice_epoch`** survives outbox pruning. Strict **epoch → drain reservations → remove-all → delete-old-epoch**; MFA replay refuses `completed`. | Full JWT allowlist; 5 Phase A reservation tests; intent `TTL = -1` + `SCAN`-only; block-during-active-game; `player_blocked` Duo child-parent linkage; `all_active` restart/duplicate-room/duplicate-Duo/unique-constraint; blocked-pair containment (both rejected, single allowed, occupant+entrant); admission-lock races (parent-wins, admission-wins) + Redis failure rollback; Duo cold-start post-prune; conflicting intent & close-while-pending; partial retry; replay refusal; old-epoch isolation; all 6 Cloud staging tests. | M13.1, M13.5, M13.6 | Over-privileged JWTs, orphaned Duo children, newly created rooms escaping completed `SCAN`, false blocks on unrelated pairs, lost/expired/overwritten intents, duplicate child epochs, cold-start Duo epoch reuse, or partial revocations. |
| **6** | Database consistency (`last_message_id` & pending retention) | `conversations.last_message_id` FK strictly **`ON DELETE RESTRICT`**. Archival re-points atomically before deleting messages. Never delete unresolved `pending` rows while `messages.delivered_at IS NULL`. | PG `P2003` test deleting `last_message_id`; archival re-point tx test; safe pruner test. | M13.1, M13.3 | Broken inbox previews, silent loss of recovery rows, or orphaned FK state. |

---

## 3. Minor Privacy Enforcement & Two-Minor Decision

| Setting (`UserPrivacySettings`) | Initial Default (`age < 18`) | Can User Aged `13–17` Relax in R1? | Effective Enforcement |
| --- | --- | --- | --- |
| `findableByNickname` | `false` | **NO (server-capped while `< 18`)** | Clamped to `false` by `resolveEffectivePrivacy()`. Exact UID sharing (`DV-XXXX-XXXX`) still works. |
| `friendRequestPolicy` | `"no_one"` | **NO (server-capped while `< 18`)** *(pending product decision)* | Existing Prisma enum (`"everyone" \| "no_one"` — **no new enum invented**). |
| `showOnlineStatus` | `false` | **YES (user choice)** | Safer initial default; friends-only and block-filtered if enabled. |
| `readReceipts` | **`false`** *(explicit R1 default)* | **YES (user choice)** | Safer initial default; mutual `readReceipts` rule still applies if enabled. |
| Stranger messaging / Voice auto-join | Disabled globally | **NO** | Friends-only 1:1 chat; explicit voice click starting `muted: true`. |

- **New Planned Error Code (`PRIVACY_POLICY_RESTRICTED`, HTTP `403`):** **PLANNED — does NOT exist in `packages/contracts/src/common/index.ts` today.** Added in M13.1 (never reuse RBAC `FORBIDDEN_ROLE`). Zero `birthDate`, numeric age, or `isMinor` exposure in public DTOs. Turning `18` relaxes eligibility dynamically via UTC clock while leaving stored settings conservative until changed.
- **Pending Two-Minor Friend-Request Decision:** Two users aged `13–17` both set to `friendRequestPolicy = "no_one"` cannot send normal requests to each other. **Do NOT silently bypass the cap.** Explicit product choice required before M13.2: **Option A** (hard `"no_one"` cap), **Option B** (recommended: bilateral mutual-consent exact-UID handshake or single-use short-lived out-of-band friend-invite code), or **Option C** (relaxable with explicit safety warning modal).

---

## 4. Global Transaction Locking & All 11 Operations

Every row-locking operation affecting conversation eligibility, messages, delivery state, or voice token/revocation eligibility obeys this single hierarchy:

```text
Non-locking pre-read: immutable routing keys only (conversation_id, user_low_uid, user_high_uid, sender_uid, recipient_uid, message_id, duo_id)
Level 1 (L1): lockUidPair(tx, userLowUid, userHighUid)  -- existing M11 helper: pg_advisory_xact_lock('social:' || low), then high
Level 2 (L2): conversations row                         -- SELECT ... FROM conversations WHERE id = $c FOR UPDATE
Level 3 (L3): conversation_participants row(s)          -- ORDER BY user_uid ASC FOR UPDATE when locking >1 row
Level 4 (L4): messages → message_delivery_outbox        -- messages ORDER BY seq ASC FOR UPDATE, then outbox ORDER BY event_id ASC FOR UPDATE
```

*(Single-user operations such as suspension or `restrictedScope = "voice"` lock the single `social:<uid>` advisory key — same key space as L1. Updating already-locked rows acquires zero new locks. Reuse `apps/api/src/social/prisma-social.repository.ts:61-67`.)*

| # | Operation | Canonical Sequence (Non-Locking → L1 → L2 → L3 → L4) |
| --- | --- | --- |
| **1** | **`openConversation`** | **L1:** `lockUidPair(tx, actorUid, peerUid)`. Check target exists, non-suspended, `!isBlockedEitherWay` (`404`), `areFriends` (`403 NOT_FRIENDS`), not chat-restricted. **L2:** Lock or insert `conversations` (`P2002` re-read under L1). **L3:** Ensure both participants exist, lock `ORDER BY user_uid ASC FOR UPDATE`. |
| **2** | **`sendMessage`** | **Pre-read:** Immutable `(user_low_uid, user_high_uid)`. **L1:** `lockUidPair`. Re-check `!isBlockedEitherWay` (`404`), `areFriends` (`403 NOT_FRIENDS`), not chat-restricted. **L2:** `conversations FOR UPDATE`. **L3:** `conversation_participants ORDER BY user_uid ASC FOR UPDATE`. **L4:** Check `(conversation_id, sender_uid, client_idempotency_key)` (match → return existing; mismatch → `409`); else insert `messages (seq = last_seq + 1)` + `message_delivery_outbox (pending, message_seq)`. **Write already-locked L2 & L3:** Update `conversations`, recipient `unread_count + 1` & `hidden_at = NULL`, both `last_activity_at`. |
| **3** | **`markRead`** | **Pre-read:** Immutable `(user_low_uid, user_high_uid)`. **L1:** `lockUidPair`. Re-check membership & `!isBlockedEitherWay`. **L2:** `conversations FOR UPDATE`. **L3:** Reader `conversation_participants FOR UPDATE`. **L4:** Read `targetSeq` (missing → `404`), compute `newLastReadSeq = GREATEST(last_read_seq, targetSeq)` & exact `unread_count = COUNT(*) WHERE sender_uid <> $reader AND seq > $newLastReadSeq`. **Write already-locked L3:** Update `last_read_seq`, `last_read_at`, `unread_count`. |
| **4** | **`message:delivered_ack`** | **Pre-read:** Immutable `(conversation_id, sender_uid, recipient_uid, message_id)` from outbox by `event_id` (missing or wrong recipient → `404`). **L1:** `lockUidPair(tx, senderUid, recipientUid)`. Re-check `!isBlockedEitherWay` (`404`). **L2:** `conversations FOR UPDATE`. **L3:** Recipient `conversation_participants FOR UPDATE`. **L4:** Lock `messages`, then `message_delivery_outbox`. Verify `processing && lease_token && delivery_attempt_id && locked_until > now` (`already_delivered` if delivered; `404` if `SUPPRESSED_BY_BLOCK`; else `409`). Set `delivered_at`, mark outbox `delivered`, compute `first_gap` & `next_contiguous`. **Write already-locked L3:** Advance `last_delivered_seq`, `last_delivered_at`. |
| **5** | **`message:delivered_ack_batch`** | **Pre-read:** Immutable `(user_low_uid, user_high_uid)`. **L1:** `lockUidPair`. Re-check membership & `!isBlockedEitherWay` (`404`). **L2:** `conversations FOR UPDATE`. **L3:** Actor `conversation_participants FOR UPDATE`. **L4:** Lock `messages ORDER BY seq ASC FOR UPDATE` (any missing/cross-conv/wrong-sender → abort tx with **`404 NOT_FOUND`**). Lock `message_delivery_outbox ORDER BY event_id ASC FOR UPDATE` (enforce Section 6B integrity & suppression). Set `delivered_at`, mark eligible rows `delivered`, compute `first_gap` & `next_contiguous`. **Write already-locked L3:** Advance `last_delivered_seq`, `last_delivered_at`. |
| **6** | **`blockPlayer`** | **L1:** `lockUidPair(tx, blockerUid, blockedUid)`. Insert `block_relationships`, clean up friendship/Duo/pending requests. Inside **this same PG tx** (atomic parent→child linkage): **(1)** insert pair-scoped **`all_active` parent FIRST** (`event_type = 'player_blocked'`, `room_type = 'all_active'`, `room_ref = '<low>-<high>-<tx_id>'`, `old_epoch = 0`, `target_epoch = 0`, `target_uids = [low, high]`, `expansion_complete = false`); **(2)** if an active Duo exists, hold L1 pair lock + `SELECT ... FROM duo_relationships WHERE id = $duoId FOR UPDATE`; **(3)** read `old_epoch = duo.voice_epoch`, increment `voice_epoch = voice_epoch + 1` **once** (planned M13.1 column), and insert the **parent-linked Duo child** (`parent_event_id = parent.id`, `room_type = 'duo'`, `room_ref = duo.id`, immutable `old_epoch` & `target_epoch = old_epoch + 1`, deterministic `event_id = voice-revoke:player_blocked:duo:<duoId>:e<old_epoch>`, `target_uids = [low, high]`, `expansion_complete = true`); **(4)** commit parent and Duo child atomically. (The parent worker finds this Duo child via lookup-before-mutate, never re-increments its epoch, and counts it in the completion query; active 2-player Redis game rooms are revoked **voice-only**, Section 7D.) **L2:** `conversations FOR UPDATE` (if exists). **L3:** `conversation_participants ORDER BY user_uid ASC FOR UPDATE` (if exists). **L4:** Lock unresolved `message_delivery_outbox ORDER BY event_id ASC FOR UPDATE`, mark `SUPPRESSED_BY_BLOCK`. **Post-commit:** Trigger voice revocation worker. |
| **7** | **`unfriend`** | **L1:** `lockUidPair`. Delete `friendships`; if active Duo exists, end Duo (lock `duo_relationships FOR UPDATE`, increment planned `voice_epoch = voice_epoch + 1`) + insert `voice_revocation_outbox` (`duo_ended`, `target_uids = [low, high]`, immutable `old_epoch`/`target_epoch`) inside **this same tx**. **L2:** `conversations FOR UPDATE` (if exists; history preserved read-only). |
| **8** | **`acceptFriendRequest`** | **L1:** `lockUidPair`. Re-check `!isBlockedEitherWay`, verify pending request, accept & insert canonical `friendships`. Sending resumes **only after** commit and re-validation under L1 in `sendMessage`. |
| **9** | **`endDuo`** | **Pre-read:** Active Duo `(duo_id, user_low_uid, user_high_uid)`. **L1:** `lockUidPair`. Re-verify active Duo, lock `duo_relationships FOR UPDATE`, read `old_epoch = duo.voice_epoch`, set `active = false` + `voice_epoch = voice_epoch + 1` (planned M13.1 column), delete `duo_active_slots`, set 24h UTC cooldown, **insert room-level `voice_revocation_outbox` (`duo_ended`, `target_uids = [low, high]`, immutable `old_epoch`/`target_epoch`) inside this same PG tx**. **Post-commit:** Trigger voice revocation worker. |
| **10** | **`mintVoiceToken`** | Uses the **single canonical 3-phase flow in Section 7C**: Phase A room prep + Redis issuance reservation (outside PG tx), Phase B L1 lock + full revalidation + local HMAC JWT signing + Redis finalization + audit commit, Phase C cleanup on failure. |
| **11** | **Relay pre-emit authorization** | **Pre-read:** Claimed immutable `(event_id, conversation_id, message_id, sender_uid, recipient_uid, lease_token, delivery_attempt_id)`. **L1:** `lockUidPair`. **L2:** `conversations FOR UPDATE`. **L3:** Recipient `conversation_participants FOR UPDATE`. **L4:** `message_delivery_outbox FOR UPDATE`. Verify active matching lease, `!isBlockedEitherWay`, `!isUserCurrentlySuspended(recipient)`. If blocked owning lease → mark `SUPPRESSED_BY_BLOCK`, commit, abort emit. If authorized → enqueue synchronous `socket.emit()` **before** committing L1 (Section 5). |

### Advisory Lock Hash Collisions, Monitoring & Retry Policy
- `hashtextextended('social:' || uid, 0)` maps UID strings to 64-bit integers. Rare hash collisions **alias unrelated UIDs onto the same advisory lock key**, causing **unnecessary lock contention** — **NOT described as a direct or guaranteed cause of PostgreSQL `40P01` deadlocks**.
- Emit `pg_deadlock_total` (`40P01`), `pg_serialization_conflict_total` (`40001`), and `pg_lock_timeout_total` (`55P03`). Retry **strictly idempotent** DB transactions up to `3` times with jittered `10–50ms` backoff on `40P01`/`40001` only. **Never** retry a transaction that already executed `socket.emit()`.

---

## 5. Block vs. Delivery Race Protection

1. **Stage 1 — Claim (`FOR UPDATE SKIP LOCKED`):** Rotate independent `lease_token` and `delivery_attempt_id`, set `status = 'processing'`, `locked_until = now + 15s`, `attempts += 1`.
2. **Stage 2 — Serialized Pre-Emit Transaction (`SET LOCAL lock_timeout = '1000ms'`, `SET LOCAL statement_timeout = '1500ms'`):** Execute L1 → L2 → L3 → L4 checks (Op #11). If unauthorized/blocked/stale → update `SUPPRESSED_BY_BLOCK` (if blocked owning lease), commit, abort emit. If authorized → call **only** synchronous non-blocking `this.server.to("user:" + recipientUid).emit("message:new", envelope)` **before** committing L1 (no `await`, no `fetchSockets()`, no network ACK wait). If `emit()` throws synchronously, update locked L4 row to `pending` with backoff before commit.
3. **Guarantee Boundary:** No new server-side `socket.emit()` can be authorized after `blockPlayer` commits. Already-enqueued frames in Redis Pub/Sub / TCP are **NOT** claimed revoked; defense-in-depth handles them via `conversation:removed`, client `removedConversationIds` tombstone (2 min), L1 block rejection on late `message:delivered_ack`/`batch`, and REST `404 CONVERSATION_NOT_FOUND`.

---

## 6. Batch ACK & Failed Delivery Recovery

### A. Contiguous Cursor & Failure Eligibility
- `msg[1] = delivered`, `msg[2] = failed` (`ACK_TIMEOUT_EXHAUSTED`, `delivered_at IS NULL`), `msg[3] = delivered` → `last_delivered_seq = 1` (strictly `< 2`; never skip!).
- `ACK_TIMEOUT_EXHAUSTED` (12 attempts) & `RECIPIENT_LONG_OFFLINE_PULL_ONLY` (`pending > 30d` transition, never deleted) are eligible for pull recovery (`ack_batch`) and MFA-gated admin replay. `SUPPRESSED_BY_BLOCK` is **NEVER** eligible (`404` / `409`).

### B. Canonical `message:delivered_ack_batch` Contract (Planned)
- **Strict Zod (`MessageDeliveredAckBatchSchema`):** `{ conversationId: z.string().uuid(), messageSeqs: z.array(z.number().int().positive()).min(1).max(50).transform(s => [...new Set(s)].sort((a, b) => a - b)) }.strict()`.
- **Response (`SocketAck`):** `{ conversationId, ackedSeqs, alreadyDeliveredSeqs, lastDeliveredSeq }`.
- **Identity & Non-Enumerating Validation:** Derived strictly from `socket.data.uid`. Missing, cross-conversation, or wrong-owner `seq` aborts the **entire** atomic batch with uniform **`404 NOT_FOUND`** (never `403 FORBIDDEN_ROLE`).
- **Block & Suppression:** Blocked pair (L1) or any `SUPPRESSED_BY_BLOCK` outbox row (L4) aborts the entire batch with `404 CONVERSATION_NOT_FOUND`.
- **Outbox Presence Integrity Rule:** Every **undelivered** message (`delivered_at IS NULL`) **MUST** have **exactly one** matching recipient-bound `message_delivery_outbox` row (`conversation_id`, `message_id`, `recipient_uid === actorUid`). An **already-delivered** message (`delivered_at IS NOT NULL`) **MAY** have zero outbox rows (safely pruned after `7d`). Missing/mismatched/duplicate outbox row for an undelivered message → abort & roll back entire batch, return **`500 INTERNAL_ERROR`**, alert **`message_outbox_integrity_violation`**.
- **Rate Limit & Order:** `ws:msgAckBatch` = `30 / 15s` (fail-closed `503`); exact L1 → L2 → L3 → L4 order (Op #5).

### C. Admin Replay & Retention
- **Admin Replay (`POST /api/v1/admin/outbox/messages/:eventId/replay`):** `Roles("admin") + mfaVerifiedAt`; eligible only for `ACK_TIMEOUT_EXHAUSTED` / `RECIPIENT_LONG_OFFLINE_PULL_ONLY` where `delivered_at IS NULL` and not blocked; refuses `SUPPRESSED_BY_BLOCK` (`409`).
- **Retention:** `delivered` → prune after `7d`; `processing` → **NEVER pruned**; `pending` → transition at `30d` to `RECIPIENT_LONG_OFFLINE_PULL_ONLY`; `failed` → **NEVER auto-pruned** (opt-in `90d+` only if delivered, `SUPPRESSED_BY_BLOCK`, or parent archived).

---

## 7. LiveKit Permissions, Token Issuance, Redis Bridge & Durable Revocation

*(Canonical consolidated specification. No distributed ACID guarantee across PostgreSQL, Redis, and LiveKit; no multi-key Redis Lua rollback on runtime error/OOM.)*

### A. Least-Privilege `VideoGrant` Policy (`livekit-server-sdk` v2.x)
**Client Participant Token (`AccessToken`, `identity = actorUid`, `ttl = 300s` initial TTL):**
```ts
{
  // 9 Required R1 Capabilities:
  room: activeRoomName,              // `dv-duo-${duoId}-e${epoch}` or `dv-room-${code}-e${epoch}`
  roomJoin: true,                    // Required to join
  roomCreate: false,                 // Disables client room creation
  roomList: false,                   // Disables listing other rooms
  roomAdmin: false,                  // Disables moderation/kick
  canPublish: true,                  // Required to publish mic
  canPublishSources: ["microphone"], // TrackSource.MICROPHONE ONLY (no camera/screen share)
  canPublishData: false,             // Data channel disabled (Socket.IO owns app events)
  canSubscribe: true,                // Required to hear peer audio

  // 10 Explicitly Denied / Omitted Privileged Capabilities (`livekit-server-sdk` v2.x):
  roomRecord: false,                 // No Egress / recording control
  ingressAdmin: false,               // No RTMP/WHIP ingress admin
  agent: false,                      // No AI agent worker privileges
  canManageAgentSession: false,      // No RemoteSession / agent session management
  canUpdateOwnMetadata: false,       // Metadata strictly owned by DuoVerse server
  canSubscribeMetrics: false,        // No telemetry/metrics subscription
  canReceiveSensitiveData: [],       // No sensitive data classes
  hidden: false,                     // No invisible participants
  recorder: false,                   // No recorder/Egress participant role
  // `destinationRoom`: OMITTED (never set)
}
```
- **Client vs. Server Credentials:** Client JWTs carry only the microphone grants above and live in JS memory only. **`LIVEKIT_API_KEY` + `LIVEKIT_API_SECRET`** (`RoomServiceClient`) remain strictly server-side for `createRoom`, `removeParticipant`, `deleteRoom`, and webhook verification.
- **Exact SDK Verification Requirement (M13.5):** Exact patch version of `livekit-server-sdk` v2.x is pinned at install time; inspect `dist/grants.d.ts` and assert via decoded JWT test that **zero** unlisted privileged grants are enabled (and `destinationRoom` is `undefined`).

### B. Token Refresh, `revokeTokenTs` & Cloud Automatic Room Creation
- **Automatic Token Refresh:** LiveKit server refreshes connected clients' tokens with newer `nbf` timestamps expiring after **10 minutes** or remaining original TTL (whichever is longer). **A `300s` initial JWT TTL does NOT guarantee a 5-minute max credential lifetime once connected.**
- **Explicit `revokeTokenTs`:** `RemoveParticipant` disconnects active sessions **and** enforces `nbf`-based revocation on LiveKit Cloud for **10 minutes**. Without it, Cloud uses server time **plus a 1-minute buffer**. Passing explicit `revoke_token_ts` (Unix seconds within `60s` of server clock; `InvalidArgument` otherwise) pins the cutoff strictly and suppresses "participant does not exist" errors retroactively. **Current upstream `RoomServiceClient.ts` defines `RemoveParticipantOptions.revokeTokenTs` as `bigint`; still verify the exact pinned-patch `.d.ts` installed in M13.5.**
- **Cloud Setting:** Disable **"Automatically create rooms on participant join"** (`enableAutoCreate`, CLI `lk project update --auto-create=false`) — distinct from self-hosted `livekit.yaml` `room.auto_create: false`.

### C. Canonical 3-Phase `mintVoiceToken` Procedure (Single Approved Procedure)
*(Replaces all earlier outside-lock token-signing descriptions.)*

- **Phase A — Validated Redis Issuance Reservation & Room Preparation (outside PostgreSQL tx):**
  1. Resolve immutable `(roomType, roomRef, peerUid?)` from active Duo slot (`duo`) or authoritative M12 Redis `dv:room:<code>` (`room`; missing/closed → `404`).
  2. For **`room`**, execute single-key Redis Lua **`RESERVE_VOICE_ISSUANCE_LUA`** on `dv:room:<code>` (M12 single-key JSON model; `<= MAX_ROOM_RECORD_BYTES` / `65_536` bytes, preserving existing key TTL via `KEEPTTL`) **BEFORE** calling `roomService.createRoom()`. The Lua script atomically verifies **all 6 guards**:
     - **(a) Seated member:** Authenticated `actorUid` occupies an eligible non-null seat in `slots[0..1]` (else `VOICE_FORBIDDEN`).
     - **(b) Eligible statuses:** `room.status` is one of `"waiting" | "countdown" | "playing" | "reconnecting" | "result"` (NOT `"closed"`) **AND** `room.voiceStatus === "open"` (else `ROOM_NOT_ELIGIBLE` / `VOICE_REVOKED`).
     - **(c) No revocation intent:** `room.voiceRevocationIntent` is absent/null (else `VOICE_REVOCATION_PENDING`).
     - **(d) Current epoch:** `expectedEpoch === room.voiceEpoch` (else `VERSION_CONFLICT`).
     - **(e) Expiry pruning:** Remove all existing `voiceIssuanceReservations` entries where `expiresAtMs <= nowMs` **before** checking capacity.
     - **(f) Reservation capacity:** Remaining active count `< 8` (else `VOICE_RESERVATION_LIMIT` / `429 RATE_LIMITED`).
     Only when all 6 checks pass does one `SET` record `voiceIssuanceReservations[reservationId] = { uid: actorUid, epoch: room.voiceEpoch, expiresAtMs: nowMs + 10_000 }`. For **`duo`**, read `duo_relationships.voice_epoch` (planned M13.1 durable source, Section 7E) and initialize Redis `dv:voice:epoch:duo:<duoId>` via monotonic `SET_MAX_LUA` if absent (Redis or PG down → `503`).
  3. **Only after** the reservation succeeds (or Duo epoch sync succeeds), call idempotent `roomService.createRoom({ name: candidateRoomName, maxParticipants: 2, emptyTimeout: 60 })` **outside** any PostgreSQL lock.
- **Phase B — Canonical L1 Authorization, Local JWT Signing, Redis Finalization & Commit:**
  1. Acquire **L1 `lockUidPair(tx, actorUid, peerUid)`** (or `social:<actorUid>` if solo waiting room).
  2. Revalidate: `emailVerified`, non-suspended, not `restrictedScope = "voice"` (UTC `restrictedUntil`) on `actorUid` **and every seated `peerUid`** (for active 2-player rooms), `!isBlockedEitherWay`, authoritative Duo slot (PG) or room seat (Redis; down → `503`), **zero** unresolved `voice_revocation_outbox` rows (`pending`/`processing`/`failed`) — including: (i) matching `(room_type, room_ref)`, (ii) any `all_active` parent row covering `actorUid` **or any seated `peerUid`** (whether `expansion_complete = false` **or** any child remains unresolved), or (iii) any unresolved child row whose `target_uids` intersects `[actorUid, peerUid]` — and **zero** embedded `voiceRevocationIntent` (Redis).
  3. Verify `currentEpoch === candidateEpoch` — and for **`duo`**, verify `currentEpoch === duo.voice_epoch` in PostgreSQL (else abort `409 VERSION_CONFLICT` after converging Redis with `SET_MAX_LUA`).
  4. **Sign JWT locally** (`await accessToken.toJwt()`, pure HMAC-SHA256 CPU work, **zero LiveKit WAN I/O**) while L1 is still held.
  5. For **`room`**, execute single-key Redis Lua `FINALIZE_VOICE_ISSUANCE_LUA` (local sub-ms Redis `SET` with `KEEPTTL`): confirm `room.status !== "closed"`, `voiceStatus === "open"`, `!voiceRevocationIntent`, `voiceEpoch === candidateEpoch`, and `voiceIssuanceReservations[reservationId]` still exists and is unexpired; if valid, delete `reservationId` in the same `SET` (`committed`). If invalid → **discard the signed JWT**, roll back PG tx (no `token_issued` audit row!), and return `409 VERSION_CONFLICT`.
  6. Insert `voice_audit_events` (`event_type = 'token_issued'`, `room_epoch = candidateEpoch`, zero token/secret) and **commit PostgreSQL tx before returning the signed token**.
- **Phase C — Safe Failure Cleanup (outside PostgreSQL tx):**
  - On any abort/error, best-effort delete unused `reservationId` from `dv:room:<code>` (expires automatically after `10s` if crashed) and best-effort `deleteRoom(candidateRoomName)` **only if** epoch is no longer active or room has `0` participants (`emptyTimeout = 60s` self-cleans otherwise).

### D. M12-Safe Redis Voice/Close Intent Bridge & Voice-Only Block Rule
*(No multi-key Redis Lua rollback or distributed ACID guarantee is claimed.)*

Authoritative M12 game-room state lives inside **one JSON key** (`dv:room:<code>`, `docs/m12-redis-oom-safety.md`). Embed these authoritative voice fields directly inside `ServerRoomRecord`:
- `voiceEpoch: number` (starts `1`)
- `voiceStatus: "open" | "revoked" | "closed"`
- `voiceIssuanceReservations: Record<string, { uid: string; epoch: number; expiresAtMs: number }>` (`<= 8` entries, `10s` TTL)
- `voiceRevocationIntent?: { intentId: string; eventId: string; eventType: RevocationEventType; parentEventId?: string; roomType: "room"; roomRef: string; oldEpoch: number; targetEpoch: number; targetUids: string[]; createdAtMs: number }`
- `needsCloseRevocation?: boolean` *(single optional flag set when full room close occurs while a different unresolved `voiceRevocationIntent` occupies the room; cleared atomically when that blocking intent clears and `room_closed` is promoted)*

*(M12 Compatibility Rule: `CAS_SAVE_ROOM_LUA` for normal game moves MUST preserve `voiceEpoch`, `voiceStatus`, `voiceIssuanceReservations`, `voiceRevocationIntent`, and `needsCloseRevocation`, and MUST omit `EX`/`PX` TTL whenever `voiceRevocationIntent` is present or `needsCloseRevocation === true`.)*

1. **Block During Active Game Room — Voice-Only Revocation (`REVOKE_ROOM_VOICE_ONLY_LUA`):** No existing M12 rule terminates an active match on block (`rooms.service.ts` checks blocks on join/invite only). **Game lifecycle remains separate from voice lifecycle.** For `player_blocked`, `account_suspended`, `voice_restricted`, or `session_revoked`, `REVOKE_ROOM_VOICE_ONLY_LUA` atomically modifies `dv:room:<code>` in **one `SET` with NO `EX`/`PX` TTL** (`TTL === -1`):
   - Validate size `<= 65_536` bytes and matching target seat(s) (`all` targets seated for pair `player_blocked`; target user seated for single-user events).
   - **Intent Conflict Serialization (Single Slot, Never Overwrite):**
     - If `room.voiceRevocationIntent` already exists with the **same `(eventType, parentEventId)`** (for standalone events with `parentEventId = undefined`, match `(eventType, targetUids)` / `null`), return it **idempotently** without re-bumping `voiceEpoch`.
     - If a **different** unresolved `voiceRevocationIntent` already exists, **DO NOT overwrite it** and **DO NOT bump `voiceEpoch`**. Return `{ status: "intent_conflict", blockingIntentId, blockingEventId }` with zero state mutation. The new revocation stays **pending/retryable** (and any `all_active` parent keeps `expansion_complete = false`) until the blocking intent is durably bridged to PostgreSQL and cleared.
   - Leave `room.status`, `room.match`, `room.deadlineIso`, and `room.timerIntents` **untouched** (turns and timers continue normally; never falsely set `room.status = "closed"`).
   - Increment `room.voiceEpoch = oldEpoch + 1` and `room.version += 1`; set `room.voiceStatus = "revoked"` (except `session_revoked`, which leaves `"open"` unless already `"revoked"`/`"closed"`, and never downgrades `"closed"`).
   - Prune expired `voiceIssuanceReservations` (`expiresAtMs <= nowMs`), preserve unexpired ones, and embed `voiceRevocationIntent` with deterministic `eventId`.
   - Future joins/rematches/invites between blocked players stay blocked by existing M12 `isBlockedEitherWay` checks.
2. **Full Room Close (`CAS_SAVE_ROOM_LUA`):** On room close/void/forfeit/end, `CAS_SAVE_ROOM_LUA` commits `status = "closed"`, `voiceStatus = "closed"`, and preserves any live `voiceIssuanceReservations` in **one `SET dv:room:<code>` with NO `EX`/`PX` TTL** (`TTL === -1`). New reservations stop immediately:
   - If **no** unresolved `voiceRevocationIntent` exists: increment `voiceEpoch = oldEpoch + 1` and embed the `room_closed` `voiceRevocationIntent`.
   - If an **identical** `room_closed` intent exists: return it idempotently.
   - If a **different** unresolved `voiceRevocationIntent` exists: **preserve that existing intent untouched** (never overwrite or clear it!), do **NOT** bump `voiceEpoch` yet, set `needsCloseRevocation = true`, keep **`TTL === -1`**, and return `{ status: "closed_with_pending_intent", blockingIntentId }` so the follow-up `room_closed` revocation runs deterministically once the blocking intent clears.
3. **Non-Expiry Guarantee & Derived Secondary Index (`pcall` only):** While `voiceRevocationIntent` exists (or `needsCloseRevocation === true`) inside `dv:room:<code>`, **the key MUST NOT expire** (`SET` without `EX`/`PX`, or `PERSIST` — verified `TTL === -1`). `SADD dv:voice:revoke_intents:pending <code>` runs inside `pcall` **after** the authoritative `SET` as a **derived-only** hint (zero rollback claimed if Redis errors/OOMs).
4. **Crash-Safe Bridge, Exact `intentId` Clear & `SCAN`-Only Reconciler:** Immediately upsert `voice_revocation_outbox` (`ON CONFLICT DO NOTHING`). On crash before PG commit — or even if `SADD` failed/was lost — a background reconciler (startup + every `5s`) uses cursor-based **`SCAN MATCH dv:room:* COUNT 100`** (**NEVER `KEYS`**) to discover every embedded `voiceRevocationIntent`, upserts it into PostgreSQL (preserving `parent_event_id` when set), and only **after** PG confirms commit runs atomic `CLEAR_REVOCATION_INTENT_LUA` (matching **exact `intentId`** — a mismatched `intentId` is a strict no-op so newer/different intents are never erased):
   - If `needsCloseRevocation === true`: do **NOT** restore TTL; atomically clear `needsCloseRevocation`, bump `voiceEpoch = oldEpoch + 1`, embed the follow-up `room_closed` `voiceRevocationIntent` (keeping `TTL === -1`), and immediately return `{ status: "followup_intent_promoted", intent }` so the reconciler bridges `room_closed` to PostgreSQL next.
   - Otherwise: delete `voiceRevocationIntent`, `SREM` the derived hint, and **restore normal TTL** (`EX 7200` / `ROOM_TTL_SECONDS`, preserving `voiceStatus = "revoked"` on active rooms or `"closed"` on closed rooms).
5. **Fail-Closed:** `mintVoiceToken` rejects whenever `voiceRevocationIntent` exists, `needsCloseRevocation === true`, `voiceStatus !== "open"`, Redis is unreachable, or PG has unresolved `voice_revocation_outbox` rows (including any unresolved `all_active` parent).

### E. Canonical `voice_revocation_outbox` Schema & Multi-Participant Worker
*(Single canonical room-level schema — zero competing singular `target_uid` variants.)*

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `UUID PK` | `DEFAULT gen_random_uuid()` |
| `parent_event_id` | `UUID NULL` | `REFERENCES voice_revocation_outbox(id) ON DELETE RESTRICT` — links per-room/Duo child rows to an `all_active` parent event (`NULL` for standalone & parent rows) |
| `expansion_complete` | `BOOLEAN NOT NULL DEFAULT true` | `false` on new `all_active` parent rows until PG Duo lookup + full Redis `SCAN` finishes inserting all child rows; `true` for standalone/child rows |
| `event_id` | `VARCHAR(160) UNIQUE` | **One format:** `voice-revoke:<event_type>:<room_type>:<room_ref>:e<old_epoch>` (for `all_active` parent rows: `room_type = 'all_active'`, `room_ref = '<uid>-<tx_id>'` or `'<low>-<high>-<tx_id>'`, `old_epoch = 0`, `target_epoch = 0`) |
| `event_type` | enum | `duo_ended \| player_blocked \| account_suspended \| voice_restricted \| room_closed \| session_revoked` |
| `room_type` | enum | `duo \| room \| all_active` |
| `room_ref` | `VARCHAR(64) NOT NULL` | `duoId`, room `code`, or `<uid>-<tx_id>` / `<low>-<high>-<tx_id>` |
| `old_epoch` | `INT NOT NULL` | **Immutable** epoch being revoked |
| `target_epoch` | `INT NOT NULL` | **Immutable** (`old_epoch + 1` for `duo`/`room`; `0` for `all_active` parent) — retries never endlessly increment epochs! |
| `target_uids` | `VARCHAR(12)[] NOT NULL` | Explicit snapshot of **all** affected UIDs (e.g., `[low, high]` for 2-person Duo/room or pair `player_blocked` parent; `[uid]` for global single-user parent) |
| `removed_uids` | `VARCHAR(12)[] NOT NULL DEFAULT '{}'` | Tracks each participant successfully removed/revoked |
| `status` | enum | `pending \| processing \| completed \| failed` |
| `attempts` | `INT NOT NULL DEFAULT 0` | Bounded to `10` attempts before `failed` |
| `next_attempt_at` | `TIMESTAMPTZ(3) NOT NULL` | Backoff schedule (capped at `60s`) |
| `locked_until` | `TIMESTAMPTZ(3) NULL` | Worker lease (`FOR UPDATE SKIP LOCKED`) |
| `lease_token` | `UUID NULL` | Internal worker fencing token |
| `last_error` | `VARCHAR(240) NULL` | Safe error code only |
| `created_at` | `TIMESTAMPTZ(3) NOT NULL` | Server UTC |
| `completed_at` | `TIMESTAMPTZ(3) NULL` | Set on completion |

*(Constraints & Indexes: **`UNIQUE(parent_event_id, room_type, room_ref)`** — PostgreSQL default `NULLS DISTINCT` allows multiple standalone rows with `parent_event_id IS NULL` while enforcing at most one child per parent and resource even after completed intents are cleared; partial GIN index on `target_uids WHERE status IN ('pending','processing','failed')` for fail-closed `mintVoiceToken` checks; partial index on `parent_event_id WHERE parent_event_id IS NOT NULL` for child completion and retention checks.)*

**Durable Duo Voice-Epoch Authority (PLANNED M13.1 Migration — NOT in `apps/api/prisma/schema.prisma` Today):**
- Currently `DuoRelationship` (`duo_relationships`) contains `id, userLowUid, userHighUid, active, streakDays, startedAt, endedAt, endedByUid` only — **no `voice_epoch` column exists yet**.
- **Planned Minimal Design:** Add one column directly on the existing table: **`duo_relationships.voice_epoch INT NOT NULL DEFAULT 1`** (with SQL `CHECK (voice_epoch >= 1)`). Zero extra tables needed because each Duo relationship uses a globally unique UUID `id` (`dv-duo-${duoId}-e${epoch}`) and `duo_relationships` rows are durable history (ended via `active = false`, never pruned by outbox retention).
- **Authoritative Source vs. Cache:** PostgreSQL `duo_relationships.voice_epoch` is **authoritative**. Redis `dv:voice:epoch:duo:<duoId>` is a fast-path cache only (never allowed to regress below PostgreSQL).
- **Atomic Increment Persistence:** Under **L1 `lockUidPair(tx, duoLow, duoHigh)`** + `SELECT ... FROM duo_relationships WHERE id = $duoId FOR UPDATE`, every Duo revocation (`duo_ended`, `player_blocked`, and `all_active` Duo child creation) reads `old_epoch = duo.voice_epoch`, sets `target_epoch = old_epoch + 1`, executes `UPDATE duo_relationships SET voice_epoch = voice_epoch + 1`, and inserts the `voice_revocation_outbox` row inside the **same PG transaction**. Concurrent revocations serialize cleanly and never reuse an epoch.
- **Cold-Start / Redis Data-Loss Recovery:** If `dv:voice:epoch:duo:<duoId>` is absent, read `pgEpoch = duo_relationships.voice_epoch` from PostgreSQL (never default to `1`; if PG unreachable → `503`) and execute monotonic Lua `SET_MAX_LUA` (`SET key MAX(tonumber(GET key) or 0, pgEpoch)`).
- **Retention Immunity:** Completed `voice_revocation_outbox` rows may be pruned after `30d`, but `duo_relationships` is retained permanently as domain history — outbox pruning **cannot** erase the epoch recovery source.

**`all_active` Durable Parent → Child Fan-Out (`account_suspended`, `voice_restricted`, `session_revoked`, plus pair-scoped `player_blocked`):**
1. **Atomic Parent Persistence:** Insert parent row (`room_type = 'all_active'`, `expansion_complete = false`, `old_epoch = 0`, `target_epoch = 0`, `target_uids = [uid]` or `[low, high]` for `player_blocked`) inside the same PostgreSQL transaction committing the suspension, voice restriction, session revocation, or block. Token issuance (`mintVoiceToken` Phase B) immediately fails closed for all UIDs in `target_uids` while the parent is unresolved.
2. **Lookup-Before-Mutate Membership Discovery (No `KEYS`, No Distributed ACID Claim):** Worker claims parent (`FOR UPDATE SKIP LOCKED`). While `expansion_complete = false`, for **every** discovered `(room_type, room_ref)`:
   - **Pre-Check Existing Child FIRST (`(parent_event_id = parent.id, room_type, room_ref)`):**
     - **If child exists** (whether `pending`, `processing`, `completed`, or `failed`): **do NOT insert another child and do NOT bump the room or Duo epoch again**. Preserve its original immutable `(old_epoch, target_epoch, event_id, target_uids)`. For `room`, if `dv:room:<code>` still holds an embedded `voiceRevocationIntent` matching `existingChild.event_id`, call `CLEAR_REVOCATION_INTENT_LUA` with that exact `intentId` (safe crash-after-PG-commit recovery).
     - **If no child exists yet:** proceed to step 2a (`room`) or 2b (`duo`) below.
   - **2a. Authoritative Redis Game Rooms (`room`):** Cursor-based **`SCAN MATCH dv:room:* COUNT 100`** from cursor `"0"` until `"0"` (**NEVER `KEYS`**). Match rooms where `voiceStatus !== "closed"` AND: single-user events match `targetUid` in `slots[0..1]`; pair `player_blocked` matches **both** `low` and `high` in `slots[0..1]`. Run **`REVOKE_ROOM_VOICE_ONLY_LUA`** (Section 7D):
     - If Lua returns **`intent_conflict`** (a different unresolved intent occupies the room): **do NOT overwrite it**, do **NOT** insert a child, do **NOT** mark `expansion_complete = true` — leave parent retryable with backoff until the blocking intent clears!
     - If Lua returns **`ok`** (newly embedded or idempotent match for `(eventType, parentEventId)`): capture exact `(intentId, eventId, oldEpoch, targetEpoch, targetUids)` with `TTL === -1`, persist child via step 3, and only after PG confirms commit run `CLEAR_REVOCATION_INTENT_LUA` matching exact `intentId`.
   - **2b. Authoritative Duo Slots (`duo`, single-user global events; `player_blocked` pre-links its Duo child inside Op #6):** For `player_blocked`, the parent-linked Duo child (`parent_event_id = parent.id`, `room_type = 'duo'`, `room_ref = duo.id`, `expansion_complete = true`) was already created atomically in Op #6 — lookup-before-mutate finds it, never re-increments `duo_relationships.voice_epoch`, and Step 4 counts it like every other child. For single-user global events, query PostgreSQL `duo_active_slots` for `targetUid`; inside one PG tx acquiring **L1 `lockUidPair(tx, duoLow, duoHigh)`** + `SELECT ... FROM duo_relationships WHERE id = $duoId FOR UPDATE`, **re-check** `(parent_event_id = parent.id, 'duo', duoId)`: if found, return existing child without bumping `voice_epoch`; otherwise atomically read `old_epoch = duo.voice_epoch`, set `target_epoch = old_epoch + 1`, `UPDATE duo_relationships SET voice_epoch = voice_epoch + 1`, and insert the child row (`UNIQUE(parent_event_id, room_type, room_ref)`). (Zero Redis-before-PG crash gap; the Duo child worker then updates Redis via `SET_MAX_LUA`.)
3. **Persist Children Idempotently:** Insert each `room` child with `parent_event_id = parent.id`, `expansion_complete = true`, immutable `old_epoch`/`target_epoch`/`event_id`/`target_uids` using `INSERT ... ON CONFLICT DO NOTHING` (enforcing both `UNIQUE(event_id)` and **`UNIQUE(parent_event_id, room_type, room_ref)`**). If a conflict occurred, re-read the committed row and preserve its original immutable fields (never overwrite); then run `CLEAR_REVOCATION_INTENT_LUA` matching only the committed child's exact `intentId` (restoring TTL while keeping `voiceStatus = "revoked"`, or `"open"` for `session_revoked`, unless `needsCloseRevocation === true` promotes `room_closed`).
4. **Expansion & Parent Completion Gate:** Mark `expansion_complete = true` **only after** PG Duo query + complete `SCAN` (`cursor === "0"`) + zero `intent_conflict` deferrals + all child inserts succeed. Mark parent `status = 'completed'` **only inside `SELECT ... WHERE id = parent.id FOR UPDATE`** when `expansion_complete = true` **AND** zero child rows with `parent_event_id = parent.id` — **including any `player_blocked` Duo child linked in Op #6** — remain in `('pending','processing','failed')`. (If `0` rooms/Duos were found after a full clean scan, parent completes immediately once `expansion_complete = true`.)
5. **Crash & Duplicate-Scan Safety:**
   - **Redis mutation → crash before PG child insert:** Embedded non-expiring `voiceRevocationIntent` remains; next scan sees no PG child, Lua returns the matching `(eventId, oldEpoch, targetEpoch, intentId)` without re-bumping, PG commits the child, and Lua clears the matching `intentId`.
   - **PG child commit → crash before intent clear:** Next scan finds the existing child via `(parent_event_id, room_type, room_ref)` — never re-bumps or duplicates — and clears only the matching `intentId`.
   - **PG child commit + intent cleared → crash before parent scan finishes:** Next scan from cursor `"0"` finds the existing child (even if already `completed`, protected by Section 8 retention!) via **`UNIQUE(parent_event_id, room_type, room_ref)`** — never re-bumps `room.voiceEpoch` or `duo_relationships.voice_epoch` and never inserts another child!
   - If `all_active` exhausts retries (`failed`), `mintVoiceToken` remains fail-closed until MFA admin replay finishes expansion/children.

**Room-Membership Consistency & Admission Serialization During `all_active` Expansion (Planned M13.5 — NOT Implemented in M12 Today):**
Redis documents that `SCAN` is incremental and **non-transactional** (elements not present continuously throughout a full iteration may or may not be returned). A completed `SCAN` alone **never** guarantees a stable snapshot, and a pre-write + unresolved-only post-write check still has a fatal race: *(1) pre-check sees no parent → (2) `all_active` parent commits → (3) `SCAN` completes before the new room key exists → (4) parent marks `completed` → (5) room write commits → (6) unresolved-only post-write check misses the completed parent → (7) new room escapes revocation.*

Actual M12 source verification shows:

| Event Type | Verified Existing M12 Enforcement | Verified M12 Gap During `all_active` Expansion |
| --- | --- | --- |
| **`account_suspended`** | `AccountStatusGuard` (`auth.guards.ts:138`, `rooms.controller.ts:43,98`); WS handshake `isUserCurrentlySuspended` (`realtime.gateway.ts:206`) + `CONTROL_DISCONNECT_CHANNEL`; `sendInvite` checks target `suspendedAt` (`rooms.service.ts:1122`). | `RoomsService.createRoom()`, `createMatchedRoom()`, and `joinRoom()` do **not** re-check `suspendedAt` internally; an already-queued opponent or in-flight socket can race before `CONTROL_DISCONNECT_CHANNEL` delivers. |
| **`player_blocked`** | `joinQueue` (`matchmaking.service.ts:72`), `joinRoom` (`rooms.service.ts:362`), `sendInvite` (`rooms.service.ts:1122`), `acceptInvite` (`rooms.service.ts:1194`). | `createMatchedRoom()` does **not** re-check `isBlockedEitherWay` if a block commits between `joinQueue` line `72` and room allocation; `joinRoom()` has a check-to-CAS window before `casSaveRoom`. |
| **`session_revoked`** | `AuthGuard` rejects revoked sessions (`auth.guards.ts:123`); WS `CONTROL_DISCONNECT_CHANNEL` disconnects sockets (`realtime.gateway.ts:155,175`). | An already-authenticated handler/queued matchmaking ticket or a freshly created session logging in while an earlier `all_active` parent is still expanding can enter a room after `SCAN` passed. |
| **`voice_restricted`** | **None in M12** (`ScopeRestrictionGuard` is planned for M13.1; M12 does not inspect `restrictedScope`). | **Full window:** `voice_restricted` users can legally create/join rooms, enter matchmaking, and accept invites while expansion runs. |

*(Verified M12 facts: there is **no** separate seat-swap/transfer mutation — only `createRoom`, `createMatchedRoom`, and `joinRoom` assign `slots[0..1]`. `MatchmakingService.joinQueue()` (`matchmaking.service.ts:40-150`) only queues Redis tickets or pops an opponent and calls `RoomsService.createMatchedRoom()` at line `83`; it never creates a `dv:room:<code>` key directly.)*

- **Primary Race Guarantee — Shared `social:<uid>` Advisory-Lock Admission Serialization (Planned M13.5, Zero New Tables):**
  Reuses the **exact** existing M11 advisory-lock namespace (`pg_advisory_xact_lock(hashtextextended('social:' || uid, 0))` in `apps/api/src/social/prisma-social.repository.ts:61-67`) via a planned `lockUidList(tx, uids)` helper (deduplicated, sorted ascending lexicographically):
  1. **Parent Creation Side:** Every operation committing an `all_active` parent (`blockPlayer`, account suspension, `voice_restricted`, `session_revoked`) acquires `lockUidList(tx, parentTargetUids)` **before** inserting and committing the parent row (`expansion_complete = false`).
  2. **Room Admission Side (Exact M12 Paths to Modify in M13.5):**
     - `RoomsService.createRoom(hostUid)`: `resultingSeatUids = [hostUid]`.
     - `RoomsService.createMatchedRoom(uidA, uidB)`: `resultingSeatUids = [uidA, uidB]`.
     - `RoomsService.joinRoom(actorUid, code)` (**new seat only**, `existingIdx === -1`): pre-read existing occupant UIDs from Redis, set `resultingSeatUids = uniqueSorted([...existingSeatUids, actorUid])`, acquire `lockUidList(tx, resultingSeatUids)`, and abort/retry if `casSaveRoom` sees any newly seated UID outside the locked set. *(Existing seated players reconnecting keep game access while voice stays fail-closed.)*
     - `MatchmakingService.joinQueue()`: cannot bypass `createMatchedRoom()`; if `createMatchedRoom()` rejects due to suspension/block/revocation on one player, `joinQueue()` safely requeues any unaffected opponent with their **original `enqueuedAtMs`** priority timestamp (never dropping a waiting player).
     - `RoomsService.acceptInvite()`: delegates directly to `joinRoom()`, inheriting the serialized transaction.
  3. **Exact Serialization Order (Transaction Boundary):**
     - `SET LOCAL lock_timeout = '1000ms'`, `SET LOCAL statement_timeout = '2000ms'`, local Redis command timeout `<= 1000ms` (**zero** LiveKit WAN calls inside this PG transaction!).
     - While holding `lockUidList(tx, resultingSeatUids)`, query **both** persistent state **and** unresolved `all_active` parents:
       - `account_suspended`: check `users.suspended_at` / `suspended_until` **and** unresolved `account_suspended` parent (`403 ACCOUNT_SUSPENDED` / `409 REVOCATION_IN_PROGRESS`).
       - `session_revoked`: check current session `revoked_at` **and** unresolved `session_revoked` parent (`401 SESSION_REVOKED` / `409 REVOCATION_IN_PROGRESS`).
       - `voice_restricted`: check unresolved `voice_restricted` parent (`409 REVOCATION_IN_PROGRESS` while `expansion_complete = false`); once resolved/expanded, persistent `users.restricted_scope = 'voice'` (`restricted_until > now`) lets gameplay proceed and initializes newly created rooms with `voiceStatus = "revoked"`.
       - `player_blocked` (**Exact Pair-Containment Semantics**): `target_uids && $resultingSeatUids` is used **only** as an index-friendly GIN pre-filter. The final rejection predicate is **strict containment — `target_uids <@ $resultingSeatUids`** (plus persistent `txIsBlockedEitherWay` across every pair in `resultingSeatUids`) — rejecting shared admission **only** when **both** blocked UIDs would occupy the same resulting room (`404 ROOM_NOT_FOUND` on `joinRoom`; matchmaking skips/requeues unaffected opponent). A single member of a blocked pair **may** still create or join a room with an unrelated player (subject to all other restrictions).
     - Execute the authoritative Redis room/seat write (`allocateRoom` or new-seat `casSaveRoom`) **while still holding** the PG transaction and `lockUidList` locks, then commit PG.
     - **Two-Outcome Proof:**
       - **Admission wins first:** Redis room/seat write completes **before** the parent commits; the parent's subsequent full `SCAN` encounters the already-present room continuously throughout the scan.
       - **Parent wins first:** Admission acquires the lock after parent commit and observes **both** the committed parent (if still unresolved) **and** persistent domain state (`suspended_at`, `block_relationships`, `restricted_scope`, `session.revoked_at`) — even if the parent has **already transitioned to `completed`**!
  4. **Redis Failure & Transaction Abort Cleanup:** If the Redis write throws or times out while holding `lockUidList`, throw to abort/roll back the PG transaction and **release all advisory locks safely** (zero stale locks; no `setUserActiveRoom` pointer written). For ambiguous Redis timeouts, run best-effort compensating cleanup (delete allocated `room.code` or remove newly added seat). If Redis succeeded but PG commit subsequently crashed/dropped, best-effort compensating cleanup runs on caught errors; on hard process crash, the room already exists before the parent can acquire the lock and commit, so the subsequent `SCAN` still discovers it.
  5. **Defense-in-Depth Layers (NOT Primary Race Guarantee):** Keep an unresolved-parent **post-write re-check** (triggering `REVOKE_ROOM_VOICE_ONLY_LUA` if any unexpected mismatch appears) **and** all-seat fail-closed `mintVoiceToken` Phase B checks (Section 7C, verifying `actorUid` and every seated `peerUid`).

**Single Canonical Room/Duo Child Revocation Execution Order (Worker):**
1. **Epoch Bump (Idempotent):** For `duo`/`room`, execute `SET_MAX_LUA` (`MAX(current, target_epoch)`) in Redis (for `duo`, PG `duo_relationships.voice_epoch` was already incremented inside the child-creation tx; if Redis down → retry later, `mintVoiceToken` stays fail-closed).
2. **Drain Pre-Existing Reservations:** For `room`, read `dv:room:<code>`'s `voiceIssuanceReservations` (pruning expired entries); **if unexpired in-flight reservations exist, requeue with short backoff (up to `10s` reservation TTL)** so `revokeTokenTs` is never finalized while a pre-close signer is still mid-flight!
3. **Remove EVERY Affected Participant (`target_uids \ removed_uids`):** While `oldRoomName = dv-<type>-<ref>-e<old_epoch>` still exists, call `removeParticipant(oldRoomName, uid, { revokeTokenTs: freshUnixSec })`. On success OR expected not-found (`404` / `"participant does not exist"`), atomically append `uid` to `removed_uids` in PostgreSQL. On real errors (`5xx`, timeout, `401`, `InvalidArgument`), retry only missing UIDs — do **NOT** call `deleteRoom` early!
4. **Delete Old-Epoch Room:** Strictly **only when** `removed_uids` covers **all** `target_uids` **and** `currentActiveEpoch > old_epoch`, call `deleteRoom(oldRoomName)` (ignore expected `404`). Never touch `target_epoch` or any newer active room!
5. **Complete:** Mark `status = 'completed'`, `completed_at = now`, clear `lease_token`/`locked_until`, log `participant_removed` to `voice_audit_events`.

**Exhausted Failure Recovery & MFA Admin Replay:**
- After 10 failed attempts → `status = 'failed'`, emit critical alert **`voice_revocation_exhausted`** (plus `voice_remove_participant_failures` per API error), keep `mintVoiceToken` **fail-closed**.
- `POST /api/v1/admin/voice-revocations/:eventId/replay` (`Roles("admin") + mfaVerifiedAt`): **refuses `completed` (`409 INVALID_STATE_TRANSITION`)** so completed revocations can never affect newer active epochs; preserves immutable `old_epoch`, `target_epoch`, `target_uids`, and `removed_uids`; resets `status = 'pending'`, `attempts = 0`; logs `VOICE_REVOCATION_REPLAYED`.

### F. Signed Webhook & Client Disconnect Handling
- `POST /api/v1/voice/webhook`: verify LiveKit `Authorization` JWT (`WebhookReceiver`; `401` on invalid; exempt from `CsrfOriginGuard` strictly here). `participant_joined` validation is **reactive post-join cleanup** (not cryptographic revocation): re-check Redis epoch, membership, zero blocks, non-suspended, not `voice`-restricted, zero unresolved intents/outbox rows; on failure, call `removeParticipant(..., { revokeTokenTs })` then `deleteRoom()` if stale epoch, log `unauthorized_rejoin_blocked`, and alert.
- Client receiving `RoomEvent.Disconnected` or `voice:kicked` clears in-memory token, resets `useVoiceStore` to `idle` / `muted: true`, **never auto-reconnects** with the old token, and shows neutral feedback (*"Voice disconnected."*).

---

## 8. Database Integrity and Retention

- **All messaging & revocation FKs use `ON DELETE RESTRICT`** (`conversations.last_message_id` supersedes `ON DELETE SET NULL`; archival transactionally re-points `last_message_id` before deleting eligible messages).
- **Retention Summary:**
  - `messages`: **18 months PROVISIONAL** (legal/privacy review required; soft redaction preserves `seq`; account deletion anonymizes author without dropping peer thread).
  - `report_message_refs`: case closure + **1 year provisional** legal hold.
  - `voice_audit_events`: **1 year provisional** (metadata only, zero audio).
  - `voice_revocation_outbox`: `completed` `30d` — **completed child rows MUST NOT be pruned while their parent has `expansion_complete = false` OR `parent.status IN ('pending','processing','failed')` OR `parent.completed_at` is within `30d`** (always prune completed children before completed parents due to `parent_event_id ON DELETE RESTRICT`); `pending`/`processing`/`failed` **never** auto-pruned.
  - `duo_relationships.voice_epoch` (planned M13.1): permanent domain history — **never** affected by outbox retention pruning.
  - `message_delivery_outbox`: `delivered` `7d`; `processing` **never** pruned; `pending > 30d` → `RECIPIENT_LONG_OFFLINE_PULL_ONLY`; `failed` **never** auto-pruned.
- **No E2EE Disclosure:** `/privacy` must explicitly disclose TLS + encryption at rest with server-side moderation evidence snapshots (never claim E2EE).

---

## 9. Required Security and Integration Tests

*(ALL tests below are **PLANNED / NOT EXECUTED**. Do not report any unexecuted test as passed.)*

### Unit & Contract Tests (Node Test Runner — PR Gate)
1. **Minor Privacy & Two-Minor Consent:** `resolveEffectivePrivacy` clamps `findableByNickname = false` & `friendRequestPolicy = "no_one"` (`403 PRIVACY_POLICY_RESTRICTED`), defaults `readReceipts = false` & `showOnlineStatus = false`, zero `birthDate`/age/`isMinor` leaks; two-minor approved consent flow test.
2. **Pre-Emit Block Gate & Tombstone:** Two-barrier interleaving (Relay-first & Block-first), `conversation:removed`, late ACK `404`.
3. **Batch ACK & Outbox Integrity:** Strict Zod (`<= 50` seqs, dedupe); wrong-owner/cross-conv/missing seq → `404 NOT_FOUND` rollback; `SUPPRESSED_BY_BLOCK` → `404`; undelivered missing outbox → `500 INTERNAL_ERROR` + rollback + `message_outbox_integrity_violation`; pruned already-delivered harmless; contiguous cursor never skips gaps; replay refuses blocked rows.
4. **Exhaustive LiveKit `VideoGrant` Allowlist:** Decoded JWT verifies exact epoch `room`, all **9** required grants, all **9** explicit `false`/`[]` denials, `destinationRoom` omitted, zero unlisted privileged keys, and `ttl === 300s`.
5. **Revocation Ordering & Multi-Participant Retry:** Spy proves **epoch `MAX` → drain reservations → `removeParticipant` for ALL `target_uids` → `deleteRoom(oldRoom)`**; partial failure keeps participant #1 in `removed_uids`, retries only #2, then deletes `oldRoom`.
6. **Unicode Bounds:** 500 complex Bangla combining-mark conjuncts & emoji ZWJ sequences pass iff `<= 2,000` code points and `<= 8,000` UTF-8 bytes.

### Live PostgreSQL, Redis & Durable Voice Recovery Tests (Docker CI Gate)
1. **All-11-Op Concurrency & Signing Races:** `open` vs `block`, `send` vs `unfriend`, `acceptFriendRequest` post-commit resume, `markRead` vs `send`, `ack`, `ack_batch`, relay pre-emit, `mintVoiceToken` vs `endDuo`, `mintVoiceToken` vs `blockPlayer`, and `40P01`/`40001` retry.
2. **Phase A Reservation Guard & Room-Close Race Suite (ALL 7 Required):**
   - **Unauthorized user:** Non-seated `actorUid` rejected (`VOICE_FORBIDDEN`); `roomService.createRoom()` spy called `0` times.
   - **Stale epoch:** `expectedEpoch !== room.voiceEpoch` rejected (`VERSION_CONFLICT`) before `createRoom()`.
   - **Closed or revoked room:** `room.status === "closed"` or `room.voiceStatus === "revoked"` rejected before `createRoom()`.
   - **Reservation limit & expiry:** 8 live reservations → 9th rejected (`VOICE_RESERVATION_LIMIT` / `429`); after 1 expires (`expiresAtMs <= nowMs`), Lua prunes it and admits the next reservation.
   - **Close before reservation:** `RESERVE_VOICE_ISSUANCE_LUA` rejects; zero `createRoom()` / JWT signed.
   - **Close during signing:** `FINALIZE_VOICE_ISSUANCE_LUA` rejects; JWT discarded, no `token_issued` audit; worker drains reservation before `revokeTokenTs`.
   - **Close after final token commit:** Revocation intent captures `oldEpoch` & all `target_uids`, bumps epoch, executes `removeParticipant(..., { revokeTokenTs })`, then deletes `oldRoomName`.
3. **Intent Non-Expiry, Crash & `SCAN`-Only Recovery:** Commit close or voice-only intent → verify **`TTL dv:room:<code> === -1`** (does **not** expire even after advancing past `ROOM_TTL_SECONDS`) → simulate crash before PG upsert + failed `SADD` to `dv:voice:revoke_intents:pending` → verify `mintVoiceToken` stays fail-closed → run reconciler and assert **only `SCAN`** is invoked (**zero `KEYS` commands**) → verify PG `voice_revocation_outbox` upsert (preserving `parent_event_id`) → verify `CLEAR_REVOCATION_INTENT_LUA` removes intent and restores `TTL > 0` (`<= 7200`) **only after** PG commit (never clearing a newer `intentId`).
4. **Block During Active Game Room (Voice-Only):** Mid-match (`room.status === "playing"`) `blockPlayer` → verify `room.status` stays `"playing"` (game moves & timers continue), `voiceStatus === "revoked"`, `voiceEpoch` incremented, `voiceRevocationIntent` embedded (`TTL === -1`), both participants removed from old-epoch LiveKit room, `mintVoiceToken` rejects both, and normal TTL restored after PG commit leaving `voiceStatus === "revoked"`.
5. **`all_active` Parent→Child Fan-Out, Restart Idempotency & Unique Constraint:**
   - Trigger `account_suspended`, `voice_restricted`, and `session_revoked` with active Duo + 2 Redis game rooms → verify `expansion_complete = false` keeps `mintVoiceToken` fail-closed; `session_revoked` keeps `voiceStatus = "open"` while `account_suspended`/`voice_restricted` set `"revoked"`; parent stays incomplete while any child is unresolved and completes only when `expansion_complete = true` + all children `completed`.
   - **Crash mid-`SCAN` before PG child insert:** Restart worker from cursor `"0"` → existing embedded intent prevents epoch re-bump and commits exact original `(event_id, old_epoch, target_epoch)`.
   - **Crash after PG child commit and intent clearing:** Child #1 already committed and its Redis intent cleared while parent `expansion_complete = false` → restart worker from cursor `"0"` → lookup-before-mutate skips child #1 (zero epoch re-bump, zero second child row, original immutable fields preserved).
   - **Duplicate room discovery after child completed:** Earlier `room` child already `status = 'completed'` (and retained because parent expansion is incomplete) → re-scan skips it with zero epoch increment.
   - **Duplicate Duo discovery after Redis epoch advanced:** Duo child already committed and `dv:voice:epoch:duo:<duoId>` already bumped → re-scan skips Duo (zero second `duo_relationships.voice_epoch` increment, zero second child row).
   - **`player_blocked` with active Duo (parent-linked child):** Commit `blockPlayer` with an active Duo → verify **exactly one** `all_active` parent (`expansion_complete = false`) and **exactly one** linked Duo child (`parent_event_id = parent.id`, `room_type = 'duo'`, `room_ref = duo.id`, `expansion_complete = true`, `old_epoch`→`old_epoch + 1`) are created in the same tx → run parent fan-out worker and assert zero additional `duo_relationships.voice_epoch` increments and zero duplicate Duo rows → verify parent stays incomplete while that Duo child is `pending`/`processing`/`failed` and completes only after the Duo child (and any room children) reach `completed`.
   - **`UNIQUE(parent_event_id, room_type, room_ref)` enforcement:** Direct duplicate insert with same `(parent_event_id, room_type, room_ref)` fails with `23505`; multiple standalone rows with `parent_event_id IS NULL` for the same room/Duo remain allowed (`NULLS DISTINCT`).
   - **Room-membership admission serialization & `player_blocked` pair-containment suite:**
     - **Both blocked users in one room:** `createMatchedRoom(A, B)` and `joinRoom(B, roomWithA)` rejected (`target_uids <@ resultingSeatUids` / `txIsBlockedEitherWay`; `matchmaking` requeues unaffected opponents with original `enqueuedAtMs`).
     - **One blocked-pair member with unrelated user:** `createRoom(A)`, `createMatchedRoom(A, C)`, and `joinRoom(A, roomWithC)` **allowed** (overlap `&&` pre-filter does **not** falsely block unrelated pairs).
     - **Existing occupant + joining blocked-pair member:** `resultingSeatUids = [existingA, joiningB]` matches `[A, B]` exactly (`target_uids <@ resultingSeatUids`) and rejects `joinRoom` with `404 ROOM_NOT_FOUND` (and retries cleanly if a concurrent seat change adds an unlocked occupant).
     - **Admission-lock race — parent creation wins first:** Parent holds `lockUidList` and commits (`status` even allowed to reach `completed`!) before admission acquires lock → admission observes committed parent / persistent domain state (`suspended_at`, `block_relationships`, `restricted_scope`, `session.revoked_at`) and applies the event-specific policy (never escaping revocation).
     - **Admission-lock race — room admission wins first:** Admission holds `lockUidList` through Redis room/seat write → parent creation blocks until admission commits → parent's subsequent full `SCAN` discovers the already-stable room.
     - **Redis failure while admission holds advisory lock:** Inject Redis error/timeout during `allocateRoom`/`casSaveRoom` → PG transaction rolls back, `social:<uid>` lock releases immediately, no `setUserActiveRoom` dangling pointer remains, and compensating cleanup runs on ambiguous timeout.
     - **All-seat voice backstop:** Unrestricted peer's `mintVoiceToken` fails closed while the other seated user has an unresolved `all_active` parent.
6. **Durable Duo Epoch Recovery After Cold Start & Pruned Outbox:** Increment `duo_relationships.voice_epoch` to `5` across multiple revocations → verify Redis `dv:voice:epoch:duo:<duoId>` matches `5` → prune completed `voice_revocation_outbox` rows older than `30d` → wipe/flush Redis key → trigger `mintVoiceToken` / next revocation → assert Redis reconstructs `5` from PostgreSQL (never resets to `1`) and the next revocation advances monotonically to `6`.
7. **Conflicting Embedded Room Intents & Close-While-Pending:**
   - **Two conflicting intents targeting same room:** Embed `player_blocked` intent → attempt concurrent `account_suspended` `REVOKE_ROOM_VOICE_ONLY_LUA` → assert `intent_conflict`, zero overwrite, `voiceEpoch` unchanged, `account_suspended` parent stays `expansion_complete = false` / retryable → bridge & clear `player_blocked` by exact `intentId` (mismatched `intentId` no-ops!) → retry `account_suspended` and assert it now succeeds monotonically.
   - **Full room close while earlier intent unresolved:** Embed `player_blocked` intent → invoke `CAS_SAVE_ROOM_LUA` close → assert `room.status === "closed"`, `room.voiceStatus === "closed"`, existing `player_blocked` intent **preserved untouched** with `TTL === -1`, and `needsCloseRevocation === true` → run `CLEAR_REVOCATION_INTENT_LUA` for `player_blocked` → assert it atomically promotes the follow-up `room_closed` intent (still `TTL === -1`) rather than restoring TTL prematurely → bridge & clear `room_closed` and assert TTL finally restores.
8. **Failed Revocation Replay, Epoch Isolation & Outages:** Exhaust 10 attempts → `failed` + alert + `mintVoiceToken` fail-closed → MFA admin replay keeps fixed `target_epoch` → replaying `completed` returns `409` → deleting `e1` leaves active `e2` intact; Redis down keeps `pending` (`503`); LiveKit `5xx` retried; `last_message_id` delete → `P2003`; archival re-point succeeds; `pending > 30d` → `RECIPIENT_LONG_OFFLINE_PULL_ONLY`; Unicode SQL `CHECK`.

### Multi-Pod Socket.IO, LiveKit Cloud Staging & Browser E2E (Pre-GA Gate)
1. **Two-Pod Block/Emit Race:** Pod A relay vs. Pod B `blockPlayer`.
2. **LiveKit Cloud Revocation Suite (All 6):** Original removed token reconnect; refreshed token pre-revocation under explicit `revoke_token_ts`; retroactive & out-of-window (`>60s` `InvalidArgument`) `revoke_token_ts`; deleted old-epoch room; disabled Cloud *"Automatically create rooms on participant join"* (`lk project update --auto-create=false`); unauthorized join to newer epoch caught/evicted by webhook.
3. **Playwright E2E:** Zero `getUserMedia()` on mount, explicit opt-in consent, `conversation:resync` + `message:delivered_ack_batch`, `360px`–`1440px` Bangla/English rendering.

---

## 10. Milestone-by-Milestone Implementation Gates

| Milestone | Scope | Entry Gate | Mandatory Exit Gate |
| --- | --- | --- | --- |
| **Pre-M13 Gate** | Infra baseline | Current repo state | Run existing M11 & M12 Docker PG/Redis suites. |
| **M13.1** | Contracts (`PRIVACY_POLICY_RESTRICTED`, `REVOCATION_IN_PROGRESS`, `MessageDeliveredAckBatchSchema`), `ScopeRestrictionGuard`, minor-cap helper, Prisma migration (`duo_relationships.voice_epoch INT NOT NULL DEFAULT 1 CHECK (voice_epoch >= 1)`, `voice_revocation_outbox` incl. `parent_event_id`, `expansion_complete`, `UNIQUE(parent_event_id, room_type, room_ref)`) | **Explicit user approval** to start M13.1 | `prisma validate/generate`, `contracts:test`, minor privacy tests, PG migration + `last_message_id` `RESTRICT` + `UNIQUE(parent_event_id, room_type, room_ref)` + `duo_relationships.voice_epoch` check. |
| **M13.2** | Messaging REST, pair-locked helpers, batch ACK, report snapshots | M13.1 + two-minor friend-request decision | `messaging.security.spec.ts` + PG concurrency/integrity tests. |
| **M13.3** | Unified `MessageOutboxRelayService`, L1 pre-emit gate, `ACK_TIMEOUT_EXHAUSTED` + pull/admin replay, retention transitions | M13.2 | Two-barrier race, missing-outbox `500`, 12-attempt gap heal, 2-pod Redis Adapter, retention tests. |
| **M13.4** | Messaging frontend UI (mock-first → live), `conversation:removed` tombstone, batch ACK | M13.1 (live wiring needs M13.3) | Lint, typecheck, build, dedupe/tombstone tests, `360px`–`1440px` Bangla/English, mock mode intact. |
| **M13.5** | LiveKit Cloud backend (pinned `livekit-server-sdk` v2.x, 3-phase `mintVoiceToken` w/ 6-guard Phase A & all-seat Phase B, `lockUidList` admission serialization in M12 `createRoom`/`createMatchedRoom`/new-seat `joinRoom` + `joinQueue` requeue handling + exact `player_blocked` `<@` containment + defense-in-depth post-write re-check, non-expiring intent + `SCAN` bridge, conflict-serialized intents/`needsCloseRevocation`, voice-only block Lua, lookup-before-mutate `all_active` fan-out, `SET_MAX_LUA` Duo epoch sync, canonical `voice_revocation_outbox` worker, admin replay, webhook) | M13.1 + SDK install approval + Cloud project (`--auto-create=false`) | `.d.ts` + 19-field `VideoGrant` JWT test, `revokeTokenTs: bigint` pinned `.d.ts` check, all 7 Phase A/close/mint tests, `TTL = -1` + `SCAN`-only test, block-during-active-game test, `player_blocked` Duo child-parent linkage test, `all_active` restart/duplicate-room/duplicate-Duo/unique-constraint tests, all 7 admission-serialization/containment/Redis-failure tests, Duo cold-start post-prune test, conflicting intent & close-while-pending tests, multi-participant/replay/epoch tests, all 6 Cloud staging tests. |
| **M13.6** | LiveKit Voice frontend (`livekit-client` lazy-load, `VoiceProvider`, opt-in mic test) | M13.5 + SDK install approval | Zero `getUserMedia()` on load, `muted: true`, stale-token disconnect UX, mock mode intact, E2E. |
| **GA Gate** | Production launch | M13.1–M13.6 | Legal/privacy review (18m retention, 1y hold, non-E2EE/LiveKit `/privacy`); alerts live (`pg_deadlock_total`, `voice_revocation_exhausted`, `voice_remove_participant_failures`, `message_outbox_integrity_violation`); all PG/Redis/LiveKit/Playwright green. |

---

## 11. Superseded Existing M13 Documents Mapping

*(No existing files were edited; precedence overrides are recorded below.)*

| Existing Document & Section | Superseded Clause | Canonical Replacement |
| --- | --- | --- |
| `docs/m13-messaging-database-design.md` — 3A (`last_message_id`) | `ON DELETE SET NULL` | **Section 8:** Strictly `ON DELETE RESTRICT` + atomic archival re-point. |
| `docs/m13-messaging-database-design.md` — 3F (`pending` retention) | Implied `30d` deletion | **Section 6C:** Transition `pending > 30d` to `RECIPIENT_LONG_OFFLINE_PULL_ONLY`. |
| `docs/m13-messaging-database-design.md` — 3G (`Concurrency`) | High-level lock note | **Section 4:** Global L1 → L2 → L3 → L4 order across all 11 operations. |
| `docs/m13-messaging-socket-events.md` — 3 | Missing pre-emit gate & batch ACK | **Sections 5 & 6B:** L1-serialized emit gate, `conversation:removed`, atomic `message:delivered_ack_batch`. |
| `docs/m13-messaging-security-and-privacy.md` — 3B | Unclear minor caps, `readReceipts`, error code, minor deadlock | **Section 3:** Server caps, planned `403 PRIVACY_POLICY_RESTRICTED`, `readReceipts = false`, pending two-minor consent choice. |
| `docs/m13-livekit-voice-architecture.md` — 3C & 3D | Incomplete grants, outside-lock signing, missing `revokeTokenTs`, Redis bridge & multi-participant outbox | **Sections 4 & 7:** Full v2.x `VideoGrant` allowlist, 3-phase `mintVoiceToken`, single-key Redis reservation/intent bridge, canonical `voice_revocation_outbox`, **epoch → drain → remove-all → delete-old-epoch**, MFA replay. |
| `docs/m13-final-architecture-decisions.md` — 1 & 3 | Condensed baseline | **Sections 2–8:** Authoritative consolidated baseline. |
| `docs/m13-testing-and-threat-model.md` — 4 | Earlier test list | **Section 9:** Complete planned unit, PG, Redis, LiveKit Cloud & E2E matrix. |
| `docs/m13-implementation-roadmap.md` — 3 & 5 | Earlier sub-milestone plan | **Section 10:** Gates reconciled with consolidated specs. |

---

## 12. Final Architecture Readiness Verdict

| Category | Current Status |
| --- | --- |
| **Approved Architecture Decisions** | Consolidated single source of truth covering all 8 baseline decisions, all 6 risk closures, all 11 pair-locked operations, 1 canonical 3-phase `mintVoiceToken` (6-guard Phase A before `createRoom()`, all-seat Phase B checks), non-expiring embedded Redis intent + `SCAN`-only reconciler, conflict-serialized intents + `needsCloseRevocation` close preservation, voice-only block during active games, atomic `player_blocked` parent-linked Duo child, lookup-before-mutate `all_active` fan-out with `UNIQUE(parent_event_id, room_type, room_ref)`, **`lockUidList` (`social:<uid>`) admission serialization + exact `<@` pair containment** (`SCAN` is not a snapshot; post-write check is defense-in-depth only), durable `duo_relationships.voice_epoch` authority, 1 canonical `voice_revocation_outbox` schema, 1 LiveKit revocation ordering, and full v2.x `VideoGrant` allowlist. *(No distributed ACID or multi-key Redis rollback claimed.)* |
| **Planned Implementation Behavior** | `PRIVACY_POLICY_RESTRICTED`, `REVOCATION_IN_PROGRESS`, `MessageDeliveredAckBatchSchema`, `duo_relationships.voice_epoch`, `voice_revocation_outbox` (incl. `parent_event_id`, `expansion_complete`, `UNIQUE(parent_event_id, room_type, room_ref)`), `lockUidList` (`social:<uid>`) serialization across `createRoom`/`createMatchedRoom`/new-seat `joinRoom` + parent creation + `joinQueue` requeue handling + exact `player_blocked` `<@` containment + defense-in-depth post-write re-check, `RESERVE_VOICE_ISSUANCE_LUA`, `FINALIZE_VOICE_ISSUANCE_LUA`, `REVOKE_ROOM_VOICE_ONLY_LUA` (`intent_conflict`), `CLEAR_REVOCATION_INTENT_LUA` (`needsCloseRevocation` promotion), `SET_MAX_LUA`, `SCAN`-only reconciler, `all_active` fan-out worker, L1→L2→L3→L4 helpers, serialized pre-emit gate, outbox integrity guard, LiveKit Cloud `revokeTokenTs` + `--auto-create=false`, and signed webhook validation — **none coded yet**. |
| **Unverified Implementation Assumptions** | Exact pinned patch & full `VideoGrant` `.d.ts` of `livekit-server-sdk` v2.x; confirming upstream `RemoveParticipantOptions.revokeTokenTs: bigint` matches the exact pinned patch installed in M13.5; Cloud `--auto-create=false` behavior against stale tokens; `dv:room:<code>` byte headroom with embedded voice fields under `MAX_ROOM_RECORD_BYTES` (`65_536`). |
| **M13.1 Authorization** | **AWAITING EXPLICIT USER APPROVAL** (not started). |
| **Tests Not Yet Implemented or Executed** | **ALL** tests in Section 9 (plus unrun M11 & M12 Docker CI suites) are **PLANNED / NOT EXECUTED**. |
| **Pending Product / Dependency / Legal Decisions** | (1) Two-minor (`13–17`) friend-request consent model (Option A / B / C); (2) `livekit-server-sdk` v2.x & `livekit-client` install approval before M13.5/M13.6; (3) legal/privacy sign-off on provisional `18`-month message retention, `1`-year hold, and non-E2EE / LiveKit Cloud `/privacy` copy. |
| **Production Release Gates** | Pre-M13 M11/M12 CI green, M13.1–M13.6 complete, pinned SDK `.d.ts` audited, LiveKit Cloud `--auto-create=false` & all 6 revocation tests green in staging, alerts live (`pg_deadlock_total`, `pg_lock_timeout_total`, `voice_revocation_exhausted`, `voice_remove_participant_failures`, `message_outbox_integrity_violation`), and legal review signed off. |

---

**Stopped after consolidating `docs/m13-risk-closure-and-final-decisions.md`. No other files, source code, Prisma schema, migrations, or dependencies were modified. Waiting for explicit approval before starting M13.1.**
