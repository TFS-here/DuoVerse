# Milestone 12 — `match:ended` Client Delivery Acknowledgement Audit (Read-Only)

**Date:** 2026-12-27  
**Overall Verdict:** **INCOMPLETE**  
**Source files modified:** None.  
**Dependencies added:** None.

## Scope Inspected

- `apps/api/src/realtime/outbox-relay.service.ts`
- `apps/api/src/realtime/realtime.gateway.ts`
- `apps/api/src/games/prisma-games.repository.ts`
- `src/lib/socket/client.ts`
- `src/features/realtime/hooks/use-realtime-session.ts`
- `src/stores/use-realtime-store.ts`

*(Confirmed via repo-wide search for `match:ended|markOutboxDelivered|seenMatchEndedEventIds` that no `match:ended_ack` event or client receipt handler exists elsewhere in the repository.)*

---

## Executive Summary

The **PostgreSQL outbox worker lease fencing** (`lease_token` rotated via `gen_random_uuid()` and checked in `markOutboxDelivered` / `markOutboxRetry`) is **VERIFIED** by static code inspection.

However, **end-to-end client delivery acknowledgement is INCOMPLETE**: the server treats a fire-and-forget `emit()` (or `fetchSockets().length > 0` before `emit()`) as proof of delivery and immediately marks the outbox row `delivered`. If the client never receives or processes the emitted frame, the event is **never retried** and **never replayed on reconnect**.

Accurate semantic classification of the current implementation:
- **Offline recipient (0 sockets):** Durable and retried via PostgreSQL outbox until a socket appears.
- **Connected/half-open recipient (≥1 socket visible in `fetchSockets()` or mid-`handleConnection()`):** **At-most-once after emit** (not true at-least-once client receipt).

---

## Verification Matrix

| # | Audit Question | Verdict | Exact Functions & Line Evidence |
| --- | --- | --- | --- |
| 1 | Is `match:ended` acknowledged by the actual receiving client? | **INCOMPLETE** | `RealtimeGateway.deliverMatchEndedToUser()` (`realtime.gateway.ts:320-327`) uses fire-and-forget `this.server.to(\`user:${uid}\`).emit("match:ended", event)`. `RealtimeGateway.handleConnection()` (`realtime.gateway.ts:249-252`) uses fire-and-forget `socket.emit("match:ended", item.event)`. `useRealtimeSession()` (`use-realtime-session.ts:103-109`) sends no ack. `createLiveSocketAdapter().on()` (`client.ts:122-128`) wraps listeners as `(payload: TPayload) => listener(payload)`, discarding any trailing Socket.IO ack callback argument. |
| 2 | Does the server distinguish successful socket emit from successful client receipt? | **INCOMPLETE** | `RealtimeGateway.deliverMatchEndedToUser()` (`realtime.gateway.ts:320-327`) returns `true` strictly when `this.server.in(\`user:${uid}\`).fetchSockets()` returns `sockets.length > 0` and `emit()` does not throw synchronously. It does not wait for client receipt, Socket.IO `emitWithAck` / timeout, or multi-pod delivery confirmation. `handleConnection()` (`realtime.gateway.ts:251-252`) likewise does not distinguish synchronous `socket.emit()` from client receipt. |
| 3 | Is `markOutboxDelivered()` called only after a valid client acknowledgement? | **INCOMPLETE** | `OutboxRelayService.pollOnce()` (`outbox-relay.service.ts:59-67`) calls `this.gamesService.markOutboxDelivered(item.eventId, now, item.leaseToken)` immediately when `this.deliver(item)` returns `true` (socket presence check only). `RealtimeGateway.handleConnection()` (`realtime.gateway.ts:251-252`) calls `markOutboxDelivered()` unconditionally on the line immediately after `socket.emit("match:ended", item.event)` (and does not check its boolean return value). |
| 4 | Does acknowledgement verify the current outbox lease token? | **VERIFIED** *(DB/worker layer only)* / **INCOMPLETE** *(no client ack)* | `PrismaGamesRepository.markOutboxDelivered()` (`prisma-games.repository.ts:585-604`) and `markOutboxRetry()` (`prisma-games.repository.ts:607-627`) both filter `where: { eventId, status: "processing", leaseToken }` and return `res.count === 1`. `claimDueOutboxEvents()` (`line 462`) and `claimPendingOutboxForRecipient()` (`line 544`) both rotate `lease_token = gen_random_uuid()` under `FOR UPDATE SKIP LOCKED`. Both callers (`outbox-relay.service.ts:62-66` and `realtime.gateway.ts:252`) pass `item.leaseToken`. However, because there is no client ack, the token fences **competing server workers** only — it is never bound to a client receipt. |
| 5 | Does missing acknowledgement trigger retry? | **INCOMPLETE** | `OutboxRelayService.pollOnce()` (`outbox-relay.service.ts:68-98`) triggers `markOutboxRetry()` only when `deliver()` returns `false` (`sockets.length === 0`) or throws synchronously/rejects. A missing client ack or dropped frame after `emit()` returns `true` and marks the row `delivered` with **zero retry**. In `handleConnection()` (`realtime.gateway.ts:251-261`), retry runs only if `socket.emit()` or `markOutboxDelivered()` throws synchronously. |
| 6 | Does client deduplication safely handle duplicate event delivery? | **VERIFIED** *(store state)* / **Caveats noted** | `useRealtimeStore.setLastMatchEnded()` (`use-realtime-store.ts:101-118`) checks `lastMatchEnded.eventId && state.seenMatchEndedEventIds.includes(lastMatchEnded.eventId)` and returns `state` unchanged on duplicates, retaining up to 50 recent `eventId`s (`.slice(-49)` + new). **Caveats:** (a) `useRealtimeSession()` (`use-realtime-session.ts:103-109`) calls `queryClient.invalidateQueries(...)` unconditionally for all 4 query keys even on duplicate events (extra refetches only; XP/stats/quests remain server-authoritative); (b) `seenMatchEndedEventIds` is in-memory only (reset on full reload) and bounded to 50 IDs; (c) deduplication is skipped if `eventId` is absent. |
| 7 | Can reconnect replay recover an event when the server emitted but the client never received it? | **INCOMPLETE** | Once `deliverMatchEndedToUser()` or `handleConnection()` emits and calls `markOutboxDelivered()`, PostgreSQL updates `status = 'delivered'` (`prisma-games.repository.ts:596`). On reconnect, `claimPendingOutboxForRecipient()` (`prisma-games.repository.ts:529-535`) selects only `status = 'pending'`, `status = 'failed' AND attempts < maxAttempts`, or expired `status = 'processing'`. Therefore, any frame emitted to a half-open socket, dropped in transit, lost during Redis-adapter fan-out, or emitted during `handleConnection()` before client listeners finish attaching is **permanently marked `delivered` and cannot be replayed from the outbox**. |

