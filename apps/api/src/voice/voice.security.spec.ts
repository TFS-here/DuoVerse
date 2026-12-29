import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import cookieParser from "cookie-parser";
import {
  buildLiveKitRoomName,
  parseVoicePartyId,
  VOICE_INITIAL_TOKEN_TTL_SECONDS,
} from "@duoverse/contracts";
import { WebhookReceiver } from "livekit-server-sdk";
import { AccessToken } from "livekit-server-sdk";
import { AUTH_REPOSITORY } from "../auth/auth.constants";
import type { AuthContext, RateLimiter } from "../auth/auth.types";
import { ApiException } from "../common/api-exception";
import { applyBoundedJsonBodyParser } from "../common/body-limit.middleware";
import { VoiceRealtimeBridgeService } from "../common/voice-realtime-bridge.service";
import { APP_ENV } from "../config/config.module";
import type { AppEnv } from "../config/env.schema";
import { MatchEngineService } from "../realtime/match-engine.service";
import { MatchmakingService } from "../realtime/matchmaking.service";
import {
  MAX_GAMEPLAY_ROOM_RECORD_BYTES,
  MAX_ROOM_RECORD_BYTES,
} from "../realtime/realtime.constants";
import type {
  RealtimeKvStore,
  RoomInviteRepository,
  ServerRoomRecord,
} from "../realtime/realtime.types";
import { RoomsService } from "../realtime/rooms.service";
import type { GamesService } from "../games/games.service";
import type { SocialRepository } from "../social/social.types";
import { buildVoiceParticipantGrant, LiveKitSdkAdapter } from "./livekit-sdk.adapter";
import type { PrismaVoiceRepository } from "./prisma-voice.repository";
import { VoiceRevocationWorker } from "./voice-revocation.worker";
import {
  buildVoiceRevocationEventId,
  computeVoiceRevocationBackoffMs,
} from "./voice.constants";
import { VoiceController } from "./voice.controller";
import { VoiceService } from "./voice.service";
import type { LiveKitClientPort, VoiceRevocationOutboxRecord } from "./voice.types";

const TEST_API_KEY = "APIdevtestkey123456";
const TEST_API_SECRET = "devtestsecretvalue_must_be_long_enough_for_hs256_signing_987654";
const TEST_LK_URL = "wss://unit-test.livekit.invalid";

function makeTestEnv(): AppEnv {
  return {
    NODE_ENV: "test",
    PORT: 4000,
    HOST: "127.0.0.1",
    DATABASE_URL: "postgresql://dummy:dummy@127.0.0.1:5432/dummy",
    REDIS_URL: "redis://127.0.0.1:6379",
    SESSION_SECRET: "unit-test-session-secret-not-for-production-32chars",
    ALLOWED_ORIGINS: ["http://localhost:3000"],
    LIVEKIT_URL: TEST_LK_URL,
    LIVEKIT_API_KEY: TEST_API_KEY,
    LIVEKIT_API_SECRET: TEST_API_SECRET,
    EMAIL_PROVIDER: "console",
    EMAIL_API_KEY: "",
    EMAIL_FROM: "DuoVerse <noreply@example.test>",
    STORAGE_ENDPOINT: "",
    STORAGE_BUCKET: "",
    STORAGE_ACCESS_KEY: "",
    STORAGE_SECRET_KEY: "",
    STORAGE_REGION: "auto",
  };
}

function decodeJwtPayload(jwt: string): Record<string, unknown> {
  const parts = jwt.split(".");
  assert.equal(parts.length, 3, "Expected 3-part JWT");
  const payloadB64 = parts[1]!.replace(/-/g, "+").replace(/_/g, "/");
  const padded = payloadB64.padEnd(Math.ceil(payloadB64.length / 4) * 4, "=");
  return JSON.parse(Buffer.from(padded, "base64").toString("utf8")) as Record<string, unknown>;
}

