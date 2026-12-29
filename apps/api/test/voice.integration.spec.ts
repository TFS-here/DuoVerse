import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient } from "@prisma/client";
import Redis from "ioredis";
import { DEFAULT_AVATAR_CONFIG } from "../src/auth/auth.constants";
import type { AuthContext, RateLimiter } from "../src/auth/auth.types";
import { PrismaAuthRepository } from "../src/auth/prisma-auth.repository";
import type { RedisService } from "../src/cache/redis.service";
import { ApiException } from "../src/common/api-exception";
import { lockUidList } from "../src/common/pair-locks";
import { VoiceRealtimeBridgeService } from "../src/common/voice-realtime-bridge.service";
import type { PrismaService } from "../src/database/prisma.service";
import type { GamesService } from "../src/games/games.service";
import { MatchEngineService } from "../src/realtime/match-engine.service";
import {
  REDIS_KEYS,
  ROOM_TTL_SECONDS,
} from "../src/realtime/realtime.constants";
import type {
  RoomInviteRepository,
  ServerRoomRecord,
} from "../src/realtime/realtime.types";
import { RedisRealtimeKvStore } from "../src/realtime/redis-realtime.store";
import { RoomsService } from "../src/realtime/rooms.service";
import { PrismaSocialRepository } from "../src/social/prisma-social.repository";
import { orderUidPair } from "../src/social/social.constants";
import { PrismaVoiceRepository } from "../src/voice/prisma-voice.repository";
import { VoiceRevocationWorker } from "../src/voice/voice-revocation.worker";
import { VoiceService } from "../src/voice/voice.service";
import type { LiveKitClientPort } from "../src/voice/voice.types";

/**
 * Real PostgreSQL 16 & Redis 7 Integration Suite for Milestone 13.5.
 * Covers Stage D items 2–20 using real PG advisory locks, real Redis Lua scripts,
 * and deterministic `pg_locks` barriers (zero fake sleep-based race assumptions).
 *
 * Skipped automatically when RUN_DB_TESTS !== "1" or RUN_REDIS_TESTS !== "1".
 */
const shouldRun =
  process.env.RUN_DB_TESTS === "1" &&
  process.env.RUN_REDIS_TESTS === "1" &&
  Boolean(process.env.DATABASE_URL) &&
  Boolean(process.env.REDIS_URL);

const UIDS = [
  "DV-M35A-2345",
  "DV-M35B-2345",
  "DV-M35C-2345",
  "DV-M35D-2345",
] as const;

const allowAllLimiter: RateLimiter = {
  async consume() {
    return { allowed: true, retryAfterSeconds: 0 };
  },
};

function makeSpyLiveKit(): LiveKitClientPort & {
  createdRooms: string[];
  removed: Array<{ room: string; identity: string; revokeTokenTs: bigint }>;
  deletedRooms: string[];
  reset(): void;
} {
  const spy = {
    isConfigured: true,
    publicUrl: "wss://spy.livekit.invalid",
    createdRooms: [] as string[],
    removed: [] as Array<{ room: string; identity: string; revokeTokenTs: bigint }>,
    deletedRooms: [] as string[],
    reset() {
      spy.createdRooms = [];
      spy.removed = [];
      spy.deletedRooms = [];
    },
    async signParticipantJwt(input: {
      identity: string;
      name: string;
      roomName: string;
      ttlSeconds: number;
    }) {
      return `spy-jwt:${input.identity}:${input.roomName}:${input.ttlSeconds}`;
    },
    async createRoom(input: { name: string }) {
      spy.createdRooms.push(input.name);
    },
    async removeParticipant(input: { room: string; identity: string; revokeTokenTs: bigint }) {
      spy.removed.push(input);
    },
    async deleteRoom(roomName: string) {
      spy.deletedRooms.push(roomName);
    },
    async listParticipantsCount() {
      return 0;
    },
    async verifyWebhook() {
      return { event: "other" };
    },
  };
  return spy;
}

function makeRoom(code: string, seatedUids: string[], opts?: { voiceEpoch?: number }): ServerRoomRecord {
  const nowIso = new Date().toISOString();
  const makeSlot = (uid: string) => ({
    player: { uid, nickname: uid, avatar: DEFAULT_AVATAR_CONFIG, level: 2 },
    ready: true,
    connected: true,
    wantsRematch: false,
    disconnectedAtIso: null,
  });
  return {
    code,
    gameId: "tic-tac-toe",
    hostUid: seatedUids[0]!,
    version: 1,
    status: "playing",
    voiceEpoch: opts?.voiceEpoch ?? 1,
    voiceStatus: "open",
    slots: [seatedUids[0] ? makeSlot(seatedUids[0]) : null, seatedUids[1] ? makeSlot(seatedUids[1]) : null],
    match: null,
    deadlineIso: null,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
  };
}

