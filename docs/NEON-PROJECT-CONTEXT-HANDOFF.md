# DuoVerse — Complete Project Context & Architecture Handoff (for Gemini Neon)

**Prepared:** 2026-12-27 *(Status updated 2026-12-28 after Gate 0 remote CI run `52312305611`)*  
**Repository Root:** `D:\new web experiment\DuoVerse`  
**Authoritative M13 Specification:** `docs/m13-risk-closure-and-final-decisions.md` (438 lines, 80,260 bytes)  
**Document Purpose:** Primary, self-contained, evidence-based onboarding brief for an independent Principal Software Architect (Gemini Neon Web) with **zero** prior conversation history.  
**Audit Mode:** Original body produced as a read-only inspection on 2026-12-27; Gate 0 status addendum below added on 2026-12-28.

---

## Gate 0 Status Addendum (2026-12-28)

- **Gate 0 Verdict:** **`GATE 0: ACCEPTED WITH DOCUMENTED NON-BLOCKING TEST GAPS`**
- **Verified Baseline Commit:** `4cf8235ca2312c8bbb38212d1b7d69045e1f19ed` (`4cf8235`, branch `main` on private repo `https://github.com/TFS-here/DuoVerse`)
- **CI Run:** `52312305611` — all 3 jobs passed (`quality-and-build`, `integration-tests` 11/11 PG 16 + Redis 7, `docker-api-smoke` with `/api/v1/health` + `/api/v1/health/ready` all 4 checks `ok: true`).
- **Remediated in Gate 0:** `F-01`, `F-03`, `F-04`, `F-06`, `F-08`, `F-11`, `F-14`, `F-17` (details in `docs/gate-0-remediation-report.md`).
- **M13 Authorization:** **M13.1 ONLY authorized** (M13.2, M13.3, M13.5, and M13.6 remain NOT STARTED).
- **Important:** Do **NOT** claim all F-04, F-06, F-08, and F-14 acceptance clauses are fully proven. Documented missing tests:
  - **F-04:** End-to-end `RedisSessionRevocationPublisher` → Redis Pub/Sub `CONTROL_DISCONNECT_CHANNEL` → `RealtimeGateway.forceDisconnectUser()` idle socket disconnect test; multi-session DB revocation assertion after `logoutAll`; auth-DB-error assertion in `realtime.security.spec.ts` `ok 23`.
  - **F-06:** Actual Socket.IO connect-event-triggered delivery replay test; live PostgreSQL 12-attempt `ACK_TIMEOUT_EXHAUSTED` exhaustion loop.
  - **F-08:** `main.ts` `bootstrap()` / `RedisIoAdapter.connectToRedis()` production failure test against unreachable Redis; `controlSub` disconnect (`setControlSubscribed(false)`) and reconnect/resubscription test.
  - **F-14:** Live Redis 7 Lua test verifying invalid input returns and maps to `{ status: "invalid_input" }` in both `createRoomIfAbsent` and `casSaveRoom`; explicit no-retry call-count assertion (`calls === 1`) on retrying `RoomsService` callers.
- **Mandatory Closure Gates (Not Waived):**
  - Before **M13.3**: F-04 real Redis Pub/Sub disconnect integration test; F-06 actual Socket.IO reconnect-triggered delivery replay test; F-08 Redis control subscription disconnect/reconnect/resubscription test.
  - Before **relevant M12 room changes & M13.5**: F-14 real Redis 7 Lua `invalid_input`-to-TypeScript mapping test including no-retry behavior for retrying callers.
- *(Note: Mentions of "zero commits", "no `.github/` CI", "missing `packages/game-engines` in Dockerfile", and "unrun M11/M12 suites" in the preserved 2026-12-27 audit body below reflect the pre-Gate-0 snapshot.)*

---

## Evidence Reliability Legend

Every significant claim in this document carries one of five explicit reliability labels:

| Label | Meaning |
| --- | --- |
| **`SOURCE VERIFIED`** | Directly confirmed in current repository source code, schema, migration SQL, manifest, or directory listing during this audit. |
| **`TEST VERIFIED`** | Reported as executed and passing in an existing project verification report (note: test runner was **not** re-executed during this read-only handoff task). |
| **`DOCUMENTED DESIGN`** | Recorded in approved project documentation / reference specs, not necessarily implemented yet. |
| **`PLANNED`** | Scheduled for a future milestone (not present in current source code or schema). |
| **`UNKNOWN`** | Cannot be confirmed from the repository alone (for example, missing Git commits or unrun live infrastructure). |

---

## 1. Executive Project Overview

- **What DuoVerse Is (`DOCUMENTED DESIGN` / `SOURCE VERIFIED`):** DuoVerse is a dark-themed, social two-player gaming web platform designed for friends and pairs ("Duos") to hang out, play quick browser-based multiplayer games together, communicate via friends-only 1:1 chat and voice, track daily quests and friend leaderboards, and manage safety/privacy controls.
- **Monorepo State (`SOURCE VERIFIED`):** A `pnpm@12.23.0` workspace containing:
  - Root Next.js `16.5.3` App Router frontend (`src/`, 192 files; 39 compiled routes per existing reports).
  - Shared Zod v4 contracts package (`packages/contracts/`, `@duoverse/contracts`, 20 files).
  - Shared pure TypeScript game engines (`packages/game-engines/`, `@duoverse/game-engines`, 11 files).
  - NestJS `11.1+` backend API + Socket.IO server + Prisma `6.19+` (`apps/api/`, `@duoverse/api`, 57 `src/` files, 2 `test/` files, 8 files in `prisma/migrations/`).
  - 55 documentation files under `docs/` (including 2 original reference files under `docs/reference/`).
- **Current Milestone Position (`SOURCE VERIFIED`):**
  - **M0–M6:** Frontend UI, design system, auth/profile/social/game/settings flows implemented in mock mode (`NEXT_PUBLIC_API_MODE=mock`).
  - **M7–M8:** Architecture audits, backend readiness checklist, and shared API/Socket.IO contracts (`@duoverse/contracts`).
  - **M9:** pnpm monorepo, NestJS skeleton, Docker Compose, env validation, Helmet, CORS, health probes.
  - **M10:** Authentication & account security backend (Argon2id, HttpOnly sessions, HMAC session-bound CSRF, RBAC + MFA gate, fail-closed Redis Lua rate limiter).
  - **M11:** Social backend (Friends, Duo exclusivity + 24h UTC cooldown, blocking, privacy settings, confidential reports, notifications, canonical `lockUidPair()` advisory locks).
  - **M12:** Server-authoritative game engine backend (shared `@duoverse/game-engines`, Redis single-key `dv:room:<code>` JSON + Lua CAS, distributed timers + reconciler, matchmaking, presence, durable `match_ended_outbox` with `lease_token`, `delivery_attempt_id`, and client `match:ended_ack`).
  - **M13 (Messaging & LiveKit Voice):** **Architecture planning and risk closure ONLY (`SOURCE VERIFIED`).** Zero M13 messaging backend tables, LiveKit SDK packages, or live chat/voice implementations exist in the repository today. **M13.1 is awaiting explicit user approval.**
- **Critical Environmental Reality (`SOURCE VERIFIED` / `DOCUMENTED DESIGN`):**
  - **Git history has zero commits** (`git log` reports `fatal: your current branch 'main' does not have any commits yet`); every file in the working tree is untracked.
  - **No `README.md` and no `.github/` CI workflows** exist in the repository.
  - **No local Docker, PostgreSQL (`5432`), Redis (`6379`), or Playwright** were available in the build environment per M10–M12 reports, so **zero live PostgreSQL/Redis/Playwright integration tests have been executed**. Only unit/in-memory security specs and TypeScript/ESLint/Next.js/NestJS builds have documented passing runs.

---

## 2. Product Requirements and Features (Implemented vs. Planned)

| Product Area | Requirement Summary | Actual Implementation Status | Evidence |
| --- | --- | --- | --- |
| **1. Core Product & Vision** | Private-feeling social hangout for pairs and friends playing quick 2-player games with Bangla + English Unicode support. | Frontend shell + dark design system + mock data complete; backend M10–M12 coded (untested on live DB/Redis). | `SOURCE VERIFIED`: `src/styles/tokens.css`, `src/app/`, `apps/api/src/` |
| **2. Target Users & Use Cases** | Players aged **13+** (minimum UTC age enforced server-side) playing casual 2P matches (`tic-tac-toe`, `four-in-a-row`, `memory-match`), chatting with friends, joining Duo/game voice. | Registration UTC 13+ check coded (`isEligibleAgeUtc`); Bangla + English font fallback (`Noto Sans Bengali`) wired. | `SOURCE VERIFIED`: `apps/api/src/auth/crypto.util.ts:118`, `src/styles/tokens.css:54-56` |
| **3. Identity: UID & Nickname** | Immutable public Player UID (`DV-XXXX-XXXX`, omitting `0, O, 1, I`) + mutable Unicode/Bangla nickname (`bio`, `coverId`, `avatarJson`). | UID regex/generator implemented; nickname onboarding UI exists (mock-backed); backend `OnboardingCompleteGuard` exists in `auth.guards.ts` (deferred for full onboarding routes). | `SOURCE VERIFIED`: `packages/contracts/src/common/index.ts:12-17`, `crypto.util.ts:106-114`, `src/features/onboarding/` |
| **4. Friendship & Duo Models** | Friends and Duo partner are **strictly separate**. At most **1 active Duo per player**, mutual consent, 24h UTC cooldown after ending Duo, canonical ordered pairs (`user_low_uid < user_high_uid`). | Implemented in Prisma (`Friendship`, `FriendRequest`, `DuoRelationship`, `DuoActiveSlot` PK on `user_uid`, `DuoRequest`, `DuoCooldown`), M11 REST API, and M4/M6 frontend mock UI. Live PG tests unrun. | `SOURCE VERIFIED`: `apps/api/prisma/schema.prisma:208-296`, `apps/api/src/social/` |
| **5. Messaging (1:1 Chat)** | Release 1: **text-only** (`kind: "text"`), friends-only, `1..500` graphemes / `<= 2,000` code points / `<= 8,000` UTF-8 bytes, contiguous `last_delivered_seq`, read receipts, unfriend = read-only, block = hidden + `404` both sides. | **PLANNED (not implemented).** `/messages` renders an `M8` placeholder `StatusView`; `/messages/[conversationId]` route does not exist yet. Basic Zod stubs exist in `packages/contracts/src/messaging/index.ts` (still missing `kind`, code-point/UTF-8 checks, batch ACK). Zero messaging Prisma models or NestJS module. | `SOURCE VERIFIED`: `src/app/(app)/messages/page.tsx`, `packages/contracts/src/messaging/index.ts`, `docs/release-1-route-matrix.md` |
| **6. Voice Communication** | Release 1: **LiveKit Cloud** audio-only (`maxParticipants: 2`) for active **Duo pairs** and eligible **2-player game rooms** only. `300s` initial JWT TTL, explicit join (`muted: true`), no standalone 4P parties, no raw WebRTC mesh. | **PLANNED (not implemented).** Only `VoiceClientAdapter` mock stub (`src/lib/voice/client.ts`), `useVoiceStore`, and `AudioSettingsView` UI stub (no `getUserMedia`). Neither `livekit-server-sdk` nor `livekit-client` is installed in `package.json`. | `SOURCE VERIFIED`: `src/lib/voice/client.ts`, `package.json`, `apps/api/package.json` |
| **7. Multiplayer Games** | Release 1: 3 playable 2P games (`tic-tac-toe`, `four-in-a-row`, `memory-match`) + `fruit-slicer` catalog entry marked `coming_soon`. Preset room phrases (`good_luck`, `nice_move`, `good_game`, `one_more`, `give_me_a_second`). | Pure canonical engines shared in `@duoverse/game-engines`; M12 server-authoritative `RoomsService`, `MatchEngineService`, `MatchmakingService`, `RealtimeGateway`, and `useRealtimeSession` implemented (live Redis/PG untested). Frontend Play/Lobby/FocusLayout work in mock mode. | `SOURCE VERIFIED`: `packages/game-engines/src/`, `src/games/registry.ts`, `apps/api/src/realtime/` |
| **8. Coins, Cosmetics, Quests & Progression** | **Release 1:** XP (`level × 100` per level), Match History, 3 Daily Quests (UTC midnight reset: `play_matches`, `win_match`, `play_with_friend`), Friends Leaderboard. **Release 1.1+ (`[later]`):** Coins, Wallet, Ledger, Shop, Inventory, Cosmetics. | XP/level (`applyXpGain`), `PlayerGameStats`, `DailyQuestProgress`, `GET /quests`, `GET /rankings`, `GET /me/match-history` implemented in M12 backend + M5 mock UI. **Zero** Coin/Wallet/Shop/Inventory tables, routes, or code exist anywhere. | `SOURCE VERIFIED`: `packages/game-engines/src/progression.ts`, `apps/api/src/games/`, `apps/api/prisma/schema.prisma:1-3` |
| **9. Admin, Moderation, Blocking & Reporting** | Bidirectional blocking (`404` non-enumerating), confidential reports (moderator fields isolated), appeals, admin dashboard, immutable audit log, RBAC + mandatory MFA. | Blocking (`BlockRelationship`), reporting (`Report` with isolated `moderatorNote`/`assignedToUid`), `RolesGuard` (`admin`/`moderator` require `mfaVerifiedAt`) implemented in backend. `/admin` is a **stub page**; `/admin/*` subroutes, MFA enrollment/verify endpoints, and moderation UI are **PLANNED**. | `SOURCE VERIFIED`: `apps/api/src/auth/auth.guards.ts:207-243`, `src/app/(admin)/admin/page.tsx`, `docs/release-1-route-matrix.md` |
| **10. Privacy & Age-Related Rules** | Minimum age `13+` (UTC); `birthDate` never exposed publicly. Ages `13–17` get conservative defaults (`findableByNickname=false`, `friendRequestPolicy="no_one"`, `showOnlineStatus=false`, `readReceipts=false`), server-capped discovery/requests (`403 PRIVACY_POLICY_RESTRICTED`, **planned**). No E2EE in R1 (must disclose in `/privacy`). | UTC `13+` registration gate and non-exposure of `birthDate` implemented in M10. `UserPrivacySettings` table implemented in M11 with **permissive SQL defaults (`true` / `"everyone"`)**. Minor-specific default initialization, `resolveEffectivePrivacy()` caps, and `PRIVACY_POLICY_RESTRICTED` are **PLANNED for M13.1/M13.2**. Legal pages (`/terms`, `/privacy`, `/guidelines`) contain placeholder text. | `SOURCE VERIFIED`: `apps/api/prisma/schema.prisma:308-323`, `packages/contracts/src/common/index.ts`, `docs/m13-risk-closure-and-final-decisions.md` |

