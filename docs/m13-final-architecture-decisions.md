# Milestone 13 — Final Architecture Decisions

**Status:** Finalized Architecture Baseline (Documentation Only — NO code, schema, migrations, or SDKs modified)  
**Date:** 2026-12-27  
**Applies to:** All 10 companion `docs/m13-*.md` specifications.

---

## 1. Final Resolved Decisions (Decisions 1–8)

| # | Area | Final Approved Decision |
| --- | --- | --- |
| **1** | **R1 Message Types** | **Text-only** (`kind: "text"`). Defer stickers, group messaging, attachments, images, voice notes, reactions, and message editing. Keep `MessageKind` enum and discriminated schemas extensible without implementing other kinds now. |
| **2** | **Block vs. Unfriend** | **Unfriend:** Both participants retain `readOnly: true` access to history; neither can send; re-friending restores send eligibility after server validation. **Block:** Hidden from **both** participants' inboxes; direct read/send endpoints return identical `404 CONVERSATION_NOT_FOUND`; zero block-direction disclosure; history retained per policy; moderator/report evidence accessible only through authorized workflows; pending `message_delivery_outbox` rows suppressed transactionally (`SUPPRESSED_BY_BLOCK`). |
| **3** | **Delivery Cursor Correctness** | `last_delivered_seq` represents **strictly the highest contiguous sequence** for which all preceding recipient-bound messages (`sender_uid <> recipient_uid`) have `messages.delivered_at IS NOT NULL`. On ACK for message `N`, mark its outbox row delivered, set `messages.delivered_at`, find `first_gap = MIN(seq)` where `delivered_at IS NULL`, and advance `last_delivered_seq` strictly below `first_gap`. Per-device ACK fulfills per-user delivery (subsequent device ACKs return harmless `already_delivered`). Out-of-order ACKs never falsely mark earlier unacked messages as delivered. |
| **4** | **Unicode & DB Bounds** | Enforce all three limits consistently across frontend composer, backend Zod + NFKC/bidi/control sanitizer, and PostgreSQL: **`1..500` grapheme clusters**, **`<= 2,000` Unicode code points** (`char_length(body) <= 2000`), and **`<= 8,000` UTF-8 bytes** (`octet_length(body) <= 8000`). Covered by complex Bangla combining-mark and emoji ZWJ tests. |
| **5** | **Voice Party Scope** | Release 1 voice supports **only** active **Duo pairs** (M11 `duo_active_slots`) and eligible **2-player game rooms** (M12 Redis `dv:room:<code>`). Max `2` participants. Standalone 4-player friend parties deferred. Ephemeral active voice session state lives in **Redis** (standalone/Sentinel); minimal security audit metadata persists in PostgreSQL (`voice_audit_events`) with zero voice audio stored. |
| **6** | **LiveKit Configuration** | **LiveKit Cloud** for R1, **5-minute (`300s`) JWT TTL**, audio-only microphone publishing (`canPublishSources: [MICROPHONE]`, `canPublishData: false`, `roomAdmin: false`), zero camera/screen-share grants, no automatic mic activation, explicit user join action (starts `muted: true`). Residual unexpired-token risk after `removeParticipant()` is mitigated via **room-epoch rotation (`e<epoch>`)** + **signed `participant_joined` webhook re-validation** + immediate `removeParticipant()`. |
| **7** | **Ages 13–17 Privacy Defaults** | At registration/initialization, when server UTC age from `User.birthDate` is `13–17`, explicitly create `UserPrivacySettings` with `findableByNickname = false`, `showOnlineStatus = false`, and `friendRequestPolicy = "no_one"` (most restrictive enum currently supported; no invented enum!). Global no-stranger messaging and explicit voice consent also apply. `birthDate` and derived age are never exposed in public DTOs. |
| **8** | **Retention & E2EE Disclosure** | **18-month message retention** is a **PROVISIONAL planning value only** (requires privacy/legal review before production). Account deletion (14-day window) preserves peer thread structure (`ON DELETE RESTRICT`); `report_message_refs` enforces legal holds overriding normal message pruning; moderator redaction preserves contiguous `seq`; outbox retention follows M12 (`delivered` `7d`, `pending` `30d`, `processing` never pruned, `failed` `90d` opt-in). **Explicitly NO end-to-end encryption (E2EE)** in R1 — `/privacy` must state TLS + encryption at rest with server-side moderation evidence capability. |

---

## 2. Remaining Open Questions (Non-Blocking for M13.1 Planning)

1. **Legal / privacy sign-off:** Final production approval of the provisional 18-month message retention window, 1-year post-case legal hold duration, and account-deletion redaction wording in `/privacy`.
2. **Optional future `FriendRequestPolicy` tier:** Currently only `"everyone" | "no_one"` exists in schema and contracts. Adding a middle tier (e.g., mutual-friends / Duo-friends) later requires an explicit Prisma + contract enum migration.
3. **Optional `age_tier_defaults_applied` audit flag:** Not required for R1 initialization, but useful later if product needs to distinguish default-restricted minor accounts from users who manually chose `"no_one"`.
4. **Dependency sign-off (before M13.5/M13.6):** Formal authorization to install `livekit-server-sdk` (`apps/api`) and `livekit-client` (root web app).
5. **Infrastructure readiness:** Provisioning Docker CI (PostgreSQL 15+ & Redis 7+) to execute existing unrun M11/M12 integration suites, plus a LiveKit Cloud staging project.