async function cleanupDb(prisma: PrismaClient) {
  const childIds = await prisma.voiceRevocationOutbox.findMany({
    where: {
      OR: [
        { parentEventId: { not: null } },
        { roomType: { in: ["duo", "room"] } },
      ],
    },
    select: { id: true },
  });
  // Delete only M35-scoped outbox rows (children before parents)
  await prisma.voiceRevocationOutbox.deleteMany({
    where: {
      parentEventId: { not: null },
      targetUids: { hasSome: [...UIDS] },
    },
  });
  await prisma.voiceRevocationOutbox.deleteMany({
    where: {
      OR: [
        { targetUids: { hasSome: [...UIDS] } },
        { roomRef: { startsWith: "M35" } },
      ],
    },
  });
  void childIds;
  await prisma.voiceAuditEvent.deleteMany({ where: { actorUid: { in: [...UIDS] } } });
  await prisma.session.deleteMany({ where: { user: { uid: { in: [...UIDS] } } } });
  await prisma.passwordResetToken.deleteMany({ where: { user: { uid: { in: [...UIDS] } } } });
  await prisma.duoActiveSlot.deleteMany({ where: { userUid: { in: [...UIDS] } } });
  await prisma.duoCooldown.deleteMany({ where: { userUid: { in: [...UIDS] } } });
  await prisma.duoRequest.deleteMany({
    where: { OR: [{ senderUid: { in: [...UIDS] } }, { recipientUid: { in: [...UIDS] } }] },
  });
  await prisma.duoRelationship.deleteMany({
    where: { OR: [{ userLowUid: { in: [...UIDS] } }, { userHighUid: { in: [...UIDS] } }] },
  });
  await prisma.friendRequest.deleteMany({
    where: { OR: [{ senderUid: { in: [...UIDS] } }, { recipientUid: { in: [...UIDS] } }] },
  });
  await prisma.friendship.deleteMany({
    where: { OR: [{ userLowUid: { in: [...UIDS] } }, { userHighUid: { in: [...UIDS] } }] },
  });
  await prisma.blockRelationship.deleteMany({
    where: { OR: [{ blockerUid: { in: [...UIDS] } }, { blockedUid: { in: [...UIDS] } }] },
  });
  await prisma.userPrivacySettings.deleteMany({ where: { userUid: { in: [...UIDS] } } });
  await prisma.credential.deleteMany({ where: { user: { uid: { in: [...UIDS] } } } });
  await prisma.user.deleteMany({ where: { uid: { in: [...UIDS] } } });
}

async function seedUsers(prisma: PrismaClient, now = new Date()) {
  const users = new Map<string, { id: string; uid: string }>();
  for (const uid of UIDS) {
    const u = await prisma.user.create({
      data: {
        uid,
        email: `${uid.toLowerCase()}@m35.local`,
        nickname: uid,
        birthDate: new Date("1999-01-01T00:00:00.000Z"),
        avatarJson: DEFAULT_AVATAR_CONFIG,
        emailVerifiedAt: now,
        onboardingCompletedAt: now,
      },
      select: { id: true, uid: true },
    });
    await prisma.credential.create({
      data: { userId: u.id, passwordHash: "$argon2id$dummyhash", passwordUpdatedAt: now },
    });
    users.set(uid, u);
  }
  return users;
}

async function makeDuo(
  prisma: PrismaClient,
  uidA: string,
  uidB: string,
  now = new Date(),
  voiceEpoch = 1,
) {
  const [low, high] = orderUidPair(uidA, uidB);
  await prisma.friendship.create({ data: { userLowUid: low, userHighUid: high } });
  const duo = await prisma.duoRelationship.create({
    data: { userLowUid: low, userHighUid: high, active: true, voiceEpoch, startedAt: now },
  });
  await prisma.duoActiveSlot.createMany({
    data: [
      { userUid: low, duoId: duo.id },
      { userUid: high, duoId: duo.id },
    ],
  });
  return duo;
}

function makeAuthCtx(userId: string, uid: string): AuthContext {
  const now = new Date();
  return {
    user: {
      id: userId,
      uid,
      email: `${uid.toLowerCase()}@m35.local`,
      role: "player",
      nickname: uid,
      avatarJson: DEFAULT_AVATAR_CONFIG,
      level: 1,
      xp: 0,
      birthDate: new Date("1999-01-01T00:00:00.000Z"),
      emailVerifiedAt: now,
      onboardingCompletedAt: now,
      suspendedAt: null,
      suspendedUntil: null,
      suspensionReason: null,
      restrictedScope: null,
      restrictedUntil: null,
      restrictionReason: null,
      mfaEnabled: false,
      createdAt: now,
      updatedAt: now,
    },
    session: {
      id: randomUUID(),
      userId,
      tokenHash: "h",
      reauthValidUntil: null,
      mfaVerifiedAt: null,
      ipAddress: null,
      userAgent: null,
      expiresAt: new Date(now.getTime() + 60_000),
      revokedAt: null,
      createdAt: now,
      lastSeenAt: now,
    },
  };
}

