# Milestone 13 — Implementation Roadmap & Sub-Milestone Plan

**Status:** Gate 0 Accepted with Documented Non-Blocking Test Gaps — **M13.1 Authorized Only** (M13.2, M13.3, M13.5, M13.6 NOT started)  
**Date:** 2026-12-28 *(Baseline commit `4cf8235ca2312c8bbb38212d1b7d69045e1f19ed`, CI run `52312305611`)*  
**Execution Principle:** Ship M13 incrementally in reviewable, testable sub-phases — messaging foundations first, real-time ACK delivery next, LiveKit voice separately — keeping mock mode working at every step.

---

## Gate 0 Status & Mandatory Closure Gates

- **Gate 0 Verdict:** **`GATE 0: ACCEPTED WITH DOCUMENTED NON-BLOCKING TEST GAPS`** (all 3 jobs passed in GitHub Actions run `52312305611` on `4cf8235ca2312c8bbb38212d1b7d69045e1f19ed`, including Docker production smoke test and 11/11 PostgreSQL 16 + Redis 7 integration tests).
- **Do NOT claim all F-04, F-06, F-08, and F-14 acceptance clauses are fully proven.** Preserved missing tests (see `docs/gate-0-remediation-report.md`):
  - **F-04:** End-to-end `RedisSessionRevocationPublisher` → Redis Pub/Sub `CONTROL_DISCONNECT_CHANNEL` → `RealtimeGateway.forceDisconnectUser()` idle socket disconnect test; multi-session DB revocation assertion after `logoutAll`; auth-DB-error assertion in `realtime.security.spec.ts` `ok 23`.
  - **F-06:** Actual Socket.IO connect-event-triggered delivery replay test; live PG 12-attempt `ACK_TIMEOUT_EXHAUSTED` exhaustion loop.
  - **F-08:** `main.ts` `bootstrap()` / `RedisIoAdapter.connectToRedis()` production failure test; `controlSub` disconnect (`setControlSubscribed(false)`) and reconnect/resubscription restoration test.
  - **F-14:** Live Redis 7 Lua `invalid_input` mapping test for `createRoomIfAbsent` & `casSaveRoom`; explicit no-retry call-count assertion (`calls === 1`) on retrying `RoomsService` callers.
- **Mandatory Closure Gates (Not Waived):**
  - **Before M13.3:** F-04 real Redis Pub/Sub disconnect integration test; F-06 actual Socket.IO reconnect-triggered delivery replay test; F-08 Redis control subscription disconnect & reconnect/resubscription test.
  - **Before relevant M12 room changes & M13.5:** F-14 real Redis 7 Lua `invalid_input`-to-TypeScript mapping test including no-retry behavior for retrying callers.

---

## 1. Existing Implementation (Ready to Build On)

- **M10 Auth:** `AuthGuard`, `CsrfOriginGuard`, `AccountStatusGuard`, `EmailVerifiedGuard`, `RolesGuard`, fail-closed Redis rate limiter, `User.restrictedScope` columns.
- **M11 Social:** `lockUidPair()`, `isBlockedEitherWay`, `areFriends`, `UserPrivacySettings`, `Report`, `Notification` (`NotificationKind.message`).
- **M12 Realtime:** `/realtime` namespace, `RealtimeGateway`, `RedisIoAdapter`, `PresenceService`, `OutboxRelayService` with `lease_token` + `delivery_attempt_id` + client ACK lifecycle, `useRealtimeSession`, `useRealtimeStore`.
- **Shared Contracts:** `@duoverse/contracts` messaging primitives (`MessageBodySchema`, `ConversationSummarySchema`, etc.).
- **Frontend Stubs:** `/messages` stub, `ROUTES.conversation(id)`, `ROUTES_WITHOUT_FRIENDS_PANEL`, `VoiceClientAdapter`, `useVoiceStore`, `AudioSettingsView` stubs, `AppShell`.

---

## 2. Missing Implementation (Organized by Sub-Phase)

See Section 3 below for the exact ordered build plan.

---

## 3. Proposed Phased Implementation Sequence

