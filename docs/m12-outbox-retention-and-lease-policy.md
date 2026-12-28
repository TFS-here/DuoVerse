# Milestone 12 — PostgreSQL Outbox Retention, Foreign Keys & Lease-Token Policy

**Date:** 2026-12-27  
**Reference audit:** `docs/m12-final-integrity-audit.md` (Findings B1–B4)  
**Primary implementation:**
- `apps/api/prisma/schema.prisma` (`MatchEndedOutbox`)
- `apps/api/prisma/migrations/20261227010000_m12_outbox_restrict_and_lease_token/migration.sql`
- `apps/api/src/games/games.types.ts`
- `apps/api/src/games/prisma-games.repository.ts`
- `apps/api/src/games/games.service.ts`
- `apps/api/src/realtime/outbox-relay.service.ts`
- `apps/api/src/realtime/realtime.gateway.ts`
- `apps/api/src/realtime/realtime.constants.ts`

---

## 1. Foreign-Key Integrity (`ON DELETE RESTRICT`)

Previously, `match_ended_outbox.match_id` used `ON DELETE CASCADE`. Although **zero** application code paths currently delete `matches` rows, a future archival script or manual DBA delete would have silently dropped `pending`, `processing`, or `failed` outbox records.

### Applied Change
Migration `20261227010000_m12_outbox_restrict_and_lease_token` alters the constraint to:

```sql
FOREIGN KEY ("match_id") REFERENCES "matches"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE
```

This matches `recipient_uid` (`ON DELETE RESTRICT`).

### Future Archival / Deletion Protocol
Any future match-archival job or 14-day account-purge workflow **must**:
1. Check `SELECT COUNT(*) FROM match_ended_outbox WHERE match_id = $1 AND status IN ('pending', 'processing', 'failed')`.
2. Abort archival (or escalate to operator review) if any non-`delivered` row exists.
3. Explicitly prune only retention-eligible `delivered` rows first, then archive/delete the parent `matches` record inside a reviewed transaction.

---

## 2. Outbox Lease-Ownership Fencing (`lease_token UUID`)

Previously, `markOutboxDelivered()` and `markOutboxRetry()` only filtered by `event_id` and `status != 'delivered'`. A stalled worker whose `15s` lease had already expired and been reclaimed by Worker B could overwrite Worker B's state with a late ack or retry.

### Applied Schema & Protocol
- Added nullable column `lease_token UUID` on `match_ended_outbox`.
- Added composite index `match_ended_outbox_status_created_at_idx (status, created_at)` to keep retention scans indexed.
- Both `claimDueOutboxEvents()` and `claimPendingOutboxForRecipient()` execute atomic `FOR UPDATE SKIP LOCKED` updates that:
  - Set `status = 'processing'`,
  - Set `locked_until = now + leaseMs` (`15_000ms`),
  - Rotate `lease_token = gen_random_uuid()` (PostgreSQL 13+ built-in),
  - Increment `attempts`.
- `markOutboxDelivered(eventId, deliveredAt, leaseToken)` executes conditional `updateMany`:
  - `WHERE event_id = $1 AND status = 'processing' AND lease_token = $2`
  - Clears `locked_until = NULL` and `lease_token = NULL`, sets `status = 'delivered'` and `delivered_at = $deliveredAt`.
  - Returns `true` iff `count > 0`; stale workers receive `false`.
- `markOutboxRetry(eventId, errorCode, nextAttemptAt, terminal, leaseToken)` enforces the exact same `status = 'processing' AND lease_token = $2` fencing check and returns `boolean`.
- `RealtimeGateway.handleConnection()` now claims pending events via `claimPendingOutboxForRecipient()` instead of reading unfenced rows, and `RealtimeGateway.emitMatchEnded()` delegates immediately to `outboxRelay.pollOnce()` so **every** delivery path holds a valid fencing token.

### Fencing Sequence
1. Worker A claims event `E` → receives `leaseToken = T1`, `locked_until = t0 + 15s`.
2. Worker A stalls past `t0 + 15s`.
3. Worker B reclaims expired lease → row rotates to `leaseToken = T2`, `locked_until = t1 + 15s`.
4. Worker A wakes up and calls `markOutboxDelivered(E, ..., T1)` or `markOutboxRetry(E, ..., T1)` → **`count = 0` → returns `false`**. Worker B's state is untouched.
5. Worker B completes delivery and calls `markOutboxDelivered(E, ..., T2)` → **`count = 1` → returns `true`**.

*(Database rewards remain exactly-once inside `finalizeMatchAtomic()`. Client-side `seenMatchEndedEventIds` deduplicates any overlapping at-least-once Socket.IO emit.)*

---

## 3. Separate Retention & Cleanup Policy (`pruneOutboxEvents`)

| Status | Default Retention Constant | Automatic Pruning? | Rationale |
| --- | --- | --- | --- |
| `delivered` | `OUTBOX_DELIVERED_RETENTION_DAYS = 7` | Yes (`delivered_at < deliveredBefore`) | Completed notifications kept 7 days for short-term audit/debugging. |
| `pending` | `OUTBOX_PENDING_RETENTION_DAYS = 30` | Yes (`created_at < pendingBefore`) | Covers long-offline recipients; matches historical result visibility via Match History API. |
| `processing` | **NEVER pruned** | **Never** | Protects actively leased in-flight rows. Expired `processing` leases (`locked_until <= now`) are reclaimed by workers and transition naturally to `delivered`, `pending`, or `failed`. |
| `failed` | `OUTBOX_FAILED_RETENTION_DAYS = 90` | **Opt-in only** (only when explicit `failedBefore` argument is provided) | Preserves exhausted events + `last_error` metadata for operator investigation and manual replay. |

> **Important:** No background cron currently invokes `pruneOutboxEvents()` in production. When scheduling a periodic cleanup job in deployment, pass `deliveredBefore = now - 7d`, `pendingBefore = now - 30d`, and **omit** `failedBefore` unless executing an explicit operator-approved purge.

---

## 4. Verification Status

| Area | Status | Notes |
| --- | --- | --- |
| `ON DELETE RESTRICT` FK + `lease_token UUID` Prisma schema & migration | **Implemented** | Validated with `prisma validate` & `prisma generate` |
| Conditional lease-token fencing in repository, service, relay, and gateway | **Implemented** | Zero unfenced ack/retry callers remain |
| Stale worker rejection, expired lease reclaim, `processing` non-pruning, `failed` opt-in retention | **Unit-tested** | `apps/api/src/realtime/realtime.security.spec.ts` (`InMemoryGamesRepo`) |
| Simulated `ON DELETE RESTRICT` parent match deletion check | **Unit-tested** | `deleteMatchRestricted()` in `realtime.security.spec.ts` |
| Live PostgreSQL `P2003` FK violation, `FOR UPDATE SKIP LOCKED`, `gen_random_uuid()` rotation, & `pruneOutboxEvents()` SQL execution | **NOT RUN** | Ready in `apps/api/test/realtime.infra.integration.spec.ts` (`RUN_DB_TESTS=1`); PostgreSQL/Docker not installed locally |
| Scheduled production cleanup cron & operator alert/replay CLI | **Not implemented** | Recommended operational task prior to GA |