const allowAllLimiter: RateLimiter = {
  async consume() {
    return { allowed: true, retryAfterSeconds: 0 };
  },
};

function makeAuth(overrides?: Partial<{ role: "player" | "admin"; mfaVerifiedAt: Date | null }>): AuthContext {
  const now = new Date("2026-12-29T00:00:00.000Z");
  return {
    user: {
      id: randomUUID(),
      uid: "DV-VTST-2345",
      email: "voice@test.local",
      role: overrides?.role ?? "player",
      nickname: "Nova",
      avatarJson: null,
      level: 3,
      xp: 40,
      birthDate: new Date("2000-01-01T00:00:00.000Z"),
      emailVerifiedAt: now,
      onboardingCompletedAt: now,
      suspendedAt: null,
      suspendedUntil: null,
      suspensionReason: null,
      restrictedScope: null,
      restrictedUntil: null,
      restrictionReason: null,
      mfaEnabled: true,
      createdAt: now,
      updatedAt: now,
    },
    session: {
      id: randomUUID(),
      userId: randomUUID(),
      tokenHash: "hash",
      reauthValidUntil: null,
      mfaVerifiedAt: overrides?.mfaVerifiedAt === undefined ? now : overrides.mfaVerifiedAt,
      ipAddress: null,
      userAgent: null,
      expiresAt: new Date(now.getTime() + 60_000),
      revokedAt: null,
      createdAt: now,
      lastSeenAt: now,
    },
  };
}

test("LiveKitSdkAdapter signs least-privilege 19-field VideoGrant JWT with 300s initial TTL", async () => {
  const adapter = new LiveKitSdkAdapter(makeTestEnv());
  assert.equal(adapter.isConfigured, true);

  const roomName = buildLiveKitRoomName("duo", "11111111-1111-4111-8111-111111111111", 3);
  assert.equal(roomName, "dv-duo-11111111-1111-4111-8111-111111111111-e3");

  const grant = buildVoiceParticipantGrant(roomName);
  assert.equal("destinationRoom" in grant, false);

  const jwt = await adapter.signParticipantJwt({
    identity: "DV-VTST-2345",
    name: "Nova",
    roomName,
    ttlSeconds: VOICE_INITIAL_TOKEN_TTL_SECONDS,
  });

  const payload = decodeJwtPayload(jwt);
  assert.equal(payload.sub, "DV-VTST-2345");
  assert.equal(payload.name, "Nova");
  assert.equal(Number(payload.exp) - Number(payload.nbf ?? payload.iat), 300);

  const video = payload.video as Record<string, unknown>;
  assert.ok(video, "Missing video claim");

  // 9 Required R1 capabilities
  assert.equal(video.room, roomName);
  assert.equal(video.roomJoin, true);
  assert.equal(video.roomCreate, false);
  assert.equal(video.roomList, false);
  assert.equal(video.roomAdmin, false);
  assert.equal(video.canPublish, true);
  assert.deepEqual(video.canPublishSources, ["microphone"]);
  assert.equal(video.canPublishData, false);
  assert.equal(video.canSubscribe, true);

  // 9 Explicitly denied capabilities + destinationRoom omitted
  assert.equal(video.roomRecord, false);
  assert.equal(video.ingressAdmin, false);
  assert.equal(video.agent, false);
  assert.equal(video.canManageAgentSession, false);
  assert.equal(video.canUpdateOwnMetadata, false);
  assert.equal(video.canSubscribeMetrics, false);
  assert.deepEqual(video.canReceiveSensitiveData, []);
  assert.equal(video.hidden, false);
  assert.equal(video.recorder, false);
  assert.equal(video.destinationRoom, undefined);
});

