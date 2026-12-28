# Milestone 13 — Messaging Security, Privacy & Moderation Design

**Status:** Architecture Planning — Finalized Decisions Applied (NO security code modified)  
**Date:** 2026-12-27  
**Baseline:** M10 HttpOnly cookie auth + CSRF/Origin + Argon2id + M11 server-enforced privacy/blocking + `lockUidPair()` canonical locking.

---

## 1. Existing Implementation

- M10 enforces HttpOnly `dv_session` cookies, HMAC-bound `dv_csrf`, `ALLOWED_ORIGINS`, fail-closed `RedisRateLimiterService` (`503` on Redis outage), and `AccountStatusGuard` (suspension checks).
- M11 enforces bidirectional `isBlockedEitherWay`, generic `404 PLAYER_NOT_FOUND` (no block-direction leaks), `UserPrivacySettings` (`findableByNickname`, `friendRequestPolicy`, `showOnlineStatus`, `readReceipts`, `notifyMessages`, locked-ON moderation notices), and reporter-confidential `Report` records (`moderatorNote` / `assignedToUid` restricted).
- `User.birthDate` is stored server-side only (minimum age 13+ enforced at registration, never returned in DTOs).
- `User.restrictedScope`, `User.restrictedUntil`, `User.restrictionReason` columns already exist on `users`.

---

## 2. Missing Implementation

- No `ScopeRestrictionGuard("chat" | "voice")` reads `User.restrictedScope` / `restrictedUntil` yet.
- No server-side NFKC + bidi/control-char sanitizer shared by messaging endpoints.
- No spam/duplicate-content velocity limiter (beyond per-minute request count).
- No `report_message_refs` immutable snapshot linking reports to specific messages.
- No minor-safety policy differentiation or guardian/age-gated contact checks (if desired beyond 13+ friends-only policy).

---

## 3. Proposed Design

### A. Authorization & Contact Policy
| Rule | Enforcement Point | Behavior |
| --- | --- | --- |
| Who can initiate a conversation? | `POST /conversations` (under `lockUidPair`) | Verified, non-suspended, non-chat-restricted, **accepted friends or active Duo only**. Strangers cannot message or send "message requests". |
| Friend request privacy | M11 `POST /friend-requests` | `friendRequestPolicy = "no_one"` stops unwanted contact before a friendship can even form. |
| Blocking effect on new & existing threads (Decision 2) | `lockUidPair` inside `sendMessage`, `openConversation`, `getMessages`, `blockPlayer` | Conversation hidden from **both** participants' inboxes; direct read/send endpoints return identical `404 CONVERSATION_NOT_FOUND`; no block direction disclosed; history retained per policy; moderator/report evidence remains accessible only via authorized workflows; pending `message_delivery_outbox` rows suppressed transactionally. |
| Unfriending (Decision 2) | `DELETE /friends/:uid` | Both participants retain `readOnly: true` access to historical messages; neither can send; re-friending restores sending eligibility after server validation. |
| Notifications | `notifyMessages` + `muted_until` | Server checks **both** recipient `UserPrivacySettings.notifyMessages` and `conversation_participants.muted_until` before creating `Notification` (`type: "message"`). Deduplicated per conversation (`dedupeKey: "msg-unread:<convId>:<recipientUid>"` or updated timestamp) to prevent inbox flooding; **never places message body in `notifications.title/subtitle`** (uses `"New message from <nickname>"`). |
| Read receipts | `UserPrivacySettings.readReceipts` | **Mutual-privacy rule:** If **either** sender or reader disables `readReceipts`, `message:read_receipt` is suppressed and `peerLastReadSeq` is omitted (`undefined`). Disabling your own receipts also prevents seeing others' receipts (prevents asymmetric tracking). |
| Online presence | M12 `PresenceService` | Strictly checks accepted friend, not blocked, `showOnlineStatus === true`. |

### B. Age-Appropriate Privacy & Unwanted-Contact Safeguards (Decision 7)
- **Friends-only default (13+ baseline):** No public chat rooms, no stranger DMs, no cold-DM discovery, no unmoderated free-text game lobby chat (R1 games remain allowlisted preset phrases!).
- **Ages 13–17 stricter server-side defaults (Decision 7):** At registration/account initialization, when server UTC age computed from `User.birthDate` is `13–17`, explicitly create `UserPrivacySettings` with:
  - `findableByNickname = false`
  - `showOnlineStatus = false`
  - `friendRequestPolicy = "no_one"` *(most restrictive enum currently supported in `packages/contracts/src/settings/index.ts` and `prisma/schema.prisma`, which only define `"everyone" | "no_one"`; do NOT invent an unsupported enum. Adding a middle tier later would require a dedicated contract + Prisma enum migration.)*
  - No stranger messaging (already enforced globally) and no automatic voice joining / explicit consent before voice participation.
  - **Privacy invariant:** `birthDate` and derived age are **never** exposed in public DTOs or client responses.
  - **Schema impact note:** No new enum required. Application-level initialization overrides current SQL column defaults (`true` / `true` / `"everyone"`) for ages `13–17`; optional future column `age_tier_defaults_applied` can be added later if auditing default overrides becomes required.