### Pre-M13 Release Gate (Recommended Before Live Traffic)
- Stand up Docker CI (PostgreSQL 15+ & Redis 7+) and execute existing **unrun** M11 & M12 integration suites:
  - `apps/api/test/social.postgres.integration.spec.ts`
  - `apps/api/test/realtime.infra.integration.spec.ts`
  - Apply M10–M12 Prisma migrations on clean test database.

### M13.1 — Contracts, Guards & Database Schema *(Blocks M13.2–M13.5)*
1. Extend `packages/contracts/src/messaging/index.ts` (text-only `kind: "text"`, Decision 4 grapheme/code-point/UTF-8 bounds), `realtime/index.ts`, `reports/index.ts` (and add `voice/index.ts` for Duo/room voice DTOs, max 2 participants).
2. Add `ScopeRestrictionGuard("chat" | "voice")` in `apps/api/src/auth/auth.guards.ts` and initialize stricter `UserPrivacySettings` defaults for ages `13–17` during registration (Decision 7 — no new enum needed).
3. Add Prisma models (`Conversation`, `ConversationParticipant`, `Message` [incl. `delivered_at`, `MessageKind { text }`, code-point & UTF-8 byte `CHECK`], `MessageDeliveryOutbox` [incl. `message_seq`], `ReportMessageRef`, `VoiceAuditEvent`) and migration.
4. Extract reusable outbox lease/ACK helper pattern from M12 so `MatchEndedOutbox` and `MessageDeliveryOutbox` share tested fencing conventions.
- **Exit gate:** `prisma validate/generate`, contract tests, guard unit tests.

### M13.2 — Messaging Backend REST Module (`apps/api/src/messaging/`) *(Depends on M13.1)*
1. `MessagingRepository` (`lockUidPair` + `conversations FOR UPDATE` + `seq` + `idempotencyKey` + `unread_count` + `message_delivery_outbox` + block cleanup hook!).
2. `MessagingService` (NFKC/bidi sanitizer, spam burst check, mutual `readReceipts` projection, `notifyMessages` + `muted_until` notifications without plaintext body).
3. `MessagingController` (`/api/v1/conversations/*`).
4. Extend `POST /api/v1/reports` with optional participant-verified `messageIds` → `report_message_refs`.
5. Add `messaging.security.spec.ts` + `messaging.postgres.integration.spec.ts`.
- **Exit gate:** Unit tests + PostgreSQL concurrency tests (if CI DB ready).

### M13.3 — Messaging Socket.IO & Reliable Delivery (`message:delivered_ack`) *(Depends on M13.2)*
1. Build `MessageOutboxRelayService` (reusing M12 `delivery_attempt_id` + `lease_token` pattern; `dispatchForRecipient` on reconnect).
2. Add `message:send`, `message:delivered_ack`, `message:read`, `conversation:resync` handlers in `RealtimeGateway`.
3. Update `blockPlayer` path in `SocialService` to suppress pending outbox rows immediately inside block cleanup transaction.
4. Multi-pod Redis Adapter + ACK/retry/reconnect tests.
- **Exit gate:** All M13 Socket.IO tests pass; zero `markOutboxDelivered()` on emit.

### M13.4 — Messaging Frontend UI (`src/features/messaging/`) *(Depends on M13.1; mocks allow parallel dev with M13.2/M13.3)*
1. Typed API client (`src/lib/api/messaging.ts`) + mock adapter preserving `NEXT_PUBLIC_API_MODE=mock`.
2. TanStack Query hooks (`useConversationsQuery`, `useMessagesInfiniteQuery`, `useUnreadMessagesQuery`, `useSendMessageMutation`) + ephemeral `useMessagingUiStore`.
3. Components (`MessagesShell`, `ConversationList`, `ConversationView`, `MessageBubble`, `MessageComposer`, `ReadReceiptIndicator`, `UnreadBadge`).
4. Replace `/messages` stub + create `/messages/[conversationId]/page.tsx`.
5. Wire Socket.IO listeners in `useRealtimeSession.ts` (`message:new` + ACK, `message:delivered`, `message:read_receipt`, `conversation:updated`, `conversation:resync`).
6. Wire "Message" buttons on `/friends`, `/friends/duo`, `/players/[uid]` and live `badges.chat` in `AppShell`.
7. Responsive browser checks at `360px`, `768px`, `1280px`, `1440px` + Bangla/English rendering + virtual-keyboard layout.
- **Exit gate:** Lint, typecheck, build, frontend tests, browser verification.