test("parseVoicePartyId accepts duo/room forms and rejects invalid inputs", () => {
  const uuid = "22222222-2222-4222-8222-222222222222";
  assert.deepEqual(parseVoicePartyId(`duo:${uuid}`), { roomType: "duo", roomRef: uuid });
  assert.deepEqual(parseVoicePartyId(uuid), { roomType: "duo", roomRef: uuid });
  assert.deepEqual(parseVoicePartyId("room:k7qm4x"), { roomType: "room", roomRef: "K7QM4X" });
  assert.deepEqual(parseVoicePartyId("K7QM4X"), { roomType: "room", roomRef: "K7QM4X" });
  assert.equal(parseVoicePartyId("invalid!"), null);
  assert.equal(parseVoicePartyId("duo:not-a-uuid"), null);
  assert.equal(parseVoicePartyId("room:000000"), null);
  assert.equal(
    buildVoiceRevocationEventId("duo_ended", "duo", uuid, 4),
    `voice-revoke:duo_ended:duo:${uuid}:e4`,
  );
  assert.equal(computeVoiceRevocationBackoffMs(1), 1_000);
  assert.equal(computeVoiceRevocationBackoffMs(2), 2_000);
  assert.equal(computeVoiceRevocationBackoffMs(20), 32_000);
});

test("VoiceRevocationWorker enforces strict order: setMaxEpoch -> drain reservations -> removeParticipant(bigint) -> deleteRoom -> complete", async () => {
  const ops: string[] = [];
  const removedRevokeTs: unknown[] = [];
  let hasLiveReservation = true;
  const retryCalls: Array<{ incrementAttempts: boolean; errorMessage: string }> = [];
  let completedCalled = false;

  const kv = {
    async setMaxEpoch(key: string, target: number) {
      ops.push(`setMaxEpoch:${key}:${target}`);
      return target;
    },
    async getRoom() {
      return {
        code: "K7QM4X",
        voiceIssuanceReservations: hasLiveReservation
          ? { r1: { uid: "DV-A111-2345", epoch: 1, expiresAtMs: Date.now() + 5_000 } }
          : undefined,
      } as unknown as ServerRoomRecord;
    },
  } as unknown as RealtimeKvStore;

  const liveKit: LiveKitClientPort = {
    isConfigured: true,
    publicUrl: TEST_LK_URL,
    signParticipantJwt: async () => "jwt",
    createRoom: async () => {},
    async removeParticipant(input) {
      removedRevokeTs.push(input.revokeTokenTs);
      ops.push(`remove:${input.room}:${input.identity}`);
    },
    async deleteRoom(roomName) {
      ops.push(`delete:${roomName}`);
    },
    listParticipantsCount: async () => 0,
    verifyWebhook: async () => ({ event: "other" }),
  };

  const repo = {
    async markRevocationRetry(input: { incrementAttempts: boolean; errorMessage: string }) {
      retryCalls.push({
        incrementAttempts: input.incrementAttempts,
        errorMessage: input.errorMessage,
      });
      return "pending";
    },
    async markParticipantRemoved(_id: string, _lease: string, uid: string) {
      ops.push(`markRemoved:${uid}`);
      return true;
    },
    async markRevocationCompleted() {
      completedCalled = true;
      ops.push("complete");
      return true;
    },
    async recordVoiceAuditEvent() {
      ops.push("audit");
    },
    async tryCompleteParent() {
      return true;
    },
  } as unknown as PrismaVoiceRepository;

  const worker = new VoiceRevocationWorker(repo, kv, liveKit, new VoiceRealtimeBridgeService());
  const event: VoiceRevocationOutboxRecord = {
    id: randomUUID(),
    parentEventId: null,
    expansionComplete: true,
    eventId: "voice-revoke:room_closed:room:K7QM4X:e1",
    eventType: "room_closed",
    roomType: "room",
    roomRef: "K7QM4X",
    oldEpoch: 1,
    targetEpoch: 2,
    targetUids: ["DV-A111-2345", "DV-B222-2345"],
    removedUids: [],
    status: "processing",
    attempts: 0,
    nextAttemptAt: new Date(),
    lockedUntil: new Date(Date.now() + 10_000),
    leaseToken: randomUUID(),
    lastError: null,
    createdAt: new Date(),
    completedAt: null,
  };

  // First run: unexpired reservation pauses WITHOUT removing or burning attempts.
  await worker.processChildEvent(event, new Date());
  assert.equal(retryCalls.length, 1);
  assert.equal(retryCalls[0]!.incrementAttempts, false);
  assert.equal(retryCalls[0]!.errorMessage, "DRAINING_ISSUANCE_RESERVATIONS");
  assert.equal(ops.length, 0);

  // Second run: reservation drained -> remove all -> delete old room -> complete.
  hasLiveReservation = false;
  await worker.processChildEvent(event, new Date());
  assert.deepEqual(ops, [
    "remove:dv-room-K7QM4X-e1:DV-A111-2345",
    "markRemoved:DV-A111-2345",
    "remove:dv-room-K7QM4X-e1:DV-B222-2345",
    "markRemoved:DV-B222-2345",
    "delete:dv-room-K7QM4X-e1",
    "complete",
    "audit",
  ]);
  assert.equal(completedCalled, true);
  assert.equal(removedRevokeTs.every((ts) => typeof ts === "bigint"), true);
});