---

## 3. Development History (M0–M13)

> **Historical Uncertainty Notice (`UNKNOWN`):** Because `git log` contains **zero commits** (`main` has no commits yet), chronological milestone history below is reconstructed strictly from existing milestone markdown reports under `docs/`, file comments, migration timestamps (`20261226*`–`20261227*`), and actual code on disk. Independent commit-level diffs cannot be inspected.

| Milestone | Original Objective | Main Implemented / Delivered Artifacts | Key Architecture Decisions | Primary Paths | Tests Existing vs. Documented Executed | Limitations / Incomplete Work |
| --- | --- | --- | --- | --- | --- | --- |
| **M0–M1** | Audit references, scaffold Next.js + design tokens + Home Dashboard shell | Copied `DuoVerse UI UX specification.docx` & `DuoVerse Home dashboard.html` to `docs/reference/`; Tailwind v4 tokens (`tokens.css`), `AppShell`, `DesktopRail`, `TopBar`, `FriendsPanel`, `MobileTabBar`, `ActivityBar`, Home Dashboard UI, mock stores | `pnpm`, `level × 100 XP`, UTC daily reset, Bangla fallback font (`Noto Sans Bengali`), audio controls as UI stubs, mock mode default | `docs/reference/`, `src/styles/tokens.css`, `src/components/layouts/`, `src/features/home/`, `src/lib/utils/progression.ts` | Root `pnpm test` (`34/34` documented in M10–M11 reports, `35/35` after M12 store test) — **`TEST VERIFIED`** via reports | Mock-only data; `AppShell` seeds mock returning party whenever `previewMode !== "new"` (must gate to `isMockMode` in M13.6) |
| **M2** | Public landing, auth UI, onboarding, profile & avatar editor | `/`, `/login`, `/register`, `/forgot-password`, `/reset-password/[token]`, `/verify-email`, `/verify-email/[token]`, `/welcome/nickname`, `/me`, `/me/avatar`, placeholder legal pages | Separate mock adapters (`src/mocks/api/`), client Zod schemas (`src/schemas/`), SVG placeholder avatar editor | `src/app/(public)/`, `src/app/(onboarding)/`, `src/features/auth/`, `src/features/onboarding/`, `src/features/profile/` | Browser mock verification noted in M10 report (`360px`–`1440px`) — **`DOCUMENTED DESIGN`** (screenshots exist outside repo in assistant artifact dir, not in repo) | `/welcome/avatar`, `/welcome/friends`, `/join/[code]` routes missing; real API wiring partial |
| **M3** | Play Library, Game Details, Waiting Room, `FocusLayout`, Tic Tac Toe | `GAME_REGISTRY`, `/play`, `/play/[gameId]`, `/room/[code]`, `FocusLayout`, pure Tic Tac Toe engine + tests | Isolated static Game Registry (no dynamic code loading); pure engine separated from React | `src/games/registry.ts`, `src/games/tic-tac-toe/`, `src/features/play/`, `src/features/room/` | `tic-tac-toe/engine.test.ts` + `@duoverse/game-engines` tests (`20/20` in M12 report) — **`TEST VERIFIED`** via reports | Local/mock multiplayer simulation in UI unless `NEXT_PUBLIC_API_MODE=http` |
| **M4** | Friends, Requests, Find Players, relationship-aware profiles, Invites, Block, Notifications | `/friends`, `/friends/requests`, `/friends/find`, `/players/[uid]`, `/notifications`, `relationship.ts` state machine + tests | Friend & Partner/Duo kept separate; TopBar bell & `/notifications` unified via `useSocialStore` | `src/features/social/`, `src/stores/use-social-store.ts` | `src/features/social/relationship.test.ts` (included in `pnpm test`) — **`TEST VERIFIED`** via reports | Mock UI only in default mode |
| **M5** | Four in a Row, Memory Match, Daily Quests, Ranks | Pure engines + boards for both games, `/quests`, `/ranks`, `ranking.ts` tie-breaking | Pure deterministic engines; reduced-motion + screen-reader live announcements; UTC daily reset | `src/games/four-in-a-row/`, `src/games/memory-match/`, `src/features/quests/`, `src/features/ranks/` | Engine tests + `ranking.test.ts` — **`TEST VERIFIED`** via reports | Mock-only quests/ranks in default mode; `fruit-slicer` is `coming_soon` |
| **M6** | Duo screen + all 7 Settings sections + export/deletion lifecycle stubs | `/friends/duo`, `/settings/{account,privacy,audio,notifications,accessibility,blocked,reports}`, `account-lifecycle.ts` | Mic test strictly UI stub (no `getUserMedia`); 14-day deletion & export lifecycles clearly marked mock-only | `src/features/settings/`, `src/features/social/components/duo-view.tsx`, `docs/settings-persistence-boundary.md` | `account-lifecycle.test.ts` — **`TEST VERIFIED`** via reports | Real export/deletion jobs, audio devices, and server settings persistence deferred |
| **M7–M8** | Backend readiness audit & versioned shared contracts | `docs/backend-readiness-checklist.md`, `api-contract-plan.md`, `release-1-route-matrix.md`, `frontend-state-migration-plan.md`, `backend-security-requirements.md`, M8 specs, `packages/contracts/` design | Contract-first Zod v4 under `/api/v1`; approved stack locked (no Express standalone/MongoDB/Vite/WebRTC mesh) | `docs/m8-*.md`, `docs/release-1-route-matrix.md`, `packages/contracts/src/` | `packages/contracts/src/contracts.test.ts` (`6/6` in M12 client-ack report) — **`TEST VERIFIED`** via reports | Messaging contract still holds early R1 stub |
| **M9** | Monorepo & NestJS backend foundation | `pnpm-workspace.yaml`, `apps/api/` (`config`, `observability`, `common`, `database`, `cache`, `health`), `docker-compose.yml`, `apps/api/Dockerfile`, `.env.example` | Fail-fast Zod env validation, Helmet, CORS allowlist, `X-Request-Id`, structured secret-redacting logger, canonical `ApiErrorEnvelope`, health/ready probes | `pnpm-workspace.yaml`, `docker-compose.yml`, `apps/api/src/{config,observability,common,database,cache,health}/` | `env.schema.spec.ts` + `health.controller.spec.ts` (included in `pnpm api:test`); compiled `GET /api/v1/health` noted in M10 report — **`TEST VERIFIED`** via reports | `apps/api/Dockerfile` omits `packages/game-engines` (see Section 12!); stale M9 comments in `apps/api/package.json` & `redis.service.ts` |
| **M10** | Authentication & account security | Migration `20261226000000_m10_auth_foundation`; `User`, `Credential`, `Session`, `EmailVerificationToken`, `PasswordResetToken`, `AuthenticationAuditEvent`; Argon2id; HMAC session-bound `dv_csrf`; fail-closed Lua rate limiter; guards; `ConsoleEmailSenderService` | HttpOnly `dv_session` + `SameSite=Lax`, no JWT in `localStorage`, single-use SHA-256 hashed tokens, `RolesGuard` requiring `mfaVerifiedAt`, console email blocked in prod | `apps/api/src/auth/`, `src/lib/api/client.ts`, `src/lib/api/auth.ts`, `docs/m10-final-security-verification.md` | `auth.security.spec.ts` (in-memory; part of `pnpm api:test`) — **`TEST VERIFIED`** via reports | No live PG/Redis/Playwright execution; no real email provider adapter; no MFA enrollment/verify endpoints yet |
| **M11** | Social backend + two remediation passes | Migrations `20261226010000_m11_social_foundation` & `20261226020000_m11_remediation_fks_and_audit`; Friends, Duo, `DuoActiveSlot` PK, cooldown, Blocks, Privacy, Reports, Notifications; `lockUidPair()` + `DuoSlotConflictError` rollback fix | Canonical ascending `social:<uid>` advisory locks on all 9 social ops; `ON DELETE RESTRICT` FKs; uniform `404 PLAYER_NOT_FOUND` on blocks; privacy projections | `apps/api/src/social/`, `apps/api/test/social.postgres.integration.spec.ts`, `docs/m11-*.md` | `social.security.spec.ts` (`17/17` total API tests at M11 end) — **`TEST VERIFIED`** via reports. `social.postgres.integration.spec.ts` (7 tests) — **NOT RUN** | Live PG MVCC/advisory-lock integration tests unrun; `OnboardingCompleteGuard` not wired everywhere; `X-Request-Id` not Redis idempotency |
| **M12** | Real-time Socket.IO, Redis single-key rooms, server-authoritative games, outbox & client ACK | Extracted `@duoverse/game-engines`; migrations `20261226030000`, `20261227000000`, `20261227010000`, `20261227020000`; `Match`, `MatchPlayer`, `PlayerGameStats`, `DailyQuestProgress`, `RoomInvite`, `MatchEndedOutbox`; single-key `dv:room:<code>` Lua CAS; `DistributedTimerService` + `reconcileOnce()`; `OutboxRelayService` + `lease_token` + `delivery_attempt_id` + `match:ended_ack`; `useRealtimeSession` | Single-key JSON room record (`<= 65_536` bytes) w/ embedded `timerIntents` & bounded `idempotencyRecords` (`<= 64`); `pcall` derived timer index; `ON DELETE RESTRICT` on `match_ended_outbox.match_id`; independent `lease_token` vs `deliveryAttemptId`; `progression:<uid>` lock namespace | `packages/game-engines/`, `apps/api/src/games/`, `apps/api/src/realtime/`, `apps/api/test/realtime.infra.integration.spec.ts`, `src/features/realtime/`, `src/stores/use-realtime-store.ts`, `docs/m12-*.md` | Latest documented M12 client-ack report: `contracts:test` **6/6**, `engines:test` **20/20**, `api:test` **28/28**, root `pnpm test` **35/35**, `typecheck:all`, `lint`, `build`, `prisma validate/generate` — **`TEST VERIFIED`** via report. `realtime.infra.integration.spec.ts` — **typechecked only, NOT RUN** | Redis Cluster incompatible; no live Redis OOM/Sentinel/multi-pod/Playwright test; no cron invoking `pruneOutboxEvents()`; no `failed` outbox replay CLI/alert; `seenMatchEndedEventIds` holds 50 IDs in RAM only |
| **M13** | Messaging & LiveKit Voice **architecture planning only** | 12 markdown docs under `docs/m13-*.md`, consolidated into authoritative `docs/m13-risk-closure-and-final-decisions.md` | Text-only R1, block vs unfriend, contiguous cursor, Unicode/byte bounds, LiveKit Cloud `VideoGrant` allowlist, 3-phase `mintVoiceToken`, single-key Redis intent bridge, `all_active` fan-out w/ `UNIQUE(parent_event_id, room_type, room_ref)`, `duo_relationships.voice_epoch`, `lockUidList` admission serialization | `docs/m13-risk-closure-and-final-decisions.md` (+ 11 earlier M13 docs) | **Zero M13 tests exist or executed (`PLANNED`).** | **ZERO M13 code, migrations, or LiveKit SDKs implemented.** Awaiting M13.1 approval & pending decisions (Section 12) |

