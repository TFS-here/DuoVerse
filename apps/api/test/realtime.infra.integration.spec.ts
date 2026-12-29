import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient } from "@prisma/client";
import Redis from "ioredis";
import type { RedisService } from "../src/cache/redis.service";
import type { PrismaService } from "../src/database/prisma.service";
import { PrismaGamesRepository } from "../src/games/prisma-games.repository";
import {
  buildEmbeddedIdempotencyKey,
  MATCHMAKING_TTL_SECONDS,
  MAX_ROOM_RECORD_BYTES,
  REDIS_KEYS,
  TIMER_LEASE_MS,
} from "../src/realtime/realtime.constants";
import { RedisRealtimeKvStore } from "../src/realtime/redis-realtime.store";
import { ApiException } from "../src/common/api-exception";
import { MatchEngineService } from "../src/realtime/match-engine.service";
import { RoomsService } from "../src/realtime/rooms.service";
import type { GamesService } from "../src/games/games.service";
import type { SocialRepository } from "../src/social/social.types";
import type { RoomInviteRepository, ServerRoomRecord } from "../src/realtime/realtime.types";

/**
 * Real PostgreSQL & Redis CI Integration Suite for Milestone 12 Final Consistency.
 *
 * Skipped automatically when RUN_DB_TESTS !== "1" or RUN_REDIS_TESTS !== "1"
 * (neither PostgreSQL nor Redis is installed on this Windows host).
 *
 * Run in Docker-enabled CI after `prisma migrate deploy`:
 *   RUN_DB_TESTS=1 RUN_REDIS_TESTS=1 DATABASE_URL="..." REDIS_URL="..." \
 *     pnpm --filter @duoverse/api exec node --test dist-test/test/realtime.infra.integration.spec.js
 */
const runDb = process.env.RUN_DB_TESTS === "1" && Boolean(process.env.DATABASE_URL);
const runRedis = process.env.RUN_REDIS_TESTS === "1" && Boolean(process.env.REDIS_URL);

function makeSampleRoom(code: string, version: number): ServerRoomRecord {
  const nowIso = new Date().toISOString();
  return {
    code,
    gameId: "tic-tac-toe",
    hostUid: "DV-M12A-2345",
    version,
    status: "playing",
    slots: [null, null],
    match: null,
    deadlineIso: null,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
  };
}

