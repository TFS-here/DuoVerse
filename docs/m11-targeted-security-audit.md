# Milestone 11 — Targeted Security Audit (Read-Only)

**Audit date:** 2026-12-26  
**Scope:** Strict read-only inspection of actual M11 source files and SQL migration (`apps/api/src/social/*`, `apps/api/prisma/migrations/20261226010000_m11_social_foundation/migration.sql`, `apps/api/src/auth/auth.guards.ts`).  
**Files modified during audit:** None (report only).  
**Live infrastructure note:** Docker, PostgreSQL (`5432`), and Redis (`6379`) are **not installed** on this host. Passing in-memory tests in `social.security.spec.ts` do **not** prove PostgreSQL lock behavior, isolation-level serialization, constraint enforcement, or Redis atomicity.

---

## Summary by Severity

| Severity | Count | Key Items |
| --- | --- | --- |
| **Critical** | 0 | None found in inspected code (pending live DB validation of constraints) |
| **High** | 2 | (1) `acceptDuoRequestAtomic` TOCTOU (block/friendship/sender-cooldown not re-verified inside tx + blind `catch {}` mapping); (2) `sendFriendRequest` concurrent creation leaves unhandled `P2002` (`500`) + missing in-tx block check in `acceptFriendRequestAtomic` |
| **Medium** | 5 | (1) Pending Duo requests leak `presence: "online"` ignoring `showOnlineStatus`; (2) `getPublicProfile` exposes `hasOtherDuo` to non-friends; (3) `searchPlayers` applies `take: limit` before block/privacy filtering & stale `suspendedAt` check; (4) `createBlockAndCleanup` TOCTOU `P2002` & non-request notification deletion; (5) Unvalidated `:id` UUID params & `GET /me/reports` `limit` + missing `X-Request-Id` idempotency persistence |
| **Low** | 5 | (1) Missing SQL `FOREIGN KEY`s to `users(uid)` on 7 tables; (2) `OnboardingCompleteGuard` omitted on social endpoints; (3) `submitReport` dedupe race & no report audit event; (4) `markNotificationRead` non-idempotent on already-read owned notification; (5) `createNotification` Prisma `upsert` `P2002` edge case + cursor pagination stubbed at page 1 |
| **No issue found** | — | Report DTO confidentiality (`toMyReportDto`), `CsrfOriginGuard`/`AuthGuard`/`AccountStatusGuard` coverage on all 8 social controllers, `duo_active_slots` PK schema design, `notification` recipient ownership filtering |

---

## Area 1 — Duo Exclusivity Under Concurrent Requests

- **Files & functions:**
  - `apps/api/prisma/migrations/20261226010000_m11_social_foundation/migration.sql` (`duo_relationships`, `duo_active_slots`, `duo_requests`, `duo_cooldowns`)
  - `apps/api/src/social/prisma-social.repository.ts`: `acceptDuoRequestAtomic` (L346–374), `endActiveDuo` (L390–408), `createDuoRequest` (L342–344)
  - `apps/api/src/social/social.service.ts`: `sendDuoRequest` (L358–410), `acceptDuoRequest` (L412–450), `endDuo` (L472–484)
- **Actual behavior:**
  - `duo_active_slots` uses `user_uid` as its **PRIMARY KEY**. Inside `acceptDuoRequestAtomic`, a Prisma `$transaction` atomically claims `duo_requests.status = 'pending' → 'accepted'`, inserts `duo_relationships`, and calls `duoActiveSlot.createMany` for both UIDs.
  - Pre-checks in `social.service.ts` (`assertInteractionAllowed`, `areFriends`, `myCooldown`, `findActiveDuoForUser`) execute **outside** the transaction.
- **Protection layer:**
  - **One active Duo per user:** Database constraint (`duo_active_slots_pkey`) + transaction.
  - **Pending pair uniqueness:** Database partial unique index (`duo_requests_pending_pair_key`) + `CHECK (sender_uid <> recipient_uid)`.
  - **Friendship, block status, and cooldown:** **Application-level only** (outside tx).