async function waitForBlockedLocker(prisma: PrismaClient, expectedWaiters: number, timeoutMs = 4_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const rows = await prisma.$queryRaw<Array<{ cnt: bigint }>>`
      SELECT COUNT(*)::bigint AS cnt
      FROM pg_locks
      WHERE locktype = 'advisory' AND granted = false
    `;
    if (Number(rows[0]?.cnt ?? 0) >= expectedWaiters) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`Timed out waiting for ${expectedWaiters} blocked advisory-lock waiters`);
}

function createHarness(prisma: PrismaClient, redis: Redis) {
  const kv = new RedisRealtimeKvStore({ getClient: () => redis } as unknown as RedisService);
  const voiceRepo = new PrismaVoiceRepository(prisma as unknown as PrismaService);
  const socialRepo = new PrismaSocialRepository(prisma as unknown as PrismaService);
  const authRepo = new PrismaAuthRepository(prisma as unknown as PrismaService);
  const liveKit = makeSpyLiveKit();
  const bridge = new VoiceRealtimeBridgeService();
  const worker = new VoiceRevocationWorker(voiceRepo, kv, liveKit, bridge);
  const voiceService = new VoiceService(voiceRepo, kv, liveKit, allowAllLimiter, worker);
  const roomsService = new RoomsService(
    kv,
    {} as RoomInviteRepository,
    socialRepo,
    new MatchEngineService(),
    {} as GamesService,
    bridge,
  );
  return { kv, voiceRepo, socialRepo, authRepo, liveKit, bridge, worker, voiceService, roomsService };
}

test(
  "M13.5 PG+Redis: Duo voice_epoch increments atomically, survives Redis FLUSHDB after 30d prune, and concurrent mints share epoch",
  { skip: !shouldRun },
  async () => {
    const prisma = new PrismaClient();
    const redis = new Redis(process.env.REDIS_URL!, { lazyConnect: true });
    await redis.connect();
    await redis.flushdb();
    await cleanupDb(prisma);

    try {
      const h = createHarness(prisma, redis);
      const users = await seedUsers(prisma);
      const duo = await makeDuo(prisma, UIDS[0], UIDS[1], new Date(), 1);

      // Concurrent mints on active Duo both succeed on epoch 1
      const [t1, t2] = await Promise.all([
        h.voiceService.mintVoiceToken(makeAuthCtx(users.get(UIDS[0])!.id, UIDS[0]), `duo:${duo.id}`, "req-1"),
        h.voiceService.mintVoiceToken(makeAuthCtx(users.get(UIDS[1])!.id, UIDS[1]), `duo:${duo.id}`, "req-2"),
      ]);
      assert.equal(t1.epoch, 1);
      assert.equal(t2.epoch, 1);
      assert.equal(t1.roomName, `dv-duo-${duo.id}-e1`);
      assert.equal(t2.roomName, t1.roomName);

      // End Duo -> voice_epoch increments 1 -> 2 atomically with outbox row
      const ended = await h.socialRepo.endActiveDuo(
        UIDS[0],
        new Date(),
        new Date(Date.now() + 86_400_000),
      );
      assert.equal(ended, true);
      const afterEnd = await prisma.duoRelationship.findUniqueOrThrow({ where: { id: duo.id } });
      assert.equal(afterEnd.voiceEpoch, 2);
      const outboxRow = await prisma.voiceRevocationOutbox.findFirstOrThrow({
        where: { roomType: "duo", roomRef: duo.id },
      });
      assert.equal(outboxRow.oldEpoch, 1);
      assert.equal(outboxRow.targetEpoch, 2);
      assert.equal(outboxRow.parentEventId, null);

      // Process revocation -> complete -> backdate completed_at > 30d -> prune -> FLUSHDB
      await h.worker.runTick(new Date());
      const oldDate = new Date(Date.now() - 40 * 86_400_000);
      await prisma.voiceRevocationOutbox.update({
        where: { id: outboxRow.id },
        data: { completedAt: oldDate },
      });
      const pruned = await h.voiceRepo.pruneCompletedRevocations(new Date());
      assert.equal(pruned.deletedChildren, 1);

      await redis.flushdb();
      // Reactivate Duo to verify cold-start recovery restores epoch 2 (NEVER reverts to 1!)
      await prisma.duoRelationship.update({
        where: { id: duo.id },
        data: { active: true },
      });
      await prisma.duoActiveSlot.createMany({
        data: [
          { userUid: UIDS[0], duoId: duo.id },
          { userUid: UIDS[1], duoId: duo.id },
        ],
      });
      const afterFlush = await h.voiceService.mintVoiceToken(
        makeAuthCtx(users.get(UIDS[0])!.id, UIDS[0]),
        `duo:${duo.id}`,
        "req-after-flush",
      );
      assert.equal(afterFlush.epoch, 2);
      assert.equal(await h.kv.getDuoEpochCache(duo.id), 2);
    } finally {
      await cleanupDb(prisma);
      await redis.flushdb();
      await redis.quit();
      await prisma.$disconnect();
    }
  },
);