---

## 4. Actual Repository Architecture Map (`SOURCE VERIFIED`)

```text
D:\new web experiment\DuoVerse\
├── package.json                  # Root workspace manifest (duoverse-web, pnpm@12.23.0)
├── pnpm-workspace.yaml           # registers packages/* and apps/*
├── pnpm-lock.yaml                # Lockfile (283 KB — DO NOT upload)
├── docker-compose.yml            # Local Postgres 16 + Redis 7 (dev defaults only)
├── next.config.ts                # reactStrictMode: true, poweredByHeader: false
├── tsconfig.json / eslint.config.mjs / postcss.config.mjs / components.json / .prettierrc
├── .env.example                  # Frontend public env placeholders only (no secrets)
├── AGENTS.md                     # Next.js agent rule block written by next dev
│
├── src/                          # Next.js 16 App Router Frontend (192 files)
│   ├── app/
│   │   ├── layout.tsx, error.tsx, not-found.tsx, icon.svg
│   │   ├── (public)/             # /, /login, /register, /forgot-password, /reset-password/[token], /verify-email, /verify-email/[token], /terms, /privacy, /guidelines
│   │   ├── (onboarding)/         # /welcome/nickname  (MISSING: /welcome/avatar, /welcome/friends)
│   │   ├── (app)/                # /home, /quests, /play, /play/[gameId], /room/[code], /friends, /friends/requests, /friends/find, /friends/duo, /players/[uid], /messages (STUB), /ranks, /notifications, /me, /me/avatar, /settings/{account,privacy,audio,notifications,accessibility,blocked,reports}
│   │   ├── (status)/             # /maintenance (STUB), /suspended (STUB)
│   │   └── (admin)/              # /admin (STUB — MISSING: /admin/reports, /appeals, /users, /announcements, /audit-log)
│   ├── components/
│   │   ├── layouts/              # app-shell.tsx, focus-layout.tsx, admin-shell.tsx, desktop-rail.tsx, top-bar.tsx, friends-panel.tsx, mobile-tab-bar.tsx, activity-bar.tsx, overlay-root.tsx, toast-region.tsx, connection-banner.tsx, invite-banner.tsx, room-dialogs.tsx, dev-preview-switcher.tsx, etc.
│   │   ├── shared/               # avatar.tsx, game-art.tsx, match-plate.tsx, player-row.tsx, player-slot.tsx, profile-cover.tsx, report-dialog.tsx, status-view.tsx, text-field.tsx, xp-bar.tsx, confirm-dialog.tsx, mock-notice.tsx, etc.
│   │   └── ui/                   # shadcn/Radix wrappers: button, dialog, icon-button, popover, switch, tooltip
│   ├── features/                 # Domain UI modules + hooks + unit tests
│   │   ├── auth/, home/, onboarding/, play/, profile/, quests/, ranks/, room/, settings/, social/
│   │   └── realtime/hooks/       # use-games-queries.ts, use-realtime-session.ts
│   ├── games/                    # registry.ts + {tic-tac-toe, four-in-a-row, memory-match}/ (engine.ts re-exports @duoverse/game-engines)
│   ├── lib/
│   │   ├── env.ts                # NEXT_PUBLIC_API_MODE ("mock" | "http"), URLs, dev controls
│   │   ├── api/                  # client.ts, auth.ts, social.ts, games.ts
│   │   ├── socket/client.ts      # Single Socket.IO adapter boundary (no-op in mock mode)
│   │   ├── voice/client.ts       # VoiceClientAdapter mock stub ONLY (no LiveKit SDK)
│   │   ├── constants/            # routes.ts, games.ts, avatar-catalog.ts, artwork-palettes.ts, room-phrases.ts
│   │   ├── hooks/                # use-global-shortcuts.ts, use-media-query.ts, use-visual-viewport.ts
│   │   └── utils/                # cn.ts, clipboard.ts, progression.ts, room-code.ts, unicode-text.ts, utc-reset.ts
│   ├── mocks/                    # api/{auth,home,profile}.ts + fixtures/{home,ranks,social}.ts
│   ├── providers/app-providers.tsx # QueryClientProvider (staleTime 30s, retry 1) + MotionConfig + TooltipProvider
│   ├── schemas/                  # auth.schema.ts, room.schema.ts
│   ├── stores/                   # 13 Zustand stores: use-dev-mock, use-invite-banner, use-mock-account, use-overlay, use-realtime (+ test), use-room-session, use-settings, use-social, use-toast, use-ui-prefs, use-voice
│   ├── styles/                   # tokens.css, globals.css (Tailwind v4 @theme inline)
│   └── types/                    # domain.ts, index.ts
│
├── packages/
│   ├── contracts/                # @duoverse/contracts (pure Zod v4 + TS DTOs, compiled to dist/)
│   │   └── src/                  # index.ts, contracts.test.ts + 16 domain modules: common, auth, users, profiles, social, duo, notifications, messaging, rooms, games, quests, rankings, settings, reports, admin, realtime
│   └── game-engines/             # @duoverse/game-engines (pure TS, zero framework deps)
│       └── src/                  # index.ts, tic-tac-toe.ts (+ test), four-in-a-row.ts (+ test), memory-match.ts (+ test), progression.ts (+ test)
│
├── apps/api/                     # @duoverse/api (NestJS 11 + Prisma 6 + ioredis + Socket.IO)
│   ├── Dockerfile                # Multi-stage build (BUG: misses packages/game-engines!)
│   ├── .env.example              # Server-only env template (local dev placeholders)
│   ├── package.json, nest-cli.json, tsconfig.json, tsconfig.test.json
│   ├── prisma/
│   │   ├── schema.prisma         # 24 models, 12 enums (551 lines; NO messaging or voice tables)
│   │   └── migrations/           # 7 SQL migration folders + migration_lock.toml (no seed script!)
│   ├── src/
│   │   ├── main.ts, app.module.ts
│   │   ├── config/               # config.module.ts, env.schema.ts (+ spec)
│   │   ├── observability/        # structured-logger.service.ts, observability.module.ts
│   │   ├── common/               # api-exception.ts, global-exception.filter.ts, request-id.middleware.ts
│   │   ├── database/             # prisma.service.ts, database.module.ts
│   │   ├── cache/                # redis.service.ts, cache.module.ts
│   │   ├── health/               # health.controller.ts (+ spec) — /api/v1/health{,/ready}
│   │   ├── auth/                 # auth.{constants,controller,guards,module,service,types}.ts, crypto.util.ts, prisma-auth.repository.ts, redis-rate-limiter.service.ts, console-email-sender.service.ts, auth.security.spec.ts
│   │   ├── social/               # social.{constants,controllers,module,service,types}.ts, prisma-social.repository.ts, social.security.spec.ts
│   │   ├── games/                # games.{constants,controller,module,service,types,types.internal}.ts, prisma-games.repository.ts
│   │   └── realtime/             # realtime.{constants,gateway,module,types}.ts, redis-io.adapter.ts, redis-realtime.store.ts, rooms.{controller,service}.ts, matchmaking.service.ts, match-engine.service.ts, presence.service.ts, distributed-timer.service.ts, outbox-relay.service.ts, realtime.security.spec.ts
│   ├── test/                     # Live CI integration specs (NOT RUN locally):
│   │   ├── social.postgres.integration.spec.ts   # gated by RUN_DB_TESTS=1
│   │   └── realtime.infra.integration.spec.ts    # gated by RUN_DB_TESTS=1 / RUN_REDIS_TESTS=1
│   └── dist-test/                # Compiled test build output (DO NOT upload)
│
└── docs/                         # 55 markdown/reference files (incl. docs/reference/{*.docx, *.html})
```

**Missing Infrastructure (`SOURCE VERIFIED`):**
- No `README.md` at repo root.
- No `.github/` workflows (no GitHub Actions CI configured).
- No Prisma seed script (`apps/api/prisma/seed.ts` absent).
- No `public/` static assets folder.
- No Sentry / OpenTelemetry SDK packages installed anywhere in `package.json` or `apps/api/package.json`.
- No BullMQ package installed (only mentioned in comments for future export/deletion jobs).
- No `livekit-server-sdk` or `livekit-client` installed.
- No `phaser` or `three` installed (M12 R1 games are pure React/SVG/board components backed by `@duoverse/game-engines`).

---

## 5. Approved Technology Stack (Actual Usage — No Substitutions)

| Layer | Approved Technology | Status | Where Used / Evidence |
| --- | --- | --- | --- |
| Frontend | Next.js App Router (`^16.5.3`) | **Implemented** | `src/app/`, `next.config.ts` |
| Frontend | React (`^19.3.1`) & TypeScript (`^5.9.3`) | **Implemented** | Workspace-wide |
| Styling | Tailwind CSS (`^4.3.5`) + `@tailwindcss/postcss` | **Implemented** | `src/styles/tokens.css`, `src/styles/globals.css` |
| UI Primitives | shadcn/ui pattern (`@radix-ui/react-{dialog,popover,slot,tooltip}`, `class-variance-authority`, `clsx`, `tailwind-merge`, `lucide-react`) | **Implemented** | `src/components/ui/`, `components.json` |
| Motion | Framer Motion (`^15.0.3`) | **Implemented** | `MotionConfig` in `src/providers/app-providers.tsx` |
| Server State | TanStack Query (`^5.108.9`) | **Partially Implemented** | Active in `use-home-dashboard`, `use-social-queries`, `use-games-queries`, `use-realtime-session`; mock mode still dominates default UI |
| Client State | Zustand (`^5.1.1`) | **Implemented** | 13 stores in `src/stores/` |
| Validation | Zod (`^4.6.7`) | **Implemented** | `packages/contracts/`, `apps/api/src/config/env.schema.ts`, `src/schemas/` |
| Backend | NestJS 11 (`^11.1.0`) + `@nestjs/platform-express` + `helmet` + `cookie-parser` | **Implemented** (untested live with DB/Redis) | `apps/api/src/` |
| Database | PostgreSQL (`postgres:16-alpine` in compose) + Prisma (`^6.19.0`) | **Implemented** (live DB unrun) | `apps/api/prisma/schema.prisma`, `docker-compose.yml` |
| Cache / Ephemeral | Redis (`redis:7-alpine` in compose) + `ioredis` (`^5.8.0`) | **Implemented** (live Redis unrun) | `apps/api/src/cache/redis.service.ts`, `redis-realtime.store.ts`, `redis-rate-limiter.service.ts` |
| Real-time | Socket.IO (`^4.8.1`) + `@socket.io/redis-adapter` (`^8.3.0`) + `socket.io-client` (`^4.8.1`) | **Implemented** (live multi-pod unrun) | `apps/api/src/realtime/`, `src/lib/socket/client.ts` |
| Voice | LiveKit (LiveKit Cloud) | **Planned** | Mock stub only (`src/lib/voice/client.ts`); env placeholders in `apps/api/.env.example` |
| 2D / 3D Games | Phaser.js / Three.js | **Planned** | Not installed; current 3 R1 board games use pure TS engines + React components |
| Infra | Docker / Docker Compose | **Partially Implemented** | `docker-compose.yml`, `apps/api/Dockerfile` *(bug: omits `packages/game-engines`)* |
| CI/CD | GitHub Actions | **Planned** | No `.github/` directory exists |
| Object Storage | S3-compatible storage | **Planned** | Env placeholders (`STORAGE_*`) only in `env.schema.ts` |
| Observability | Sentry / OpenTelemetry | **Planned** | Not installed; custom JSON `StructuredLoggerService` exists |
| Testing | Node test runner (`node --test` / `--experimental-strip-types`) | **Implemented** | Root, `contracts`, `game-engines`, `api` test scripts |
| Testing | Vitest / React Testing Library / Playwright | **Planned** | Not installed in manifests |
| Integration Tests | PostgreSQL & Redis integration specs | **Partially Implemented** (written, NOT RUN) | `apps/api/test/*.integration.spec.ts` |
| Security | Argon2id (`@node-rs/argon2 ^2.2.2`), HttpOnly cookies, server auth, RBAC, Admin MFA gate | **Implemented** (MFA enrollment endpoints **Planned**) | `apps/api/src/auth/crypto.util.ts`, `auth.guards.ts` |
| Economy Security | Server-authoritative scores/rewards; Ledger-based wallet accounting | **Scores/XP Implemented** (M12); **Wallet Ledger Planned** (v1.1+) | `prisma-games.repository.ts`; no wallet models exist |