- **Security / concurrency weaknesses:**
  1. **[HIGH] TOCTOU between service pre-checks and `acceptDuoRequestAtomic`:** If `sender` unfriends or blocks `recipient` concurrently while `recipient` calls `acceptDuoRequest`, the service-level `assertInteractionAllowed` / `areFriends` checks may pass before the block/unfriend commits, and `acceptDuoRequestAtomic` does **not** re-check `friendships`, `block_relationships`, or `duo_cooldowns` inside the transaction.
  2. **[HIGH] Blind `catch {}` in `acceptDuoRequestAtomic` (L371–373):** Catches **every** exception (including connection drops, serialization errors, timeouts) and returns `{ ok: false, reason: "slot_taken" }`, which maps to misleading `409 SELF_HAS_DUO` instead of checking Prisma `P2002`.
  3. **[HIGH] Sender cooldown not checked:** Both `sendDuoRequest` (L383) and `acceptDuoRequest` (L422) check only `actorUid`'s cooldown (`myCooldown`), never `partnerUid` / `req.senderUid`'s cooldown.
  4. **Unhandled `P2002` in `createDuoRequest`:** Two concurrent `POST /duo/requests` calls bypass `findPendingDuoRequestBetween` and raise raw Prisma `P2002` (`500`).
- **Existing tests:** `social.security.spec.ts` covers non-friend rejection, concurrent `acceptDuoRequest` against `InMemorySocialRepository`, and `actorUid` 24h cooldown.
- **Missing tests:** Real PostgreSQL concurrent `INSERT` into `duo_active_slots`, sender-cooldown enforcement, concurrent `block`/`unfriend` vs `acceptDuo`, concurrent `POST /duo/requests`, non-`P2002` DB error propagation.
- **Cannot verify without live PostgreSQL:** True MVCC behavior of `duo_active_slots_pkey` and partial unique index `duo_requests_pending_pair_key` under parallel transactions.

---

## Area 2 — Friend Request Duplication & Concurrent Acceptance

- **Files & functions:**
  - `migration.sql`: `friendships`, `friend_requests` (`friend_requests_pending_pair_key`, `friendships_ordered_pair_check`, `friend_requests_no_self_check`)
  - `prisma-social.repository.ts`: `createFriendRequest` (L266–268), `acceptFriendRequestAtomic` (L270–289), `acceptMutualFriendRequestAtomic` (L291–306), `resolveFriendRequest` (L308–322)
  - `social.service.ts`: `sendFriendRequest` (L218–277), `acceptFriendRequest` (L279–299), `declineFriendRequest` (L301–310), `cancelFriendRequest` (L312–320)
- **Actual behavior:**
  - `friendships` canonicalizes pairs (`orderUidPair`: `userLowUid < userHighUid`) with a `UNIQUE` index and SQL `CHECK`.
  - `friend_requests` enforces one pending request per unordered pair via a partial unique index `WHERE status = 'pending'`.
  - `acceptFriendRequestAtomic` runs inside `$transaction`, verifies `recipientUid` & `status === 'pending'`, claims atomically via `updateMany({ where: { id, status: 'pending' } })`, and `upsert`s `friendships`.
- **Protection layer:**
  - Duplicate friendships / reversed pairs: Database constraint (`UNIQUE` + `CHECK`) + transaction.
  - Duplicate pending requests: Database partial unique index.
  - Concurrent accept claim: Transaction + conditional `updateMany`.
  - Mutual auto-accept & block check: Application-level pre-check + transaction on claim.
- **Security / concurrency weaknesses:**
  1. **[HIGH] Unhandled `P2002` race on `sendFriendRequest`:** When A→B and B→A fire concurrently (or A double-clicks without idempotency), both pass `findPendingFriendRequestBetween`, both call `createFriendRequest`, and PostgreSQL rejects the second with `P2002` → unhandled `500 INTERNAL_ERROR` instead of returning `409 REQUEST_ALREADY_PENDING` or auto-accepting the mutual request.
  2. **[HIGH] Missing in-transaction block check on `acceptFriendRequestAtomic` / `acceptMutualFriendRequestAtomic`:** A concurrent `block` could race with `accept` at PostgreSQL `READ COMMITTED`, briefly creating a `friendship` after the block check passed.