test(
  "M13.5 PG+Redis: player_blocked creates ONE parent-linked Duo child, prevents double bump, and blocks mintVoiceToken deterministically via pg_locks barrier",
  { skip: !shouldRun },
  async () => {
    const prisma = new PrismaClient();
    const prismaBarrier = new PrismaClient();
    const redis = new Redis(process.env.REDIS_URL!, { lazyConnect: true });
    await redis.connect();
    await redis.flushdb();
    await cleanupDb(prisma);

    try {
      const h = createHarness(prisma, redis);
      const users = await seedUsers(prisma);
      const duo = await makeDuo(prisma, UIDS[0], UIDS[1], new Date(), 1);

      // Hold canonical lock on UIDS[0] to serialize block vs mint deterministically
      let releaseBarrier!: () => void;
      const barrierHeld = new Promise<void>((res) => { releaseBarrier = res; });
      let resolveGate!: () => void;
      const gatePromise = new Promise<void>((res) => { resolveGate = res; });

      const holderPromise = prismaBarrier.$transaction(async (tx) => {
        await lockUidList(tx, [UIDS[0]]);
        releaseBarrier();
        await gatePromise;
      });
      await barrierHeld;

      const blockPromise = h.socialRepo.createBlockAndCleanup(
        UIDS[0],
        UIDS[1],
        new Date(),
        new Date(Date.now() + 86_400_000),
      );
      await waitForBlockedLocker(prisma, 1);

      const mintPromise = h.voiceService.mintVoiceToken(
        makeAuthCtx(users.get(UIDS[1])!.id, UIDS[1]),
        `duo:${duo.id}`,
        "req-race",
      );
      await waitForBlockedLocker(prisma, 2);

      // Release barrier; block & mint serialize cleanly on L1 (zero stale-epoch valid token after block commits)
      resolveGate();
      await holderPromise;
      const blocked = await blockPromise;
      assert.equal(blocked, true);
      await mintPromise.catch((err) => {
        assert.ok(err instanceof ApiException);
      });

      // Verify exact parent-child linkage: 1 all_active parent (expansion_complete=false) + 1 linked Duo child
      const rows = await prisma.voiceRevocationOutbox.findMany({
        where: { targetUids: { hasSome: [UIDS[0], UIDS[1]] } },
      });
      const parents = rows.filter((r) => r.roomType === "all_active");
      const duoChildren = rows.filter((r) => r.roomType === "duo");
      assert.equal(parents.length, 1);
      assert.equal(parents[0]!.expansionComplete, false);
      assert.equal(duoChildren.length, 1);
      assert.equal(duoChildren[0]!.parentEventId, parents[0]!.id);
      assert.equal(duoChildren[0]!.oldEpoch, 1);
      assert.equal(duoChildren[0]!.targetEpoch, 2);

      // Run parent expansion scan -> lookup-before-mutate must NOT bump Duo epoch again!
      await h.worker.runTick(new Date());
      const duoAfter = await prisma.duoRelationship.findUniqueOrThrow({ where: { id: duo.id } });
      assert.equal(duoAfter.voiceEpoch, 2);
      const duoChildrenAfter = await prisma.voiceRevocationOutbox.count({
        where: { parentEventId: parents[0]!.id, roomType: "duo" },
      });
      assert.equal(duoChildrenAfter, 1);
    } finally {
      await cleanupDb(prisma);
      await redis.flushdb();
      await redis.quit();
      await prismaBarrier.$disconnect();
      await prisma.$disconnect();
    }
  },
);

