# Milestone 12 — Client Delivery Acknowledgement (`match:ended_ack`) Implementation Report

**Date:** 2026-12-27  
**Reference audit:** `docs/m12-client-delivery-ack-audit.md`  
**Scope:** Implemented true application-level receipt acknowledgement for `match:ended` across shared contracts, PostgreSQL outbox, unified relay/gateway dispatch, and the Next.js Socket.IO client. **No M13 features started.**

---

## 1. End-to-End Delivery Lifecycle

```text
PostgreSQL finalizeMatchAtomic()
  └─ inserts MatchEndedOutbox row (`status = 'pending'`, `attempts = 0`)
        │
        ▼
OutboxRelayService (SINGLE unified dispatch path)
  ├─ pollOnce()              ──► claimDueOutboxEvents()        [FOR UPDATE SKIP LOCKED]
  ├─ emitMatchEnded()        ──► pollOnce()
  └─ dispatchForRecipient()  ──► claimPendingOutboxForRecipient() [on reconnect]
        │
        ▼ (atomic claim rotates BOTH UUIDs independently & extends locked_until = now + 15s)
  status = 'processing', lease_token = gen_random_uuid(), delivery_attempt_id = gen_random_uuid(), attempts += 1
        │
        ▼
  emit("match:ended", MatchEndedDeliveryEnvelopeDTO)
    ├─ offline (0 sockets) or throw ──► markOutboxRetry() [capped backoff, clears tokens]
    └─ emit dispatched (≥1 socket)  ──► STAYS `processing` (markOutboxDelivered NEVER called!)
        │
        ├─ Valid client receives envelope:
        │     1. Zod strict validation (`MatchEndedDeliveryEnvelopeSchema`)
        │     2. Checks inner `event.eventId === envelope.eventId`
        │     3. Applies to `useRealtimeStore.applyMatchEndedEvent()`
        │     4. Invalidates TanStack Query caches ONLY when `isNew === true`
        │     5. Emits `match:ended_ack` `{ eventId, deliveryAttemptId }`
        │        (for BOTH new and duplicate valid envelopes!)
        │           │
        │           ▼
        │     RealtimeGateway.onMatchEndedAck()
        │       - Authenticated UID from `socket.data.uid`
        │       - Rate-limited (`matchEndedAck`: 60 / 15s)
        │       - Strict `MatchEndedAckSchema`
        │       - `acknowledgeOutboxByClient()` verifies recipient, `status='processing'`,
        │         `leaseToken`, `deliveryAttemptId`, and `lockedUntil > ackedAt`
        │       - Transitions atomically to `status = 'delivered'` (clears tokens)
        │
        └─ Dropped frame / lost ACK / crashed tab:
              - Lease expires after `OUTBOX_LEASE_MS` (`15s`)
              - Next `pollOnce()` or reconnect `dispatchForRecipient()` reclaims with NEW
                `lease_token` + NEW `delivery_attempt_id`
              - Stale ACK from earlier attempt is rejected (`409 VERSION_CONFLICT`)
              - After `attempts >= OUTBOX_MAX_ATTEMPTS` (`12`) expires, row transitions cleanly
                to `status = 'failed'`, `last_error = 'ACK_TIMEOUT_EXHAUSTED'` for operator review
```

---

## 2. Shared Contract (`@duoverse/contracts`)

File: `packages/contracts/src/realtime/index.ts`

- **`MatchEndedDeliveryEnvelopeSchema` (`.strict()`):**
  - `eventId`: `NonEmptyIdSchema` (required)
  - `deliveryAttemptId`: `z.string().uuid()` (required)
  - `event`: `MatchEndedEventSchema.strict()`
- **`MatchEndedAckSchema` (`.strict()`):**
  - `eventId`: `NonEmptyIdSchema`
  - `deliveryAttemptId`: `z.string().uuid()`
- Neither schema accepts `lease_token`, `leaseToken`, `recipientUid`, or any extraneous field.

---

## 3. `lease_token` vs. `deliveryAttemptId`