- **No external link auto-unfurling or media embeds:** Links render as inert escaped text (no server-side autofetch).
- **No unverified accounts:** `EmailVerifiedGuard` blocks messaging until email ownership is verified.

### C. Abuse, Spam & Attack Mitigations
| Threat | Mitigation |
| --- | --- |
| **Spam / flooding** | Two-tier Redis rate limit (`5 / 3s` burst + `30 / min` sustained per user) + repeat-identical-body check (reject >3 identical hashes to same thread within 30s with `429`). |
| **Harassment** | One-click Report + optional `alsoBlock: true` (reuses M11 transactional block cleanup). Escalated `restrictedScope = "chat"` blocks sends immediately across HTTP & WS without full account ban. |
| **Impersonation** | `senderUid` always derived from server session; immutable `DV-XXXX-XXXX` UID shown on profile; preset nickname rules prevent deceptive control chars/bidi spoofing. |
| **Unauthorized conversation access / ID guessing** | UUIDv4 conversation IDs + strict participant check on every HTTP & WS call; uniform `404 CONVERSATION_NOT_FOUND` for missing/non-member/blocked IDs. |
| **Mass assignment** | `.strict()` Zod schemas on all requests & WS events. |
| **Replay attacks** | UUID `idempotencyKey` unique DB constraint + `delivery_attempt_id` fencing + HttpOnly CSRF-bound session cookies. |
| **XSS / Bidi / Homograph spoofing** | React auto-escaped plain text rendering (`dangerouslySetInnerHTML` forbidden); server strips `U+202A..U+202E`, `U+2066..U+2069`, null bytes, and normalizes NFKC. |
| **Log leakage** | Structured logger allowlists metadata (`conversationId`, `messageId`, `seq`, `kind`, `errorCode`, `requestId`). **Message bodies, session cookies, CSRF tokens, and `lease_token` are strictly forbidden in logs.** |

### D. Moderation Evidence Access
- Reported messages are copied into `report_message_refs.body_snapshot` strictly when the reporter is a verified participant of that conversation.
- Reporter never sees `moderatorNote`, `assignedToUid`, or sanctions against the reported user.
- Reported user never sees reporter identity, `report_id`, or `report_message_refs`.
- Moderators/admins access `report_message_refs` **only** with `RolesGuard("moderator", "admin") + mfaVerifiedAt` — every read emits an immutable audit event (`REPORT_MESSAGE_EVIDENCE_VIEWED`) recording staff UID, report ID, and UTC timestamp.

---

## 4. Security Considerations, Retention & Transparency (Decision 8)

- **NO end-to-end encryption (E2EE) in Release 1:** DuoVerse uses TLS in transit + encryption at rest (managed PostgreSQL disk encryption) so moderation can retain verifiable server-side evidence snapshots (`report_message_refs`) when abuse is reported. User-facing `/privacy` copy **must explicitly disclose this** and never claim E2EE.
- **18-month message retention is PROVISIONAL only:** Requires formal privacy/legal review before production policy approval. Account deletion (14-day window) anonymizes user identity without silently dropping peer history or active legal-hold report evidence (`report_message_refs`).
- Automated toxicity/CSAM ML classifiers are out of scope for R1; rely on friends-only gate + rate limits + fast user reporting + human moderation queue.

---

## 5. Dependencies

- New `ScopeRestrictionGuard("chat")` in `apps/api/src/auth/auth.guards.ts`.
- M11 `Report` + `SocialAuditEvent` + `BlockRelationship` + `UserPrivacySettings`.
- Admin moderation UI/API (future milestone) to consume `report_message_refs` safely.

---

## 6. Acceptance Criteria

- [ ] Strangers, unverified users, suspended users, chat-restricted users, and blocked pairs cannot send messages via HTTP or WS.
- [ ] `ScopeRestrictionGuard("chat")` enforces `restrictedScope` + UTC `restrictedUntil` server-side.
- [ ] Mutual `readReceipts` privacy rule is enforced server-side before returning DTOs or emitting WS events.
- [ ] Notifications never include plaintext message bodies.
- [ ] Zero message bodies, tokens, or secrets appear in server logs or client error messages.
- [ ] Ages 13–17 initialize with `findableByNickname = false`, `showOnlineStatus = false`, and `friendRequestPolicy = "no_one"` without exposing `birthDate`.
- [ ] Privacy disclosures explicitly state no E2EE and mark 18-month retention provisional pending legal review.
- [ ] Reporting a message snapshots evidence safely into moderator-only `report_message_refs` with audited staff access.