- **Existing tests:** `social.security.spec.ts` covers duplicate send, mutual auto-accept, concurrent accept (in-memory), and silent decline.
- **Missing tests:** Real PostgreSQL concurrent mutual `POST /friend-requests` (A→B vs B→A), double-click `POST /friend-requests`, concurrent `block` vs `acceptFriendRequest`, `unfriend` + re-request cycle.
- **Cannot verify without live PostgreSQL:** Partial unique index `LEAST/GREATEST` enforcement and `friendship.upsert` behavior under parallel transactions.

---

## Area 3 — Bidirectional Blocking Across All Relevant API Endpoints

- **Files & functions:**
  - `migration.sql`: `block_relationships` (`UNIQUE(blocker_uid, blocked_uid)`, `CHECK (blocker_uid <> blocked_uid)`)
  - `prisma-social.repository.ts`: `isBlockedEitherWay` (L88–99), `createBlockAndCleanup` (L109–169), `deleteBlock` (L171–176)
  - `social.service.ts`: `assertInteractionAllowed` (L89–106), `searchPlayers`, `getPublicProfile`, `listFriends`, `listFriendRequests`, `sendFriendRequest`, `getDuoOverview`, `sendDuoRequest`, `acceptDuoRequest`, `blockPlayer`, `unblockPlayer`
- **Actual behavior:**
  - `assertInteractionAllowed` checks `isBlockedEitherWay` and throws identical `404 PLAYER_NOT_FOUND` for both missing users and blocked users (either direction).
  - `createBlockAndCleanup` atomically creates the block, removes friendship, cancels pending friend/Duo requests, ends active Duo (clearing `duo_active_slots` + writing 24h cooldowns for both), and deletes notifications between the two UIDs.
- **Protection layer:**
  - No self-block & duplicate block: Database constraint (`CHECK` + `UNIQUE`).
  - Enforcement on endpoints: Application-level (`assertInteractionAllowed` / `isBlockedEitherWay`).
- **Security / concurrency weaknesses:**
  1. **[MEDIUM] `createBlockAndCleanup` TOCTOU:** Checks `findUnique` then `create` without catching `P2002`, so concurrent identical `POST /blocks` calls throw `500` instead of `409 ALREADY_BLOCKED`.
  2. **[MEDIUM] Over-broad notification deletion:** `tx.notification.deleteMany` deletes **all** notifications between blocker/blocked (including historical non-request items like `friend_accepted`), not just actionable requests/invites.
  3. **[HIGH — cross-ref Area 1/2] `acceptFriendRequest` does not call `assertInteractionAllowed`:** Relies solely on `createBlockAndCleanup` having cancelled pending requests.
  4. **Room joining / game invites / messaging:** Not implemented yet (M12+), so `assertInteractionAllowed` is ready and exported from `SocialModule` but not yet wired into rooms/chat.
- **Existing tests:** `social.security.spec.ts` verifies identical `404 PLAYER_NOT_FOUND` in both directions on `getPublicProfile`, `assertInteractionAllowed`, and empty `searchPlayers`.
- **Missing tests:** `POST /blocks` concurrent duplicate, blocking an active Duo member (verifying cooldown + slot release), unblocking (verifying prior friendship does not silently restore), `acceptFriendRequest` immediately after/during block.

---

## Area 4 — Privacy Leakage Through Player Search & Profile Responses

- **Files & functions:**
  - `prisma-social.repository.ts`: `searchUsersByNickname` (L45–54), `getPrivacySettings` (L56–59)
  - `social.service.ts`: `searchPlayers` (L127–151), `getPublicProfile` (L153–176), `listFriends` (L180–202), `listFriendRequests` (L204–224), `getDuoOverview` (L315–356)