| Property | `lease_token` (Internal) | `deliveryAttemptId` (Wire-Facing) |
| --- | --- | --- |
| Storage | `match_ended_outbox.lease_token` (`UUID`) | `match_ended_outbox.delivery_attempt_id` (`UUID`) |
| Generation | `gen_random_uuid()` on every claim | Independent `gen_random_uuid()` on every claim |
| Exposed to clients? | **NEVER** | Yes, inside `MatchEndedDeliveryEnvelopeDTO` |
| Purpose | Fences competing server workers calling `markOutboxDelivered` / `markOutboxRetry` | Ties a client `match:ended_ack` strictly to the current active delivery attempt |
| Checked on ACK? | Verified server-side inside `acknowledgeOutboxByClient()` `updateMany` predicate | Verified against both DB column and client ACK payload |

---

## 4. Multi-Device, Deduplication & Retry Behavior

- **Multiple devices for the same recipient:** All connected authenticated sockets in `user:${uid}` receive the envelope containing the current `deliveryAttemptId`.
  - First valid ACK transitions `processing → delivered` (`{ ok: true, status: "delivered" }`).
  - Subsequent valid ACKs from other devices (or retried ACKs) receive `{ ok: true, status: "already_delivered" }` with zero database mutation.
- **Wrong recipient / unauthorized ACK:** Rejected with `403 FORBIDDEN_ROLE` (`rejected_forbidden`); row untouched.
- **Invalid `eventId`:** Rejected with `404 MATCH_NOT_FOUND` (`rejected_not_found`).
- **Stale `deliveryAttemptId` or expired lease:** Rejected with `409 VERSION_CONFLICT` (`rejected_stale_attempt`); newer active lease untouched.
- **Client deduplication & lost-ACK recovery:**
  - `useRealtimeStore.applyMatchEndedEvent()` suppresses repeated UI state changes for seen `eventId`s (rolling 50-ID in-memory window) and returns `isNew: boolean`.
  - `useRealtimeSession()` invalidates `["auth-session"]`, `["match-history"]`, `["quests"]`, and `["rankings"]` **only** when `isNew === true`.
  - Valid duplicate envelopes are **still ACKed** after state handling succeeds (recovering lost prior ACKs). Malformed payloads or events failing local processing are **not** ACKed.
- **Unified dispatch paths:** `pollOnce()`, `emitMatchEnded()`, and `handleConnection()` (`dispatchForRecipient()`) all execute through `OutboxRelayService.dispatchClaimedItems()`. Every immediate `markOutboxDelivered()` call following `emit()` has been removed.
- **Server restart:** Pending rows and expired `processing` leases live in PostgreSQL; a fresh `OutboxRelayService` instance automatically reclaims and replays them with fresh UUIDs.
- **Zero browser-storage secrets:** No credentials, `lease_token`, or delivery lease metadata are stored in `localStorage` or `sessionStorage`.

---

## 5. Files Modified & Created

- `packages/contracts/src/realtime/index.ts` — `MatchEndedDeliveryEnvelopeSchema`, `MatchEndedAckSchema`, DTO types.
- `packages/contracts/src/contracts.test.ts` — Strict envelope & ACK schema tests.
- `apps/api/prisma/schema.prisma` — Added `deliveryAttemptId` (`@map("delivery_attempt_id") @db.Uuid`).
- `apps/api/prisma/migrations/20261227020000_m12_outbox_delivery_attempt_id/migration.sql` — Added `delivery_attempt_id UUID` column.
- `apps/api/src/realtime/realtime.constants.ts` — Added `REALTIME_RATE_LIMITS.matchEndedAck` (`60 / 15s`).
- `apps/api/src/games/games.types.ts` — `deliveryAttemptId`, `ClientOutboxAckResult`, `acknowledgeOutboxByClient`.
- `apps/api/src/games/prisma-games.repository.ts` — Independent `gen_random_uuid()` rotation, exhausted `processing` → `failed` (`ACK_TIMEOUT_EXHAUSTED`), fenced `acknowledgeOutboxByClient()`, cleared `deliveryAttemptId` on delivered/retry.
- `apps/api/src/games/games.service.ts` — Forwarded `acknowledgeOutboxByClient()`.
- `apps/api/src/realtime/outbox-relay.service.ts` — Unified `dispatchClaimedItems()`, `dispatchForRecipient()`, removed all post-emit `markOutboxDelivered()` calls, changed return shape to `{ emitted, retried }`.
- `apps/api/src/realtime/realtime.gateway.ts` — Unified `handleConnection()` onto `dispatchForRecipient()`, envelope emission in `deliverMatchEndedToUser()`, added authenticated rate-limited `@SubscribeMessage("match:ended_ack")`.
- `src/lib/socket/client.ts` — Added contract-validated `sendMatchEndedAck()` (no-op in mock mode).
- `src/stores/use-realtime-store.ts` — Added `applyMatchEndedEvent(): boolean` (kept `setLastMatchEnded` wrapper).
- `src/features/realtime/hooks/use-realtime-session.ts` — Strict envelope validation, `isNew`-gated query invalidation, ACK after successful state update (including duplicates).
- `apps/api/src/realtime/realtime.security.spec.ts` — Updated outbox test + added full ACK lifecycle test (test 20).
- `apps/api/test/realtime.infra.integration.spec.ts` — Extended PostgreSQL CI test for `deliveryAttemptId` rotation, wrong recipient, stale attempt, valid ACK, and duplicate `already_delivered`.
- `src/stores/use-realtime-store.test.ts` & `package.json` — Added frontend deduplication unit test to `pnpm test`.