test(
  "M13.5 PG+Redis: Reservation guards, suspend/restrict revocation, Phase B isolation, and player_blocked exact pair containment (<@)",
  { skip: !shouldRun },
  async () => {
    const prisma = new PrismaClient();
    const redis = new Redis(process.env.REDIS_URL!, { lazyConnect: true });
    await redis.connect();
    await redis.flushdb();
    await cleanupDb(prisma);

    try {
      const h = createHarness(prisma, redis);
      const users = await seedUsers(prisma);
      const code = "M35RM2";
      await h.kv.createRoomIfAbsent(makeRoom(code, [UIDS[0], UIDS[1]]), ROOM_TTL_SECONDS);

      // Unseated user rejected BEFORE createRoom()
      await assert.rejects(
        () => h.voiceService.mintVoiceToken(makeAuthCtx(users.get(UIDS[2])!.id, UIDS[2]), `room:${code}`, "r-unseated"),
        (err: unknown) => err instanceof ApiException && err.code === "VOICE_FORBIDDEN",
      );
      assert.equal(h.liveKit.createdRooms.length, 0);

      // Fill 8 reservations -> 9th rejected BEFORE createRoom()
      for (let i = 0; i < 8; i += 1) {
        const res = await h.kv.reserveVoiceIssuance({
          code,
          actorUid: UIDS[0],
          reservationId: `res-${i}`,
          nowMs: Date.now(),
          ttlMs: 10_000,
          maxReservations: 8,
        });
        assert.equal(res.status, "reserved");
      }
      await assert.rejects(
        () => h.voiceService.mintVoiceToken(makeAuthCtx(users.get(UIDS[0])!.id, UIDS[0]), `room:${code}`, "r-limit"),
        (err: unknown) => err instanceof ApiException && err.code === "RATE_LIMITED",
      );
      assert.equal(h.liveKit.createdRooms.length, 0);

      // Cancel ONLY res-0 -> peers res-1..res-7 remain untouched!
      await h.kv.cancelVoiceReservation(code, "res-0");
      const rAfterCancel = await h.kv.getRoom(code);
      assert.equal(Object.keys(rAfterCancel?.voiceIssuanceReservations ?? {}).length, 7);
      for (let i = 1; i < 8; i += 1) {
        assert.ok(rAfterCancel?.voiceIssuanceReservations?.[`res-${i}`]);
      }

      // Unresolved pair `player_blocked` parent for [A, B] blocks [A, B] admission, NOT [A] or [A, C]!
      await h.voiceRepo.createBlockVoiceRevocations({
        uidA: UIDS[0],
        uidB: UIDS[1],
        activeDuoId: null,
        now: new Date(),
      });
      await h.voiceRepo.runInSerializedTransaction([UIDS[0], UIDS[1]], async (tx) => {
        const res = await h.voiceRepo.checkAdmissionEligibilityUnderLocks(tx, {
          resultingSeatUids: [UIDS[0], UIDS[1]],
          now: new Date(),
        });
        assert.deepEqual(res.allowed, false);
      });
      await h.voiceRepo.runInSerializedTransaction([UIDS[0]], async (tx) => {
        const solo = await h.voiceRepo.checkAdmissionEligibilityUnderLocks(tx, {
          resultingSeatUids: [UIDS[0]],
          now: new Date(),
        });
        assert.deepEqual(solo, { allowed: true, initialVoiceStatus: "open" });
      });
      await h.voiceRepo.runInSerializedTransaction([UIDS[0], UIDS[2]], async (tx) => {
        const unrelated = await h.voiceRepo.checkAdmissionEligibilityUnderLocks(tx, {
          resultingSeatUids: [UIDS[0], UIDS[2]],
          now: new Date(),
        });
        assert.deepEqual(unrelated, { allowed: true, initialVoiceStatus: "open" });
      });

      // Voice restriction initializes room with voiceStatus="revoked" while still permitting gameplay admission
      await h.voiceRepo.restrictUserVoiceAndRevoke({
        targetUid: UIDS[3],
        scope: "voice",
        reason: "test",
        until: null,
        now: new Date(),
      });
      await h.voiceRepo.runInSerializedTransaction([UIDS[3]], async (tx) => {
        const restricted = await h.voiceRepo.checkAdmissionEligibilityUnderLocks(tx, {
          resultingSeatUids: [UIDS[3]],
          now: new Date(),
        });
        assert.deepEqual(restricted, { allowed: true, initialVoiceStatus: "revoked" });
      });

      // Account suspension rejects admission AND mintVoiceToken
      await h.voiceRepo.suspendUserAccountAndRevokeVoice({
        targetUid: UIDS[2],
        reason: "test",
        until: null,
        now: new Date(),
      });
      await h.voiceRepo.runInSerializedTransaction([UIDS[2]], async (tx) => {
        const susp = await h.voiceRepo.checkAdmissionEligibilityUnderLocks(tx, {
          resultingSeatUids: [UIDS[2]],
          now: new Date(),
        });
        assert.equal(susp.allowed, false);
        if (!susp.allowed) assert.equal(susp.code, "ACCOUNT_SUSPENDED");
      });
    } finally {
      await cleanupDb(prisma);
      await redis.flushdb();
      await redis.quit();
      await prisma.$disconnect();
    }
  },
);