---

## Key Code Gaps & Concrete Findings

1. **No client receipt protocol (`INCOMPLETE` — High for true at-least-once delivery):**
   - `RealtimeGateway.deliverMatchEndedToUser()` (`realtime.gateway.ts:320-327`) uses room-wide `this.server.to(...).emit(...)` instead of an acknowledged emit (or explicit client-to-server `match:ended_ack` event carrying `{ eventId }`).
   - Note: With `@socket.io/redis-adapter`, `server.to(...).timeout(ms).emitWithAck(...)` or an explicit `match:ended_ack` socket event (paired with keeping the row `processing`/`pending` until ack arrives) is required because `fetchSockets()` + fire-and-forget `emit()` never proves client receipt.
2. **Client adapter drops Socket.IO ack callbacks (`INCOMPLETE`):**
   - `createLiveSocketAdapter().on()` (`src/lib/socket/client.ts:122-128`):
     ```ts
     const wrapped = (payload: TPayload) => listener(payload);
     s.on(event, wrapped as (...args: unknown[]) => void);
     ```
     Even if the server switches to `timeout(...).emitWithAck(...)`, the client adapter currently discards any trailing ack callback parameter.
3. **`handleConnection()` marks delivered immediately during handshake (`INCOMPLETE`):**
   - `RealtimeGateway.handleConnection()` (`realtime.gateway.ts:251-252`) emits during server connection handling and immediately marks the outbox row `delivered` without waiting for client acknowledgement and without checking the boolean return value of `markOutboxDelivered()`.
4. **Minor deduplication gap on query invalidations (`Low`):**
   - `useRealtimeSession()` (`src/features/realtime/hooks/use-realtime-session.ts:103-109`) does not gate `queryClient.invalidateQueries()` on whether `setLastMatchEnded()` accepted a new `eventId`. (No reward corruption — causes redundant HTTP refetches on duplicate emits.)
5. **Distinction between notification delivery and durable game state:**
   - Durable match outcomes, XP, stats, and daily quest progress remain safe in PostgreSQL (`finalizeMatchAtomic()`). A dropped `match:ended` push loses the **real-time push notification / toast** until the player refreshes Match History, Profile, Quests, or calls `room:resync` (while the room remains in Redis).

---

## Live vs. Static Verification Note

- **Static code inspection:** Completed verbatim across all 6 specified files plus repo-wide grep.
- **Live PostgreSQL / Redis / browser execution:** **NOT RUN** (read-only audit; PostgreSQL, Redis, Docker, and Playwright are not installed on this Windows host).

---

## Recommended Next Step (Not Implemented — Audit Only)

If true end-to-end **at-least-once client receipt** is required before production GA:
1. Keep outbox rows in `pending`/`processing` after emit (only transitioning `pending` with short retry backoff on missing ack), and **never** call `markOutboxDelivered()` immediately after `emit()`.
2. Add a client receipt mechanism (either explicit `match:ended_ack` event validated against authenticated `recipientUid`, or update `createLiveSocketAdapter().on()` to forward Socket.IO ack callbacks and use `timeout(ms).emitWithAck(...)` — noting explicit `match:ended_ack` also works cleanly when a user has multiple tabs/devices and survives brief relay timeouts).
3. Bind `markOutboxDelivered()` inside the ack handler to `{ eventId, recipientUid }` (or `{ eventId, leaseToken }` carried via a separate delivery-attempt record / server-side validation so clients never hold internal `leaseToken` values).
4. Gate `queryClient.invalidateQueries()` in `useRealtimeSession()` on `isNewEvent === true`.

**Stopped after read-only audit. No code was modified.**