---

## 6. Verification Results (Executed vs. Not Executed)

### Executed & Passing Locally
| Command / Suite | Result | Details |
| --- | --- | --- |
| `pnpm --filter @duoverse/api prisma:validate` | **PASS** (exit 0) | Valid schema (dummy `DATABASE_URL`) |
| `pnpm --filter @duoverse/api prisma:generate` | **PASS** (exit 0) | Prisma Client `v6.19.3` |
| `pnpm contracts:build` & `pnpm contracts:test` | **PASS** (exit 0) | **6/6** tests passed |
| `pnpm engines:build` & `pnpm engines:test` | **PASS** (exit 0) | **20/20** tests passed |
| `pnpm api:build` & `pnpm api:test` | **PASS** (exit 0) | **28/28** tests passed (including test 20 covering all ACK scenarios) |
| Strict `tsc --noEmit` on `test/realtime.infra.integration.spec.ts` | **PASS** (exit 0) | Typechecked only — **NOT executed** |
| `pnpm test` (root frontend & engine re-exports) | **PASS** (exit 0) | **35/35** tests passed (including `use-realtime-store.test.ts`) |
| `pnpm typecheck:all` | **PASS** (exit 0) | Root, `contracts`, `game-engines`, `api` clean |
| `pnpm lint` | **PASS** (exit 0) | Zero ESLint errors/warnings |
| `pnpm build` (Next.js `16.5.3` Turbopack) | **PASS** (exit 0) | 34 static routes + dynamic routes (39 total) |

### Created / Typechecked Only — NOT Executed Against Live Infrastructure
- `apps/api/test/realtime.infra.integration.spec.ts` (`RUN_DB_TESTS=1` / `RUN_REDIS_TESTS=1`) — **NOT RUN** (PostgreSQL, Redis, and Docker are not installed on this Windows host).
- `apps/api/test/social.postgres.integration.spec.ts` — **NOT RUN** (same host blocker).
- Live multi-pod Socket.IO Redis Adapter fan-out & network-drop ACK retry test — **NOT TESTED**.
- Playwright end-to-end browser test verifying live `match:ended` → `match:ended_ack` over WebSocket — **NOT TESTED** (Playwright not installed locally).

---

## 7. Remaining Limitations

1. **Live CI infrastructure gate:** Run migration `20261227020000_m12_outbox_delivery_attempt_id` and execute `realtime.infra.integration.spec.ts` against real PostgreSQL 13+ and Redis before production GA.
2. **In-memory client deduplication window:** `seenMatchEndedEventIds` holds the 50 most recent IDs in Zustand memory and clears on full page reload. Durable match results, XP, stats, and quests remain safe server-side in PostgreSQL.
3. **Attempt-exhausted `failed` rows:** After 12 unacknowledged leases expire, rows transition to `failed` (`ACK_TIMEOUT_EXHAUSTED`) and stay preserved for operator inspection; an operator replay CLI / alert rule is not yet built.
4. **Already-`delivered` stale ACK response:** If an event belonging to `recipientUid` is already `delivered`, any subsequent ACK from that same recipient returns `{ ok: true, status: "already_delivered" }` without mutating the row (harmless idempotent receipt; wrong recipients always receive `403 FORBIDDEN_ROLE`).
5. **Pre-existing non-blocking notices:** Node prints `MODULE_TYPELESS_PACKAGE_JSON` warnings on `--experimental-strip-types` test runs.

---

**Stopped after M12 Final Client Delivery Acknowledgement implementation. Awaiting explicit approval before starting Milestone 13.**
