# Milestone 11 — PostgreSQL Advisory-Lock Coverage Verification (Read-Only)

**Date:** 2026-12-26  
**Scope:** Strictly read-only inspection of `lockUidPair()` and all 9 social mutation operations in `apps/api/src/social/prisma-social.repository.ts` and `apps/api/src/social/social.service.ts`.  
**Source files modified:** None (report only).  
**Live PostgreSQL status:** Not installed on this Windows host — **no lock serialization test has executed against real PostgreSQL yet.**

---

## 1. Lock Helper & Key Derivation Audit

**Location:** `apps/api/src/social/prisma-social.repository.ts:51-57`

```ts
async function lockUidPair(tx: TxClient, uidA: string, uidB: string): Promise<void> {
  const [low, high] = orderUidPair(uidA, uidB);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`social:${low}`}, 0))`;
  if (high !== low) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`social:${high}`}, 0))`;
  }
}
```

- **Consistent key derivation:** **YES** — every locked operation calls the single `lockUidPair()` helper using `hashtextextended('social:' + uid, 0)`.
- **Consistent UID ordering:** **YES** — uses `orderUidPair(uidA, uidB)` (`a < b ? [a, b] : [b, a]`), matching `friendships`/`duo_relationships` canonical ordering and preventing A–B vs B–A deadlocks.
- **Per-UID locking strength:** Locks **both individual UIDs** (`social:<low>`, then `social:<high>`) rather than only a pair key, so competing operations sharing one user (e.g., `acceptDuo(A, B)` vs `acceptDuo(A, C)` vs `endDuo(A, B)`) serialize cleanly.
- **Transaction scope:** Uses `pg_advisory_xact_lock`, released automatically on commit or rollback (no leaked session locks on pooled connections).

---

## 2. Operation-by-Operation Classification

