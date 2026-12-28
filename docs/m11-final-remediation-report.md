# Milestone 11 — Final Advisory Lock & Transaction Remediation Report

**Date:** 2026-12-26  
**Reference audit:** `docs/m11-advisory-lock-coverage.md`  
**Scope:** Focused P0/P1 remediation of `acceptDuoRequestAtomic()`, `createFriendRequest()`, `createDuoRequest()`, and `deleteBlock()`. No M12 features, messaging, Socket.IO, LiveKit, game backend, or Coin economy work was started.

---

## 1. Exact Files Changed

| File | Summary of Change |
| --- | --- |
| `apps/api/src/social/social.types.ts` | Replaced generic `CreateRequestResult<T>` with discriminated unions `CreateFriendRequestResult` (`"blocked" \| "already_friends" \| "requests_disabled" \| "duplicate_pending"`, plus optional `existing`) and `CreateDuoRequestResult` (`"blocked" \| "not_friends" \| "self_has_duo" \| "target_has_duo" \| "cooldown_active" \| "duplicate_pending"`). |
| `apps/api/src/social/prisma-social.repository.ts` | Added exported `DuoSlotConflictError` sentinel; fixed `acceptDuoRequestAtomic()` rollback defect; wrapped `createFriendRequest()`, `createDuoRequest()`, and `deleteBlock()` in `$transaction` with `lockUidPair()` acquired before mutable reads/writes. |
| `apps/api/src/social/social.service.ts` | Updated `sendFriendRequest()` and `sendDuoRequest()` to map all new discriminated failure reasons (`blocked`, `already_friends`, `requests_disabled`, `not_friends`, `self_has_duo`, `target_has_duo`, `cooldown_active`, `duplicate_pending`) and reuse `createRes.existing` on mutual-request recovery. |
| `apps/api/src/social/social.security.spec.ts` | Updated `InMemorySocialRepository` to mirror the new discriminated unions; added 3 new regression tests covering `DuoSlotConflictError` rollback & unexpected error rethrow, `PrismaSocialRepository` canonical lock-before-read ordering, and service-level locked race outcomes. |
| `apps/api/test/social.postgres.integration.spec.ts` | Added 6 new real PostgreSQL CI scenarios (7 tests total, skipped when `RUN_DB_TESTS !== "1"`): failed Duo slot claim rollback, concurrent `block` vs `createFriendRequest`, concurrent `unfriend` vs `createFriendRequest`, concurrent `endDuo` vs `createDuoRequest`, concurrent `block` vs `createDuoRequest`, and concurrent `unblock` vs `createFriendRequest` (plus existing Duo PK / partial unique index / duplicate block test). |
| `docs/m11-final-remediation-report.md` | This remediation report. |

---

## 2. Transaction Behavior — Before vs. After

### P0 — `acceptDuoRequestAtomic()` Rollback Defect

| Aspect | Before | After |
| --- | --- | --- |
| `P2002` inside `duoActiveSlot.createMany` | Caught **inside** `$transaction` and returned `{ ok: false, reason: "slot_taken" }` normally, allowing Prisma to **commit** the earlier `duoRequest.updateMany` (`accepted`) and `duoRelationship.create` (`active: true`) writes with zero `duo_active_slots` rows. | Throws dedicated `DuoSlotConflictError` sentinel **inside** `$transaction`, forcing PostgreSQL to **roll back** the entire transaction (leaving `duoRequest` `pending`, zero orphan `duo_relationships`, zero partial `duo_active_slots`). |
| Mapping to domain result | Mixed inside the transaction callback. | Outer `try/catch` **outside** `$transaction` catches **only** `DuoSlotConflictError` and returns `{ ok: false, reason: "slot_taken" }`. |
| Unexpected DB errors | Risk of masking or partial commit depending on throw site. | Every non-`DuoSlotConflictError` error rolls back the transaction and is rethrown untouched. |

### P0 — `createFriendRequest()`

| Aspect | Before | After |
| --- | --- | --- |
| Locking | Single `create()` outside `$transaction`; no `lockUidPair()`. | Wrapped in `$transaction`; calls `lockUidPair(tx, senderUid, recipientUid)` **before** any read. |
| Invariant checks | Performed only in `SocialService` prior to insert (vulnerable to concurrent block/unfriend/policy change). | Re-checks bidirectional block, existing friendship, pending request in either direction (returning `existing` for mutual auto-accept), and recipient `friendRequestPolicy === "no_one"` inside the locked transaction. |
| `P2002` handling | Returned bare `{ ok: false, reason: "duplicate_pending" }`. | Caught outside `$transaction`, returns `{ ok: false, reason: "duplicate_pending" }`; service re-reads and handles mutual accept or conflict; all other errors rethrow. |