test(
  "PostgreSQL finalizes match + transactional outbox atomically, skips locked duplicates, and prevents double rewards",
  { skip: !runDb },
  async () => {
    const prisma = new PrismaClient();
    const repo = new PrismaGamesRepository(prisma as unknown as PrismaService);
    const uidA = "DV-M12A-2345";
    const uidB = "DV-M12B-2345";
    const matchId = randomUUID();
    const now = new Date("2026-12-27T01:00:00.000Z");

    try {
      for (const uid of [uidA, uidB]) {
        await prisma.user.upsert({
          where: { uid },
          create: {
            uid,
            email: `${uid.toLowerCase()}@test.local`,
            birthDate: new Date("2000-01-01T00:00:00.000Z"),
            nickname: uid,
          },
          update: { level: 1, xp: 0 },
        });
      }

      const [r1, r2] = await Promise.all([
        repo.finalizeMatchAtomic({
          matchId,
          roomCode: "K7QM4X",
          gameId: "tic-tac-toe",
          status: "win",
          outcome: { type: "win", winnerUid: uidA, line: [0, 1, 2] },
          winnerUid: uidA,
          moveCount: 5,
          startedAt: now,
          endedAt: now,
          players: [
            { userUid: uidA, seat: 1, result: "won", score: 1, xpAwarded: 30, playedWithFriend: true },
            { userUid: uidB, seat: 2, result: "lost", score: 0, xpAwarded: 10, playedWithFriend: true },
          ],
        }),
        repo.finalizeMatchAtomic({
          matchId,
          roomCode: "K7QM4X",
          gameId: "tic-tac-toe",
          status: "win",
          outcome: { type: "win", winnerUid: uidA, line: [0, 1, 2] },
          winnerUid: uidA,
          moveCount: 5,
          startedAt: now,
          endedAt: now,
          players: [
            { userUid: uidA, seat: 1, result: "won", score: 1, xpAwarded: 30, playedWithFriend: true },
            { userUid: uidB, seat: 2, result: "lost", score: 0, xpAwarded: 10, playedWithFriend: true },
          ],
        }),
      ]);

      assert.equal([r1, r2].filter((r) => !r.alreadyFinalized).length, 1);
      assert.equal([r1, r2].filter((r) => r.alreadyFinalized).length, 1);

      // Exactly 2 durable outbox rows committed inside the winning transaction.
      const outboxRows = await prisma.matchEndedOutbox.findMany({ where: { matchId } });
      assert.equal(outboxRows.length, 2);

      // Concurrent FOR UPDATE SKIP LOCKED claims return disjoint rows with unique leaseTokens.
      const [claim1, claim2] = await Promise.all([
        repo.claimDueOutboxEvents(now, 10, 15_000, 12),
        repo.claimDueOutboxEvents(now, 10, 15_000, 12),
      ]);
      const claimed = [...claim1, ...claim2];
      const claimedIds = claimed.map((e) => e.eventId);
      assert.equal(new Set(claimedIds).size, claimedIds.length);
      assert.equal(claimedIds.length, 2);
      assert.ok(claimed.every((c) => typeof c.leaseToken === "string" && c.leaseToken.length > 0));
      assert.ok(
        claimed.every(
          (c) =>
            typeof c.deliveryAttemptId === "string" &&
            c.deliveryAttemptId.length > 0 &&
            c.deliveryAttemptId !== c.leaseToken,
        ),
      );

      const workerARow = claimed.find((r) => r.eventId === outboxRows[0]!.eventId)!;
      const workerBRow = claimed.find((r) => r.eventId === outboxRows[1]!.eventId)!;

      // ON DELETE RESTRICT: deleting parent match while outbox rows exist MUST fail with P2003.
      await assert.rejects(
        () => prisma.match.delete({ where: { id: matchId } }),
        (err: unknown) =>
          typeof err === "object" && err !== null && "code" in err && err.code === "P2003",
      );

      // Actively leased `processing` rows MUST NOT be pruned.
      const activePrune = await repo.pruneOutboxEvents({
        deliveredBefore: new Date(now.getTime() + 365 * 86_400_000),
        pendingBefore: new Date(now.getTime() + 365 * 86_400_000),
        failedBefore: new Date(now.getTime() + 365 * 86_400_000),
      });
      assert.deepEqual(activePrune, {
        deletedDelivered: 0,
        deletedExpiredPending: 0,
        deletedExpiredFailed: 0,
      });

      // Expired lease reclaim rotates BOTH leaseToken and deliveryAttemptId; stale worker & stale client ACK rejected!
      const afterLease = new Date(now.getTime() + 16_000);
      const reclaimed = await repo.claimDueOutboxEvents(afterLease, 10, 15_000, 12);
      const reclaimedA = reclaimed.find((r) => r.eventId === workerARow.eventId)!;
      const reclaimedB = reclaimed.find((r) => r.eventId === workerBRow.eventId)!;
      assert.notEqual(reclaimedA.leaseToken, workerARow.leaseToken);
      assert.notEqual(reclaimedA.deliveryAttemptId, workerARow.deliveryAttemptId);
      assert.equal(
        await repo.markOutboxDelivered(workerARow.eventId, afterLease, workerARow.leaseToken!),
        false,
      );
      assert.equal(
        await repo.markOutboxRetry(workerBRow.eventId, "STALE", afterLease, true, workerBRow.leaseToken!),
        false,
      );
      // Wrong recipient & stale deliveryAttemptId rejected without disturbing active lease.
      assert.deepEqual(
        await repo.acknowledgeOutboxByClient({
          eventId: reclaimedA.eventId,
          recipientUid: reclaimedB.recipientUid,
          deliveryAttemptId: reclaimedA.deliveryAttemptId!,
          ackedAt: new Date(afterLease.getTime() + 500),
        }),
        { ok: false, status: "rejected_forbidden" },
      );
      assert.deepEqual(
        await repo.acknowledgeOutboxByClient({
          eventId: reclaimedA.eventId,
          recipientUid: reclaimedA.recipientUid,
          deliveryAttemptId: workerARow.deliveryAttemptId!,
          ackedAt: new Date(afterLease.getTime() + 500),
        }),
        { ok: false, status: "rejected_stale_attempt" },
      );

      // Valid client ACK marks delivered; duplicate/second-device ACK returns harmless already_delivered.
      assert.deepEqual(
        await repo.acknowledgeOutboxByClient({
          eventId: reclaimedA.eventId,
          recipientUid: reclaimedA.recipientUid,
          deliveryAttemptId: reclaimedA.deliveryAttemptId!,
          ackedAt: new Date(afterLease.getTime() + 500),
        }),
        { ok: true, status: "delivered" },
      );
      assert.deepEqual(
        await repo.acknowledgeOutboxByClient({
          eventId: reclaimedA.eventId,
          recipientUid: reclaimedA.recipientUid,
          deliveryAttemptId: reclaimedA.deliveryAttemptId!,
          ackedAt: new Date(afterLease.getTime() + 600),
        }),
        { ok: true, status: "already_delivered" },
      );
      assert.equal(
        await repo.markOutboxDelivered(reclaimedA.eventId, afterLease, reclaimedA.leaseToken!),
        false,
      );

      // Retry/failed row B preserved under default prune without explicit failedBefore.
      assert.equal(
        await repo.markOutboxRetry(
          reclaimedB.eventId,
          "EXHAUSTED",
          afterLease,
          true,
          reclaimedB.leaseToken!,
        ),
        true,
      );
      const defaultPrune = await repo.pruneOutboxEvents({
        deliveredBefore: new Date(afterLease.getTime() + 10 * 86_400_000),
        pendingBefore: new Date(afterLease.getTime() + 40 * 86_400_000),
      });
      assert.equal(defaultPrune.deletedDelivered, 1);
      assert.equal(defaultPrune.deletedExpiredFailed, 0);
      assert.ok(await prisma.matchEndedOutbox.findUnique({ where: { eventId: reclaimedB.eventId } }));

      // F-06: refundAttempt decrements attempts safely with GREATEST(0, attempts - 1) under lease_token fencing.
      const offlineRow = await prisma.matchEndedOutbox.findUnique({ where: { eventId: reclaimedB.eventId } });
      if (offlineRow) {
        await prisma.matchEndedOutbox.update({
          where: { eventId: reclaimedB.eventId },
          data: { status: "pending", attempts: 0, lockedUntil: null, leaseToken: null, deliveryAttemptId: null },
        });
        const offlineClaim = (await repo.claimDueOutboxEvents(afterLease, 10, 15_000, 12)).find(
          (r) => r.eventId === reclaimedB.eventId,
        )!;
        assert.equal(offlineClaim.attempts, 1);
        assert.equal(
          await repo.markOutboxRetry(
            offlineClaim.eventId,
            "RECIPIENT_OFFLINE",
            new Date(afterLease.getTime() + 60_000),
            false,
            offlineClaim.leaseToken!,
            true,
          ),
          true,
        );
        const afterRefund = await prisma.matchEndedOutbox.findUnique({ where: { eventId: reclaimedB.eventId } });
        assert.equal(afterRefund?.status, "pending");
        assert.equal(afterRefund?.attempts, 0);
      }

      const userA = await prisma.user.findUnique({ where: { uid: uidA } });
      assert.ok(userA);
      assert.equal(userA.level, 2);
      assert.equal(userA.xp, 15);
    } finally {
      await prisma.$disconnect();
    }
  },
);