test("VoiceRevocationWorker retries only unremoved participants on partial failure before deleteRoom", async () => {
  const removed = new Set<string>();
  const removeCalls: string[] = [];
  let deleteCalls = 0;
  let failSecondOnce = true;

  const liveKit: LiveKitClientPort = {
    isConfigured: true,
    publicUrl: TEST_LK_URL,
    signParticipantJwt: async () => "jwt",
    createRoom: async () => {},
    async removeParticipant(input) {
      removeCalls.push(input.identity);
      if (input.identity === "DV-B222-2345" && failSecondOnce) {
        failSecondOnce = false;
        throw new Error("transient LiveKit 503");
      }
    },
    async deleteRoom() {
      deleteCalls += 1;
    },
    listParticipantsCount: async () => 0,
    verifyWebhook: async () => ({ event: "other" }),
  };

  const repo = {
    async markParticipantRemoved(_id: string, _lease: string, uid: string) {
      removed.add(uid);
      return true;
    },
    async markRevocationRetry() {
      return "pending";
    },
    async markRevocationCompleted() {
      return true;
    },
    async recordVoiceAuditEvent() {},
    async tryCompleteParent() {
      return true;
    },
  } as unknown as PrismaVoiceRepository;

  const kv = {
    async setMaxEpoch() {
      return 2;
    },
  } as unknown as RealtimeKvStore;

  const worker = new VoiceRevocationWorker(repo, kv, liveKit, new VoiceRealtimeBridgeService());
  const event: VoiceRevocationOutboxRecord = {
    id: randomUUID(),
    parentEventId: null,
    expansionComplete: true,
    eventId: "voice-revoke:duo_ended:duo:test:e1",
    eventType: "duo_ended",
    roomType: "duo",
    roomRef: "test-duo",
    oldEpoch: 1,
    targetEpoch: 2,
    targetUids: ["DV-A111-2345", "DV-B222-2345"],
    removedUids: [],
    status: "processing",
    attempts: 0,
    nextAttemptAt: new Date(),
    lockedUntil: new Date(Date.now() + 10_000),
    leaseToken: randomUUID(),
    lastError: null,
    createdAt: new Date(),
    completedAt: null,
  };

  await worker.processChildEvent(event, new Date());
  assert.deepEqual(removeCalls, ["DV-A111-2345", "DV-B222-2345"]);
  assert.equal(deleteCalls, 0);
  assert.deepEqual([...removed], ["DV-A111-2345"]);

  // Retry resumes with already-persisted removedUids — never repeats DV-A111-2345.
  event.removedUids = [...removed];
  await worker.processChildEvent(event, new Date());
  assert.deepEqual(removeCalls, ["DV-A111-2345", "DV-B222-2345", "DV-B222-2345"]);
  assert.equal(deleteCalls, 1);
});

