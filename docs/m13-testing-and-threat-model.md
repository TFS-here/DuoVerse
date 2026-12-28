# Milestone 13 — Testing Strategy & Threat Model

**Status:** Architecture Planning — Finalized Decisions Applied (NO tests written yet)  
**Date:** 2026-12-27  
**Tooling:** Node test runner (`node --test`), real PostgreSQL 13+ / Redis CI integration tests, Playwright E2E (when installed in CI/staging).

---

## 1. Existing Implementation

- Unit/security tests exist for contracts (`contracts.test.ts`), engines (`@duoverse/game-engines`), API (`auth`, `social`, `realtime`, `health`, `config` — `28/28` local), and frontend (`35/35` local including `use-realtime-store.test.ts`).
- Docker CI integration test templates exist (`social.postgres.integration.spec.ts`, `realtime.infra.integration.spec.ts`).
- **Host caveat:** PostgreSQL, Redis, Docker, and Playwright are NOT installed on the current Windows machine — live infra & E2E tests must execute in Docker-enabled CI/staging before GA.

---

## 2. Missing Implementation

- No `messaging.security.spec.ts` or `voice.security.spec.ts`.
- No `messaging.postgres.integration.spec.ts` (concurrent send/block/unfriend/seq/outbox tests against live PostgreSQL).
- No LiveKit integration test or browser E2E test for explicit mic permission, mute/deafen, and reconnect.
- No frontend unit test for `useSendMessageMutation` optimistic dedupe or `VoiceProvider` state transitions.

---

## 3. Threat Model (STRIDE Summary)

| Threat | Category | Target | Mitigation | Verification |
| --- | --- | --- | --- | --- |
| Stranger sends cold DM or guesses `conversationId` | Spoofing / Info Disclosure | HTTP & WS messaging | Friends-only check + uniform `404 CONVERSATION_NOT_FOUND` | Unit + PG integration |
| Blocked player sends message concurrently with `POST /blocks` | Elevation / Bypass | `sendMessage` vs `blockPlayer` | Canonical `lockUidPair` inside both transactions + outbox suppression | Real PG concurrency test |
| Fake `senderUid` or `lease_token` injected in WS payload | Tampering / Spoofing | `message:send`, `message:delivered_ack` | `.strict()` Zod + server derives UID from `socket.data.uid` | Unit + WS contract test |
| Malicious message body containing XSS/bidi-override/control chars | Tampering | `MessageBodySchema` / React UI | NFKC + bidi/ctrl strip + React text escaping | Unit + E2E render test |
| Message flood / DoS / spam bot | DoS | HTTP & WS `message:send` | `5/3s` burst + `30/min` Redis limiter (fail closed `503`) + duplicate-body cap | Unit + Redis integration |
| Unauthorized LiveKit room join / unexpired removed token | Elevation / Info Disclosure | `POST /voice-token`, LiveKit Cloud, webhook | Server-only secret, ≤5m audio-only JWT, room-epoch rotation, signed `participant_joined` webhook re-validation + `removeParticipant()` | Unit + LiveKit staging rejoin test |
| Silent microphone capture without consent | Privacy Violation | Browser `VoiceProvider` / `AudioSettingsView` | Never auto-join, never call `getUserMedia()` on mount, start muted | Playwright E2E + code review |
| Message body leaked in server logs or notifications | Info Disclosure | `StructuredLoggerService` / `Notification` | Allowlisted log fields; generic notification subtitle | Unit assertion on log spy |
| Stale `message:delivered_ack` or out-of-order ACK | Tampering / Integrity | `MessageDeliveryOutbox` / `last_delivered_seq` | `delivery_attempt_id` + `lease_token` + contiguous prefix query over `messages.delivered_at` | Unit + PG out-of-order test |
| Moderator reads reported evidence without MFA or audit | Elevation / Repudiation | `report_message_refs` | `RolesGuard` + `mfaVerifiedAt` + immutable audit event | Unit + API integration |

---

## 4. Proposed Test Matrix