test(
  "Redis Lua CAS executes room state, scoped idempotency, and timer ops atomically",
  { skip: !runRedis },
  async () => {
    const client = new Redis(process.env.REDIS_URL!, { lazyConnect: true });
    const store = new RedisRealtimeKvStore({ getClient: () => client } as unknown as RedisService);
    const code = "CAS234";
    const matchId = randomUUID();
    const sharedKey = randomUUID();
    const timer1 = randomUUID();
    const timer2 = randomUUID();
    const nowMs = Date.now();

    try {
      await client.connect();
      await client.del(REDIS_KEYS.roomState(code));
      assert.deepEqual(
        await store.createRoomIfAbsent(makeSampleRoom(code, 5), 120, [
          {
            op: "schedule",
            job: {
              jobId: timer1,
              type: "turn_timeout",
              roomCode: code,
              matchId,
              expectedVersion: 5,
              deadlineIso: new Date(nowMs + 30_000).toISOString(),
              dueAtMs: nowMs + 30_000,
            },
            ttlSeconds: 180,
          },
        ]),
        { status: "created" },
      );
      assert.deepEqual(await store.createRoomIfAbsent(makeSampleRoom(code, 5), 120), {
        status: "already_exists",
      });

      // Oversized room payload MUST be rejected before any write.
      const oversized = { ...makeSampleRoom(code, 6), createdAtIso: "x".repeat(MAX_ROOM_RECORD_BYTES + 100) };
      assert.deepEqual(
        await store.casSaveRoom({
          code,
          expectedVersion: 5,
          nextRoom: oversized,
          ttlSeconds: 120,
          nowMs,
        }),
        { status: "record_too_large" },
      );

      // Two concurrent distinct CAS writes targeting expectedVersion = 5 -> ONLY ONE commits!
      const [c1, c2] = await Promise.all([
        store.casSaveRoom({
          code,
          expectedVersion: 5,
          nextRoom: makeSampleRoom(code, 6),
          ttlSeconds: 120,
          nowMs,
          timerOps: [
            {
              op: "schedule",
              job: {
                jobId: timer2,
                type: "turn_timeout",
                roomCode: code,
                matchId,
                expectedVersion: 6,
                deadlineIso: new Date(nowMs + 30_000).toISOString(),
                dueAtMs: nowMs + 30_000,
              },
              ttlSeconds: 180,
            },
          ],
        }),
        store.casSaveRoom({
          code,
          expectedVersion: 5,
          nextRoom: makeSampleRoom(code, 6),
          ttlSeconds: 120,
          nowMs,
          timerOps: [{ op: "cancel", type: "turn_timeout" }],
        }),
      ]);
      assert.equal([c1, c2].filter((r) => r.status === "ok").length, 1);
      assert.equal([c1, c2].filter((r) => r.status === "version_conflict").length, 1);

      // Embedded authoritative idempotency recovery inside the single room JSON value.
      const embeddedRoom = makeSampleRoom(code, 7);
      const ek = buildEmbeddedIdempotencyKey(matchId, "DV-M12A-2345", sharedKey);
      embeddedRoom.idempotencyRecords = {
        [ek]: {
          fingerprint: "fp-same",
          responseJson: JSON.stringify({ version: 7 }),
          expiresAtMs: nowMs + 300_000,
        },
      };
      const win = await store.casSaveRoom({
        code,
        expectedVersion: 6,
        nextRoom: embeddedRoom,
        ttlSeconds: 120,
        nowMs,
      });
      assert.equal(win.status, "ok");

      const hit = await store.casSaveRoom({
        code,
        expectedVersion: 6,
        nextRoom: embeddedRoom,
        ttlSeconds: 120,
        nowMs,
        idempotency: {
          matchId,
          actorUid: "DV-M12A-2345",
          idempotencyKey: sharedKey,
          fingerprint: "fp-same",
          responseJson: JSON.stringify({ version: 7 }),
          ttlSeconds: 300,
        },
      });
      assert.equal(hit.status, "idempotent_hit");

      const mismatch = await store.casSaveRoom({
        code,
        expectedVersion: 6,
        nextRoom: embeddedRoom,
        ttlSeconds: 120,
        nowMs,
        idempotency: {
          matchId,
          actorUid: "DV-M12A-2345",
          idempotencyKey: sharedKey,
          fingerprint: "fp-other",
          responseJson: JSON.stringify({ version: 7 }),
          ttlSeconds: 300,
        },
      });
      assert.equal(mismatch.status, "idempotency_conflict");

      // Failed CAS MUST NOT cancel active timer pointer.
      const beforePtr = await client.get(REDIS_KEYS.timerRoomPointer(code, "turn_timeout"));
      const stale = await store.casSaveRoom({
        code,
        expectedVersion: 1,
        nextRoom: makeSampleRoom(code, 2),
        ttlSeconds: 120,
        nowMs,
        timerOps: [{ op: "cancel", type: "turn_timeout" }],
      });
      assert.equal(stale.status, "version_conflict");
      assert.equal(await client.get(REDIS_KEYS.timerRoomPointer(code, "turn_timeout")), beforePtr);

      // Wrong-type derived ZSET key: authoritative room SET + timerIntents commit safely (`ok_index_degraded`)!
      const savedZsetKey = REDIS_KEYS.timersDueZset();
      await client.del(savedZsetKey);
      await client.set(savedZsetKey, "WRONG_TYPE_STRING");
      const withIntent = makeSampleRoom(code, 8);
      const intentJob = {
        jobId: randomUUID(),
        type: "turn_timeout" as const,
        roomCode: code,
        matchId,
        expectedVersion: 8,
        deadlineIso: new Date(nowMs + 30_000).toISOString(),
        dueAtMs: nowMs + 30_000,
      };
      withIntent.timerIntents = { turn_timeout: intentJob };
      const degraded = await store.casSaveRoom({
        code,
        expectedVersion: 7,
        nextRoom: withIntent,
        ttlSeconds: 120,
        nowMs,
        timerOps: [{ op: "schedule", job: intentJob, ttlSeconds: 180 }],
      });
      assert.equal(degraded.status, "ok_index_degraded");
      assert.equal((await store.getRoom(code))?.timerIntents?.turn_timeout?.jobId, intentJob.jobId);

      // Clear wrong-type key and verify idempotent reconciliation rebuilds index once.
      await client.del(savedZsetKey);
      assert.deepEqual(await store.syncTimerIndexForRoom((await store.getRoom(code))!), {
        synced: 1,
        skipped: 0,
      });
      assert.deepEqual(await store.syncTimerIndexForRoom((await store.getRoom(code))!), {
        synced: 0,
        skipped: 1,
      });

      // Stale matchmaking entry pruning check
      const qKey = REDIS_KEYS.queueZset("tic-tac-toe");
      await client.zadd(qKey, nowMs - (MATCHMAKING_TTL_SECONDS + 5) * 1_000, "DV-STLE-2345:old");
      const swept = await store.pruneStaleQueueEntries("tic-tac-toe", nowMs, MATCHMAKING_TTL_SECONDS);
      assert.ok(swept.includes("DV-STLE-2345"));
    } finally {
      await client.del(REDIS_KEYS.roomState(code));
      await client.quit();
    }
  },
);