test("VoiceService.replayRevocation enforces MFA admin and refuses completed rows with 409", async () => {
  let woken = 0;
  const repo = {
    async replayFailedRevocation(eventId: string) {
      if (eventId === "done") return { ok: false as const, reason: "already_completed" as const };
      return {
        ok: true as const,
        record: {
          eventId,
          roomType: "duo" as const,
          roomRef: "d1",
          oldEpoch: 1,
          targetEpoch: 2,
        },
      };
    },
    async recordVoiceAuditEvent() {},
  } as unknown as PrismaVoiceRepository;

  const service = new VoiceService(
    repo,
    {} as RealtimeKvStore,
    { isConfigured: true, publicUrl: TEST_LK_URL } as LiveKitClientPort,
    allowAllLimiter,
    { wake: () => { woken += 1; } } as unknown as VoiceRevocationWorker,
  );

  await assert.rejects(
    () => service.replayRevocation(makeAuth({ role: "admin", mfaVerifiedAt: null }), "f1", "req-1"),
    (err: unknown) => err instanceof ApiException && err.code === "MFA_REQUIRED" && err.getStatus() === 403,
  );
  await assert.rejects(
    () => service.replayRevocation(makeAuth({ role: "admin" }), "done", "req-2"),
    (err: unknown) =>
      err instanceof ApiException &&
      err.code === "INVALID_STATE_TRANSITION" &&
      err.getStatus() === 409,
  );

  const replayed = await service.replayRevocation(makeAuth({ role: "admin" }), "failed-1", "req-3");
  assert.deepEqual(replayed, {
    eventId: "failed-1",
    status: "pending",
    oldEpoch: 1,
    targetEpoch: 2,
  });
  assert.equal(woken, 1);
});

test("VoiceService.handleWebhook rejects bad signature (401) and evicts stale-epoch participant_joined with bigint revokeTokenTs", async () => {
  const evicted: Array<{ room: string; identity: string; revokeTokenTs: bigint }> = [];
  const deleted: string[] = [];
  const realAdapter = new LiveKitSdkAdapter(makeTestEnv());

  const liveKit: LiveKitClientPort = {
    isConfigured: true,
    publicUrl: TEST_LK_URL,
    signParticipantJwt: (i) => realAdapter.signParticipantJwt(i),
    createRoom: async () => {},
    async removeParticipant(input) {
      evicted.push(input);
    },
    async deleteRoom(roomName) {
      deleted.push(roomName);
    },
    listParticipantsCount: async () => 0,
    verifyWebhook: (body, auth) => realAdapter.verifyWebhook(body, auth),
  };

  const repo = {
    async getDuoWithEpoch() {
      return {
        duoId: "11111111-1111-4111-8111-111111111111",
        userLowUid: "DV-A111-2345",
        userHighUid: "DV-B222-2345",
        voiceEpoch: 3, // room joined at stale e2!
        active: true,
      };
    },
    async recordVoiceAuditEvent() {},
  } as unknown as PrismaVoiceRepository;

  const service = new VoiceService(
    repo,
    {} as RealtimeKvStore,
    liveKit,
    allowAllLimiter,
    { wake: () => {} } as unknown as VoiceRevocationWorker,
  );

  await assert.rejects(
    () => service.handleWebhook("{}", "Bearer invalid", "req-bad"),
    (err: unknown) => err instanceof ApiException && err.getStatus() === 401,
  );

  // Produce an authentic HMAC-signed webhook JWT matching LiveKit WebhookReceiver verification.
  const rawBody = JSON.stringify({
    event: "participant_joined",
    room: { name: "dv-duo-11111111-1111-4111-8111-111111111111-e2" },
    participant: { identity: "DV-A111-2345" },
  });
  const sha256 = (await import("node:crypto"))
    .createHash("sha256")
    .update(rawBody, "utf8")
    .digest("base64");
  const token = new AccessToken(TEST_API_KEY, TEST_API_SECRET, { identity: "webhook" });
  token.sha256 = sha256;
  const authHeader = await token.toJwt();
  // Sanity-check via SDK receiver directly
  const verified = await new WebhookReceiver(TEST_API_KEY, TEST_API_SECRET).receive(rawBody, authHeader);
  assert.equal(verified.event, "participant_joined");

  const res = await service.handleWebhook(rawBody, authHeader, "req-stale");
  assert.deepEqual(res, { ok: true, action: "evicted" });
  assert.equal(evicted.length, 1);
  assert.equal(evicted[0]!.room, "dv-duo-11111111-1111-4111-8111-111111111111-e2");
  assert.equal(typeof evicted[0]!.revokeTokenTs, "bigint");
  assert.deepEqual(deleted, ["dv-duo-11111111-1111-4111-8111-111111111111-e2"]);
});