---

## 6. Database and Concurrency Architecture (`SOURCE VERIFIED`)

### Prisma Schema Summary (`apps/api/prisma/schema.prisma`, 551 lines)

- **12 Enums:** `UserRole`, `AuditOutcome`, `RequestState`, `FriendRequestPolicy` (`everyone | no_one`), `ReportReason`, `ReportStatus`, `NotificationKind` (already includes `message`!), `MatchGameId` (`tic_tac_toe | four_in_a_row | memory_match`), `MatchStatus`, `MatchResultKind`, `RoomInviteState`, `OutboxEventStatus`.
- **24 Models (grouped by milestone):**
  - **M9 Infra (1):** `SystemMetadata`.
  - **M10 Auth (6):** `User` (has immutable `uid VARCHAR(12)`, `birthDate DATE` server-only, `suspendedAt`/`suspendedUntil`, `restrictedScope`/`restrictedUntil`, `mfaEnabled`), `Credential` (`passwordHash`), `Session` (`tokenHash`, `reauthValidUntil`, `mfaVerifiedAt`, `revokedAt`), `EmailVerificationToken`, `PasswordResetToken`, `AuthenticationAuditEvent`.
  - **M11 Social (11):** `Friendship` (`UNIQUE(user_low_uid, user_high_uid)` + SQL `CHECK low < high`), `FriendRequest`, `DuoRelationship` (`id`, `userLowUid`, `userHighUid`, `active`, `streakDays`, `startedAt`, `endedAt`, `endedByUid` — **NO `voice_epoch` column yet!**), **`DuoActiveSlot`** (**PK on `user_uid`** enforces max 1 active Duo per player), `DuoRequest`, `DuoCooldown`, `BlockRelationship` (`UNIQUE(blocker_uid, blocked_uid)`), `UserPrivacySettings` (**column defaults are `true` / `everyone`**), `Report` (`moderatorNote`/`assignedToUid` isolated), `Notification` (unique `dedupeKey`), `SocialAuditEvent`.
  - **M12 Games & Outbox (6):** `Match`, `MatchPlayer` (`UNIQUE(matchId, userUid)` & `UNIQUE(matchId, seat)`), `PlayerGameStats` (composite PK `[userUid, gameId]`), `DailyQuestProgress` (`UNIQUE(userUid, utcDate, questKey)`), `RoomInvite`, `MatchEndedOutbox` (`eventId UNIQUE`, `matchId` FK **`ON DELETE RESTRICT`**, `recipientUid` FK **`ON DELETE RESTRICT`**, `leaseToken UUID`, `deliveryAttemptId UUID`, indexes on `[status, nextAttemptAt, lockedUntil]`, `[recipientUid, status, createdAt]`, `[matchId]`, `[status, deliveredAt]`).
  - **Absent (Planned M13.1):** `Conversation`, `ConversationParticipant`, `Message`, `MessageDeliveryOutbox`, `ReportMessageRef`, `VoiceAuditEvent`, `VoiceRevocationOutbox`, and `duo_relationships.voice_epoch`.

### Existing 7 SQL Migrations (`apps/api/prisma/migrations/`)
1. `20261226000000_m10_auth_foundation/migration.sql` (5,520 B)
2. `20261226010000_m11_social_foundation/migration.sql` (7,926 B)
3. `20261226020000_m11_remediation_fks_and_audit/migration.sql` (3,413 B)
4. `20261226030000_m12_realtime_games_progression/migration.sql` (5,110 B)
5. `20261227000000_m12_match_ended_outbox/migration.sql` (1,767 B)
6. `20261227010000_m12_outbox_restrict_and_lease_token/migration.sql` (771 B)
7. `20261227020000_m12_outbox_delivery_attempt_id/migration.sql` (311 B)

### Concurrency Helpers & Advisory-Lock Namespaces (`SOURCE VERIFIED`)
1. **M11 Social Namespace — `social:<uid>` (`apps/api/src/social/prisma-social.repository.ts:61-67`):**
   ```ts
   async function lockUidPair(tx: TxClient, uidA: string, uidB: string): Promise<void> {
     const [low, high] = orderUidPair(uidA, uidB);
     await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`social:${low}`}, 0))`;
     if (high !== low) {
       await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`social:${high}`}, 0))`;
     }
   }
   ```
   Used across all 9 M11 social write operations inside `prisma.$transaction()` (`createFriendRequest`, `acceptFriendRequestAtomic`, `acceptMutualFriendRequestAtomic`, `removeFriendshipAndDuo`, `createBlockAndCleanup`, `deleteBlock`, `createDuoRequest`, `acceptDuoRequestAtomic`, `endActiveDuo`).
   - **Rollback sentinel:** `acceptDuoRequestAtomic()` throws `DuoSlotConflictError` inside `$transaction` when `duoActiveSlot.createMany` hits `P2002`, forcing full PostgreSQL rollback, and catches only `DuoSlotConflictError` outside `$transaction`.
2. **M12 Progression Namespace — `progression:<uid>` (`apps/api/src/games/prisma-games.repository.ts:80-89`):**
   Separate advisory-lock namespace used inside `finalizeMatchAtomic()` in canonical ascending UID order to serialize `PlayerGameStats`, `DailyQuestProgress`, `User.level`/`xp`, `MatchPlayer`, and `MatchEndedOutbox` writes. Uses `MatchAlreadyFinalizedSentinel` + `isUniqueViolation` (`P2002`) outside `$transaction` for idempotency (returns `alreadyFinalized: true, outboxEvents: []`).
3. **Note on hash collisions:** `hashtextextended` yields 64-bit signed keys; rare collisions cause extra serialization between unrelated UIDs, not correctness violations (per M11/M13 docs).

---

## 7. Redis and M12 Authoritative Game Architecture (`SOURCE VERIFIED`)

### M12 Game Architecture
- **Shared Pure Engines (`packages/game-engines/`):** `tic-tac-toe.ts`, `four-in-a-row.ts`, `memory-match.ts`, `progression.ts` (`XP_PER_LEVEL_MULTIPLIER = 100`, win `30`, draw `20`, loss `10`, forfeit_loser `0`, forfeit_winner `30`, void `0`).
  - *Minor divergence noted (`SOURCE VERIFIED`):* `src/lib/utils/progression.ts` still duplicates XP math locally with key `leave: 0` instead of re-exporting `@duoverse/game-engines`.
- **Server Coordinator (`apps/api/src/realtime/match-engine.service.ts`):** Uses `node:crypto` `randomInt` (`cryptoRng`) for Memory Match shuffling; keeps unrevealed deck faces strictly server-side and broadcasts only `memoryMatch.projectPublicCards()`.
- **Room Lifecycle (`apps/api/src/realtime/rooms.service.ts`, 1,327 lines):**
  - Room codes: 6 chars omitting `0, O, 1, I` (`ROOM_CODE_ALPHABET`).
  - `RoomStatusSchema`: `"waiting" | "countdown" | "playing" | "reconnecting" | "result" | "closed"`.
  - Only 3 methods assign seats (`slots: [ServerRoomSlot | null, ServerRoomSlot | null]`): `createRoom()`, `createMatchedRoom()`, and `joinRoom()`. **No seat-swap or transfer mutation exists.**
  - Verified M12 guard gaps (critical for M13): `RoomsService.createRoom()`, `createMatchedRoom()`, and `joinRoom()` do **not** check `suspendedAt` or `restrictedScope` internally (HTTP/WS guards enforce `suspendedAt`); `createMatchedRoom()` does **not** re-check `isBlockedEitherWay` after `matchmaking.service.ts:72`; `voice_restricted` has **zero** M12 enforcement.
- **Matchmaking (`apps/api/src/realtime/matchmaking.service.ts`):** Scans up to `50` oldest entries (`MATCHMAKING_SCAN_WINDOW`) via `ENQUEUE_OR_MATCH_LUA`, skips blocked candidates while preserving original `enqueuedAtMs` timestamps on requeue (`requeueWaitingPlayer`), then calls `roomsService.createMatchedRoom()`. Never creates `dv:room:<code>` directly.
- **Presence (`apps/api/src/realtime/presence.service.ts`):** Multi-tab Redis session sets (`dv:presence:sessions:<uid>`) + status key (`dv:presence:status:<uid>`, `90s` TTL, `30s` heartbeat). Enforces `areFriends`, `!isBlockedEitherWay`, and `showOnlineStatus`.
- **REST Endpoints (`RoomsController`, `MatchmakingController`, `GamesController`):** `/api/v1/rooms{,/:code,/:code/join,/:code/leave,/:code/invites}`, `/api/v1/matchmaking/queue`, `/api/v1/me/match-history`, `/api/v1/matches/:matchId`, `/api/v1/quests`, `/api/v1/rankings`.

### Redis Single-Key Room State & Lua Scripts (`apps/api/src/realtime/redis-realtime.store.ts`, 808 lines)
- **Authoritative key:** `dv:room:<code>` stores a **single JSON value** (`ServerRoomRecord`): `code`, `gameId`, `hostUid`, `version`, `status`, `slots`, `match`, `deadlineIso`, `timerIntents`, bounded `idempotencyRecords` (`MAX_IDEMPOTENCY_RECORDS = 64`, keyed `matchId:actorUid:idempotencyKey`, logical `expiresAtMs`), `createdAtIso`, `updatedAtIso`. Hard cap: **`MAX_ROOM_RECORD_BYTES = 65_536` (64 KiB)**. Default TTL: **`ROOM_TTL_SECONDS = 7200` (2h)**.
- **All 6 Lua scripts present in `apps/api/src/` (`SOURCE VERIFIED`):**
  1. `CREATE_ROOM_IF_ABSENT_LUA` (`redis-realtime.store.ts:127`) — pre-write validation + `SET NX EX` + `pcall` `sync_timer_index`.
  2. `CAS_SAVE_ROOM_LUA` (`redis-realtime.store.ts:169`) — pre-write validation (size, type, JSON, timer ops) → embedded idempotency check (SHA-256 `computeActionFingerprint`) → `version` compare → **one** `SET` (or `DEL`) → `pcall` derived `sync_timer_index` & `clearActiveRoomUids`.
  3. `ENQUEUE_OR_MATCH_LUA` (`redis-realtime.store.ts:249`) — atomic queue prune + scan `50` oldest + `excludeCsv` support.
  4. `SCHEDULE_TIMER_LUA` (`redis-realtime.store.ts:304`) — replaces derived job pointer/payload/ZSET entry.
  5. `CLAIM_DUE_TIMERS_LUA` (`redis-realtime.store.ts:323`) — atomically bumps ZSET score by `TIMER_LEASE_MS = 10_000` to lease due jobs across instances.
  6. `ATOMIC_INCR_WITH_TTL_LUA` (`redis-rate-limiter.service.ts:14`) — atomic `INCR` + `EXPIRE` (self-heals `TTL == -1`), **fail-closed `503`** on Redis outage.
- **Atomicity ≠ Rollback & OOM Policy (`DOCUMENTED DESIGN` / `SOURCE VERIFIED`):** `redis-realtime.store.ts` header and `docs/m12-redis-oom-safety.md` explicitly state Redis Lua provides single-threaded non-interleaved execution, **NOT** automatic rollback on runtime error or `OOM`. Derived timer indexes (`dv:timers:due`, `dv:timers:room:<code>:<type>`, `dv:timers:job:<jobId>`) update inside `pcall`; `DistributedTimerService.reconcileOnce()` (startup + every `10s`, using **`SCAN`**, never `KEYS`, via `listAllRoomCodes()`) rebuilds missing ZSET entries from authoritative `room.timerIntents`.
- **Topology Limitation (`SOURCE VERIFIED`):** Multi-key Lua scripts span distinct hash slots (`dv:room:<code>`, `dv:timers:due`, `dv:user:room:<uid>`). Safe on **standalone Redis** and **Redis Sentinel** primary-replica (`maxmemory-policy noeviction` + AOF required in prod). **NOT Redis Cluster compatible** without hash-tag sharding.
- **Residual Keys:** `dv:presence:sessions:<uid>`, `dv:presence:status:<uid>`, `dv:user:room:<uid>`, `dv:mm:queue:<gameId>`, `dv:mm:user:<uid>`, `rl:auth:<key>`, Pub/Sub channel `dv:control:disconnect`.