- **Actual behavior:**
  - `getPublicProfile` omits `bio` and `stats` for strangers (non-friends) and respects `showOnlineStatus`.
  - `searchPlayers` excludes blocked users and hides `findableByNickname === false` users from nickname searches (while keeping exact UID lookups working unless blocked).
- **Security / privacy weaknesses:**
  1. **[MEDIUM] `getDuoOverview` hardcodes `presence: "online"` (L340–346):** For pending Duo requests, `toPlayerCard(peer, true)` **ignores** `peer`'s `showOnlineStatus === false` setting!
  2. **[MEDIUM] `getPublicProfile` leaks `hasOtherDuo` to strangers (L171–175):** Returns `hasOtherDuo: true/false` even when `relationship === "none"`, leaking whether a target has a Duo partner to any player who knows their UID.
  3. **[MEDIUM] `searchPlayers` paginates (`take: limit`) BEFORE privacy/block filtering:** Blocked or non-findable users consume slots in the DB query, causing fewer than `limit` (or `0`) results to return when eligible matches exist past row `limit`, and indirectly hinting that rows were filtered.
  4. **[MEDIUM] Stale `suspendedAt: null` filter in `searchUsersByNickname`:** Does not compare `suspendedUntil <= now` (expired temporary suspensions stay permanently hidden from search). Meanwhile, `getPublicProfile` and exact-UID `searchPlayers` do **not** check suspension at all.
  5. **[LOW] Static `presence: "online"` placeholder:** `toPlayerCard(..., true)` fabricates `"online"` whenever `showOnlineStatus === true` because live Redis/Socket.IO presence arrives in M12.
- **Existing tests:** `social.security.spec.ts` checks `bio`/`stats` omitted for strangers and `findableByNickname: false` hidden from nickname search while reachable by exact UID.
- **Missing tests:** `showOnlineStatus: false` across `listFriends`, `listFriendRequests`, `getPublicProfile`, and `getDuoOverview`; `hasOtherDuo` stranger restriction; search pagination under heavy block/hidden ratios; expired vs active temporary suspensions.

---

## Area 5 — Report Confidentiality & Moderator-Only Fields

- **Files & functions:**
  - `migration.sql`: `reports` (`CHECK (reporter_uid <> target_uid)`)
  - `prisma-social.repository.ts`: `findRecentReport`, `createReport`, `listReportsByReporter`
  - `social.service.ts`: `toMyReportDto` (L56–65), `submitReport` (L488–529), `listMyReports` (L531–535)
  - `social.controllers.ts`: `ReportsController` (L200–217)
- **Actual behavior:**
  - `toMyReportDto` strictly projects `{ id, targetUid, reason, status, createdAtIso }`.
  - No endpoint exposes reports to the target (`reported`) player.
- **Protection layer:**
  - Self-report prevention: Database `CHECK` + application check.
  - Confidentiality: Application DTO projection (`toMyReportDto`).
- **Security / concurrency weaknesses:**
  - **NO confidentiality leak found** on `moderatorNote`, `assignedToUid`, `note`, or `reporterUid`.
  1. **[LOW] Non-transactional duplicate-report window:** `findRecentReport` + `createReport` are separate queries; concurrent rapid submissions bypass the 10-minute dedupe check.
  2. **[LOW] Missing report-submission audit record:** `submitReport` does not record an audit event row (only auth currently writes `authentication_audit_events`).
- **Existing tests:** `social.security.spec.ts` asserts `moderatorNote`, `assignedToUid`, and `reporterUid` are absent from returned `MyReportDTO`, and rapid duplicate throws `DUPLICATE_REPORT_RECENT`.
- **Missing tests:** Reported user (`bob`) calling `GET /me/reports` never sees `alice`'s report; concurrent duplicate report submission; `alsoBlock: true` rollback/cleanup verification.

---

## Area 6 — Transaction Safety & Database Constraints