---

## 3. Database Impact (Planned — Not Yet Applied)

- `enum MessageKind { text }` (extensible later).
- `conversations`: `id`, `user_low_uid`, `user_high_uid`, `last_seq`, `last_message_id`, `last_message_at`, `UNIQUE(low, high)`, `CHECK(low < high)`.
- `conversation_participants`: `conversation_id`, `user_uid`, `last_delivered_seq` (contiguous prefix only), `last_delivered_at`, `last_read_seq`, `last_read_at`, `unread_count`, `muted_until`, `hidden_at`, `last_activity_at`.
- `messages`: `id`, `conversation_id`, `seq`, `sender_uid`, `kind`, `body VARCHAR(2000)`, `client_idempotency_key UUID`, `delivered_at TIMESTAMPTZ(3) NULL`, `created_at`, `redacted_at`, `redaction_reason`; `CHECK (char_length(body) >= 1 AND char_length(body) <= 2000 AND octet_length(body) <= 8000)`; partial index `(conversation_id, sender_uid, seq) WHERE delivered_at IS NULL`.
- `message_delivery_outbox`: M12 schema + `conversation_id`, `message_id`, `message_seq`, `lease_token UUID`, `delivery_attempt_id UUID`, `ON DELETE RESTRICT`.
- `report_message_refs`: immutable moderator-only `body_snapshot` (`ON DELETE RESTRICT`).
- `voice_audit_events`: `id`, `actor_uid`, `room_type` (`duo` | `room`), `room_ref`, `room_epoch`, `event_type`, `request_id`, `created_at` (zero audio content).
- `user_privacy_settings`: **zero enum changes**; application-level row creation overrides SQL column defaults (`false` / `false` / `"no_one"`) for ages `13–17`.

---

## 4. API & Socket.IO Contract Impact

- **Messaging REST (`/api/v1/conversations*`):** `SendMessageRequestSchema` restricts `kind: z.enum(["text"])` and enforces grapheme + code-point + UTF-8 byte caps. `ConversationDetailSchema` distinguishes per-message `deliveryStatus` from contiguous `peerLastDeliveredSeq`.
- **Blocking & Unfriending:** Unfriend returns `readOnly: true` for both parties; block hides thread from both inboxes and returns uniform `404 CONVERSATION_NOT_FOUND`.
- **Socket.IO (`/realtime`):** `message:send` accepts `kind: "text"` only; `message:delivered` includes `{ conversationId, messageId, messageSeq, recipientUid, lastDeliveredSeq, deliveredAtIso }` so clients never confuse an out-of-order ACK with contiguous advancement; zero client-driven `conv:*` room joins.
- **Voice REST (`/api/v1/parties/:partyId/voice-token` & `/api/v1/voice/webhook`):** Scoped strictly to Duo + 2-player game rooms (`maxParticipants: 2`), `300s` JWT TTL, audio-only grants, signed webhook authorization re-check.

---

## 5. Security Impact

- Combining-mark / ZWJ DoS bombs prevented consistently across client, Zod, and PostgreSQL (`<= 2,000` code points, `<= 8,000` UTF-8 bytes).
- Block vs. send races serialized under canonical `lockUidPair()` with immediate transactional outbox suppression.
- Unexpired removed LiveKit token risk explicitly documented and contained via epoch rotation + signed `participant_joined` webhook auto-removal + audit event.
- Minor accounts (`13–17`) receive strictest currently supported defaults without exposing `birthDate`.
- Honest non-E2EE disclosure prevents misleading privacy promises.

---

## 6. Implementation Dependencies

- **M13.1** (contracts, `ScopeRestrictionGuard`, Prisma migration, minor-default initialization) unlocks:
  - **M13.2** (Messaging REST) → **M13.3** (Messaging Socket.IO + ACK + block suppression)
  - **M13.4** (Messaging Frontend UI — mock-first, wires to M13.2/M13.3)
  - **M13.5** (LiveKit Cloud Voice Backend + `livekit-server-sdk`) → **M13.6** (Voice Frontend + lazy `livekit-client`)
- **Pre-GA Release Gate:** Execute M11, M12, and M13 PostgreSQL/Redis/Socket.IO integration tests + LiveKit Cloud staging smoke + Playwright E2E in Docker-enabled CI.

---

## 7. Revised Acceptance Criteria (M13 Baseline)

- [ ] All 10 `docs/m13-*.md` files agree strictly on Decisions 1–8 with zero internal contradictions.
- [ ] Text-only R1 scope, dual unfriend/block semantics, contiguous `last_delivered_seq`, Unicode/byte bounds, Duo+room voice scope, LiveKit Cloud 5m TTL + epoch/webhook rejoin protection, ages 13–17 defaults (without invented enums), and provisional 18-month retention / non-E2EE disclosure are reflected uniformly.
- [ ] Zero application source files, Prisma schema, migrations, or dependencies were modified during architecture planning.

---

**Stopped after finalizing M13 architecture decisions. Awaiting explicit approval before starting M13.1 implementation.**