### Layer 1 — Fast Unit & Contract Tests (Run Locally & in Every PR)
**Contracts (`packages/contracts`):**
- `MessageBodySchema` NFKC/grapheme/code-point/UTF-8 byte boundaries (Decision 4):
  - Empty / whitespace-only rejected.
  - 500 complex **Bangla combining-mark conjuncts** (e.g., `ক্ষ`, `জ্ঞ`, vowel matras + hasanta) pass iff `<= 2,000` code points and `<= 8,000` UTF-8 bytes.
  - 500 **emoji ZWJ sequences** (e.g., family/profession sequences) pass iff `<= 2,000` code points and `<= 8,000` UTF-8 bytes; combining-mark-bomb payloads (≤500 graphemes but `> 2,000` code points or `> 8,000` bytes) are **rejected**!
  - 501 graphemes rejected; `kind` accepts `"text"` only in R1 (stickers rejected — Decision 1).
- `.strict()` rejection of `senderUid`, `seq`, `leaseToken`, `recipientUid`, `stickerId` on all M13 HTTP & WS schemas.
- `MessageDeliveryEnvelopeSchema` & `MessageAckSchema` UUID enforcement.

**Messaging Service & Repository Doubles (`apps/api/src/messaging/messaging.security.spec.ts`):**
- Unauthenticated access (`401`), unverified email (`403 EMAIL_UNVERIFIED`), suspended (`403 ACCOUNT_SUSPENDED`), chat-restricted (`403 CHAT_RESTRICTED`).
- Non-member conversation access returns identical `404 CONVERSATION_NOT_FOUND`.
- Unfriended existing thread is `readOnly: true` for both users; re-friending restores sending eligibility.
- Blocked player conversation hidden from **both** inboxes; direct read/send returns identical `404 CONVERSATION_NOT_FOUND` (no block direction disclosed); pending outbox rows suppressed on block.
- **Out-of-order ACK & contiguous `last_delivered_seq` test (Decision 3):** Deliver/ACK message `seq=3` while `seq=2` remains unacked → verify `msg[3].delivered_at` is set, `msg[2].delivered_at` is `null`, and `last_delivered_seq` stays **`1`** (NOT `3`!). Then ACK `seq=2` → `last_delivered_seq` advances to **`3`**. Also test interleaved self-sent messages and multi-device duplicate ACK (`already_delivered`).
- **Ages 13–17 privacy defaults test (Decision 7):** Register minor account (`age = 15`) → verify `UserPrivacySettings` initializes `findableByNickname = false`, `showOnlineStatus = false`, `friendRequestPolicy = "no_one"`, and `birthDate` never appears in any response DTO.
- Duplicate `idempotencyKey` with identical payload returns existing message (no new `seq`, no extra unread); mismatched payload returns `409 VERSION_CONFLICT`.
- Mutual `readReceipts` privacy rule (sender off, reader off, both on).
- Message notification respects `notifyMessages` + `muted_until` and excludes plaintext body.
- Burst + sustained rate-limit rejection (`429 RATE_LIMITED`).
- Client delivery ACK lifecycle: emit never marks delivered, lost ACK retries with new `delivery_attempt_id`, stale attempt rejected, wrong recipient rejected (`403`), duplicate/multi-device ACK harmless (`already_delivered`).
- Zero message bodies emitted to mocked `StructuredLoggerService`.

**Voice Service Doubles (`apps/api/src/voice/voice.security.spec.ts`):**
- Invalid/unauthenticated session (`401`), unverified (`403`), voice-restricted (`403 VOICE_RESTRICTED`), suspended (`403`).
- Non-member party token request rejected (`403 VOICE_FORBIDDEN`).
- Blocked participant in party rejects token issuance AND triggers `removeParticipant()`.
- Voice room over R1 limit (`> 2` participants for Duo or 2-player game room; standalone 4-player parties disabled — Decision 5) rejected (`409 PARTY_FULL`).
- Minted JWT claims decoded and verified: **`ttl <= 300s` (5 minutes)**, `canPublishSources: ["microphone"]`, `canPublishData: false`, `roomAdmin: false`, `room === dv-duo-<id>-e<epoch>` or `dv-room-<code>-e<epoch>`, `identity === actorUid`, no email/secret.
- **Unauthorized rejoin protection test (Decision 6):** Removed participant attempts rejoin using a still-unexpired (`<5m`) token → epoch mismatch prevents entering active `e+1` room AND signed `participant_joined` webhook on old epoch immediately triggers `removeParticipant()` + `unauthorized_rejoin_blocked` audit row in `voice_audit_events`.
- Leaving Duo / session revocation / suspension triggers `removeParticipant()` and epoch rotation.