test(
  "Redis distributed timer claims lease to only ONE worker and recovers after expiry",
  { skip: !runRedis },
  async () => {
    const client = new Redis(process.env.REDIS_URL!, { lazyConnect: true });
    const store = new RedisRealtimeKvStore({ getClient: () => client } as unknown as RedisService);
    const jobId = randomUUID();
    const roomCode = "TMR234";
    const nowMs = Date.now();

    try {
      await client.connect();
      await store.scheduleTimer({
        jobId,
        type: "countdown",
        roomCode,
        matchId: null,
        expectedVersion: 2,
        deadlineIso: new Date(nowMs - 500).toISOString(),
        dueAtMs: nowMs - 500,
      });

      const [w1, w2] = await Promise.all([
        store.claimDueTimers(nowMs, 10, TIMER_LEASE_MS),
        store.claimDueTimers(nowMs, 10, TIMER_LEASE_MS),
      ]);
      assert.equal([...w1, ...w2].filter((j) => j.jobId === jobId).length, 1);

      // Before lease expiry, cannot be reclaimed; after expiry, another worker recovers it.
      assert.equal((await store.claimDueTimers(nowMs + 1_000, 10, TIMER_LEASE_MS)).filter((j) => j.jobId === jobId).length, 0);
      assert.equal((await store.claimDueTimers(nowMs + TIMER_LEASE_MS + 100, 10, TIMER_LEASE_MS)).filter((j) => j.jobId === jobId).length, 1);

      await store.completeTimer(jobId, roomCode, "countdown");
    } finally {
      await client.quit();
    }
  },
);