### P0 — `createDuoRequest()`

| Aspect | Before | After |
| --- | --- | --- |
| Locking | Single `create()` outside `$transaction`; no `lockUidPair()`. | Wrapped in `$transaction`; calls `lockUidPair(tx, senderUid, recipientUid)` **before** any read. |
| Invariant checks | Pre-checked only in `SocialService` (could leave stale pending Duo request after concurrent `endDuo`/`unfriend`/`block`). | Re-checks bidirectional block, friendship, **both** users' UTC cooldowns (`cooldownUntil > now`), active Duo slots (`self_has_duo` / `target_has_duo`), and pending Duo requests inside the locked transaction. |
| `P2002` handling | Returned bare conflict. | Caught outside `$transaction`, maps only `P2002` to `duplicate_pending`; all other errors rethrow. |

### P1 — `deleteBlock()` (`unblockPlayer`)

| Aspect | Before | After |
| --- | --- | --- |
| Locking | Standalone `deleteMany()` outside `$transaction`; no `lockUidPair()`. | Wrapped in `$transaction`; calls `lockUidPair(tx, blockerUid, blockedUid)` **before** deleting only `blockRelationship`. |
| Prior friendships | Never restored. | Still **never** restores prior friendships or cancelled requests. |

#### Documented Linearization: Concurrent `unblock` vs. `sendFriendRequest`

Because both `deleteBlock()` and `createFriendRequest()` acquire `lockUidPair()` in identical ascending UID order (`social:<low>`, then `social:<high>`):

1. If **`createFriendRequest()` acquires the lock first:** it sees the existing block, returns `{ ok: false, reason: "blocked" }` (`404 PLAYER_NOT_FOUND`), and inserts nothing. `deleteBlock()` then removes the block without creating any request or restoring any friendship.
2. If **`deleteBlock()` acquires the lock first:** it removes the block and commits. `createFriendRequest()` then sees no block and no prior friendship, and creates a new `pending` friend request (assuming `friendRequestPolicy !== "no_one"`). The prior friendship is never restored.

---

## 3. Updated Advisory-Lock Coverage Matrix (All 9 Operations)

All 9 operations share the single canonical helper `lockUidPair(tx, uidA, uidB)` in `apps/api/src/social/prisma-social.repository.ts`:

- Uses `orderUidPair(uidA, uidB)` (`a < b ? [a, b] : [b, a]`) so opposite-direction calls never deadlock.
- Locks both individual UIDs via `pg_advisory_xact_lock(hashtextextended('social:' + uid, 0))` inside the write transaction (auto-released on commit/rollback).

| # | Operation / Repository Method | Acquires `lockUidPair`? | Same Tx as Writes? | Acquired Before Mutable Reads? | Status (Code Review) |
| --- | --- | --- | --- | --- | --- |
| 1 | `sendFriendRequest` → `createFriendRequest` | **Yes** | **Yes** (`$transaction`) | **Yes** — first statement | **Remediated** *(live PG NOT RUN)* |
| 2 | `acceptFriendRequest` → `acceptFriendRequestAtomic` | **Yes** | **Yes** (`$transaction`) | Initial `findUnique` gets `senderUid`; block check & conditional `updateMany` run after lock | **Verified** *(live PG NOT RUN)* |
| 3 | `acceptMutualFriendRequest` → `acceptMutualFriendRequestAtomic` | **Yes** | **Yes** (`$transaction`) | **Yes** — first statement | **Verified** *(live PG NOT RUN)* |
| 4 | `removeFriend` → `removeFriendshipAndDuo` | **Yes** | **Yes** (`$transaction`) | **Yes** — first statement | **Verified** *(live PG NOT RUN)* |
| 5 | `blockPlayer` → `createBlockAndCleanup` | **Yes** | **Yes** (`$transaction`) | **Yes** — first statement | **Verified** *(live PG NOT RUN)* |
| 6 | `unblockPlayer` → `deleteBlock` | **Yes** | **Yes** (`$transaction`) | **Yes** — first statement | **Remediated** *(live PG NOT RUN)* |
| 7 | `sendDuoRequest` → `createDuoRequest` | **Yes** | **Yes** (`$transaction`) | **Yes** — first statement | **Remediated** *(live PG NOT RUN)* |
| 8 | `acceptDuoRequest` → `acceptDuoRequestAtomic` | **Yes** | **Yes** (`$transaction`) | Initial `findUnique` gets `senderUid`; all invariant checks, writes & `DuoSlotConflictError` rollback run under lock | **Remediated** *(live PG NOT RUN)* |
| 9 | `endDuo` → `endActiveDuo` | **Yes** | **Yes** (`$transaction`) | Initial `findUnique` gets partner UID; re-reads `currentSlot` under lock before writes | **Verified** *(live PG NOT RUN)* |

