# Milestone 12 — Recovery, Failover & Finalization Guarantees

## 1. Explicit Redis Restart / Failover Policy (Policy B + AOF Requirement)
- **Production Requirement:** Deploy Redis with:
  - `appendonly yes`
  - `appendfsync everysec`
  - Replica + automatic failover (Redis Sentinel or managed cluster).
- **Unrecoverable Active Match Loss (Policy B):**
  - If an unpersisted Redis flush/restart drops an in-progress `dv:room:<code>` key, `GET /api/v1/rooms/:code` and `room:resync` return explicit `404 ROOM_NOT_FOUND`.
  - Lost active matches are **never** silently marked completed and award **0 XP**, zero stats, and zero quest progress.
  - All previously completed matches, XP, levels, stats, and UTC daily quests remain safely persisted in PostgreSQL.

## 2. Match Finalization: Exactly-Once DB vs. Retryable Network Delivery
- **Database Effects (Exactly-Once):**
  - `PrismaGamesRepository.finalizeMatchAtomic()` locks `progression:<low>`, `progression:<high>`, checks `matches.id` PK, and rolls back duplicates via `MatchAlreadyFinalizedSentinel`.
  - XP, win/loss/draw stats, and UTC daily quest increments execute strictly once per `matchId`.
  - Zero-move forfeits persist as `status: "void"` with `winnerUid: null`, `0 XP`, zero stats, and zero quest increments.
- **Broadcast Deduplication (`match:ended`):**
  - `RoomsService.finalizeRoomMatch()` checks `finalized.alreadyFinalized` and returns `[]` on duplicate calls, suppressing duplicate `match:ended` broadcasts.
- **Retryable Outbox Delivery:**
  - Stable event ID: `eventId = match-ended:<matchId>:<recipientUid>`.
  - Prior to Socket.IO emit, `finalizeRoomMatch()` writes the event into `dv:outbox:match_ended:<eventId>` + per-user pending set (`EX 86400s`).
  - `RealtimeGateway.emitMatchEnded()` acks the entry after emitting; if the server crashed between DB commit and emit (or the player was disconnected), `handleConnection()` replays pending outbox entries on reconnect.
  - Client `useRealtimeStore.setLastMatchEnded()` deduplicates by `seenMatchEndedEventIds` so retries never trigger duplicate UI transitions.

## 3. Verification Status
- **Implemented:** Yes.
- **Unit-tested:** Outbox lifecycle, `alreadyFinalized` suppression, 0-move void guard, reconnect-vs-move CAS.
- **Tested with live Redis / live PostgreSQL:** **NOT RUN** locally (no Docker/Redis/PostgreSQL on this host).