test(
  "F-03: live Redis cursor-complete SCAN iterates >600 rooms without truncation or KEYS",
  { skip: !runRedis },
  async () => {
    const client = new Redis(process.env.REDIS_URL!, { lazyConnect: true });
    const store = new RedisRealtimeKvStore({ getClient: () => client } as unknown as RedisService);
    const total = 620;
    const codes: string[] = [];

    try {
      await client.connect();
      const pipeline = client.pipeline();
      for (let i = 0; i < total; i += 1) {
        const code = `SC${String(i).padStart(4, "0")}`;
        codes.push(code);
        pipeline.set(REDIS_KEYS.roomState(code), JSON.stringify(makeSampleRoom(code, 1)), "EX", 120);
      }
      await pipeline.exec();

      // Guard: ensure Redis KEYS is never invoked during full room iteration.
      let keysCalled = 0;
      const origKeys = client.keys.bind(client);
      client.keys = (async (...args: unknown[]) => {
        keysCalled += 1;
        return origKeys(...(args as [string]));
      }) as typeof client.keys;

      const discovered = new Set<string>();
      let cursor = "0";
      let batches = 0;
      do {
        const batch = await store.scanRoomCodesBatch(cursor, 100);
        cursor = batch.nextCursor;
        batches += 1;
        for (const c of batch.codes) discovered.add(c);
      } while (cursor !== "0");

      assert.equal(keysCalled, 0);
      assert.ok(batches >= 2, `Expected multiple bounded SCAN batches, got ${batches}`);
      for (const code of codes) {
        assert.ok(discovered.has(code), `Missing room code ${code} from cursor-complete SCAN`);
      }
    } finally {
      const delPipe = client.pipeline();
      for (const code of codes) delPipe.del(REDIS_KEYS.roomState(code));
      await delPipe.exec();
      await client.quit();
    }
  },
);

