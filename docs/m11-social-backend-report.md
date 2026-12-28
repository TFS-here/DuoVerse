# Milestone 11 — Social Backend Report

**Date:** 2026-12-26  
**Scope:** Friends, Player Discovery, Duo, Privacy Settings, Bidirectional Blocking, Confidential Reports, Persistent Notifications (no Socket.IO delivery yet — M12), and progressive frontend HTTP/TanStack Query integration preserving mock mode.

---

## 1. Database Schema & Migration (`apps/api/prisma/`)
- Updated [schema.prisma](file:///d:/new%20web%20experiment/DuoVerse/apps/api/prisma/schema.prisma) and added [migration.sql](file:///d:/new%20web%20experiment/DuoVerse/apps/api/prisma/migrations/20261226010000_m11_social_foundation/migration.sql):
  - `Friendship` (`UNIQUE(user_low_uid, user_high_uid)` + `CHECK (user_low_uid < user_high_uid)`)
  - `FriendRequest` (`CHECK (sender_uid <> recipient_uid)` + partial unique index for active `pending` pairs)
  - `DuoRelationship` + **`DuoActiveSlot`** (PK on `user_uid` guaranteeing at most **1 active Duo per player**)
  - `DuoRequest` (same `CHECK` + partial unique index for active `pending`)
  - `DuoCooldown` (server UTC 24-hour cooldown)
  - `BlockRelationship` (`UNIQUE(blocker_uid, blocked_uid)` + `CHECK (blocker_uid <> blocked_uid)`)
  - `UserPrivacySettings` (discovery, friend request policy, online status, read receipts, notification prefs; moderation notices hard-locked ON)
  - `Report` (`CHECK (reporter_uid <> target_uid)`; internal `moderator_note` / `assigned_to_uid` isolated from reporter DTOs)
  - `Notification` (unique `dedupe_key`, cursor indexes)
- Validated with `prisma validate` and regenerated Prisma Client (`v6.19.3`).

---

## 2. NestJS Social Module (`apps/api/src/social/`)
- [social.constants.ts](file:///d:/new%20web%20experiment/DuoVerse/apps/api/src/social/social.constants.ts) — rate limits, 24h UTC cooldown, report dedupe window, canonical pair ordering, pagination clamp.
- [social.types.ts](file:///d:/new%20web%20experiment/DuoVerse/apps/api/src/social/social.types.ts) & [prisma-social.repository.ts](file:///d:/new%20web%20experiment/DuoVerse/apps/api/src/social/prisma-social.repository.ts) — transactional multi-record cleanup (block removes friendship/Duo/requests/notifications; unfriend ends Duo + starts cooldown; atomic friend/Duo acceptance).
- [social.service.ts](file:///d:/new%20web%20experiment/DuoVerse/apps/api/src/social/social.service.ts) — server-authoritative `assertInteractionAllowed()` returning generic `404 PLAYER_NOT_FOUND` (no block-direction leak), mutual friend auto-accept, silent decline, Duo exclusivity + 24h UTC cooldown, privacy-projected profiles (`bio`/`stats` omitted for non-friends) & search visibility (`findableByNickname`), confidential reports, deduplicated persistent notifications.
- [social.controllers.ts](file:///d:/new%20web%20experiment/DuoVerse/apps/api/src/social/social.controllers.ts) & [social.module.ts](file:///d:/new%20web%20experiment/DuoVerse/apps/api/src/social/social.module.ts) — REST routes matching `@duoverse/contracts`, guarded by M10 `CsrfOriginGuard`, `AuthGuard`, `AccountStatusGuard`, and `EmailVerifiedGuard` on social mutations. Registered in `AppModule`.

---

## 3. Progressive Frontend Integration
- Added [src/lib/api/social.ts](file:///d:/new%20web%20experiment/DuoVerse/src/lib/api/social.ts) (typed HTTP adapters validated with `@duoverse/contracts` schemas).
- Added [use-social-queries.ts](file:///d:/new%20web%20experiment/DuoVerse/src/features/social/hooks/use-social-queries.ts) (TanStack Query hooks with optimistic settings rollback, disabled in `mock` mode so all M0–M10 previews remain unchanged).

---

## 4. Verification Matrix

### Verified by Automated Tests & Builds (All Passing)
- `prisma validate` & `prisma generate` → **exit `0`**
- `pnpm api:build` → **`API_BUILD=0`** (`nest build`)
- `pnpm api:test` → **`API_TEST=0`** (**13/13 passed**: 4 M11 social security/concurrency + 5 M10 auth security + 2 env + 2 health)
- `pnpm contracts:test` → **`CONTRACTS_TEST=0`** (**4/4 passed**)
- `pnpm test` → **`WEB_TEST=0`** (**34/34 passed**)
- `pnpm typecheck:all` → **`TYPECHECK_ALL=0`** (web + contracts + api)
- `pnpm lint` → **`LINT=0`** (0 errors, 0 warnings)
- `pnpm build` → **`WEB_BUILD=0`** (**39 Next.js routes**)

Covered inside [social.security.spec.ts](file:///d:/new%20web%20experiment/DuoVerse/apps/api/src/social/social.security.spec.ts): duplicate & mutual friend requests, concurrent friend accept, silent decline, Duo exclusivity under concurrency, 24h UTC cooldown, bidirectional block `404 PLAYER_NOT_FOUND` (no direction leak), profile privacy projection, nickname search visibility vs exact UID lookup, `friendRequestPolicy: no_one`, report confidentiality & dedupe, notification ownership & deduplication, pagination bounds, and strict mass-assignment rejection (`notifyModerationLockedOn: false` rejected).

### Not Tested Locally (Environment Blockers)
- **Live PostgreSQL & Redis:** Docker Desktop, PostgreSQL (`5432`), and Redis (`6379`) are **not installed** on this Windows host. Applying `20261226010000_m11_social_foundation/migration.sql`, testing PostgreSQL partial unique indexes / `CHECK` constraints / `duo_active_slots` race conditions under real multi-connection load, and testing live Redis rate limiting **must** run in Docker-enabled CI/staging before production launch.
- **Socket.IO realtime delivery:** Intentionally excluded per M11 scope (deferred to M12).
- **Messaging, LiveKit, game backend, Coins, admin dashboard:** Intentionally excluded per M11 scope.
