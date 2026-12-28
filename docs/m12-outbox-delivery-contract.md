# Milestone 12 — Durable Match Completion Outbox Delivery Contract

**Date:** 2026-12-27  
**Durable Source of Truth:** PostgreSQL table `match_ended_outbox` (`apps/api/prisma/migrations/20261227000000_m12_match_ended_outbox/migration.sql`).  
**Delivery Transport:** Socket.IO `/realtime` (at-least-once) + client deduplication via `seenMatchEndedEventIds`.

---

## 1. Schema & Transaction Boundary

### Table: `match_ended_outbox`
- `id` (`UUID`, PK)
- `event_id` (`VARCHAR(160)`, `UNIQUE`) — deterministic stable key: `match-ended:<matchId>:<recipientUid>`
- `match_id` (`UUID`, FK → `matches.id` `ON DELETE CASCADE`)
- `recipient_uid` (`VARCHAR(12)`, FK → `users.uid` `ON DELETE RESTRICT`)
- `payload_json` (`JSONB`) — exact wire-safe `MatchEndedEventDTO`
- `status` (`OutboxEventStatus`: `pending | processing | delivered | failed`)
- `attempts` (`INTEGER`, `>= 0`)
- `next_attempt_at` (`TIMESTAMPTZ(3)`)
- `locked_until` (`TIMESTAMPTZ(3)`, nullable) — lease deadline for multi-worker crash recovery
- `last_error` (`VARCHAR(240)`, nullable) — sanitized error class/code only (never tokens or PII)
- `created_at` (`TIMESTAMPTZ(3)`)
- `delivered_at` (`TIMESTAMPTZ(3)`, nullable)

### Atomic Commit Guarantee
Inside `PrismaGamesRepository.finalizeMatchAtomic()` (`$transaction`):
1. Acquire canonical advisory locks (`progression:<low>`, `progression:<high>`).
2. Insert `matches` (`id = matchId`).
3. Update `player_game_stats`, `daily_quest_progress` (UTC), and `users.level`/`users.xp`.
4. Insert `match_players` rows.
5. Insert one `match_ended_outbox` row per player (`status = 'pending'`).

Either **all** records commit together or PostgreSQL rolls back **all** of them. Duplicate `finalizeMatchAtomic()` calls hit `MatchAlreadyFinalizedSentinel` / `P2002`, roll back, grant **0** extra XP/stats/quests, create **0** duplicate outbox rows, and return `outboxEvents: []`.

---

## 2. Outbox Processing & At-Least-Once Delivery Lifecycle

1. **Fast path (`RealtimeGateway.emitMatchEnded`):** After `finalizeRoomMatch()` commits in PostgreSQL, the server checks cluster-wide socket presence via `server.in("user:<uid>").fetchSockets()`. If `>= 1` socket is connected and `emit("match:ended", event)` succeeds without throwing, `markOutboxDelivered(eventId)` marks the row `delivered`.
2. **Offline / Interrupted Fast Path:** If the process crashes before emit, the user is offline, or emit throws, the row remains `pending` in PostgreSQL and is **never deleted**.
3. **Relay Worker (`OutboxRelayService`):**
   - Polls every `1_000ms` (disabled during `NODE_ENV=test`).
   - Claims rows atomically across multiple API instances using PostgreSQL `FOR UPDATE SKIP LOCKED` with a `15_000ms` lease (`locked_until`).
   - Re-claims expired `processing` leases automatically after worker crash/restart.
   - On failure or offline recipient (`deliver()` returns `false` or throws), applies capped exponential backoff `min(300s, 2^attempts * 1s)` via `markOutboxRetry()`.
   - After `OUTBOX_MAX_ATTEMPTS` (`12`), transitions status to terminal `failed` while preserving the row for operator inspection.
4. **Reconnect Recovery (`RealtimeGateway.handleConnection`):** Immediately loads `listPendingOutboxForRecipient(uid)` from PostgreSQL, emits `match:ended`, and marks `delivered` only after successful emit.
5. **Client Deduplication (`src/stores/use-realtime-store.ts`):** Tracks `seenMatchEndedEventIds` (ring buffer of last 50 IDs) so duplicate Socket.IO deliveries never trigger repeated UI transitions.

> **Semantic Note:** PostgreSQL `match_ended_outbox` + `matches.id` guarantee **exactly-once** durable rewards/records. Socket.IO network delivery is **at-least-once**; socket drop *after* server `emit()` but *before* client receipt or DB `markOutboxDelivered()` results in a harmless retry deduplicated by `eventId`.

---

## 3. Retention, Cleanup & Monitoring Policy

- **Delivered rows:** Retain `7 days` (`OUTBOX_DELIVERED_RETENTION_DAYS`), then delete via scheduled `pruneOutboxEvents()`.
- **Undelivered / failed rows:** Retain `30 days` (`OUTBOX_PENDING_RETENTION_DAYS`, matching notification retention), then prune/archive.
- **Health Monitoring Recommendations (Production Deployment):**
  - Alert when count of `status IN ('pending','processing') AND created_at < now() - interval '5 minutes'` exceeds threshold (relay stalled or Redis adapter unhealthy).
  - Alert immediately on any `status = 'failed'` row (reached max retry attempts).
  - Monitor `attempts` distribution and database `match_ended_outbox` index bloat.
  - Ensure only verified application/ops roles can query `match_ended_outbox` directly (contains public-safe `MatchEndedEventDTO` only — zero secrets/birth dates).
