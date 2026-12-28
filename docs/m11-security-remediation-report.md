# Milestone 11 — Security Remediation & Concurrency Hardening Report

**Date:** 2026-12-26  
**Audit reference:** [m11-targeted-security-audit.md](file:///d:/new%20web%20experiment/DuoVerse/docs/m11-targeted-security-audit.md)  
**Scope:** Remediation of all High, Medium, and targeted Low findings from the read-only M11 audit. Zero M12/messaging/Socket.IO/LiveKit/game-backend/Coin/UI redesign changes.

---

## 1. Findings & Remediations

### High Severity [P0]

1. **Duo accept TOCTOU, missing sender cooldown, and blind `catch {}`**
   - **Root cause:** `acceptDuoRequestAtomic` did not re-check friendship, bidirectional block, or cooldowns inside the DB transaction; `sendDuoRequest`/`acceptDuoRequest` checked only `actorUid`'s cooldown; and `catch {}` mapped arbitrary DB failures (including connection drops) to `409 SELF_HAS_DUO`.
   - **Fix applied:** Added deterministic canonical ascending PostgreSQL advisory locks (`lockUidPair` using `pg_advisory_xact_lock(hashtextextended(...))`), re-verified block/friendship/both cooldowns/slots inside the locked `$transaction`, checked **both** `senderUid` and `recipientUid` cooldowns on server UTC time, preserved `duo_active_slots_pkey`, caught **only** Prisma `P2002` (rethrowing all unexpected errors), and caught `P2002` in `createDuoRequest`.
   - **Files changed:** `prisma-social.repository.ts`, `social.service.ts`, `social.types.ts`.
   - **Tests added:** Concurrent Duo requests, sender cooldown rejection, block-vs-Duo acceptance (`404 PLAYER_NOT_FOUND`), unexpected DB error preserved (not masked as `SELF_HAS_DUO`).

2. **Friend request concurrent `P2002` race & missing in-tx block check**
   - **Root cause:** Concurrent A→B / B→A inserts bypassed `findPendingFriendRequestBetween`, letting Prisma `P2002` escape as `500`. `acceptFriendRequestAtomic` / `acceptMutualFriendRequestAtomic` did not re-check blocks inside the transaction.
   - **Fix applied:** Caught `P2002` in `createFriendRequest` returning `{ ok: false, reason: "duplicate_pending" }`; `sendFriendRequest` re-reads relationship state and auto-accepts if a reverse pending request won the race, or returns `409 REQUEST_ALREADY_PENDING`. Added `lockUidPair` + in-transaction `txIsBlockedEitherWay` inside both accept transactions.
   - **Files changed:** `prisma-social.repository.ts`, `social.service.ts`, `social.types.ts`.
   - **Tests added:** Simulated `P2002` reverse mutual conflict auto-accept and block-vs-Friend acceptance returning `404 PLAYER_NOT_FOUND` with zero friendship created.

### Medium Severity [P1]

3. **Pending Duo requests hardcoded `presence: "online"` & fabricated live presence**
   - **Root cause:** `getDuoOverview` passed `true` unconditionally into `toPlayerCard`; `toPlayerCard` fabricated `"online"` prior to M12 live presence.
   - **Fix applied:** Removed fabricated `"online"` presence (`presence` stays omitted/`undefined` until M12); `listFriends` uses neutral `"Your Duo"` / `"Friend"` note.
   - **Files changed:** `social.service.ts`.
   - **Tests added:** Verified `presence === undefined` across stranger profile, friend profile, and pending Duo requests.

4. **`getPublicProfile` leaked `hasOtherDuo` to strangers**
   - **Root cause:** `hasOtherDuo` was projected unconditionally even when `relationship === "none"`.
   - **Fix applied:** Moved `hasOtherDuo` (and `findActiveDuoForUser` lookup) strictly inside the `canSeePrivate` (`self | friend | duo*`) projection.
   - **Files changed:** `social.service.ts`.
   - **Tests added:** Asserted `hasOtherDuo === undefined` for strangers and `hasOtherDuo === true` for friends.

5. **`searchPlayers` applied `take: limit` before block/privacy filtering & inconsistent suspension checks**
   - **Root cause:** `searchUsersByNickname` used `suspendedAt: null` and `take: limit` before filtering blocked/non-findable users; exact-UID search & `getPublicProfile` did not exclude actively suspended users.
   - **Fix applied:** Implemented `searchEligibleUsers` pushing privacy (`findableByNickname`), bidirectional block exclusions, and UTC active-suspension checks (`suspendedAt IS NULL OR suspendedUntil <= now`) into the DB query **before** `take: limit`. Applied identical `isUserCurrentlySuspended` check to exact-UID search and `getPublicProfile`.
   - **Files changed:** `social.constants.ts`, `prisma-social.repository.ts`, `social.service.ts`.
   - **Tests added:** Search pagination with excluded hidden/blocked records before `limit`, active suspension hidden across nickname/UID/profile, expired temporary suspension visible.

6. **Duplicate block TOCTOU `P2002` & over-broad notification deletion**
   - **Root cause:** `createBlockAndCleanup` used `findUnique` → `create` (raceable to `P2002` `500`) and deleted all notifications between the pair.
   - **Fix applied:** Locked pair via `lockUidPair`, caught `P2002` → `false` (`409 ALREADY_BLOCKED`), restricted deletion to actionable `type IN ('friend_request', 'room_invite')` (preserving historical notifications such as `friend_accepted`), confirmed Duo cleanup + 24h cooldown + active-slot release, and verified unblock never restores friendships.
   - **Files changed:** `prisma-social.repository.ts`.
   - **Tests added:** Duplicate block returns `409 ALREADY_BLOCKED`; historical `friend_accepted` kept while `room_invite` removed; active Duo released + cooldown set; unblock does not restore friendship.

7. **Unvalidated `:id` UUID params, `GET /me/reports?limit=`, and `P2002`/`P2023` error handling**
   - **Root cause:** `:id` route params bypassed UUID validation; `GET /me/reports` bypassed Zod; `GlobalExceptionFilter` did not translate `P2002`/`P2023`.
   - **Fix applied:** Added `UuidParamSchema` on friend-request, Duo-request, and notification `:id` routes; validated `GET /me/reports` with `CursorPaginationQuerySchema`; added safe `P2002` (`409 INVALID_STATE_TRANSITION`) and `P2023` (`400 VALIDATION_ERROR`) mapping in `GlobalExceptionFilter`; explicitly documented `X-Request-Id` as correlation/logging only (not replay idempotency).
   - **Files changed:** `social.controllers.ts`, `global-exception.filter.ts`.
   - **Tests added:** Invalid UUID on `accept` & `markRead`, `limit: 100` on `GET /me/reports` returning `400 VALIDATION_ERROR`.

### Low Severity [P2] Consistency Fixes

8. **SQL Foreign Keys referencing `users(uid)` & `SocialAuditEvent`**
   - **Fix applied:** Added follow-up migration [20261226020000_m11_remediation_fks_and_audit/migration.sql](file:///d:/new%20web%20experiment/DuoVerse/apps/api/prisma/migrations/20261226020000_m11_remediation_fks_and_audit/migration.sql) and updated `schema.prisma` with **`ON DELETE RESTRICT`** foreign keys on `friendships`, `friend_requests`, `duo_relationships`, `duo_requests`, `block_relationships`, `reports`, and `notifications` (preventing silent cascade-deletion of moderation or historical records) plus `social_audit_events` for report submission auditing.
9. **Transactional report deduplication & audit event:** Implemented `submitReportAtomic` with `lockUidPair`, dedupe check, `report_submitted` audit row, and atomic optional `alsoBlock`.
10. **Idempotent `markNotificationRead`:** Owned already-read notifications return `200 { read: true }` instead of `404`; foreign/missing notifications still return `404`.
11. **Concurrency-safe notification dedupe:** Replaced Prisma `upsert` with `createMany({ skipDuplicates: true })` (`INSERT ... ON CONFLICT DO NOTHING`) + `findUnique`.
12. **Keyset cursor pagination:** Added opaque base64url `{ createdAt, id }` cursor pagination (`encodeCursor`/`decodeCursor`) and supporting DB indexes on `notifications` and `reports`.

---

## 2. Verification Results

### Executed & Passing Locally
- `prisma validate` & `prisma generate` → **exit `0`** (Prisma Client `v6.19.3`)
- `pnpm contracts:build` → **exit `0`** | `pnpm contracts:test` → **4/4 passed**
- `pnpm api:build` → **exit `0`** (`nest build`)
- `pnpm api:test` → **exit `0`** (**14/14 passed** — 5 M11 remediation security/concurrency + 5 M10 auth security + 2 env + 2 health)
- `pnpm test` → **exit `0`** (**34/34 passed**)
- `pnpm typecheck:all` → **exit `0`** (web + contracts + api)
- `pnpm lint` → **exit `0`** (0 errors, 0 warnings)
- `pnpm build` → **exit `0`** (**39 Next.js routes**)

### NOT RUN Locally (Environment Blockers — Do Not Treat as Passed)
- **CI PostgreSQL integration suite:** [social.postgres.integration.spec.ts](file:///d:/new%20web%20experiment/DuoVerse/apps/api/test/social.postgres.integration.spec.ts) was created and typechecked cleanly, **but NOT RUN** locally because Docker and PostgreSQL (`5432`) are unavailable on this Windows host.
  - Run in Docker-enabled CI after `prisma migrate deploy`:
    `RUN_DB_TESTS=1 DATABASE_URL="postgresql://..." pnpm --filter @duoverse/api exec node --test dist-test/test/social.postgres.integration.spec.js`
- **Live Redis rate-limiter tests:** **NOT RUN** locally (Redis `6379` unavailable).
- **Remaining low item (explicitly deferred):** `OnboardingCompleteGuard` on social routes and Redis-backed `X-Request-Id` idempotency replay caching remain deferred until M12/API wiring.
