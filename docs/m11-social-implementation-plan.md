# Milestone 11 — Social Backend Implementation Plan

## 1. Scope & Contracts Reused
- **Endpoints matched strictly to `docs/m8-rest-api-specification.md` and `@duoverse/contracts`:**
  - `/api/v1/players/search`, `/api/v1/players/:uid`
  - `/api/v1/friends`, `/api/v1/friends/:uid`, `/api/v1/friend-requests/*`
  - `/api/v1/duo`, `/api/v1/duo/requests/*`, `/api/v1/duo/end`
  - `/api/v1/blocks`, `/api/v1/blocks/:uid`
  - `/api/v1/reports`, `/api/v1/me/reports`
  - `/api/v1/notifications`, `/api/v1/notifications/:id/read`, `/api/v1/notifications/read-all`
  - `/api/v1/me/settings`
- **Strict exclusions:** No messaging, no Socket.IO event delivery (M12), no LiveKit, no game backend, no Coins/shop/wallet, no admin dashboard, no weakening of M10 auth/CSRF/rate-limit guards.
- **Identity source:** Authenticated HttpOnly cookie session (`req.auth.user.uid`) only — never trust client-supplied sender/actor UIDs.

## 2. Database Invariants (PostgreSQL + Prisma)
All social relations reference immutable `users.uid` (`VARCHAR(12)`):
- **`friendships`:** Canonical ordered pair `(user_low_uid, user_high_uid)` with `UNIQUE` and `CHECK (user_low_uid < user_high_uid)` (prevents self-friendship and duplicate reversed pairs).
- **`friend_requests`:** `CHECK (sender_uid <> recipient_uid)` + partial unique index on `(LEAST(sender_uid, recipient_uid), GREATEST(sender_uid, recipient_uid)) WHERE status = 'pending'` (prevents duplicate/contradictory pending requests under concurrency).
- **`duo_relationships` + `duo_active_slots`:** `duo_active_slots.user_uid` is a **PRIMARY KEY**, mathematically enforcing **at most 1 active Duo per user** inside a DB transaction even under concurrent accepts.
- **`duo_requests`:** Same `CHECK` + partial unique index for active `pending`.
- **`duo_cooldowns`:** Per-user `cooldown_until TIMESTAMPTZ(3)` (24h UTC server clock).
- **`block_relationships`:** `UNIQUE(blocker_uid, blocked_uid)` + `CHECK (blocker_uid <> blocked_uid)`.
- **`user_privacy_settings`:** Per-user privacy & notification prefs; moderation notices always locked ON (`true`).
- **`reports`:** `CHECK (reporter_uid <> target_uid)`; internal `moderator_note` & `assigned_to_uid` strictly excluded from reporter DTOs.
- **`notifications`:** Unique `dedupe_key` preventing duplicate notifications; cursor-paginated by `(recipient_uid, created_at DESC, id DESC)`.

## 3. Environment Note
Docker, PostgreSQL, and Redis are not installed on this local Windows host (same as M10). `prisma validate` and `prisma generate` run locally; live migration deployment and PostgreSQL concurrency tests must execute in Docker-enabled CI/staging. Automated security/concurrency tests run against the real `SocialService` + guards + contracts with an `InMemorySocialRepository` test adapter in `apps/api/src/social/social.security.spec.ts`.