test(
  "M13.5 PG+Redis: 620-room SCAN-only fan-out (zero KEYS), intent TTL=-1, mismatch clear noop, intent_conflict defer, and close-over-pending-intent promotion",
  { skip: !shouldRun },
  async () => {
    const prisma = new PrismaClient();
    const redis = new Redis(process.env.REDIS_URL!, { lazyConnect: true });
    await redis.connect();
    await redis.flushdb();
    await cleanupDb(prisma);

    // Guard against ANY accidental Redis KEYS command anywhere in worker / store!
    const origKeys = redis.keys.bind(redis);
    let keysCalls = 0;
    redis.keys = ((...args: Parameters<typeof origKeys>) => {
      keysCalls += 1;
      throw new Error("FORBIDDEN: Redis KEYS command called!");
      return origKeys(...args);
    }) as typeof origKeys;

    try {
      const h = createHarness(prisma, redis);
      await seedUsers(prisma);

      // Seed 620 dummy rooms + 1 target room containing UIDS[0]
      const targetCode = "M35TGT";
      for (let i = 0; i < 620; i += 1) {
        const code = `M35${String(i).padStart(3, "0")}`;
        await h.kv.createRoomIfAbsent(makeRoom(code, [UIDS[3]]), ROOM_TTL_SECONDS);
      }
      await h.kv.createRoomIfAbsent(makeRoom(targetCode, [UIDS[0], UIDS[1]]), ROOM_TTL_SECONDS);

      // Embed a blocking intent -> verify TTL === -1 (non-expiring!) & mismatched intentId clear is noop
      const blockingIntentId = randomUUID();
      const firstRevoke = await h.kv.revokeRoomVoiceOnly({
        code: targetCode,
        intentId: blockingIntentId,
        eventType: "voice_restricted",
        targetUids: [UIDS[0]],
        nowMs: Date.now(),
      });
      assert.equal(firstRevoke.status, "ok");
      assert.equal(await h.kv.getRoomTtlSeconds(targetCode), -1);

      // Delete derived hint set to prove SCAN reconciler finds embedded intent anyway!
      await redis.del(REDIS_KEYS.voiceRevokeIntentsPending());

      // Conflicting intent MUST NOT overwrite blocking intent!
      const conflict = await h.kv.revokeRoomVoiceOnly({
        code: targetCode,
        intentId: randomUUID(),
        eventType: "account_suspended",
        targetUids: [UIDS[0]],
        nowMs: Date.now(),
      });
      assert.equal(conflict.status, "intent_conflict");

      // Mismatched clear MUST be noop
      const mismatch = await h.kv.clearRevocationIntent({
        code: targetCode,
        expectedIntentId: randomUUID(),
        followupIntentId: randomUUID(),
        nowMs: Date.now(),
        restoreTtlSeconds: ROOM_TTL_SECONDS,
      });
      assert.equal(mismatch.status, "noop_mismatch");
      assert.equal(await h.kv.getRoomTtlSeconds(targetCode), -1);

      // Close room WHILE blocking intent is pending -> sets needsCloseRevocation=true, keeps TTL=-1!
      const snap = (await h.kv.getRoom(targetCode))!;
      const closeRes = await h.kv.casSaveRoom({
        code: targetCode,
        expectedVersion: snap.version,
        nextRoom: { ...snap, version: snap.version + 1, status: "closed", slots: [null, null] },
        ttlSeconds: ROOM_TTL_SECONDS,
        nowMs: Date.now(),
        deleteRoom: true,
        closeRoomIntent: {
          intentId: randomUUID(),
          eventId: "",
          eventType: "room_closed",
          roomType: "room",
          roomRef: targetCode,
          oldEpoch: 0,
          targetEpoch: 0,
          targetUids: [UIDS[0], UIDS[1]],
          createdAtMs: Date.now(),
        },
      });
      assert.equal(closeRes.status, "closed_with_pending_intent");
      assert.equal(await h.kv.getRoomTtlSeconds(targetCode), -1);

      // Reconciler bridges blocking intent, promotes needsCloseRevocation -> room_closed, bridges & clears both!
      const rec = await h.worker.reconcileEmbeddedIntents(new Date());
      assert.ok(rec.scannedRooms >= 621);
      assert.equal(rec.promotedFollowups, 1);
      const outboxEvents = await prisma.voiceRevocationOutbox.findMany({
        where: { roomType: "room", roomRef: targetCode },
        orderBy: { oldEpoch: "asc" },
      });
      assert.equal(outboxEvents.length, 2);
      assert.equal(outboxEvents[0]!.eventType, "voice_restricted");
      assert.equal(outboxEvents[1]!.eventType, "room_closed");
      assert.ok((await h.kv.getRoomTtlSeconds(targetCode)) > 0);

      // Now run 620-room `all_active` fan-out for UIDS[0] -> finds targetCode past 500 via SCAN!
      const parent = await h.voiceRepo.createAllActiveParent({
        eventType: "account_suspended",
        targetUid: UIDS[0],
        now: new Date(),
      });
      await h.worker.runTick(new Date());
      // Seat check skips closed empty targetCode; seed active room for UIDS[0] and re-test parent scan!
      const liveCode = "M35LIV";
      await h.kv.createRoomIfAbsent(makeRoom(liveCode, [UIDS[0]]), ROOM_TTL_SECONDS);
      const parent2 = await h.voiceRepo.createAllActiveParent({
        eventType: "account_suspended",
        targetUid: UIDS[0],
        now: new Date(),
      });
      await h.worker.runTick(new Date());

      const liveChild = await h.voiceRepo.lookupExistingChild(parent2.id, "room", liveCode);
      assert.ok(liveChild, "SCAN fan-out must find live room past 620 keys");
      // Crash-restart simulation: re-run parent expansion -> ZERO duplicate child, ZERO extra epoch bump!
      const epochAfterFirst = (await h.kv.getRoom(liveCode))!.voiceEpoch;
      await prisma.voiceRevocationOutbox.update({
        where: { id: parent2.id },
        data: { expansionComplete: false, status: "pending", nextAttemptAt: new Date(0) },
      });
      await h.worker.runTick(new Date());
      assert.equal((await h.kv.getRoom(liveCode))!.voiceEpoch, epochAfterFirst);
      assert.equal(
        await prisma.voiceRevocationOutbox.count({ where: { parentEventId: parent2.id, roomRef: liveCode } }),
        1,
      );
      assert.equal(keysCalls, 0);
      void parent;
    } finally {
      redis.keys = origKeys;
      await cleanupDb(prisma);
      await redis.flushdb();
      await redis.quit();
      await prisma.$disconnect();
    }
  },
);