test("RoomsService enforces 56 KiB gameplay headroom reserving 8 KiB for voice metadata", async () => {
  assert.equal(MAX_GAMEPLAY_ROOM_RECORD_BYTES, MAX_ROOM_RECORD_BYTES - 8_192);
  let capturedMaxBytes: number | undefined;

  const sampleRoom: ServerRoomRecord = {
    code: "K7QM4X",
    gameId: "tic-tac-toe",
    hostUid: "DV-A111-2345",
    version: 1,
    status: "waiting",
    voiceEpoch: 1,
    voiceStatus: "open",
    slots: [
      {
        player: {
          uid: "DV-A111-2345",
          nickname: "A",
          avatar: { skinTone: 0, hairStyle: 0, hairColor: 0, eyeStyle: 0, accessory: 0, frameColor: "#FFFFFF" } as unknown as ServerRoomRecord["slots"][0] extends infer S ? S extends { player: { avatar: infer A } } ? A : never : never,
          level: 1,
        },
        ready: false,
        connected: true,
        wantsRematch: false,
        disconnectedAtIso: null,
      },
      null,
    ],
    match: null,
    deadlineIso: null,
    createdAtIso: new Date().toISOString(),
    updatedAtIso: new Date().toISOString(),
  };

  const kv = {
    async getRoom() {
      return structuredClone(sampleRoom);
    },
    async casSaveRoom(input: { maxBytes?: number }) {
      capturedMaxBytes = input.maxBytes;
      return { status: "ok" as const };
    },
  } as unknown as RealtimeKvStore;

  const rooms = new RoomsService(
    kv,
    {} as RoomInviteRepository,
    {} as SocialRepository,
    new MatchEngineService(),
    {} as GamesService,
  );
  await rooms.setReady("DV-A111-2345", "K7QM4X", true, 1);
  assert.equal(capturedMaxBytes, MAX_GAMEPLAY_ROOM_RECORD_BYTES);
});

test("MatchmakingService requeues unaffected opponent with original enqueuedAtMs on admission rejection", async () => {
  const requeued: Array<{ uid: string; enqueuedAtMs: number }> = [];
  let matchCalls = 0;

  const kv = {
    async enqueueOrMatch() {
      matchCalls += 1;
      if (matchCalls === 1) {
        return {
          status: "matched" as const,
          opponentUid: "DV-B222-2345",
          opponentTicketId: "t-orig",
          opponentEnqueuedAtMs: 123_456_789,
        };
      }
      return { status: "queued" as const, ticketId: "t-actor" };
    },
    async requeueWaitingPlayer(input: { uid: string; enqueuedAtMs: number }) {
      requeued.push({ uid: input.uid, enqueuedAtMs: input.enqueuedAtMs });
    },
  } as unknown as RealtimeKvStore;

  const socialRepo = {
    async isBlockedEitherWay() {
      return false;
    },
  } as unknown as SocialRepository;

  const roomsService = {
    async createMatchedRoom() {
      throw new ApiException({
        status: 409,
        code: "REVOCATION_IN_PROGRESS",
        message: "Voice revocation in progress.",
      });
    },
  } as unknown as RoomsService;

  const mm = new MatchmakingService(kv, socialRepo, roomsService);
  const res = await mm.joinQueue("DV-A111-2345", "tic-tac-toe");
  assert.equal(res.status, "queued");
  assert.deepEqual(requeued, [{ uid: "DV-B222-2345", enqueuedAtMs: 123_456_789 }]);
});