**Frontend Unit Tests:**
- Message cache merge by `(convId, seq)` deduplicating out-of-order and retried `message:new` events.
- `useVoiceStore` deafen/undeafen restoring prior mic state and defaulting live join to `muted: true`.

### Layer 2 — Live Infrastructure Integration Tests (Docker CI / Staging)
**PostgreSQL (`messaging.postgres.integration.spec.ts`):**
- Concurrent `POST /conversations` by A→B and B→A resolves to exactly **one** `conversations` row.
- Concurrent `sendMessage` produces strictly contiguous unique `seq` values (`1..N`) and exact `unread_count`.
- Concurrent `sendMessage` vs. `blockPlayer` (under `lockUidPair`) never commits a post-block message or leaves an active undelivered outbox row.
- **Out-of-order ACK & contiguous cursor under PG:** Message 1, 2, 3 inserted; ACK 3 first, assert `last_delivered_seq = 0`, ACK 1 → `last_delivered_seq = 1`, ACK 2 → `last_delivered_seq = 3`.
- **PostgreSQL UTF-8 byte & code-point check constraint:** Direct SQL insert exceeding `char_length > 2000` or `octet_length > 8000` fails constraint cleanly.
- **Valid complex Bangla conjuncts & emoji ZWJ sequences** round-trip losslessly in PostgreSQL UTF-8.
- Keyset pagination across 100 messages (including identical `created_at` timestamps) yields zero duplicates and zero gaps.
- Duplicate `idempotencyKey` concurrent inserts hit unique constraint cleanly and return the single row.
- `message_delivery_outbox` `FOR UPDATE SKIP LOCKED`, `ON DELETE RESTRICT`, `lease_token` + `delivery_attempt_id` rotation, stale ACK rejection, and safe `pruneOutboxEvents()`.

**Redis & Multi-Instance Socket.IO:**
- Real Redis rate-limiter atomicity (`5/3s` + `30/min`) and fail-closed `503` when Redis unavailable.
- Two NestJS instances behind `@socket.io/redis-adapter`: sender on Pod A, recipient on Pod B, `message:new` delivered and `message:delivered_ack` on Pod B triggers `message:delivered` to Pod A!
- Forced disconnect via `CONTROL_DISCONNECT_CHANNEL` across pods.

- **LiveKit Cloud staging smoke:**
  - Expired JWT (`> 300s`) rejected by LiveKit Cloud.
  - Valid token joins epoched room; `removeParticipant()` disconnects live session immediately.
  - Unexpired removed token attempting rejoin is blocked by epoch rotation + `participant_joined` webhook auto-removal.
  - Forged webhook signature rejected (`401`).

### Layer 3 — Playwright Browser E2E Tests (CI / Staging)
- Two browser contexts (Alice & Bob, friends): send Bangla + English mixed message, confirm `Sent` → `Delivered` → `Read` transitions; toggle `readReceipts` off and confirm `Read` disappears.
- Simulated disconnect / offline Bob → Alice sends 5 messages → Bob reconnects → `conversation:resync` / outbox replay restores all 5 in exact order with accurate badge count.
- Explicit voice join: assert `navigator.mediaDevices.getUserMedia` spy call count is **0** on landing on `/home`, `/room/[code]`, `/friends/duo`, and `/messages`; only triggered after clicking Join/Unmute/Mic test (mock media stream flag in Chromium).
- Mobile (`360px`) & desktop (`1280px`/`1440px`) layout check (no overflow, keyboard-safe composer).

---

## 5. Dependencies

- Docker-enabled CI runner (PostgreSQL 13+, Redis 7+, LiveKit dev container or staging cloud project).
- Playwright (`@playwright/test` dev dependency when approved).

---

## 6. Acceptance Criteria

- [ ] Every threat in the STRIDE table maps to an explicit mitigation and test layer.
- [ ] Unit, PostgreSQL/Redis/multi-pod integration, and Playwright E2E coverage are cleanly separated.
- [ ] Concurrency assertions explicitly require live PostgreSQL/Redis execution before GA.
- [ ] Zero tests claim unexecuted live infrastructure passed.