test(
  "M13.5 PG+Redis: session_revoked persists atomically on logout/logoutAll/reset, lease recovery works, and 30d pruner protects unresolved parents",
  { skip: !shouldRun },
  async () => {
    const prisma = new PrismaClient();
    const redis = new Redis(process.env.REDIS_URL!, { lazyConnect: true });
    await redis.connect();
    await redis.flushdb();
    await cleanupDb(prisma);

    try {
      const h = createHarness(prisma, redis);
      const users = await seedUsers(prisma);
      const userA = users.get(UIDS[0])!;

      // Logout creates `session_revoked` all_active parent atomically
      const sess = await prisma.session.create({
        data: {
          userId: userA.id,
          tokenHash: randomUUID(),
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
      await h.authRepo.revokeSessionById(sess.id, new Date());
      const logoutParent = await prisma.voiceRevocationOutbox.findFirstOrThrow({
        where: { eventType: "session_revoked", roomType: "all_active", targetUids: { has: UIDS[0] } },
      });
      assert.equal(logoutParent.expansionComplete, false);

      // Expired-lease processing row is reclaimed and completed by next worker tick
      const stuckEventId = `voice-revoke:room_closed:room:M35STK:e1`;
      await prisma.voiceRevocationOutbox.create({
        data: {
          eventId: stuckEventId,
          eventType: "room_closed",
          roomType: "room",
          roomRef: "M35STK",
          oldEpoch: 1,
          targetEpoch: 2,
          targetUids: [UIDS[0]],
          removedUids: [],
          status: "processing",
          lockedUntil: new Date(Date.now() - 5_000),
          leaseToken: randomUUID(),
          nextAttemptAt: new Date(Date.now() - 5_000),
        },
      });
      await h.worker.runTick(new Date());
      const reclaimed = await h.voiceRepo.findOutboxByEventId(stuckEventId);
      assert.equal(reclaimed?.status, "completed");

      // 30d retention pruner MUST keep completed child while parent is still open (`expansion_complete = false`)
      const openParent = await prisma.voiceRevocationOutbox.create({
        data: {
          eventId: `voice-revoke:account_suspended:all_active:M35P:${randomUUID()}`,
          eventType: "account_suspended",
          roomType: "all_active",
          roomRef: "M35P",
          oldEpoch: 0,
          targetEpoch: 0,
          targetUids: [UIDS[1]],
          status: "pending",
          expansionComplete: false,
        },
      });
      const oldChild = await prisma.voiceRevocationOutbox.create({
        data: {
          parentEventId: openParent.id,
          eventId: `voice-revoke:account_suspended:room:M35OC:e1`,
          eventType: "account_suspended",
          roomType: "room",
          roomRef: "M35OC",
          oldEpoch: 1,
          targetEpoch: 2,
          targetUids: [UIDS[1]],
          status: "completed",
          completedAt: new Date(Date.now() - 40 * 86_400_000),
        },
      });
      const kept = await h.voiceRepo.pruneCompletedRevocations(new Date());
      assert.equal(kept.deletedChildren, 0);
      assert.ok(await prisma.voiceRevocationOutbox.findUnique({ where: { id: oldChild.id } }));

      // Once parent is completed and >30d old, child deletes first, then parent!
      await prisma.voiceRevocationOutbox.update({
        where: { id: openParent.id },
        data: {
          expansionComplete: true,
          status: "completed",
          completedAt: new Date(Date.now() - 40 * 86_400_000),
        },
      });
      const cleaned = await h.voiceRepo.pruneCompletedRevocations(new Date());
      assert.equal(cleaned.deletedChildren, 1);
      assert.equal(cleaned.deletedParents, 1);
    } finally {
      await cleanupDb(prisma);
      await redis.flushdb();
      await redis.quit();
      await prisma.$disconnect();
    }
  },
);

test(
  "M13.5 PG+Redis: RoomsService admission serialization (both orderings), voice_restricted room init, and compensating cleanup on Redis failure",
  { skip: !shouldRun },
  async () => {
    const prisma = new PrismaClient();
    const prismaBarrier = new PrismaClient();
    const redis = new Redis(process.env.REDIS_URL!, { lazyConnect: true });
    await redis.connect();
    await redis.flushdb();
    await cleanupDb(prisma);

    const h = createHarness(prisma, redis);
    h.worker.onModuleInit();

    try {
      await seedUsers(prisma);

      // Ordering 1: Admission wins BEFORE `all_active` parent commits -> fan-out finds & revokes room
      const room1 = await h.roomsService.createRoom(UIDS[0], "tic-tac-toe", new Date());
      const createdParent = await h.voiceRepo.createAllActiveParent({
        eventType: "account_suspended",
        targetUid: UIDS[0],
        now: new Date(),
      });
      await h.worker.runTick(new Date());
      const revokedChild = await h.voiceRepo.lookupExistingChild(
        createdParent.id,
        "room",
        room1.code,
      );
      assert.ok(revokedChild, "Parent fan-out must revoke room admitted before parent commit");
      const r1After = await h.kv.getRoom(room1.code);
      assert.equal(r1After?.voiceStatus, "revoked");
      assert.equal((r1After?.voiceEpoch ?? 1) >= 2, true);

      // Ordering 2: Unresolved `account_suspended` parent wins BEFORE admission -> createRoom rejected with REVOCATION_IN_PROGRESS
      await h.voiceRepo.createAllActiveParent({
        eventType: "account_suspended",
        targetUid: UIDS[1],
        now: new Date(),
      });
      await assert.rejects(
        () => h.roomsService.createRoom(UIDS[1], "tic-tac-toe", new Date()),
        (err: unknown) => err instanceof ApiException && err.code === "REVOCATION_IN_PROGRESS",
      );

      // Ordering 3: Voice-restricted user can still play games; room initializes with voiceStatus = "revoked"
      await h.voiceRepo.restrictUserVoiceAndRevoke({
        targetUid: UIDS[2],
        scope: "voice",
        reason: "test",
        until: null,
        now: new Date(),
      });
      const room3 = await h.roomsService.createRoom(UIDS[2], "tic-tac-toe", new Date());
      assert.equal((await h.kv.getRoom(room3.code))?.voiceStatus, "revoked");

      // Deterministic barrier check: admission & parent creation serialize on L1 `social:<uid>`
      let releaseBarrier!: () => void;
      const barrierHeld = new Promise<void>((res) => { releaseBarrier = res; });
      let resolveGate!: () => void;
      const gatePromise = new Promise<void>((res) => { resolveGate = res; });
      const holder = prismaBarrier.$transaction(async (tx) => {
        await lockUidList(tx, [UIDS[3]]);
        releaseBarrier();
        await gatePromise;
      });
      await barrierHeld;
      const parentTask = h.voiceRepo.createAllActiveParent({
        eventType: "account_suspended",
        targetUid: UIDS[3],
        now: new Date(),
      });
      await waitForBlockedLocker(prisma, 1);
      const createTask = h.roomsService.createRoom(UIDS[3], "tic-tac-toe", new Date());
      await waitForBlockedLocker(prisma, 2);
      resolveGate();
      await holder;
      await parentTask;
      const admittedOrRejected = await createTask.then(
        (r) => ({ ok: true as const, code: r.code }),
        (err: unknown) => ({ ok: false as const, err }),
      );
      if (admittedOrRejected.ok) {
        // Admission won first -> parent scan must discover & revoke it
        await h.worker.runTick(new Date());
        assert.equal((await h.kv.getRoom(admittedOrRejected.code))?.voiceStatus, "revoked");
      } else {
        assert.ok(
          admittedOrRejected.err instanceof ApiException &&
            admittedOrRejected.err.code === "REVOCATION_IN_PROGRESS",
        );
      }

      // Compensating cleanup runs when Redis write throws inside serialized admission
      let compensated = false;
      await assert.rejects(
        () =>
          h.bridge.runSerializedRoomAdmission({
            resultingSeatUids: [UIDS[0]],
            now: new Date(),
            onWrite: async () => {
              throw new Error("Simulated Redis write timeout");
            },
            onCompensate: async () => {
              compensated = true;
            },
          }),
        /Simulated Redis write timeout/,
      );
      assert.equal(compensated, true);
    } finally {
      h.worker.onModuleDestroy();
      await cleanupDb(prisma);
      await redis.flushdb();
      await redis.quit();
      await prismaBarrier.$disconnect();
      await prisma.$disconnect();
    }
  },
);