---

## 8. Realtime, Socket.IO & Outbox Architecture (`SOURCE VERIFIED`)

- **Gateway (`apps/api/src/realtime/realtime.gateway.ts`, 674 lines):** Namespace `/realtime`.
- **Handshake Auth (`authenticateHandshake`):** Verifies `Origin` allowlist, `CONTRACT_VERSION === "v1"`, HttpOnly `dv_session` cookie (SHA-256 DB lookup), and `!isUserCurrentlySuspended`. Joins `user:<uid>`; emits `presence:snapshot`; triggers unified `outboxRelay.dispatchForRecipient(uid)`.
- **Force Disconnect:** Dedicated Redis subscriber on `dv:control:disconnect` emits `system:session_revoked` and disconnects matching sockets/sessions across pods.
- **Subscribed Events (15):** `presence:heartbeat`, `room:create`, `room:join`, `room:leave`, `room:ready`, `room:select_game`, `room:resync`, `room:chat_send` (preset phrases only), `room:invite_send`, `room:invite_accept`, `room:invite_decline`, `match:action`, **`match:ended_ack`**, `match:rematch_vote`, `matchmaking:join`, `matchmaking:cancel`. All commands pass `runSafeCommand` (auth check, optional `emailVerified`, Redis fail-closed rate limit, Zod strict parse, safe `SocketAck`).
- **Multi-Instance Adapter (`apps/api/src/realtime/redis-io.adapter.ts`):** `@socket.io/redis-adapter` using dedicated `pubClient`/`subClient`. Warns and degrades gracefully if Redis is unavailable on boot (`main.ts:53-57`).
- **M12 Game Outbox (`OutboxRelayService` + `MatchEndedOutbox`):**
  - Inserted atomically inside `finalizeMatchAtomic()`.
  - Unified dispatch across `pollOnce()` (`1s`), `emitMatchEnded()`, and reconnect `dispatchForRecipient()`.
  - Claim (`FOR UPDATE SKIP LOCKED`) rotates **two independent UUIDs**: internal **`lease_token`** (never sent on wire) and wire-facing **`delivery_attempt_id`**.
  - **NEVER** calls `markOutboxDelivered()` on socket emit! Row stays `processing` (`15s` lease) until authenticated **`match:ended_ack`** (`{ eventId, deliveryAttemptId }`) matches `recipientUid`, `status = 'processing'`, `lease_token`, `delivery_attempt_id`, and `locked_until > now`.
  - Max `12` attempts → `failed` (`ACK_TIMEOUT_EXHAUSTED`).
  - Client `useRealtimeSession` validates `MatchEndedDeliveryEnvelopeSchema`, deduplicates via 50-ID in-memory `seenMatchEndedEventIds`, invalidates TanStack Query caches only when `isNew === true`, and ACKs both new and valid duplicate envelopes.
- **Important Distinction vs. Planned M13 Messaging Outbox:** M12's `MatchEndedOutbox` is **game-result-only** (no pair advisory lock before emit, no `SUPPRESSED_BY_BLOCK`, no contiguous sequence gap check). M13's planned `message_delivery_outbox` adds **L1 `lockUidPair` held across auth + synchronous `emit()`**, `SUPPRESSED_BY_BLOCK`, `messages.delivered_at` contiguous prefix, `message:delivered_ack_batch`, and `RECIPIENT_LONG_OFFLINE_PULL_ONLY`.

---

## 9. Authentication and Security Architecture (`SOURCE VERIFIED`)

- **Password Hashing (`crypto.util.ts`):** Argon2id (`@node-rs/argon2`), `memoryCost: 19_456` KiB, `timeCost: 2`, `parallelism: 1`. Dummy Argon2id verification mitigates unknown-email timing enumeration.
- **Session Lifecycle (`auth.controller.ts`, `auth.service.ts`):** Opaque 256-bit CSPRNG token stored **only as SHA-256 hex** (`Session.tokenHash`). Cookie `dv_session` (`HttpOnly`, `SameSite=Lax`, `Secure` in prod, `7d` TTL). Session rotated on register/login; password reset revokes **all** active sessions. Zero tokens in `localStorage`.
- **HMAC Session-Bound CSRF (`dv_csrf`):** Authenticated: `s.HMAC-SHA256(SESSION_SECRET, "csrf-session:" + SHA256(rawSessionToken))`; unauthenticated pre-auth: `a.<nonce>.<HMAC>`. Double-submit verified with `timingSafeEqual` + strict `Origin` allowlist on every `POST`/`PUT`/`PATCH`/`DELETE`. Frontend (`src/lib/api/client.ts`) caches `csrfToken` in volatile module memory only.
- **Guards (`auth.guards.ts`):** `CsrfOriginGuard`, `AuthGuard`, `AccountStatusGuard` (`@AllowSuspended()`), `EmailVerifiedGuard`, `OnboardingCompleteGuard`, `RolesGuard` (`@Roles(...)` + mandatory `session.mfaVerifiedAt` for `admin`/`moderator` or `@RequireMfa()`). **NO `ScopeRestrictionGuard` exists yet** (planned M13.1).
- **Rate Limiting (`redis-rate-limiter.service.ts`):** Atomic Lua script; fails closed with `503` if Redis is down.
- **Email Safety:** `ConsoleEmailSenderService` blocked in `NODE_ENV=production` at both startup (`EnvSchema.superRefine`) and runtime; logs contain zero raw tokens.
- **HTTP Hardening (`main.ts`):** `helmet` (`crossOriginResourcePolicy: "same-site"`, CSP owned by Next.js), strict CORS allowlist (`credentials: true`), `X-Request-Id` middleware (correlation only — **NOT** Redis replay idempotency!), `GlobalExceptionFilter` returning canonical `ApiErrorEnvelope`.
- **Missing Security Pieces (`PLANNED`):** Real email provider (`resend`/`smtp`/`ses`), Admin MFA enrollment/verify endpoints, `ScopeRestrictionGuard("chat" | "voice")`, `PRIVACY_POLICY_RESTRICTED`, live TLS `app.<domain>` ↔ `api.<domain>` testing.

---

## 10. Complete M13 Architecture Explanation (`DOCUMENTED DESIGN` / `PLANNED`)

> **CRITICAL:** **NONE** of the architecture in this section is implemented in code or Prisma yet. Authoritative source: `docs/m13-risk-closure-and-final-decisions.md` (takes precedence over the other 11 `docs/m13-*.md` specs).

1. **Eight Baseline Decisions (Decisions 1–8):**
   1. **R1 Message Types:** Text-only (`kind: "text"`). Stickers, groups, attachments, images, voice notes, reactions, edits deferred.
   2. **Block vs. Unfriend:** Unfriend → `readOnly: true` history for both (re-friending restores send only after committed validation). Block → hidden from **both** inboxes, uniform `404 CONVERSATION_NOT_FOUND`, zero block direction leak, history/evidence retained, pending outbox suppressed transactionally.
   3. **Delivery Cursor:** `last_delivered_seq` advances strictly to highest **contiguous** delivered prefix via `messages.delivered_at`.
   4. **Unicode & DB Bounds:** `1..500` graphemes, `<= 2,000` Unicode code points, `<= 8,000` UTF-8 bytes consistently across client, Zod/sanitizer, and PostgreSQL `CHECK`.
   5. **Voice Party Scope:** Active Duo pairs + eligible 2-player game rooms only (`maxParticipants = 2`). Redis holds ephemeral state; PG holds `voice_revocation_outbox` & `voice_audit_events` (zero audio).
   6. **LiveKit:** LiveKit Cloud, `300s` **initial** JWT TTL *(not guaranteed max lifetime once connected due to auto-refresh!)*, audio-only mic publish, explicit join starting `muted: true`.
   7. **Ages 13–17 Defaults:** `findableByNickname=false`, `showOnlineStatus=false`, `readReceipts=false`, `friendRequestPolicy="no_one"`, no stranger messaging, no voice auto-join, zero `birthDate`/age exposure.
   8. **Retention & E2EE:** `18`-month message retention (**provisional** pending legal review); **NO E2EE in R1** (disclose transparently in `/privacy`).