> **Update (2026-12-26):** Remediated by [m11-final-remediation-report.md](file:///d:/new%20web%20experiment/DuoVerse/docs/m11-final-remediation-report.md). All 9 operations now acquire `lockUidPair()` inside their write transaction, and `acceptDuoRequestAtomic()` throws `DuoSlotConflictError` inside `$transaction` to force full rollback on `P2002`. Live PostgreSQL verification remains **NOT RUN** on this host.

| # | Operation / Repository Method | Acquires `lockUidPair`? | Same Tx as Writes? | Acquired Before Stale Reads? | Can Competing Op Bypass Lock? | DB Invariants Preserved? | Classification |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `sendFriendRequest` → `createFriendRequest` | **Yes** | **Yes** (`$transaction`) | **Yes** — first statement | No (for locked pair ops) | **Yes** (re-checks block, friendship, pending request, policy; handles `P2002`) | **VERIFIED** *(needs live PG test)* |
| 2 | `acceptFriendRequest` → `acceptFriendRequestAtomic` | **Yes** | **Yes** (`$transaction`) | Reads `initial` before lock to get `senderUid`; re-checks block & claims `status='pending'` **after** lock | No | **Yes** (`txIsBlockedEitherWay` + conditional `updateMany` + `friendships` unique/CHECK) | **VERIFIED** *(needs live PG test)* |
| 3 | `acceptMutualFriendRequest` → `acceptMutualFriendRequestAtomic` | **Yes** | **Yes** (`$transaction`) | **Yes** — lock is the very first statement | No | **Yes** | **VERIFIED** *(needs live PG test)* |
| 4 | `removeFriend` (`unfriend`) → `removeFriendshipAndDuo` | **Yes** | **Yes** (`$transaction`) | **Yes** — lock is the very first statement | No | **Yes** (cancels pending Duo reqs, releases `duo_active_slots`, writes 24h cooldowns) | **VERIFIED** *(needs live PG test)* |
| 5 | `blockPlayer` → `createBlockAndCleanup` | **Yes** | **Yes** (`$transaction`) | **Yes** — lock is the very first statement | No | **Yes** (`P2002` handled; removes friendship/Duo/pending reqs/actionable notifications) | **VERIFIED** *(needs live PG test)* |
| 6 | `unblockPlayer` → `deleteBlock` | **Yes** | **Yes** (`$transaction`) | **Yes** — first statement | No | **Yes** — never restores prior friendships | **VERIFIED** *(needs live PG test)* |
| 7 | `sendDuoRequest` → `createDuoRequest` | **Yes** | **Yes** (`$transaction`) | **Yes** — first statement | No (for locked pair ops) | **Yes** (re-checks block, friendship, both cooldowns, active slots, pending requests; handles `P2002`) | **VERIFIED** *(needs live PG test)* |
| 8 | `acceptDuoRequest` → `acceptDuoRequestAtomic` | **Yes** | **Yes** (`$transaction`) | Reads `initial` before lock to get `senderUid`; re-verifies all invariants **after** lock | No | **Yes** (`DuoSlotConflictError` sentinel forces full rollback on `P2002`, caught outside `$transaction`) | **VERIFIED** *(needs live PG test)* |
| 9 | `endDuo` → `endActiveDuo` | **Yes** | **Yes** (`$transaction`) | Reads `slot` before lock to get partner UID, **then re-reads `currentSlot` under lock** | Minimal theoretical partner-switch window between initial read and lock (mitigated by 24h cooldown) | **Yes** (releases both `duo_active_slots`, sets both cooldowns) | **VERIFIED** *(needs live PG test)* |

---

## 3. Focused Race-Condition Review

1. **Concurrent `unfriend` vs `acceptDuoRequest`:** **Serialized safely.** Both acquire `lockUidPair(tx, low, high)`. If `unfriend` wins, `acceptDuoRequestAtomic` sees no `friendship` row inside its locked tx and returns `not_friends`. If `acceptDuo` wins, `removeFriendshipAndDuo` sees the new `activeDuo`, deactivates it, deletes `duo_active_slots`, and sets 24h cooldowns.
2. **Concurrent `block` vs `acceptFriendRequest` / `acceptMutualFriendRequest`:** **Serialized safely.** Both acquire `lockUidPair`. If `block` wins, `accept*` sees `txIsBlockedEitherWay === true` and returns `"blocked"` (`404 PLAYER_NOT_FOUND`). If `accept*` wins, `createBlockAndCleanup` runs next and removes the friendship immediately.
3. **Concurrent `block` vs `acceptDuoRequest`:** **Serialized safely** for the same reason (`txIsBlockedEitherWay` + `duo_requests` cancellation).
4. **Concurrent `endDuo` vs `sendDuoRequest`:** **NOT serialized.** Because `createDuoRequest` does not acquire `lockUidPair`, a concurrent `endDuo` can finish writing the 24h cooldown while `sendDuoRequest` slips in and inserts a `pending` `duo_requests` row. No active Duo invariant is violated (because `acceptDuoRequestAtomic` re-checks both cooldowns under lock), but a dangling pending request row is created.
5. **Subtle rollback defect found in `acceptDuoRequestAtomic` (`L542-555`):**
   - Inside `$transaction`, `duoRequest.updateMany` (`accepted`) and `duoRelationship.create` (`active: true`) execute **before** `duoActiveSlot.createMany`.
   - If `createMany` ever threw `P2002` (e.g., from an unlocked writer bypassing `lockUidPair`), the `catch` block returns `{ ok: false, reason: "slot_taken" }` **without throwing** — meaning Prisma `$transaction` would **COMMIT** the `accepted` request and orphan `active: true` `duo_relationships` row with zero `duo_active_slots` rows!
   - **Recommended fix (not applied — read-only audit):** Throw a sentinel error inside `$transaction` and catch it **outside** `$transaction` so PostgreSQL rolls back the entire transaction cleanly.
6. **Subtle note on `endActiveDuo` (`L581-594`):** Re-reading `currentSlot` after acquiring `lockUidPair(slot.duo.userLowUid, slot.duo.userHighUid)` is strong; locking `social:<actorUid>` first guarantees exact partner identity even in a hypothetical zero-cooldown test.

---

## 4. Tests Requiring Live PostgreSQL (NOT VERIFIED Locally)

All of the following require real PostgreSQL 16 (Docker/CI runner with `RUN_DB_TESTS=1`):
- `pg_advisory_xact_lock(hashtextextended(...))` actual blocking/serialization latency and zero-deadlock confirmation across opposite-order concurrent transactions (`A→B` vs `B→A`).
- Concurrent `blockPlayer` vs `sendFriendRequest` and `endDuo` vs `sendDuoRequest` races verifying no stale pending rows appear after locking is added.
- Concurrent `acceptDuoRequest` with three users (`A↔B` and `A↔C`) verifying `duo_active_slots_pkey` and clean rollback (zero orphan `duo_relationships`).
- Concurrent `acceptFriendRequest` vs `blockPlayer` verifying zero surviving `friendships` rows after both commit.
- Confirming Prisma error code `P2002` (vs `P2034` serialization failure) behavior under PostgreSQL `READ COMMITTED` and `SERIALIZABLE`.