### M13.5 — LiveKit Voice Backend (`apps/api/src/voice/`) *(Depends on M13.1; independent of M13.2–M13.4)*
1. Install `livekit-server-sdk` (after approval).
2. Build authoritative Redis ephemeral voice session service (Duo pairs + eligible 2-player game rooms ONLY, `roomEpoch`, `maxParticipants = 2`, PostgreSQL `voice_audit_events` — Decision 5).
3. Implement `POST /api/v1/parties/:partyId/voice-token` (short-lived **5-minute / `300s`** audio-only JWT for LiveKit Cloud, rate-limited — Decision 6).
4. Implement `RoomServiceClient.removeParticipant()` + epoch rotation hooks on block, Duo end, suspend, voice restrict, logout/session revoke, and room leave.
5. Implement signed `POST /api/v1/voice/webhook` (`participant_joined` authorization re-check & unauthorized rejoin blocker).
6. Add `voice.security.spec.ts` (incl. unexpired removed-token rejoin test) + LiveKit Cloud staging integration test.
- **Exit gate:** JWT claims strictly verified; revocation paths tested.

### M13.6 — LiveKit Voice Frontend (`VoiceProvider`) *(Depends on M13.5)*
1. Install `livekit-client` (after approval).
2. Build lazy-loaded `src/lib/voice/livekit-adapter.ts` implementing `VoiceClientAdapter`.
3. Build `VoiceProvider` mounted in `AppShell`; gate `seedMockParty()` strictly to `isMockMode`.
4. Build `VoiceControls`, `VoiceParticipantPanel`, `VoiceConnectionStatus`; wire `M`/`D` shortcuts and explicit opt-in Join buttons in Duo / Waiting Room.
5. Upgrade `AudioSettingsView` live opt-in mic test (cleaning up tracks on stop/unmount).
6. Verify zero `getUserMedia()` calls on page load / route change.
- **Exit gate:** Full lint/typecheck/build + E2E mic-consent & reconnect verification.

### Dependency Graph
```text
Pre-M13 CI Gate (PG + Redis)
        │
     M13.1 (Contracts, Guards, Schema)
      ├──► M13.2 (Messaging REST) ──► M13.3 (Messaging Socket.IO + ACK) ──┐
      ├──► M13.4 (Messaging Frontend UI — mock-first, wires to M13.2/3) ◄─┘
      └──► M13.5 (LiveKit Voice Backend) ──► M13.6 (LiveKit Voice Frontend)
```

---

## 4. Security Considerations

- Never ship `M13.4` in live HTTP mode before `M13.2` + `M13.3` server authorization & block checks pass.
- Never ship `M13.6` before `M13.5` token authorization, audio-only grants, and `removeParticipant()` revocation hooks pass.
- Admin/moderation UI for reviewing `report_message_refs` belongs in the **Moderation/Admin milestone** (do not expose staff endpoints without RBAC + MFA + audit logs).

---

## 5. Remaining Dependencies & Pre-Implementation Approvals

1. Formal sign-off to begin **M13.1** (all 8 architecture decisions are now finalized in `docs/m13-final-architecture-decisions.md`).
2. Explicit dependency approval before **M13.5 / M13.6** to add `livekit-server-sdk` (`apps/api`) and `livekit-client` (root web app).
3. Privacy/legal review of provisional **18-month message retention**, legal-hold window, account-purge wording, and non-E2EE / LiveKit Cloud disclosures before production GA (Decision 8).
4. Access to Docker PostgreSQL/Redis (and a LiveKit Cloud test project) to execute real integration & E2E suites.

---

## 6. Acceptance Criteria

- [ ] Sub-phases are cleanly scoped, ordered, and independently verifiable.
- [ ] Zero M14 features (Coin economy, shop, wallet, inventory, Fruit Slicer ranked) leak into M13.
- [ ] Mock mode remains intact across every sub-phase.
- [ ] Clear gate prevents GA launch before live PostgreSQL, Redis, LiveKit, and Playwright suites pass.