---

## 4. Verification Results

### Commands Executed & Passed

| Command | Result | Exit Code |
| --- | --- | --- |
| `prisma validate` (`apps/api`, synthetic local `DATABASE_URL`) | Schema valid | `0` |
| `pnpm contracts:build` | Compiled cleanly | `0` |
| `pnpm contracts:test` | **4 / 4 passed** (0 failed, 0 skipped) | `0` |
| `pnpm api:build` | NestJS build succeeded | `0` |
| `pnpm api:test` | **17 / 17 passed** (0 failed, 0 skipped) — includes 3 new M11 final remediation regression tests | `0` |
| `tsc --noEmit` on `apps/api/test/social.postgres.integration.spec.ts` | Clean strict typecheck | `0` |
| `pnpm test` (root frontend/game/lifecycle/social) | **34 / 34 passed** (0 failed, 0 skipped) | `0` |
| `pnpm typecheck:all` (`root` + `@duoverse/contracts` + `@duoverse/api`) | Clean across all 3 packages | `0` |
| `pnpm lint` (`eslint .`) | Clean (0 errors) | `0` |
| `pnpm build` (`next build` Turbopack) | Production build succeeded (39 routes) | `0` |

> **Note:** During the first run of `pnpm api:test`, new test 17 caught two test-setup oversights (uncleared Bob cooldown from the preceding `forceEndDuoBeforeDuoCreate` assertion, and a simulated `forceBlockBeforeDuoCreate` that did not remove the friendship row like real `createBlockAndCleanup`). Both test setup steps were fixed and `pnpm api:test` re-ran cleanly (**17 / 17 passed**).

### Tests **NOT RUN** (Environment Blocker)

Docker Desktop, PostgreSQL (`psql` / port `5432`), Redis (port `6379`), and Playwright are **not installed** on this Windows host. Therefore, the following suites were **NOT executed** and must NOT be treated as passed until run in Docker-enabled CI:

- All **7** real PostgreSQL concurrency/rollback/advisory-lock tests in `apps/api/test/social.postgres.integration.spec.ts` (`RUN_DB_TESTS=1`).
- Live Redis atomic Lua rate-limiter tests.
- Real browser E2E authentication/social tests against a live NestJS + PostgreSQL + Redis stack.

---

## 5. Remaining Risks & Follow-Ups

1. **Live PostgreSQL MVCC & Lock Verification (High — CI Gate):** In-memory mocks and fake `$transaction` snapshots do not prove PostgreSQL MVCC, `pg_advisory_xact_lock` contention/deadlock freedom, or real `BEFORE INSERT` trigger rollback behavior. Run `social.postgres.integration.spec.ts` in Docker-enabled CI (`RUN_DB_TESTS=1`) before production rollout.
2. **Initial pre-lock UID lookup reads:** `acceptFriendRequestAtomic`, `acceptDuoRequestAtomic`, and `endActiveDuo` perform a single lookup by request ID / actor UID solely to discover the peer UID before calling `lockUidPair()`, then re-verify mutable state under lock. Low risk in practice (24h Duo cooldown + immutable `senderUid`/`recipientUid` on requests), though `endActiveDuo` could additionally lock `social:<actorUid>` first in a future pass if zero-cooldown testing is ever added.
3. **64-bit hash collision note:** `hashtextextended('social:' + uid, 0)` has negligible collision probability ($2^{-64}$), and a collision would only cause extra serialization between two unrelated users — never a safety violation.
4. **Deferred platform items (out of M11 scope):** `OnboardingCompleteGuard` enforcement, Redis-backed `X-Request-Id` idempotency replay protection, and production email provider configuration remain tracked for subsequent milestones.
5. **Non-blocking toolchain warnings:** Node 22 `[MODULE_TYPELESS_PACKAGE_JSON]` warning on native TS tests in root and `packages/contracts`.