2. **Six Risk-Closure Areas:** (1) Minor privacy & two-minor deadlock; (2) Global pair-level lock ordering & `mintVoiceToken` race; (3) In-flight block vs. delivery race; (4) Failed delivery recovery & batch ACK integrity; (5) LiveKit permissions, M12-safe Redis close bridge, `all_active` idempotency, Duo epoch authority, admission serialization & intent serialization; (6) DB consistency (`conversations.last_message_id ON DELETE RESTRICT`, never prune unresolved pending rows).
3. **Eleven Canonical Transaction Operations:** (1) `openConversation`, (2) `sendMessage`, (3) `markRead`, (4) `message:delivered_ack`, (5) `message:delivered_ack_batch`, (6) `blockPlayer` *(inserts `all_active` parent FIRST with `expansion_complete=false`, then locks `duo_relationships`, bumps `voice_epoch` once, inserts parent-linked Duo child `expansion_complete=true`, commits atomically!)*, (7) `unfriend`, (8) `acceptFriendRequest`, (9) `endDuo` *(increments `duo_relationships.voice_epoch` + inserts `duo_ended` outbox in same tx)*, (10) `mintVoiceToken` (3-phase flow), (11) Relay pre-emit authorization.
4. **Global Lock Hierarchy:** Non-locking immutable routing pre-read → **L1** `lockUidPair(tx, low, high)` (`social:<low>` then `social:<high>`) → **L2** `conversations FOR UPDATE` → **L3** `conversation_participants ORDER BY user_uid ASC FOR UPDATE` → **L4** `messages ORDER BY seq ASC FOR UPDATE` → `message_delivery_outbox ORDER BY event_id ASC FOR UPDATE`. Metrics: `pg_deadlock_total` (`40P01`), `pg_serialization_conflict_total` (`40001`), `pg_lock_timeout_total` (`55P03`). Retry strictly idempotent DB-only txs up to 3x (`10–50ms` jitter); **never** retry a tx that executed `socket.emit()`.
5. **Message Lifecycle & Delivery Outbox:** Stage 1 claims row (`FOR UPDATE SKIP LOCKED`, rotates `lease_token` + `delivery_attempt_id`, `15s` lease). Stage 2 holds L1→L4 (`lock_timeout 1000ms`, `statement_timeout 1500ms`), checks block/suspension/lease, and invokes **only** synchronous non-blocking `socket.emit("message:new", envelope)` **before** committing L1. Already-enqueued packets handled via `conversation:removed`, 2-minute client `removedConversationIds` tombstone, L1 ACK rejection, and REST `404`.
6. **Batch ACK & Contiguous Cursor:** `MessageDeliveredAckBatchSchema` (`.strict()`, `1..50` deduped sorted positive seqs). Wrong-owner/cross-conv/missing seq → atomic **`404 NOT_FOUND`** rollback. Blocked / `SUPPRESSED_BY_BLOCK` → `404`. Undelivered message missing its single recipient-bound outbox row → **`500 INTERNAL_ERROR`** rollback + `message_outbox_integrity_violation` alert (already-delivered pruned rows allowed). `ACK_TIMEOUT_EXHAUSTED` (12 attempts) & `RECIPIENT_LONG_OFFLINE_PULL_ONLY` (`pending > 30d` transition, never deleted) recover via `conversation:resync` + `ack_batch` or MFA admin replay (`POST /api/v1/admin/outbox/messages/:eventId/replay`, refuses `SUPPRESSED_BY_BLOCK` `409`). Rate limit `ws:msgAckBatch`: `30 / 15s` (fail-closed `503`).
7. **Block vs. Unfriend:** Exact semantics in Baseline Decision #2 above; re-friending restores send only after committed L1 `areFriends` check.
8. **Minor Privacy Enforcement (`13–17`):** Server computes `isMinor` from `birthDate` (UTC). `findableByNickname=false` & `friendRequestPolicy="no_one"` **server-capped** while `< 18` via planned **`403 PRIVACY_POLICY_RESTRICTED`** (does **not** exist in `@duoverse/contracts` today!). `showOnlineStatus=false` & `readReceipts=false` default (toggleable). Turning `18` relaxes dynamically.
9. **Two-Minor Friend-Request Decision (PENDING PRODUCT CHOICE):** Two `13–17` accounts both capped at `"no_one"` cannot send normal requests to each other. Must pick **Option A** (hard `"no_one"`), **Option B** (recommended: bilateral exact-UID consent / short-lived invite code), or **Option C** (relaxable with warning modal) before M13.2.
10. **LiveKit `VideoGrant` Allowlist (`livekit-server-sdk` v2.x, `ttl = 300s` initial):** 9 required (`room`, `roomJoin: true`, `roomCreate: false`, `roomList: false`, `roomAdmin: false`, `canPublish: true`, `canPublishSources: ["microphone"]`, `canPublishData: false`, `canSubscribe: true`) + 10 explicitly denied/omitted (`roomRecord`, `ingressAdmin`, `agent`, `canManageAgentSession`, `canUpdateOwnMetadata`, `canSubscribeMetrics`, `hidden`, `recorder` = `false`; `canReceiveSensitiveData: []`; `destinationRoom` omitted). Cloud project must disable **"Automatically create rooms on participant join"** (`lk project update --auto-create=false`).
11. **Three-Phase `mintVoiceToken`:** **Phase A** (outside PG tx): for `room`, run 6-guard `RESERVE_VOICE_ISSUANCE_LUA` **before** calling `roomService.createRoom()`; for `duo`, sync Redis from `duo_relationships.voice_epoch` via `SET_MAX_LUA`. **Phase B** (inside PG tx): hold L1 `lockUidPair`, revalidate auth/restrictions/blocks/all-seat unresolved `voice_revocation_outbox` rows (incl. `all_active` parents)/zero embedded intents/epoch equality, sign JWT **locally** (zero WAN I/O), execute `FINALIZE_VOICE_ISSUANCE_LUA` (discard JWT & rollback on mismatch!), insert `voice_audit_events`, commit before returning JWT. **Phase C:** best-effort release of unused reservation & empty room on failure.
12. **Redis Voice Issuance Reservations:** Embedded inside `dv:room:<code>` JSON: `voiceIssuanceReservations: Record<string, { uid, epoch, expiresAtMs }>`, `10s` TTL, max `8` active entries. `RESERVE_VOICE_ISSUANCE_LUA` atomically verifies: (a) non-null seat for `actorUid`, (b) `room.status` in `waiting|countdown|playing|reconnecting|result` & `voiceStatus === "open"`, (c) no `voiceRevocationIntent`, (d) `expectedEpoch === room.voiceEpoch`, (e) prune expired entries first, (f) active count `< 8`. Preserves TTL via `KEEPTTL`.
13. **Embedded Revocation Intent & Non-Expiry:** `dv:room:<code>` embeds `voiceEpoch`, `voiceStatus: "open" | "revoked" | "closed"`, `voiceIssuanceReservations`, `voiceRevocationIntent`, and optional `needsCloseRevocation`. While an intent exists (or `needsCloseRevocation === true`), key **MUST NOT expire** (`TTL === -1`, no `EX`/`PX`). Derived `dv:voice:revoke_intents:pending` uses `pcall` only. Reconciler uses cursor-based **`SCAN MATCH dv:room:* COUNT 100`** (**never `KEYS`**) and restores `EX 7200` only after PG confirms commit. M12 `CAS_SAVE_ROOM_LUA` must preserve voice fields and omit TTL when an intent exists.
14. **Intent Conflict Serialization:** Identical `(eventType, parentEventId)` returns idempotently without re-bumping `voiceEpoch`. Different unresolved intent returns `intent_conflict` with zero overwrite/mutation; competing revocation stays pending/retryable (`expansion_complete = false` for `all_active` parents). Block during active game runs `REVOKE_ROOM_VOICE_ONLY_LUA`, preserving `room.status`/`match`/`timers` (game lifecycle separate from voice lifecycle!).
15. **`needsCloseRevocation`:** Full room close (`CAS_SAVE_ROOM_LUA`) while an earlier unresolved intent occupies the room sets `status = "closed"`, `voiceStatus = "closed"`, **preserves** the existing intent untouched with `TTL === -1`, sets `needsCloseRevocation = true`, and defers epoch bump. When `CLEAR_REVOCATION_INTENT_LUA` matches that exact `intentId` after PG commit, it clears `needsCloseRevocation`, bumps `voiceEpoch`, and atomically promotes the follow-up `room_closed` intent (keeping `TTL === -1`).
16. **Durable `duo_relationships.voice_epoch`:** Planned M13.1 column (`INT NOT NULL DEFAULT 1 CHECK (voice_epoch >= 1)` — **NOT in `schema.prisma` today**). PG is authoritative; Redis `dv:voice:epoch:duo:<duoId>` is cache-only converged via `SET_MAX_LUA`. Incremented under L1 + `duo_relationships FOR UPDATE` in same tx as revocation outbox insert; survives `30d` outbox pruning.
17. **Parent-to-Child `all_active` Revocation:** Handles `account_suspended`, `voice_restricted`, `session_revoked`, and pair-scoped `player_blocked` game-room fallback. Parent row has `room_type = 'all_active'`, `expansion_complete = false`, `old_epoch = 0`, `target_epoch = 0`. Discovers Redis rooms via `SCAN` (`REVOKE_ROOM_VOICE_ONLY_LUA`; `session_revoked` keeps `voiceStatus = "open"` if not already revoked/closed) and Duo slots via `duo_active_slots` (pair `player_blocked` pre-links its Duo child in Op #6). Completes parent only under `FOR UPDATE` when `expansion_complete = true` AND `0` unresolved children (including pre-linked Duo children) remain.
18. **Parent-Child Idempotency & Uniqueness:** **`UNIQUE(parent_event_id, room_type, room_ref)`** (PG default `NULLS DISTINCT` allows multiple standalone `NULL` rows). **Lookup-before-mutate** for both `room` and `duo`: existing child (even `completed`) skips epoch bump and insert; crash before PG insert recovers from embedded intent; crash before intent clear clears exact `intentId`. Completed children are never pruned while parent has `expansion_complete = false`, is unresolved, or completed `< 30d` ago.
19. **M12 Room-Admission Serialization Fence (Planned M13.5):** Explicitly acknowledges Redis `SCAN` is **not** a transactional snapshot (closing the 7-step race where a parent completes before a concurrent room write commits). Planned `lockUidList(tx, uids)` reuses M11's `social:<uid>` namespace across parent creation and `createRoom`, `createMatchedRoom`, and new-seat `joinRoom` (`joinQueue` routes via `createMatchedRoom` and requeues unaffected opponents; `acceptInvite` delegates to `joinRoom`). Bounds: `lock_timeout 1000ms`, `statement_timeout 2000ms`, Redis timeout `<= 1000ms`, zero LiveKit WAN I/O in tx. `player_blocked` uses `&&` only as GIN pre-filter and enforces strict **`target_uids <@ resultingSeatUids`** containment (one blocked member with an unrelated player is allowed!). Post-write re-check & all-seat Phase B checks remain defense-in-depth only.
20. **Participant Revocation & Old-Epoch Deletion:** Canonical worker order: (1) `SET_MAX_LUA` epoch bump, (2) drain live `voiceIssuanceReservations` (up to `10s`), (3) `removeParticipant(oldRoomName, uid, { revokeTokenTs })` for every UID in `target_uids \ removed_uids` (upstream `RoomServiceClient.ts` defines `revokeTokenTs: bigint`; verify exact pinned-patch `.d.ts` in M13.5; `404` counts as removed), (4) `deleteRoom(oldRoomName)` **only when** all `target_uids` are in `removed_uids` AND `currentActiveEpoch > old_epoch`, (5) mark `completed` + `voice_audit_events`. After `10` failed attempts → `failed` + alert `voice_revocation_exhausted` + keep `mintVoiceToken` fail-closed. MFA admin replay refuses `completed` (`409`).
21. **Webhook & Client Disconnect:** `POST /api/v1/voice/webhook` verifies LiveKit JWT (`WebhookReceiver`, exempt from `CsrfOriginGuard` strictly here). `participant_joined` validation is reactive post-join cleanup (re-checks epoch/block/suspension/restriction/outbox; removes + logs `unauthorized_rejoin_blocked`). Client on `RoomEvent.Disconnected` / `voice:kicked` clears in-memory token, resets to `idle` / `muted: true`, never auto-reconnects with old token.
22. **Retention & Privacy:** `ON DELETE RESTRICT` on all messaging/revocation FKs (incl. `conversations.last_message_id`). Provisional `18m` messages, `1y` `report_message_refs` & `voice_audit_events`, `30d` completed `voice_revocation_outbox` (children before parents; never prune unresolved), `7d` delivered `message_delivery_outbox`, `30d` pending → `RECIPIENT_LONG_OFFLINE_PULL_ONLY`, `failed` never auto-pruned. `/privacy` discloses non-E2EE TLS + at-rest + moderation evidence.
23. **Required Tests (ALL PLANNED / NOT EXECUTED):** 6 unit/contract suites (minor privacy, pre-emit block race, batch ACK/outbox integrity, 19-field `VideoGrant` allowlist, revocation ordering, Unicode bounds); 8 live PG/Redis suites (all-11-op concurrency, 7 Phase A/close races, intent `TTL = -1` + `SCAN`-only, active-game voice-only block, `all_active` fan-out/restart/linkage/unique-constraint + 7 admission-serialization/containment/Redis-failure tests, Duo cold-start post-prune, conflicting intents + close-while-pending, replay/epoch/outages); 3 staging/E2E suites (2-pod block race, 6 LiveKit Cloud revocation checks, Playwright E2E).
24. **M13.1–M13.6 Gates:** Pre-M13 CI baseline (run M11/M12 Docker suites) → **M13.1** (contracts incl. `PRIVACY_POLICY_RESTRICTED` & `REVOCATION_IN_PROGRESS`, `ScopeRestrictionGuard`, minor helper, Prisma migration incl. `duo_relationships.voice_epoch` & `voice_revocation_outbox`) → **M13.2** (REST; needs two-minor decision) → **M13.3** (Socket.IO relay + ACK) → **M13.4** (Messaging UI, mock-first) → **M13.5** (LiveKit Cloud backend + admission serialization; needs SDK approval & Cloud `--auto-create=false`) → **M13.6** (Voice UI + lazy `livekit-client`) → **GA Gate** (legal sign-off, alerts, all live suites green).

---

## 11. Implemented vs. Planned Status Matrix

> **Test-Status Note:** Test counts labeled `TEST VERIFIED` come from M10–M12 reports inside `docs/` — **none were re-run during this read-only handoff task**, and **zero live PostgreSQL, Redis, LiveKit Cloud, or Playwright tests have ever been run** in this environment.

| Component | Status | Evidence (Source / Docs) | Test File Exists? | Executed & Passed? | Live Infra Available? | Remaining Work |
| --- | --- | --- | --- | --- | --- | --- |
| Frontend M0–M6 UI (mock mode) | Implemented, tests incomplete | `src/app/`, `src/features/`, `src/components/` | Yes (7 root test files) | Yes — `35/35` unit (`M12 report`); mock browser checks M0–M6 | N/A (mock) | Wire live APIs, remove mock seeding in HTTP mode, add Playwright E2E |
| Missing R1 frontend routes (`/join/[code]`, `/welcome/{avatar,friends}`, `/me/history`, `/messages/[conversationId]`, `/admin/*`) | Planned, not implemented | `docs/release-1-route-matrix.md`, `src/app/` | No | No | N/A | Build missing pages + convert `/messages`, `/suspended`, `/maintenance`, `/admin` stubs |
| `@duoverse/contracts` (M8/M12) | Implemented and verified *(unit)* | `packages/contracts/src/` | Yes (`contracts.test.ts`) | Yes — `6/6` (`M12 report`) | N/A | Extend for M13 (`kind`, UTF-8 bounds, `PRIVACY_POLICY_RESTRICTED`, `REVOCATION_IN_PROGRESS`, batch ACK, voice) |
| `@duoverse/game-engines` | Implemented and verified *(unit)* | `packages/game-engines/src/` | Yes (4 test files) | Yes — `20/20` (`M12 report`) | N/A | Re-export from `src/lib/utils/progression.ts` to eliminate minor drift |
| M9 Monorepo / NestJS / Docker | Partially implemented | `apps/api/src/{config,common,observability,database,cache,health}/`, `docker-compose.yml`, `apps/api/Dockerfile` | Yes (`env.schema.spec.ts`, `health.controller.spec.ts`) | Yes (`M10–M12 reports`); `/health` probed in M9 | No (Docker absent) | Fix `apps/api/Dockerfile` missing `packages/game-engines`; add `.github/` CI; add `README.md` |
| M10 Auth & Security Backend | Implemented, tests incomplete | `apps/api/src/auth/`, `20261226000000_m10_auth_foundation` | Yes (`auth.security.spec.ts`) | Unit/in-memory only (`M10–M12 reports`) | No (PG/Redis absent) | Live PG/Redis CI tests, Playwright E2E, real email provider, Admin MFA endpoints |
| M11 Social Backend | Implemented, tests incomplete | `apps/api/src/social/`, `20261226010000–020000`, `social.postgres.integration.spec.ts` | Yes (unit + PG CI spec) | Unit only; PG spec **NOT RUN** | No (PG absent) | Run 7 PG concurrency tests in Docker CI; add `OnboardingCompleteGuard` where needed |
| M12 Games, Redis Rooms, Matchmaking, Presence, Timers | Implemented, tests incomplete | `apps/api/src/games/`, `apps/api/src/realtime/`, `realtime.infra.integration.spec.ts` | Yes (`realtime.security.spec.ts` + infra CI spec) | Unit `28/28` total API (`M12 report`); infra spec **typechecked only, NOT RUN** | No (PG/Redis absent) | Run live PG/Redis/OOM/Sentinel/multi-pod tests; attach `pruneOutboxEvents()` cron & failed-outbox replay CLI |
| M12 Client Delivery ACK (`match:ended_ack`) | Implemented, tests incomplete | `packages/contracts/src/realtime/`, `outbox-relay.service.ts`, `realtime.gateway.ts`, `use-realtime-session.ts`, `use-realtime-store.test.ts` | Yes (unit + infra spec) | Unit + store test (`M12 report`); live WS/PG **NOT RUN** | No (PG/Redis/Playwright absent) | Live WS + Playwright + multi-pod verification |
| M13 Messaging (DB, REST, Socket.IO, UI) | Planned, not implemented | `docs/m13-risk-closure-and-final-decisions.md` | No | No | No | Awaiting M13.1 approval |
| M13 LiveKit Voice (SDK, backend, webhook, UI) | Planned, not implemented | `src/lib/voice/client.ts` (stub only), `docs/m13-risk-closure-and-final-decisions.md` | No | No | No (no Cloud staging project configured) | SDK install approval, Cloud `--auto-create=false`, M13.5–M13.6 |
| M13 Admission Serialization (`lockUidList`) & `duo_relationships.voice_epoch` | Planned, not implemented | `docs/m13-risk-closure-and-final-decisions.md` | No | No | No | M13.1 migration + M13.5 `RoomsService` refactor |
| Coin Economy / Wallet / Shop / Inventory / Fruit Slicer | Planned, not implemented | Excluded from M0–M13 | No | No | N/A | Post-Release 1 (v1.1+) |
| Sentry / OpenTelemetry / S3 Exports / BullMQ / CI | Planned, not implemented | Env placeholders only (`STORAGE_*`) | No | No | N/A | Operational infrastructure setup |

---

## 12. Known Risks, Verified Defects & Pending Decisions

### Verified Existing Repository Defects / Hygiene Gaps (`SOURCE VERIFIED`)
1. **`apps/api/Dockerfile` omits `packages/game-engines`:** `apps/api/package.json` depends on `"@duoverse/game-engines": "workspace:*"`, yet `apps/api/Dockerfile` copies/builds only `packages/contracts` and `apps/api`. Docker builds of `@duoverse/api` will fail until fixed.
2. **Zero Git commits & no CI:** All repository files are untracked on `main`, and `.github/` does not exist. There is no automated PR/CI safety net or commit provenance.
3. **No local `docker` / PostgreSQL / Redis / Playwright:** Every live DB constraint, advisory-lock MVCC test, Lua script, OOM degradation, and browser E2E check remains unexecuted.
4. **Redis Cluster incompatibility:** Multi-key Lua scripts span hash slots (`dv:room:<code>`, `dv:timers:due`, `dv:user:room:<uid>`). Standalone Redis or Sentinel only.
5. **Dual progression constants:** `src/lib/utils/progression.ts` duplicates `packages/game-engines/src/progression.ts` (with `leave: 0` vs `forfeit_loser: 0 / forfeit_winner: 30 / void: 0`).
6. **Minor stale metadata/comments:** `apps/api/package.json` description says `(M9 infrastructure only)`, `apps/api/src/cache/redis.service.ts:15` says no rate limiting/matchmaking exists, `apps/api/src/config/env.schema.ts:27` comments still mention M9/M10, `AppShell` calls `seedMockParty()` when `previewMode !== "new"` (must gate to `isMockMode`), and `CAS_SAVE_ROOM_LUA` `"invalid_input"` falls through in `casSaveRoom()` (per M12 remediation report).
7. **Operational gaps:** No cron calls `pruneOutboxEvents()`, no operator replay CLI exists for `failed` `match_ended_outbox` rows, `X-Request-Id` is correlation-only (not Redis idempotency), and `ConsoleEmailSenderService` has no production email adapter yet.
8. **Missing `README.md`** and **placeholder legal copy** on `/terms`, `/privacy`, `/guidelines`.

### Pending Product / Dependency / Legal Decisions (Before M13 Implementation)
1. **Explicit approval to start M13.1** (contracts, `ScopeRestrictionGuard`, Prisma migration).
2. **Two-minor (`13–17`) friend-request consent model:** Option A / B / C (before M13.2).
3. **LiveKit SDK install approval & audit:** Pin `livekit-server-sdk` v2.x (`apps/api`) and `livekit-client` (root), inspect `dist/grants.d.ts`, confirm upstream `RemoveParticipantOptions.revokeTokenTs: bigint` matches pinned patch, enable LiveKit Cloud `--auto-create=false`, verify `dv:room:<code>` JSON headroom under `MAX_ROOM_RECORD_BYTES` (`65_536`).
4. **Legal / privacy sign-off:** Provisional `18`-month message retention, `1`-year hold, non-E2EE & LiveKit Cloud `/privacy` disclosures.
5. **Production infrastructure:** Docker CI runner (PG 16 + Redis 7), TLS same-site deployment (`app.<domain>` ↔ `api.<domain>`), real email provider (`resend`/`smtp`/`ses`), Sentry/OpenTelemetry, Admin MFA enrollment endpoints.
6. **Optional onboarding route cleanup:** Keep or drop `/welcome/avatar` and `/welcome/friends` constants (`docs/release-1-route-matrix.md`).

---

## 13. Exact Neon Source File Manifest (All Paths Verified Existing)

### TIER 1 — REQUIRED CONTEXT (10 files; ~203 KB incl. this handoff doc)
Smallest set for Neon to understand the entire project, stack, schema, and authoritative M13 spec:

1. `docs/NEON-PROJECT-CONTEXT-HANDOFF.md` *(this document — NEW)* — Complete onboarding map & reliability labels.
2. `package.json` (2,415 B) — Root frontend deps, scripts, workspace version pins.
3. `pnpm-workspace.yaml` (169 B) — Workspace registration (`packages/*`, `apps/*`).
4. `docker-compose.yml` (1,036 B) — Local PG 16 & Redis 7 topology.
5. `apps/api/package.json` (1,481 B) — NestJS backend deps, scripts, test commands.
6. `packages/contracts/package.json` (673 B) — Shared Zod contracts manifest.
7. `packages/game-engines/package.json` (713 B) — Shared game engines manifest.
8. `docs/m13-risk-closure-and-final-decisions.md` (80,260 B) — **Single authoritative M13 spec.**
9. `apps/api/prisma/schema.prisma` (21,570 B) — Complete M9–M12 relational model (24 models, 12 enums).
10. `docs/release-1-route-matrix.md` (9,280 B) — Exact frontend implemented/stub/missing route matrix.

### TIER 2 — M13 ARCHITECTURE REVIEW (42 files; 346,298 B / ~338 KB)
Every core source file needed to audit M10–M12 invariants and M13 integration decisions:

- **Shared Contracts (12):**
  `packages/contracts/src/index.ts`, `common/index.ts`, `auth/index.ts`, `social/index.ts`, `duo/index.ts`, `messaging/index.ts`, `notifications/index.ts`, `settings/index.ts`, `reports/index.ts`, `rooms/index.ts`, `games/index.ts`, `realtime/index.ts`
- **Auth & Rate Limiting (6):**
  `apps/api/src/auth/auth.guards.ts`, `auth.constants.ts`, `auth.controller.ts`, `auth.service.ts`, `crypto.util.ts`, `redis-rate-limiter.service.ts`
- **Social & Advisory Locks (4):**
  `apps/api/src/social/prisma-social.repository.ts`, `social.service.ts`, `social.controllers.ts`, `social.constants.ts`
- **Realtime, Redis Lua, Rooms, Matchmaking & Outbox Relay (12):**
  `apps/api/src/realtime/redis-realtime.store.ts`, `rooms.service.ts`, `rooms.controller.ts`, `matchmaking.service.ts`, `realtime.gateway.ts`, `realtime.constants.ts`, `realtime.types.ts`, `distributed-timer.service.ts`, `outbox-relay.service.ts`, `presence.service.ts`, `match-engine.service.ts`, `redis-io.adapter.ts`
- **Games Repository & Outbox Fencing (3):**
  `apps/api/src/games/prisma-games.repository.ts`, `games.types.ts`, `games.service.ts`
- **Frontend API / Socket / Voice / Realtime Client (5):**
  `src/lib/api/client.ts`, `src/lib/socket/client.ts`, `src/lib/voice/client.ts`, `src/features/realtime/hooks/use-realtime-session.ts`, `src/stores/use-realtime-store.ts`

### TIER 3 — DEEP IMPLEMENTATION EVIDENCE (Grouped by Topic)

- **Infrastructure & Bootstrapping:** `apps/api/src/main.ts`, `apps/api/src/app.module.ts`, `apps/api/src/config/env.schema.ts`, `apps/api/src/database/prisma.service.ts`, `apps/api/src/cache/redis.service.ts`, `apps/api/src/common/global-exception.filter.ts`, `apps/api/src/common/request-id.middleware.ts`, `apps/api/src/observability/structured-logger.service.ts`, `apps/api/Dockerfile`, `apps/api/src/auth/console-email-sender.service.ts`, `apps/api/src/auth/prisma-auth.repository.ts`.
- **SQL Migrations (all 7):** `apps/api/prisma/migrations/20261226000000_m10_auth_foundation/migration.sql` through `20261227020000_m12_outbox_delivery_attempt_id/migration.sql`.
- **Shared Game Engines:** `packages/game-engines/src/index.ts`, `tic-tac-toe.ts`, `four-in-a-row.ts`, `memory-match.ts`, `progression.ts`.
- **Security & Live Integration Tests (sanitize synthetic literals only if external policy requires):**
  `apps/api/src/auth/auth.security.spec.ts`, `apps/api/src/social/social.security.spec.ts`, `apps/api/src/realtime/realtime.security.spec.ts`, `apps/api/src/config/env.schema.spec.ts`, `apps/api/test/social.postgres.integration.spec.ts`, `apps/api/test/realtime.infra.integration.spec.ts`, `packages/contracts/src/contracts.test.ts`, `src/stores/use-realtime-store.test.ts`.
- **Frontend Shell, Settings & Routes:** `src/components/layouts/app-shell.tsx`, `src/providers/app-providers.tsx`, `src/lib/env.ts`, `src/lib/constants/routes.ts`, `src/games/registry.ts`, `src/stores/use-voice-store.ts`, `src/stores/use-social-store.ts`, `src/lib/api/social.ts`, `src/lib/api/auth.ts`, `src/lib/api/games.ts`, `src/styles/tokens.css`, `src/features/settings/account-lifecycle.ts`, `src/features/social/relationship.ts`.
- **Historical Audit & Ops Reports:** `docs/m10-final-security-verification.md`, `docs/m11-targeted-security-audit.md`, `docs/m11-advisory-lock-coverage.md`, `docs/m11-final-remediation-report.md`, `docs/m12-redis-oom-safety.md`, `docs/m12-outbox-retention-and-lease-policy.md`, `docs/m12-final-integrity-audit.md`, `docs/m12-final-remediation-report.md`, `docs/m12-client-delivery-ack-audit.md`, `docs/m12-client-ack-implementation-report.md`, `docs/settings-persistence-boundary.md`, `docs/backend-security-requirements.md`, `docs/m8-rest-api-specification.md`, `docs/m8-socket-events.md`.
- **Earlier M13 Specs (for historical comparison only — superseded where conflicting with authoritative addendum):** `docs/m13-final-architecture-decisions.md`, `m13-messaging-database-design.md`, `m13-messaging-api-contracts.md`, `m13-messaging-socket-events.md`, `m13-messaging-security-and-privacy.md`, `m13-livekit-voice-architecture.md`, `m13-frontend-integration-plan.md`, `m13-testing-and-threat-model.md`, `m13-deployment-and-scaling-plan.md`, `m13-implementation-roadmap.md`, `m13-messaging-product-requirements.md`.

### TIER 4 — OPTIONAL / OMIT INITIALLY
- Presentational UI components (`src/components/ui/*`, `src/components/shared/*`, `src/features/{home,play,profile,quests,ranks,room,settings,social}/components/*`).
- Mock fixtures (`src/mocks/*`), Next.js boilerplate route wrappers (`src/app/**/page.tsx`), `postcss.config.mjs`, `.prettierrc`, `eslint.config.mjs`, `components.json`.
- Original reference specs (`docs/reference/DuoVerse UI UX specification.docx` — binary `.docx`, 35 KB; `DuoVerse Home dashboard.html` — 56 KB) — only needed if Neon audits visual design tokens or UX requirements.
- Earlier superseded M10–M12 intermediate plans/reports (`m11-social-implementation-plan.md`, `m12-implementation-report.md`, etc.).

### DO NOT UPLOAD
- `.env` / `.env.*` (except sanitized `.env.example` if desired — currently **no** real `.env` files exist on disk, only `.env.example` & `apps/api/.env.example`).
- Any real API keys, tokens, session secrets, `*.pem`, `*.key`, `*.p12`, `*.crt`, or cloud credentials.
- `node_modules/`, `.git/`, `.next/`, `apps/api/dist/`, `apps/api/dist-test/`, `packages/*/dist/`, `tsconfig.tsbuildinfo`.
- `pnpm-lock.yaml` (283 KB — unnecessary noise).
- Any production database dumps, user exports, or PII.

---

## 14. Prioritized Neon Upload Batch Plan

> **Gemini Web Format Note:** Upload individual plain-text source/doc files (`.md`, `.ts`, `.prisma`, `.sql`, `.json`, `.yml`) directly via the file picker — **do NOT assume arbitrary `.zip` archives are accepted or unpacked properly**. Rename `.prisma` or `.yml` only if the interface rejects the extension (e.g., copy to `.txt` locally without altering repo files). Keep each batch small enough (~6–12 files, `< 200 KB`) for accurate line-level reasoning without context dilution.

### Batch 1 — Project Onboarding *(Upload First; ~10 files, ~105 KB)*
- **Files:** `docs/NEON-PROJECT-CONTEXT-HANDOFF.md`, `package.json`, `pnpm-workspace.yaml`, `docker-compose.yml`, `apps/api/package.json`, `packages/contracts/package.json`, `packages/game-engines/package.json`, `apps/api/Dockerfile`, `apps/api/src/app.module.ts`, `docs/release-1-route-matrix.md`. *(Note: no root `README.md` exists.)*
- **Purpose:** Establish monorepo shape, approved stack, exact implementation state, missing CI/tests, and the Dockerfile bug.
- **Dependencies:** None.
- **Expected Understanding:** What is built vs. planned, workspace boundaries, and environmental test blockers.

### Batch 2 — Authoritative M13 Spec & Database Schema *(~10 files, ~127 KB)*
- **Files:** `docs/m13-risk-closure-and-final-decisions.md`, `apps/api/prisma/schema.prisma`, plus key migrations (`20261226000000_m10_auth_foundation/migration.sql`, `20261226010000_m11_social_foundation/migration.sql`, `20261226020000_m11_remediation_fks_and_audit/migration.sql`, `20261226030000_m12_realtime_games_progression/migration.sql`, `20261227000000_m12_match_ended_outbox/migration.sql`, `20261227010000_m12_outbox_restrict_and_lease_token/migration.sql`, `20261227020000_m12_outbox_delivery_attempt_id/migration.sql`).
- **Purpose:** Ground Neon in exact SQL constraints, FKs, indexes, and the authoritative M13 addendum.
- **Dependencies:** Batch 1.
- **Expected Understanding:** Existing 24 Prisma models vs. planned M13 models (`duo_relationships.voice_epoch`, `voice_revocation_outbox`, messaging tables) and every M13 risk closure.

### Batch 3 — M10 Auth & M11 Social / Locking Core *(~10 files, ~110 KB)*
- **Files:** `apps/api/src/auth/auth.guards.ts`, `auth.constants.ts`, `crypto.util.ts`, `redis-rate-limiter.service.ts`, `auth.controller.ts`, `apps/api/src/social/prisma-social.repository.ts`, `social.service.ts`, `social.controllers.ts`, `social.constants.ts`, `docs/m11-final-remediation-report.md`.
- **Purpose:** Audit real cookie/CSRF/guard security, `lockUidPair()` (`social:<uid>`), `DuoSlotConflictError` rollback, and block/privacy behavior.
- **Dependencies:** Batches 1–2.
- **Expected Understanding:** Exact reuse points and invariants M13 relies upon (`lockUidPair`, `isBlockedEitherWay`, `RolesGuard` MFA check, missing `ScopeRestrictionGuard`).

### Batch 4 — M12 Game, Redis Lua, Realtime Gateway & Outbox *(~11 files, ~150 KB)*
- **Files:** `apps/api/src/realtime/redis-realtime.store.ts`, `rooms.service.ts`, `matchmaking.service.ts`, `realtime.gateway.ts`, `realtime.constants.ts`, `realtime.types.ts`, `distributed-timer.service.ts`, `outbox-relay.service.ts`, `presence.service.ts`, `redis-io.adapter.ts`, `apps/api/src/games/prisma-games.repository.ts`.
- **Purpose:** Verify single-key `dv:room:<code>` Lua scripts, OOM/degradation model, `SCAN` reconciler, `match:ended_ack` fencing, and M12 room-admission gaps that M13.5's `lockUidList` must close.
- **Dependencies:** Batches 1–3.
- **Expected Understanding:** Why `CAS_SAVE_ROOM_LUA` must preserve M13 voice fields, why `SCAN` is non-transactional, and exact M12 vs. M13 outbox differences.

### Batch 5 — Contracts, Frontend Clients & Representative Tests *(~12 files, ~115 KB — split in two if Gemini Web caps attachments at 10 files)*
- **Sub-batch 5A (Contracts & Clients, 8 files):** `packages/contracts/src/common/index.ts`, `messaging/index.ts`, `realtime/index.ts`, `rooms/index.ts`, `src/lib/api/client.ts`, `src/lib/socket/client.ts`, `src/lib/voice/client.ts`, `src/features/realtime/hooks/use-realtime-session.ts`.
- **Sub-batch 5B (Core Ops & Tests, 6 files):** `src/stores/use-realtime-store.ts`, `apps/api/src/realtime/match-engine.service.ts`, `docs/m12-redis-oom-safety.md`, `docs/m12-outbox-retention-and-lease-policy.md`, `apps/api/test/social.postgres.integration.spec.ts`, `apps/api/test/realtime.infra.integration.spec.ts`.
- **Optional On-Demand Only (upload only if Neon asks):** `apps/api/src/auth/auth.security.spec.ts` (20 KB), `social.security.spec.ts` (50 KB), `realtime.security.spec.ts` (71 KB), `apps/api/src/auth/auth.service.ts`, `apps/api/src/games/games.service.ts`, and specific superseded `docs/m13-*.md` files.
- **Smaller Minimal Fallback Set (if upload budget is tightly capped at ~8 files):**
  `docs/NEON-PROJECT-CONTEXT-HANDOFF.md`, `docs/m13-risk-closure-and-final-decisions.md`, `apps/api/prisma/schema.prisma`, `apps/api/src/social/prisma-social.repository.ts`, `apps/api/src/realtime/redis-realtime.store.ts`, `apps/api/src/realtime/rooms.service.ts`, `apps/api/src/realtime/realtime.gateway.ts`, `apps/api/src/games/prisma-games.repository.ts`.

---

## 15. Exclusion & Secret-Scan Security Checklist (`SOURCE VERIFIED`)

Automated regex scan ran across **342** candidate text files (patterns: AWS keys, private key blocks, GitHub/Stripe/Slack tokens, quoted password/secret/api_key literals, credentialed PostgreSQL/Redis URIs). **Zero real production secrets were found.** Flagged paths (values intentionally **omitted**):

| Path (Line) | Pattern Category | Assessment & Upload Guidance |
| --- | --- | --- |
| `apps/api/.env.example` (line 7) | `postgres_url_with_creds` | Local Docker dev placeholder URI only; **optional — omit or sanitize before upload**. |
| `docker-compose.yml` (line 10) | Local dev default fallback (`POSTGRES_PASSWORD`) | Local dev-only default; safe to describe, replace placeholder if strict external policy requires. |
| `apps/api/src/auth/auth.security.spec.ts` (15 lines: 272–429) | `hardcoded_secret_literal` | Synthetic unit-test passwords only (not real creds). |
| `apps/api/src/config/env.schema.spec.ts` (lines 8, 10) | `postgres_url_with_creds`, `hardcoded_secret_literal` | Synthetic env-validator test inputs only. |
| `apps/api/src/realtime/realtime.security.spec.ts` (lines 858, 860) | `postgres_url_with_creds`, `hardcoded_secret_literal` | Synthetic test env object only. |
| `src/lib/constants/routes.ts` (line 11) | `hardcoded_secret_literal` | **False positive** (`forgotPassword: "/forgot-password"` route string). |

**Pre-Upload Checklist:**
- [x] Verified zero `.env`, `.pem`, `.key`, `.p12`, `.crt` files exist outside `node_modules`/`.env.example`.
- [x] Exclude `node_modules/`, `.git/`, `.next/`, `apps/api/dist/`, `apps/api/dist-test/`, `packages/*/dist/`, `pnpm-lock.yaml`, `tsconfig.tsbuildinfo`.
- [x] Exclude any local DB dumps, logs, or personal exports.
- [ ] Optional: redact `apps/api/.env.example` line 7 and `docker-compose.yml` dev fallback if uploading into a strict third-party scanner.

---

## 16. Suggested Independent Audit Questions & Next Steps for Gemini Neon

1. **M13 Advisory-Lock Serialization & Pool Pressure:** Critique M13.5's plan to hold a PostgreSQL transaction + `lockUidList` (`social:<uid>`) across a local Redis `allocateRoom`/`casSaveRoom` call (`lock_timeout 1000ms`, `statement_timeout 2000ms`, Redis `<= 1000ms`), especially under Redis latency spikes, concurrent `joinQueue` pops, and `pg_advisory_xact_lock` contention with M11 social endpoints.
2. **Dual Advisory-Lock Namespaces:** Audit whether `social:<uid>` (M11 + planned M13) and `progression:<uid>` (M12 `finalizeMatchAtomic`) can ever nest inside the same transaction or invert lock order.
3. **`voice_revocation_outbox` & `dv:room:<code>` Size Budget:** Evaluate whether embedding `voiceEpoch`, `voiceStatus`, `voiceIssuanceReservations` (`<= 8`), `voiceRevocationIntent`, `needsCloseRevocation`, `timerIntents`, and `idempotencyRecords` (`<= 64`) can breach `MAX_ROOM_RECORD_BYTES = 65_536`, and what should happen if `REVOKE_ROOM_VOICE_ONLY_LUA` hits the byte cap.
4. **LiveKit Cloud Semantics & Revocation Edge Cases:** Double-check `RemoveParticipantOptions.revokeTokenTs: bigint`, Cloud auto-refresh vs. `300s` initial TTL, `--auto-create=false`, `needsCloseRevocation` promotion, and `session_revoked` vs. `account_suspended` room-state transitions.
5. **M13 Messaging Pre-Emit `socket.emit()` Under L1 Lock:** Evaluate holding L1→L4 across synchronous `this.server.to(...).emit(...)` with `@socket.io/redis-adapter` (backpressure / error handling / Redis Pub/Sub failure / multi-pod race).
6. **Production Readiness Gaps:** Prioritize fixing `apps/api/Dockerfile` (missing `packages/game-engines`), committing baseline Git history, adding GitHub Actions CI with PostgreSQL 16 + Redis 7 services to run the unexecuted M11/M12 suites, resolving the two-minor friend-request product decision, and completing legal/privacy review **before** M13.1 coding begins.

---

**Handoff complete. No existing files, source code, Prisma schema, migrations, or dependencies were modified. M13.1 has NOT been started.**