- **Files & functions:** `apps/api/prisma/schema.prisma`, `migration.sql`, `prisma-social.repository.ts`
- **Strong constraints already present:**
  - `friendships_ordered_pair_check` (`user_low_uid < user_high_uid`) + `UNIQUE(user_low_uid, user_high_uid)`
  - `friend_requests_no_self_check` + partial unique index `friend_requests_pending_pair_key`
  - `duo_requests_no_self_check` + partial unique index `duo_requests_pending_pair_key`
  - `duo_active_slots_pkey` (`user_uid PRIMARY KEY`)
  - `block_relationships_no_self_check` + `UNIQUE(blocker_uid, blocked_uid)`
  - `reports_no_self_check`
  - `notifications_dedupe_key_key` (`UNIQUE`)
  - All timestamps use `TIMESTAMPTZ(3)` (UTC).
- **Weaknesses found:**
  1. **[LOW] Missing SQL `FOREIGN KEY` constraints referencing `users(uid)`:** `friendships`, `friend_requests`, `duo_relationships`, `duo_requests`, `block_relationships`, `reports`, and `notifications` lack `FOREIGN KEY` constraints to `users(uid)` (only `duo_active_slots`, `duo_cooldowns`, and `user_privacy_settings` define them). Hard-deleting a user outside app cleanup could leave orphan UIDs.
  2. **[MEDIUM] Prisma `P2002` error translation missing globally:** Concurrent inserts hitting partial unique indexes (`friend_requests_pending_pair_key`, `duo_requests_pending_pair_key`, `block_relationships_blocker_uid_blocked_uid_key`) surface as `500 INTERNAL_ERROR` unless caught specifically by error code `P2002`.
  3. **[HIGH — cross-ref Area 1] Blind `catch {}` in `acceptDuoRequestAtomic` masks DB/network errors as `409 SELF_HAS_DUO`.**
  4. **Cannot verify without live PostgreSQL:** Migration SQL syntax execution (`prisma migrate deploy`), partial index expressions, `CHECK` constraints, and Prisma transaction behavior under `READ COMMITTED` vs `SERIALIZABLE`.

---

## Area 7 — Authorization & CSRF Guards on Every Social Endpoint

- **Files & functions:** `apps/api/src/social/social.controllers.ts`, `apps/api/src/auth/auth.guards.ts`
- **Controller-by-controller check:**

| Controller / Route | `CsrfOriginGuard` | `AuthGuard` | `AccountStatusGuard` | `EmailVerifiedGuard` | Notes |
| --- | --- | --- | --- | --- | --- |
| `PlayersController` (`GET /players/search`, `GET /players/:uid`) | Class-level | Class-level | Class-level | No (read) | `uid` validated with `UidSchema` |
| `FriendsController` (`GET /friends`, `DELETE /friends/:uid`) | Class-level | Class-level | Class-level | No | `uid` validated with `UidSchema` |
| `FriendRequestsController` (`GET`, `POST`, `POST :id/accept`, `POST :id/decline`, `DELETE :id`) | Class-level | Class-level | Class-level | `POST` & `accept` | `:id` **not** UUID-validated |
| `DuoController` (`GET`, `POST requests`, `accept`, `decline`, `DELETE`, `POST end`) | Class-level | Class-level | Class-level | `POST requests` & `accept` | `:id` **not** UUID-validated |
| `BlocksController` (`GET`, `POST`, `DELETE :uid`) | Class-level | Class-level | Class-level | No (safety) | `uid` validated with `UidSchema` |
| `ReportsController` (`POST /reports`, `GET /me/reports`) | Class-level | Class-level | Class-level | `POST /reports` | `GET /me/reports` `limit` not Zod-validated |
| `NotificationsController` (`GET`, `POST read-all`, `POST :id/read`) | Class-level | Class-level | Class-level | No | `:id` **not** UUID-validated |
| `SettingsController` (`GET /me/settings`, `PATCH /me/settings`) | Class-level | Class-level | Class-level | No | `.strict()` blocks `notifyModerationLockedOn` |