test(
  "F-14: real Redis 7 Lua invalid_input maps to { status: 'invalid_input' } and RoomsService fails with 500 INTERNAL_ERROR without retrying",
  { skip: !runRedis },
  async () => {
    const client = new Redis(process.env.REDIS_URL!, { lazyConnect: true });
    const store = new RedisRealtimeKvStore({ getClient: () => client } as unknown as RedisService);
    const code = "F14LUA";
    const nowMs = Date.now();

    try {
      await client.connect();
      await client.del(REDIS_KEYS.roomState(code));

      // 1. Real Lua invalid_input on createRoomIfAbsent (non-positive TTL & malformed timerOps).
      const badCreateTtl = await store.createRoomIfAbsent(makeSampleRoom(code, 1), 0);
      assert.deepEqual(badCreateTtl, { status: "invalid_input" });
      assert.equal(await store.getRoom(code), null);

      const badCreateOps = await store.createRoomIfAbsent(makeSampleRoom(code, 1), 120, [
        { op: "cancel", type: "invalid" } as never,
      ]);
      assert.deepEqual(badCreateOps, { status: "invalid_input" });
      assert.equal(await store.getRoom(code), null);

      // Seed valid room for casSaveRoom tests.
      const seeded = makeSampleRoom(code, 1);
      seeded.slots = [
        {
          player: {
            uid: "DV-M12A-2345",
            nickname: "Alice",
            avatar: {
              bg: "#3D3178",
              skin: "#E2A681",
              hair: "#1F1638",
              outfit: "#A78BFA",
              hairStyle: "short",
              accessory: "none",
            },
            level: 1,
          },
          ready: false,
          connected: true,
          wantsRematch: false,
          disconnectedAtIso: null,
        },
        null,
      ];
      assert.deepEqual(await store.createRoomIfAbsent(seeded, 120), { status: "created" });

      // 2. Real Lua invalid_input on casSaveRoom (non-positive TTL & malformed timerOps).
      const badCasTtl = await store.casSaveRoom({
        code,
        expectedVersion: 1,
        nextRoom: makeSampleRoom(code, 2),
        ttlSeconds: -1,
        nowMs,
      });
      assert.deepEqual(badCasTtl, { status: "invalid_input" });

      const badCasOps = await store.casSaveRoom({
        code,
        expectedVersion: 1,
        nextRoom: makeSampleRoom(code, 2),
        ttlSeconds: 120,
        nowMs,
        timerOps: [{ op: "schedule", job: { jobId: "", type: "turn_timeout" }, ttlSeconds: 0 } as never],
      });
      assert.deepEqual(badCasOps, { status: "invalid_input" });
      assert.equal((await store.getRoom(code))?.version, 1);

      // 3. RoomsService retry loop (joinRoom) MUST map real Lua invalid_input to 500 INTERNAL_ERROR
      //    (NOT 409 VERSION_CONFLICT) with casCalls === 1 (zero unintended CAS retry!).
      let casCalls = 0;
      const origCas = store.casSaveRoom.bind(store);
      store.casSaveRoom = async (input) => {
        casCalls += 1;
        return origCas({ ...input, ttlSeconds: 0 });
      };
      const roomsService = new RoomsService(
        store,
        {} as RoomInviteRepository,
        {
          isBlockedEitherWay: async () => false,
          findUserByUid: async (uid: string) => ({
            id: randomUUID(),
            uid,
            nickname: "Bob",
            avatarJson: null,
            level: 1,
          }),
        } as unknown as SocialRepository,
        new MatchEngineService(),
        {} as GamesService,
      );

      await assert.rejects(
        () => roomsService.joinRoom("DV-M12A-2345", code),
        (err: unknown) =>
          err instanceof ApiException &&
          err.getStatus() === 500 &&
          err.code === "INTERNAL_ERROR",
      );
      assert.equal(casCalls, 1);
      store.casSaveRoom = origCas;
    } finally {
      await client.del(REDIS_KEYS.roomState(code));
      await client.quit();
    }
  },
);