test("VoiceController mounts exact /api/v1 routes under global prefix without /api/v1/api/v1 duplication", async () => {
  const voiceServiceStub = {
    mintVoiceToken: async () => ({ ok: true }),
    handleWebhook: async () => ({ ok: true, action: "ignored" as const }),
    replayRevocation: async () => ({ ok: true }),
  };

  @Module({
    controllers: [VoiceController],
    providers: [
      { provide: VoiceService, useValue: voiceServiceStub },
      { provide: APP_ENV, useValue: makeTestEnv() },
      {
        provide: AUTH_REPOSITORY,
        useValue: { findActiveSessionByTokenHash: async () => null },
      },
    ],
  })
  class VoiceRouteTestModule {}

  const app = await NestFactory.create<NestExpressApplication>(VoiceRouteTestModule, {
    logger: false,
    bodyParser: false,
  });
  applyBoundedJsonBodyParser(app);
  app.setGlobalPrefix("api/v1");
  app.use(cookieParser());
  await app.listen(0, "127.0.0.1");

  try {
    // 1. Inspect registered Express routes directly (Express 5 `router.stack` / Express 4 `_router.stack`).
    const instance = app.getHttpAdapter().getInstance() as {
      router?: { stack?: Array<{ route?: { path?: string; methods?: Record<string, boolean> } }> };
      _router?: { stack?: Array<{ route?: { path?: string; methods?: Record<string, boolean> } }> };
    };
    const stack = instance.router?.stack ?? instance._router?.stack ?? [];
    const postRoutes = stack
      .filter((layer) => layer.route?.path && layer.route.methods?.post)
      .map((layer) => layer.route!.path!);

    assert.equal(postRoutes.includes("/api/v1/parties/:partyId/voice-token"), true);
    assert.equal(postRoutes.includes("/api/v1/voice/webhook"), true);
    assert.equal(postRoutes.includes("/api/v1/admin/voice-revocations/:eventId/replay"), true);
    assert.equal(
      postRoutes.some((p) => p.includes("/api/v1/api/v1")),
      false,
      `Found duplicated prefix in registered routes: ${postRoutes.join(", ")}`,
    );

    // 2. Verify live HTTP dispatch under `app.setGlobalPrefix("api/v1")`.
    const addr = app.getHttpServer().address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;

    const mintRes = await fetch(`${base}/api/v1/parties/K7QM4X/voice-token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(mintRes.status, 403);

    const webhookRes = await fetch(`${base}/api/v1/voice/webhook`, {
      method: "POST",
      headers: { "content-type": "application/webhook+json" },
      body: JSON.stringify({ event: "room_started" }),
    });
    assert.equal(webhookRes.status, 200);
    assert.deepEqual(await webhookRes.json(), { ok: true, action: "ignored" });

    const replayRes = await fetch(`${base}/api/v1/admin/voice-revocations/evt-1/replay`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(replayRes.status, 403);

    // 3. Verify none of the duplicated /api/v1/api/v1 routes are mounted.
    for (const dupPath of [
      "/api/v1/api/v1/parties/K7QM4X/voice-token",
      "/api/v1/api/v1/voice/webhook",
      "/api/v1/api/v1/admin/voice-revocations/evt-1/replay",
    ]) {
      const dupRes = await fetch(`${base}${dupPath}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      assert.equal(dupRes.status, 404, `Expected 404 for duplicated route ${dupPath}`);
    }
  } finally {
    await app.close();
  }
});