- **Protection findings:**
  - **NO missing auth or CSRF guard found:** All 8 controllers enforce `CsrfOriginGuard` (Origin allowlist + HMAC session-bound `dv_csrf` on `POST`/`PATCH`/`DELETE`), `AuthGuard` (opaque `HttpOnly` cookie session), and `AccountStatusGuard` (`403 ACCOUNT_SUSPENDED`).
  - **[MEDIUM] Missing UUID validation on `:id` params:** Passing a non-UUID string to `/friend-requests/:id/*`, `/duo/requests/:id/*`, or `/notifications/:id/read` reaches PostgreSQL `@db.Uuid` and can raise Prisma `P2023` (`500`) instead of `400 VALIDATION_ERROR`.
  - **[MEDIUM] Missing `limit` Zod validation on `GET /me/reports`:** `limit ? Number(limit) : undefined` silently clamps out-of-range values instead of returning `400 VALIDATION_ERROR`.
  - **[MEDIUM] Missing `X-Request-Id` idempotency store:** Mutation endpoints accept `X-Request-Id` for logging/correlation, but Redis replay deduplication is not yet wired.
  - **[LOW] `OnboardingCompleteGuard` not applied:** Verified users who haven't picked a nickname can send requests labeled `"Player"`.
- **Existing tests:** Guards verified in `auth.security.spec.ts`; controllers themselves have no HTTP-level NestJS Supertest integration tests yet.

---

## Area 8 — Notification Ownership & Deduplication

- **Files & functions:**
  - `migration.sql`: `notifications` (`notifications_dedupe_key_key` UNIQUE)
  - `prisma-social.repository.ts`: `createNotification` (L468–505), `listNotifications` (L507–521), `markNotificationRead` (L523–529), `markAllNotificationsRead` (L531–536)
  - `social.service.ts`: `listNotifications` (L539–561), `markNotificationRead` (L563–575), `markAllNotificationsRead` (L577–580)
- **Actual behavior:**
  - `listNotifications`, `markNotificationRead`, and `markAllNotificationsRead` scope every query strictly by `recipientUid = req.auth.user.uid`.
  - `createNotification` uses `dedupeKey` with DB-level `UNIQUE` index and `upsert` (`update: {}`).
- **Weaknesses found:**
  - **NO ownership leak found.**
  1. **[LOW] `markNotificationRead` returns `404` on already-read own notification (L523–529):** Because `where` includes `readAt: null`, retrying a mark-read call on your own already-read notification returns `404 NOTIFICATION_NOT_FOUND` instead of idempotent `200`.
  2. **[LOW] Prisma `upsert` race under PostgreSQL `READ COMMITTED`:** Concurrent `createNotification` calls sharing the same `dedupeKey` can occasionally raise `P2002` in PostgreSQL; prefer `createMany({ skipDuplicates: true })` / `INSERT ... ON CONFLICT DO NOTHING`.
  3. **[LOW] Cursor pagination stubbed:** `listNotifications` always returns `nextCursor: null` (page 1 only).
- **Existing tests:** `social.security.spec.ts` checks `dedupeKey` deduplication and cross-user `markNotificationRead` returning `404 NOTIFICATION_NOT_FOUND`.
- **Missing tests:** `markAllNotificationsRead` scoping (does not affect other users), `filter=unread` vs `filter=all`, idempotent replay on already-read own notification, live PostgreSQL concurrent `dedupeKey` insert.

---

## Live Infrastructure Honesty Statement

Because Docker, PostgreSQL, and Redis are **not installed** in this environment, **none** of the following could be verified empirically:
- PostgreSQL `migration.sql` execution, partial unique indexes, `CHECK` constraints, and `duo_active_slots` primary-key collision handling.
- Concurrent multi-connection transaction behavior (`READ COMMITTED` vs `SERIALIZABLE`, deadlocks, `P2002` / `P2023` error codes).
- Live Redis Lua rate-limiter atomicity and multi-instance behavior across social endpoints.
