import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Global, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { PrismaClient } from "@prisma/client";
import { io, type Socket } from "socket.io-client";
import {
  CONTRACT_VERSION,
  REALTIME_NAMESPACE,
  type ConversationRemovedEventDTO,
  type ConversationResyncResponseDTO,
  type MessageDeliveredAckBatchResponseDTO,
  type MessageDeliveredEventDTO,
  type MessageDTO,
  type MessageNewDeliveryEnvelopeDTO,
  type MessageReadReceiptEventDTO,
  type SocketAck,
} from "@duoverse/contracts";
import {
  AUTH_REPOSITORY,
  EMAIL_SENDER,
  RATE_LIMITER,
  SESSION_REVOCATION_PUBLISHER,
} from "../src/auth/auth.constants";
import type { EmailSender } from "../src/auth/auth.types";
import { AuthService } from "../src/auth/auth.service";
import { PrismaAuthRepository } from "../src/auth/prisma-auth.repository";
import { RedisRateLimiterService } from "../src/auth/redis-rate-limiter.service";
import { RedisSessionRevocationPublisher } from "../src/auth/redis-session-revocation-publisher.service";
import { CacheModule } from "../src/cache/cache.module";
import { RealtimeInfraStatusService } from "../src/cache/realtime-infra-status.service";
import { CommonModule } from "../src/common/common.module";
import { APP_ENV } from "../src/config/config.module";
import type { AppEnv } from "../src/config/env.schema";
import { DatabaseModule } from "../src/database/database.module";
import { GAMES_REPOSITORY } from "../src/games/games.constants";
import { GamesService } from "../src/games/games.service";
import { PrismaGamesRepository } from "../src/games/prisma-games.repository";
import { MessageOutboxRelayService } from "../src/messaging/message-outbox-relay.service";
import {
  MESSAGE_OUTBOX_EXHAUSTED_ERROR,
  MESSAGE_OUTBOX_LONG_OFFLINE_ERROR,
  MESSAGE_OUTBOX_OFFLINE_ERROR,
  MESSAGE_OUTBOX_SUPPRESSED_ERROR,
  MESSAGING_REPOSITORY,
} from "../src/messaging/messaging.constants";
import { MessagingService } from "../src/messaging/messaging.service";
import { PrismaMessagingRepository } from "../src/messaging/prisma-messaging.repository";
import { ObservabilityModule } from "../src/observability/observability.module";
import { StructuredLoggerService } from "../src/observability/structured-logger.service";
import { DistributedTimerService } from "../src/realtime/distributed-timer.service";
import { MatchEngineService } from "../src/realtime/match-engine.service";
import { MatchmakingService } from "../src/realtime/matchmaking.service";
import { OutboxRelayService } from "../src/realtime/outbox-relay.service";
import { PresenceService } from "../src/realtime/presence.service";
import { REALTIME_KV_STORE, ROOM_INVITE_REPOSITORY } from "../src/realtime/realtime.constants";
import { RealtimeGateway } from "../src/realtime/realtime.gateway";
import { RedisIoAdapter } from "../src/realtime/redis-io.adapter";
import { PrismaRoomInviteRepository, RedisRealtimeKvStore } from "../src/realtime/redis-realtime.store";
import { RoomsService } from "../src/realtime/rooms.service";
import { PrismaSocialRepository } from "../src/social/prisma-social.repository";
import { SOCIAL_REPOSITORY } from "../src/social/social.constants";
import type { PrismaService } from "../src/database/prisma.service";
import { SocialService } from "../src/social/social.service";

/**
 * M13.3 Real PostgreSQL 16 + Redis 7 + 2-Pod Socket.IO Integration Suite.
 *
 * Covers:
 * - End-to-end Socket.IO messaging (`message:send`, `message:new`, `message:delivered_ack`,
 *   `message:delivered_ack_batch`, `message:read`, `conversation:resync`, `conversation:removed`)
 * - Outbox claim/lease/fencing, multi-worker SKIP LOCKED, crash/lease expiry, offline >12 polls,
 *   reconnect replay, 12-attempt `ACK_TIMEOUT_EXHAUSTED`, retention (`7d` delivered, `30d` pending transition)
 * - Out-of-order ACK contiguous cursor preservation & batch integrity `500` rollback
 * - Two-pod block-vs-relay race (`txSuppressPendingOutboxForPair` clearing lease metadata atomically)
 * - Minor privacy, mutual `readReceipts`, unfriend read-only, chat restriction & revocation fail-closed
 */
const runAll =
  process.env.RUN_DB_TESTS === "1" &&
  process.env.RUN_REDIS_TESTS === "1" &&
  Boolean(process.env.DATABASE_URL) &&
  Boolean(process.env.REDIS_URL);

function makeCaptureEmail() {
  const verifyTokens: string[] = [];
  const resetTokens: string[] = [];
  const sender: EmailSender = {
    sendVerificationEmail: async (_to, token) => {
      verifyTokens.push(token);
    },
    sendPasswordResetEmail: async (_to, token) => {
      resetTokens.push(token);
    },
  };
  return { sender, verifyTokens, resetTokens };
}

function makePodEnv(redisUrl: string): AppEnv {
  return {
    NODE_ENV: "production",
    PORT: 0,
    HOST: "127.0.0.1",
    DATABASE_URL: process.env.DATABASE_URL!,
    REDIS_URL: redisUrl,
    SESSION_SECRET: "m133-integration-secret-minimum-32-characters!!",
    ALLOWED_ORIGINS: ["http://localhost:3000"],
    LIVEKIT_URL: "",
    LIVEKIT_API_KEY: "",
    LIVEKIT_API_SECRET: "",
    EMAIL_PROVIDER: "resend",
    EMAIL_API_KEY: "ci_dummy_not_real",
    EMAIL_FROM: "DuoVerse <noreply@example.test>",
    STORAGE_ENDPOINT: "",
    STORAGE_BUCKET: "",
    STORAGE_ACCESS_KEY: "",
    STORAGE_SECRET_KEY: "",
    STORAGE_REGION: "auto",
  };
}

async function createMessagingPod(redisUrl: string) {
  const env = makePodEnv(redisUrl);
  const emails = makeCaptureEmail();

  @Global()
  @Module({
    providers: [{ provide: APP_ENV, useValue: env }],
    exports: [APP_ENV],
  })
  class PodConfigModule {}

  @Module({
    imports: [PodConfigModule, ObservabilityModule, CommonModule, DatabaseModule, CacheModule],
    providers: [
      PrismaAuthRepository,
      RedisRateLimiterService,
      RedisSessionRevocationPublisher,
      AuthService,
      PrismaSocialRepository,
      SocialService,
      PrismaMessagingRepository,
      MessagingService,
      MessageOutboxRelayService,
      PrismaGamesRepository,
      GamesService,
      PresenceService,
      MatchEngineService,
      RoomsService,
      MatchmakingService,
      DistributedTimerService,
      OutboxRelayService,
      RedisRealtimeKvStore,
      PrismaRoomInviteRepository,
      RealtimeGateway,
      { provide: AUTH_REPOSITORY, useExisting: PrismaAuthRepository },
      { provide: RATE_LIMITER, useExisting: RedisRateLimiterService },
      { provide: EMAIL_SENDER, useValue: emails.sender },
      { provide: SESSION_REVOCATION_PUBLISHER, useExisting: RedisSessionRevocationPublisher },
      { provide: SOCIAL_REPOSITORY, useExisting: PrismaSocialRepository },
      { provide: MESSAGING_REPOSITORY, useExisting: PrismaMessagingRepository },
      { provide: GAMES_REPOSITORY, useExisting: PrismaGamesRepository },
      { provide: REALTIME_KV_STORE, useExisting: RedisRealtimeKvStore },
      { provide: ROOM_INVITE_REPOSITORY, useExisting: PrismaRoomInviteRepository },
    ],
  })
  class PodModule {}

  const app = await NestFactory.create<NestExpressApplication>(PodModule, { logger: false });
  const logger = app.get(StructuredLoggerService);
  const infraStatus = app.get(RealtimeInfraStatusService);
  const adapter = new RedisIoAdapter(app, env, logger, infraStatus);
  await adapter.connectToRedis();
  app.useWebSocketAdapter(adapter);
  await app.listen(0, "127.0.0.1");

  await waitFor(() => infraStatus.isControlSubscribed() && infraStatus.isAdapterReady(), 5_000, "pod ready");
  const addr = app.getHttpServer().address() as { port: number };
  // Pause automatic 1s background pollers so deterministic assertions never race with wall-clock timers.
  const messageRelay = app.get(MessageOutboxRelayService);
  const matchRelay = app.get(OutboxRelayService);
  messageRelay.onModuleDestroy();
  matchRelay.onModuleDestroy();

  return {
    app,
    port: addr.port,
    emails,
    authService: app.get(AuthService),
    authRepo: app.get(PrismaAuthRepository),
    socialService: app.get(SocialService),
    socialRepo: app.get(PrismaSocialRepository),
    messagingService: app.get(MessagingService),
    messagingRepo: app.get(PrismaMessagingRepository),
    messageRelay,
    gateway: app.get(RealtimeGateway),
    close: async () => {
      await app.close();
      await adapter.disconnect();
    },
  };
}

async function waitFor(fn: () => boolean | Promise<boolean>, timeoutMs: number, label: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

async function connectSocket(port: number, rawSessionToken: string): Promise<Socket> {
  const s = io(`http://127.0.0.1:${port}${REALTIME_NAMESPACE}`, {
    transports: ["websocket"],
    auth: { contractVersion: CONTRACT_VERSION },
    extraHeaders: { Origin: "http://localhost:3000", Cookie: `dv_session=${rawSessionToken}` },
    reconnection: false,
    timeout: 4_000,
  });
  // Wait for `presence:snapshot` (proves handleConnection finished auth + socket.join("user:<uid>")).
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("socket ready timeout (presence:snapshot)")), 4_500);
    const done = () => {
      clearTimeout(t);
      s.off("system:error", onErr);
      s.off("disconnect", onDisc);
      s.off("connect_error", onConnErr);
      resolve();
    };
    const onErr = (err: { code?: string }) => {
      clearTimeout(t);
      reject(new Error(`socket rejected with system:error ${err?.code ?? "unknown"}`));
    };
    const onDisc = (reason: string) => {
      clearTimeout(t);
      reject(new Error(`socket disconnected before presence:snapshot: ${reason}`));
    };
    const onConnErr = (err: Error) => {
      clearTimeout(t);
      reject(err);
    };
    s.once("presence:snapshot", done);
    s.once("system:error", onErr);
    s.once("disconnect", onDisc);
    s.once("connect_error", onConnErr);
  });
  return s;
}

function emitWithAck<T>(socket: Socket, event: string, payload?: unknown): Promise<SocketAck<T>> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`ack timeout for ${event}`)), 5_000);
    const cb = (ack: SocketAck<T>) => {
      clearTimeout(t);
      resolve(ack);
    };
    if (payload === undefined) socket.emit(event, cb);
    else socket.emit(event, payload, cb);
  });
}

let testIpCounter = 1;

function nextTestIp(): string {
  const host = testIpCounter;
  testIpCounter += 1;
  return `198.51.100.${host}`;
}

async function registerVerifiedUser(
  pod: Awaited<ReturnType<typeof createMessagingPod>>,
  email: string,
  birthDate = "1998-05-01",
) {
  const meta = { requestId: `req-${randomUUID()}`, ipAddress: nextTestIp(), userAgent: "m133-test" };
  const idx = pod.emails.verifyTokens.length;
  const reg = await pod.authService.register(
    { email, password: "StrongPassword123!", birthDate, acceptedTerms: true },
    meta,
  );
  await pod.authService.confirmVerification(pod.emails.verifyTokens[idx]!, meta);
  return reg;
}

async function makeFriends(
  pod: Awaited<ReturnType<typeof createMessagingPod>>,
  uidA: string,
  uidB: string,
) {
  const fr = await pod.socialService.sendFriendRequest(uidA, uidB, uidA);
  if (fr.relationship === "request_sent") {
    await pod.socialService.acceptFriendRequest(uidB, fr.id, uidB);
  }
}

async function cleanupByEmails(prisma: PrismaClient, emails: string[]) {
  const users = await prisma.user.findMany({
    where: { email: { in: emails } },
    select: { id: true, uid: true },
  });
  const uids = users.map((u) => u.uid);
  const userIds = users.map((u) => u.id);
  if (uids.length > 0) {
    await prisma.messageDeliveryOutbox.deleteMany({
      where: { conversation: { OR: [{ userLowUid: { in: uids } }, { userHighUid: { in: uids } }] } },
    });
    await prisma.conversation.updateMany({
      where: { OR: [{ userLowUid: { in: uids } }, { userHighUid: { in: uids } }] },
      data: { lastMessageId: null },
    });
    await prisma.message.deleteMany({
      where: { conversation: { OR: [{ userLowUid: { in: uids } }, { userHighUid: { in: uids } }] } },
    });
    await prisma.conversationParticipant.deleteMany({ where: { userUid: { in: uids } } });
    await prisma.conversation.deleteMany({
      where: { OR: [{ userLowUid: { in: uids } }, { userHighUid: { in: uids } }] },
    });
    await prisma.notification.deleteMany({ where: { recipientUid: { in: uids } } });
    await prisma.duoActiveSlot.deleteMany({ where: { userUid: { in: uids } } });
    await prisma.duoCooldown.deleteMany({ where: { userUid: { in: uids } } });
    await prisma.duoRequest.deleteMany({
      where: { OR: [{ senderUid: { in: uids } }, { recipientUid: { in: uids } }] },
    });
    await prisma.duoRelationship.deleteMany({
      where: { OR: [{ userLowUid: { in: uids } }, { userHighUid: { in: uids } }] },
    });
    await prisma.friendRequest.deleteMany({
      where: { OR: [{ senderUid: { in: uids } }, { recipientUid: { in: uids } }] },
    });
    await prisma.friendship.deleteMany({
      where: { OR: [{ userLowUid: { in: uids } }, { userHighUid: { in: uids } }] },
    });
    await prisma.blockRelationship.deleteMany({
      where: { OR: [{ blockerUid: { in: uids } }, { blockedUid: { in: uids } }] },
    });
    await prisma.userPrivacySettings.deleteMany({ where: { userUid: { in: uids } } });
  }
  if (userIds.length > 0) {
    await prisma.authenticationAuditEvent.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.session.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.passwordResetToken.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.emailVerificationToken.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.credential.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
}

test(
  "M13.3 integration: full Socket.IO lifecycle, gap-safe ACK, lease recovery, batch integrity 500, multi-device, readReceipts, minor privacy & retention",
  { skip: !runAll },
  async () => {
    const prisma = new PrismaClient();
    const tag = randomUUID().slice(0, 8);
    const eA = `m133a-${tag}@test.local`;
    const eB = `m133b-${tag}@test.local`;
    const eC = `m133c-${tag}@test.local`;
    const eK = `m133k-${tag}@test.local`;
    const allEmails = [eA, eB, eC, eK];
    let podA: Awaited<ReturnType<typeof createMessagingPod>> | null = null;
    const sockets: Socket[] = [];

    try {
      await cleanupByEmails(prisma, allEmails);
      podA = await createMessagingPod(process.env.REDIS_URL!);

      const alice = await registerVerifiedUser(podA, eA);
      const bob = await registerVerifiedUser(podA, eB);
      const carol = await registerVerifiedUser(podA, eC);
      const now = new Date();
      const minorDobStr = new Date(
        Date.UTC(now.getUTCFullYear() - 15, now.getUTCMonth(), now.getUTCDate()),
      )
        .toISOString()
        .slice(0, 10);
      const minor = await registerVerifiedUser(podA, eK, minorDobStr);

      await makeFriends(podA, alice.user.uid, bob.user.uid);
      // Connect Bob's friend minor directly via friendship row so we verify minor messaging privacy without bypassing policy.
      const [lowAK, highAK] =
        alice.user.uid < minor.user.uid
          ? [alice.user.uid, minor.user.uid]
          : [minor.user.uid, alice.user.uid];
      await prisma.friendship.create({ data: { userLowUid: lowAK, userHighUid: highAK } });

      const convAB = await podA.messagingService.openConversation(alice.user.uid, bob.user.uid);
      const convAK = await podA.messagingService.openConversation(alice.user.uid, minor.user.uid);

      const sAlice = await connectSocket(podA.port, alice.sessionToken);
      const sBob1 = await connectSocket(podA.port, bob.sessionToken);
      const bobTok2 = (
        await podA.authService.login(
          { email: eB, password: "StrongPassword123!" },
          { requestId: "r2", ipAddress: nextTestIp(), userAgent: "m133-dev2" },
        )
      ).sessionToken;
      const sBob2 = await connectSocket(podA.port, bobTok2);
      const sCarol = await connectSocket(podA.port, carol.sessionToken);
      sockets.push(sAlice, sBob1, sBob2, sCarol);

      const bobReceived: MessageNewDeliveryEnvelopeDTO[] = [];
      const aliceDelivered: MessageDeliveredEventDTO[] = [];
      const aliceReadReceipts: MessageReadReceiptEventDTO[] = [];
      sBob1.on("message:new", (env: MessageNewDeliveryEnvelopeDTO) => bobReceived.push(env));
      sAlice.on("message:delivered", (ev: MessageDeliveredEventDTO) => aliceDelivered.push(ev));
      sAlice.on("message:read_receipt", (ev: MessageReadReceiptEventDTO) => aliceReadReceipts.push(ev));

      // 1. Send 3 messages via Socket.IO (including Bangla ZWNJ & emoji ZWJ) + idempotent replay
      const idem1 = randomUUID();
      const m1Ack = await emitWithAck<{ message: MessageDTO; deduped: boolean }>(sAlice, "message:send", {
        conversationId: convAB.id,
        body: "হ্যালো\u200C বন্ধু 👨\u200D👩\u200D👧\u200D👦",
        idempotencyKey: idem1,
      });
      assert.equal(m1Ack.ok, true);
      if (!m1Ack.ok) return;
      assert.equal(m1Ack.data.message.seq, 1);

      const m1Replay = await emitWithAck<{ message: MessageDTO; deduped: boolean }>(sAlice, "message:send", {
        conversationId: convAB.id,
        body: "হ্যালো\u200C বন্ধু 👨\u200D👩\u200D👧\u200D👦",
        idempotencyKey: idem1,
      });
      assert.equal(m1Replay.ok && m1Replay.data.deduped, true);

      const m2Ack = await emitWithAck<{ message: MessageDTO }>(sAlice, "message:send", {
        conversationId: convAB.id,
        body: "Second msg",
        idempotencyKey: randomUUID(),
      });
      const m3Ack = await emitWithAck<{ message: MessageDTO }>(sAlice, "message:send", {
        conversationId: convAB.id,
        body: "Third msg",
        idempotencyKey: randomUUID(),
      });
      assert.equal(m2Ack.ok && m3Ack.ok, true);
      if (!m2Ack.ok || !m3Ack.ok) return;

      // Stranger Carol cannot access or send into AB
      const carolSend = await emitWithAck(sCarol, "message:send", {
        conversationId: convAB.id,
        body: "intrude",
        idempotencyKey: randomUUID(),
      });
      assert.equal(carolSend.ok, false);
      if (!carolSend.ok) assert.equal(carolSend.error.code, "CONVERSATION_NOT_FOUND");
      const carolResync = await emitWithAck(sCarol, "conversation:resync", {
        conversationId: convAB.id,
        afterSeq: 0,
      });
      assert.equal(carolResync.ok, false);
      if (!carolResync.ok) assert.equal(carolResync.error.code, "CONVERSATION_NOT_FOUND");

      // Dispatch all 3 messages via MessageOutboxRelayService (never marks delivered on emit!)
      await podA.messageRelay.pollOnce(new Date());
      await waitFor(() => bobReceived.length >= 3, 4_000, "bob received 3 message:new envelopes");
      for (const env of bobReceived) {
        assert.equal("leaseToken" in env, false);
        assert.equal("lease_token" in env, false);
      }

      const env1 = bobReceived.find((e) => e.message.seq === 1)!;
      const env2 = bobReceived.find((e) => e.message.seq === 2)!;
      const env3 = bobReceived.find((e) => e.message.seq === 3)!;

      // Out-of-order ACK: ACK seq 1 & seq 3 while leaving seq 2 unacked -> lastDeliveredSeq MUST stay 1!
      const ack1 = await emitWithAck<{ status: string }>(sBob1, "message:delivered_ack", {
        eventId: env1.eventId,
        deliveryAttemptId: env1.deliveryAttemptId,
      });
      assert.equal(ack1.ok && ack1.data.status, "delivered");

      // Multi-device duplicate ACK from Bob Device 2 -> harmless already_delivered
      const ack1Dev2 = await emitWithAck<{ status: string }>(sBob2, "message:delivered_ack", {
        eventId: env1.eventId,
        deliveryAttemptId: env1.deliveryAttemptId,
      });
      assert.equal(ack1Dev2.ok && ack1Dev2.data.status, "already_delivered");

      // Wrong-recipient ACK rejected with non-enumerating 404 NOT_FOUND
      const wrongRec = await emitWithAck(sCarol, "message:delivered_ack", {
        eventId: env2.eventId,
        deliveryAttemptId: env2.deliveryAttemptId,
      });
      assert.equal(wrongRec.ok, false);
      if (!wrongRec.ok) assert.equal(wrongRec.error.code, "NOT_FOUND");

      const ack3 = await emitWithAck<{ status: string }>(sBob1, "message:delivered_ack", {
        eventId: env3.eventId,
        deliveryAttemptId: env3.deliveryAttemptId,
      });
      assert.equal(ack3.ok && ack3.data.status, "delivered");
      await waitFor(() => aliceDelivered.some((d) => d.messageSeq === 3), 3_000, "alice delivered evt seq 3");
      assert.equal(aliceDelivered.find((d) => d.messageSeq === 3)?.lastDeliveredSeq, 1);

      // Lease expiry rotates deliveryAttemptId -> stale attempt rejected -> batch ACK heals gap to 3!
      const expiredAt = new Date(Date.now() - 1_000);
      await prisma.messageDeliveryOutbox.update({
        where: { eventId: env2.eventId },
        data: { lockedUntil: expiredAt },
      });
      await podA.messageRelay.pollOnce(new Date());
      const staleAck = await emitWithAck(sBob1, "message:delivered_ack", {
        eventId: env2.eventId,
        deliveryAttemptId: env2.deliveryAttemptId,
      });
      assert.equal(staleAck.ok, false);
      if (!staleAck.ok) assert.equal(staleAck.error.code, "VERSION_CONFLICT");

      // Wrong-owner batch ACK (Alice ACKing own sent message) -> uniform 404 NOT_FOUND
      const selfBatch = await emitWithAck(sAlice, "message:delivered_ack_batch", {
        conversationId: convAB.id,
        messageSeqs: [1],
      });
      assert.equal(selfBatch.ok, false);
      if (!selfBatch.ok) assert.equal(selfBatch.error.code, "NOT_FOUND");

      const healed = await emitWithAck<MessageDeliveredAckBatchResponseDTO>(
        sBob1,
        "message:delivered_ack_batch",
        { conversationId: convAB.id, messageSeqs: [3, 1, 2, 2] },
      );
      assert.equal(healed.ok, true);
      if (healed.ok) {
        assert.deepEqual(healed.data.ackedSeqs, [2]);
        assert.deepEqual(healed.data.alreadyDeliveredSeqs, [1, 3]);
        assert.equal(healed.data.lastDeliveredSeq, 3);
      }

      // Batch integrity 500 rollback: delete outbox row for undelivered msg 4 -> 500 INTERNAL_ERROR & deliveredAt stays NULL
      const m4 = await podA.messagingRepo.persistMessage({
        conversationId: convAB.id,
        senderUid: alice.user.uid,
        kind: "text",
        body: "Integrity check",
        clientIdempotencyKey: randomUUID(),
        now: new Date(),
      });
      assert.equal(m4.ok, true);
      if (!m4.ok) return;
      await prisma.messageDeliveryOutbox.deleteMany({ where: { messageId: m4.message.id } });
      const badBatch = await emitWithAck(sBob1, "message:delivered_ack_batch", {
        conversationId: convAB.id,
        messageSeqs: [1, 4],
      });
      assert.equal(badBatch.ok, false);
      if (!badBatch.ok) assert.equal(badBatch.error.code, "INTERNAL_ERROR");
      const m4Row = await prisma.message.findUniqueOrThrow({ where: { id: m4.message.id } });
      assert.equal(m4Row.deliveredAt, null);

      // Pruned outbox on already-delivered msg 1 is harmless
      await prisma.messageDeliveryOutbox.deleteMany({ where: { messageId: m1Ack.data.message.id } });
      const prunedBatch = await emitWithAck<MessageDeliveredAckBatchResponseDTO>(
        sBob1,
        "message:delivered_ack_batch",
        { conversationId: convAB.id, messageSeqs: [1] },
      );
      assert.equal(prunedBatch.ok && prunedBatch.data.alreadyDeliveredSeqs[0], 1);

      // Minor privacy: K has readReceipts: false -> resync omits peerLastReadSeq, zero birthDate/age/isMinor
      const kResync = await emitWithAck<ConversationResyncResponseDTO>(sAlice, "conversation:resync", {
        conversationId: convAK.id,
        afterSeq: 0,
      });
      assert.equal(kResync.ok, true);
      if (kResync.ok) {
        assert.equal("peerLastReadSeq" in kResync.data, false);
        assert.equal("birthDate" in kResync.data, false);
        assert.equal("isMinor" in kResync.data, false);
      }

      // Mutual readReceipts: off suppresses message:read_receipt; on delivers it
      await podA.socialService.updateSettings(bob.user.uid, { readReceipts: false });
      await emitWithAck(sBob1, "message:read", {
        conversationId: convAB.id,
        lastReadMessageId: m3Ack.data.message.id,
      });
      await new Promise((r) => setTimeout(r, 150));
      assert.equal(aliceReadReceipts.length, 0);

      await podA.socialService.updateSettings(bob.user.uid, { readReceipts: true });
      await emitWithAck(sBob1, "message:read", {
        conversationId: convAB.id,
        lastReadMessageId: m4.message.id,
      });
      await waitFor(() => aliceReadReceipts.length === 1, 3_000, "alice read receipt");
      assert.equal(aliceReadReceipts[0]?.lastReadSeq, 4);

      // Offline deferral (>12 polls) + retention transition (pending >30d -> RECIPIENT_LONG_OFFLINE_PULL_ONLY, never deleted)
      // Use repository persistence for fixture messages so Alice's 5/3s burst rate limit is never exhausted.
      const offlineMsg = await podA.messagingRepo.persistMessage({
        conversationId: convAK.id,
        senderUid: alice.user.uid,
        kind: "text",
        body: "For offline minor",
        clientIdempotencyKey: randomUUID(),
        now: new Date(),
      });
      assert.equal(offlineMsg.ok, true);
      if (!offlineMsg.ok) return;
      const offEventId = `msg-new:${offlineMsg.message.id}:${minor.user.uid}`;
      let clock = new Date();
      for (let i = 0; i < 15; i += 1) {
        await podA.messageRelay.pollOnce(clock);
        clock = new Date(clock.getTime() + 65_000);
      }
      const offRow = await prisma.messageDeliveryOutbox.findUniqueOrThrow({ where: { eventId: offEventId } });
      assert.equal(offRow.status, "pending");
      assert.equal(offRow.attempts, 0);
      assert.equal(offRow.lastError, MESSAGE_OUTBOX_OFFLINE_ERROR);

      // Simulate 31 days old pending row -> prune transitions it, NEVER deletes!
      await prisma.messageDeliveryOutbox.update({
        where: { eventId: offEventId },
        data: { createdAt: new Date(Date.now() - 31 * 86_400_000) },
      });
      const pruneRes = await podA.messagingRepo.pruneMessageOutboxEvents({
        deliveredBefore: new Date(Date.now() - 7 * 86_400_000),
        longOfflineBefore: new Date(Date.now() - 30 * 86_400_000),
        now: new Date(),
      });
      assert.ok(pruneRes.transitionedLongOffline >= 1);
      const transitioned = await prisma.messageDeliveryOutbox.findUniqueOrThrow({ where: { eventId: offEventId } });
      assert.equal(transitioned.status, "failed");
      assert.equal(transitioned.lastError, MESSAGE_OUTBOX_LONG_OFFLINE_ERROR);

      // Connected non-ACKing client exhausts 12 attempts -> ACK_TIMEOUT_EXHAUSTED
      const m5 = await podA.messagingRepo.persistMessage({
        conversationId: convAB.id,
        senderUid: alice.user.uid,
        kind: "text",
        body: "Ignore me",
        clientIdempotencyKey: randomUUID(),
        now: new Date(),
      });
      assert.equal(m5.ok, true);
      if (!m5.ok) return;
      const m5EventId = `msg-new:${m5.message.id}:${bob.user.uid}`;
      let exClock = new Date(Date.now() + 1_000);
      await prisma.messageDeliveryOutbox.update({
        where: { eventId: m5EventId },
        data: { nextAttemptAt: exClock },
      });
      for (let i = 0; i < 13; i += 1) {
        await podA.messageRelay.pollOnce(exClock);
        exClock = new Date(exClock.getTime() + 16_000);
      }
      const exRow = await prisma.messageDeliveryOutbox.findUniqueOrThrow({ where: { eventId: m5EventId } });
      assert.equal(exRow.status, "failed");
      assert.equal(exRow.lastError, MESSAGE_OUTBOX_EXHAUSTED_ERROR);
      assert.equal(exRow.attempts, 12);

      // Wait out the 3s send-burst window before testing chat-restriction & unfriend rejections via Socket.IO.
      await new Promise((r) => setTimeout(r, 3_100));

      // Chat-restricted sender rejected on Socket.IO message:send
      await prisma.user.update({
        where: { uid: alice.user.uid },
        data: { restrictedScope: "chat", restrictedUntil: null },
      });
      const restrictedAck = await emitWithAck(sAlice, "message:send", {
        conversationId: convAB.id,
        body: "blocked",
        idempotencyKey: randomUUID(),
      });
      assert.equal(restrictedAck.ok, false);
      if (!restrictedAck.ok) assert.equal(restrictedAck.error.code, "CHAT_RESTRICTED");
      await prisma.user.update({
        where: { uid: alice.user.uid },
        data: { restrictedScope: null, restrictedUntil: null },
      });

      // Unfriend keeps conversation read-only for resync and blocks new sends
      await podA.socialService.unfriend(alice.user.uid, bob.user.uid);
      const roResync = await emitWithAck<ConversationResyncResponseDTO>(sBob1, "conversation:resync", {
        conversationId: convAB.id,
        afterSeq: 0,
      });
      assert.equal(roResync.ok && roResync.data.readOnly, true);
      const nfSend = await emitWithAck(sAlice, "message:send", {
        conversationId: convAB.id,
        body: "after unfriend",
        idempotencyKey: randomUUID(),
      });
      assert.equal(nfSend.ok, false);
      if (!nfSend.ok) assert.equal(nfSend.error.code, "NOT_FRIENDS");
    } finally {
      for (const s of sockets) s.disconnect();
      await podA?.close();
      await cleanupByEmails(prisma, allEmails);
      await prisma.$disconnect();
    }
  },
);

test(
  "M13.3 2-pod block-vs-relay race: atomic SUPPRESSED_BY_BLOCK lease cleanup, conversation:removed tombstone, zero post-block emits & late ACK 404",
  { skip: !runAll },
  async () => {
    const prisma = new PrismaClient();
    const tag = randomUUID().slice(0, 8);
    const eA = `m133ba-${tag}@test.local`;
    const eB = `m133bb-${tag}@test.local`;
    const eC = `m133bc-${tag}@test.local`;
    const eD = `m133bd-${tag}@test.local`;
    const allEmails = [eA, eB, eC, eD];
    let podA: Awaited<ReturnType<typeof createMessagingPod>> | null = null;
    let podB: Awaited<ReturnType<typeof createMessagingPod>> | null = null;
    const sockets: Socket[] = [];

    try {
      await cleanupByEmails(prisma, allEmails);
      podA = await createMessagingPod(process.env.REDIS_URL!);
      podB = await createMessagingPod(process.env.REDIS_URL!);

      const alice = await registerVerifiedUser(podA, eA);
      const bob = await registerVerifiedUser(podB, eB);
      await makeFriends(podA, alice.user.uid, bob.user.uid);
      const conv = await podA.messagingService.openConversation(alice.user.uid, bob.user.uid);

      const sAlice = await connectSocket(podA.port, alice.sessionToken);
      const sBob = await connectSocket(podB.port, bob.sessionToken);
      sockets.push(sAlice, sBob);

      const tombstonesA: ConversationRemovedEventDTO[] = [];
      const tombstonesB: ConversationRemovedEventDTO[] = [];
      const bobAfterBlock: MessageNewDeliveryEnvelopeDTO[] = [];
      sAlice.on("conversation:removed", (ev: ConversationRemovedEventDTO) => tombstonesA.push(ev));
      sBob.on("conversation:removed", (ev: ConversationRemovedEventDTO) => tombstonesB.push(ev));
      sBob.on("message:new", (ev: MessageNewDeliveryEnvelopeDTO) => bobAfterBlock.push(ev));

      // 1. Create message and claim it into `processing` with active lease metadata!
      // Use persistMessage directly so bridge pollOnce doesn't race before our explicit claim.
      const sent = await podA.messagingRepo.persistMessage({
        conversationId: conv.id,
        senderUid: alice.user.uid,
        kind: "text",
        body: "In flight before block",
        clientIdempotencyKey: randomUUID(),
        now: new Date(),
      });
      assert.equal(sent.ok, true);
      if (!sent.ok) return;
      const eventId = `msg-new:${sent.message.id}:${bob.user.uid}`;
      const claimed = await podA.messagingRepo.claimDueMessageOutboxEvents(
        new Date(),
        10,
        15_000,
        12,
      );
      const item = claimed.find((c) => c.eventId === eventId)!;
      assert.equal(item.status, "processing");
      assert.ok(item.leaseToken && item.deliveryAttemptId && item.lockedUntil);

      // 2. Concurrent FOR UPDATE SKIP LOCKED second pod sees disjoint claim (zero duplicate claim!)
      const podBClaim = await podB.messagingRepo.claimDueMessageOutboxEvents(
        new Date(),
        10,
        15_000,
        12,
      );
      assert.equal(podBClaim.some((c) => c.eventId === eventId), false);

      // 3. Block executes on Pod B -> atomically suppresses processing row AND clears lease metadata!
      await podB.socialService.blockPlayer(alice.user.uid, bob.user.uid);
      const suppressed = await prisma.messageDeliveryOutbox.findUniqueOrThrow({
        where: { eventId },
      });
      assert.equal(suppressed.status, "failed");
      assert.equal(suppressed.lastError, MESSAGE_OUTBOX_SUPPRESSED_ERROR);
      assert.equal(suppressed.leaseToken, null);
      assert.equal(suppressed.deliveryAttemptId, null);
      assert.equal(suppressed.lockedUntil, null);

      // Tombstone delivered to BOTH pods without block direction
      await waitFor(() => tombstonesA.length === 1 && tombstonesB.length === 1, 4_000, "both tombstones");
      assert.equal(tombstonesA[0]?.conversationId, conv.id);
      assert.equal(tombstonesB[0]?.conversationId, conv.id);
      assert.equal("blockedBy" in tombstonesA[0]!, false);

      // 4. Stale relay pre-emit gate refuses to emit after block committed!
      let syncEmittedAfterBlock = false;
      const gateRes = await podA.messagingRepo.authorizeAndEmitMessageOutbox({
        item,
        now: new Date(),
        maxAttempts: 12,
        emitSync: () => {
          syncEmittedAfterBlock = true;
        },
      });
      assert.equal(gateRes.outcome, "skipped_stale_lease");
      assert.equal(syncEmittedAfterBlock, false);

      // 5. Reconnect replay delivers ZERO suppressed messages; late ACK/batch ACK return 404 CONVERSATION_NOT_FOUND
      await podA.messageRelay.dispatchForRecipient(bob.user.uid, new Date());
      await new Promise((r) => setTimeout(r, 150));
      assert.equal(bobAfterBlock.length, 0);

      const lateAck = await emitWithAck(sBob, "message:delivered_ack", {
        eventId,
        deliveryAttemptId: item.deliveryAttemptId!,
      });
      assert.equal(lateAck.ok, false);
      if (!lateAck.ok) assert.equal(lateAck.error.code, "CONVERSATION_NOT_FOUND");

      const lateBatch = await emitWithAck(sBob, "message:delivered_ack_batch", {
        conversationId: conv.id,
        messageSeqs: [1],
      });
      assert.equal(lateBatch.ok, false);
      if (!lateBatch.ok) assert.equal(lateBatch.error.code, "CONVERSATION_NOT_FOUND");

      // 6. Real concurrent race across Pod A (relay L1 gate) & Pod B (blockPlayer):
      //    If block commits before emitSync runs, emitSync MUST NEVER execute!
      const c = await registerVerifiedUser(podA, eC);
      const d = await registerVerifiedUser(podB, eD);
      await makeFriends(podA, c.user.uid, d.user.uid);
      const raceConv = await podA.messagingService.openConversation(c.user.uid, d.user.uid);
      const raceMsg = await podA.messagingRepo.persistMessage({
        conversationId: raceConv.id,
        senderUid: c.user.uid,
        kind: "text",
        body: "Two-pod race",
        clientIdempotencyKey: randomUUID(),
        now: new Date(),
      });
      assert.equal(raceMsg.ok, true);
      if (!raceMsg.ok) return;
      const raceEventId = `msg-new:${raceMsg.message.id}:${d.user.uid}`;
      const raceClaim = (
        await podA.messagingRepo.claimDueMessageOutboxEvents(new Date(), 10, 15_000, 12)
      ).find((r) => r.eventId === raceEventId)!;

      let emitTs: bigint | null = null;
      let blockCommitTs: bigint | null = null;
      const [relayOutcome] = await Promise.all([
        podA.messagingRepo.authorizeAndEmitMessageOutbox({
          item: raceClaim,
          now: new Date(),
          maxAttempts: 12,
          emitSync: () => {
            emitTs = process.hrtime.bigint();
          },
        }),
        podB.socialService.blockPlayer(c.user.uid, d.user.uid).then(() => {
          blockCommitTs = process.hrtime.bigint();
        }),
      ]);

      if (relayOutcome.outcome === "emitted") {
        assert.ok(emitTs !== null && blockCommitTs !== null);
        // Because both hold L1 lockUidPair across emitSync / block commit,
        // emitSync could NEVER have executed strictly after blockPlayer committed!
        assert.ok(emitTs <= blockCommitTs, "emitSync must never run after blockPlayer commits");
      } else {
        // When blockPlayer wins L1 first, txSuppressPendingOutboxForPair already marks the row
        // failed/SUPPRESSED_BY_BLOCK and nulls lease metadata, so the relay returns skipped_stale_lease
        // (or suppressed_by_block if a block row existed before suppression updated the outbox row).
        assert.ok(
          relayOutcome.outcome === "suppressed_by_block" ||
            relayOutcome.outcome === "skipped_stale_lease",
          `unexpected relay outcome: ${relayOutcome.outcome}`,
        );
        assert.equal(emitTs, null);
      }
      const finalRaceRow = await prisma.messageDeliveryOutbox.findUniqueOrThrow({
        where: { eventId: raceEventId },
      });
      assert.equal(finalRaceRow.status, "failed");
      assert.equal(finalRaceRow.lastError, MESSAGE_OUTBOX_SUPPRESSED_ERROR);
      assert.equal(finalRaceRow.leaseToken, null);
      assert.equal(finalRaceRow.deliveryAttemptId, null);
      assert.equal(finalRaceRow.lockedUntil, null);
    } finally {
      for (const s of sockets) s.disconnect();
      await podA?.close();
      await podB?.close();
      await cleanupByEmails(prisma, allEmails);
      await prisma.$disconnect();
    }
  },
);

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function waitForAdvisoryLockWaiter(
  observerPrisma: PrismaClient,
  timeoutMs = 3_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const rows = await observerPrisma.$queryRaw<Array<{ cnt: number }>>`
      SELECT COUNT(*)::int AS "cnt"
      FROM "pg_locks" l
      JOIN "pg_stat_activity" a ON a.pid = l.pid
      WHERE l.locktype = 'advisory'
        AND l.granted = false
        AND a.datname = current_database()
    `;
    if ((rows[0]?.cnt ?? 0) >= 1) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error("Timed out waiting for PostgreSQL advisory lock waiter in pg_locks");
}

function wrapPrismaWithTxBarrier<T extends object>(
  raw: PrismaClient,
  hook: <R>(
    tx: Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0],
    fn: (tx: Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0]) => Promise<R>,
  ) => Promise<R>,
): T {
  return new Proxy(raw, {
    get(target, prop, receiver) {
      if (prop === "$transaction") {
        return (
          fnOrBatch: unknown,
          opts?: Parameters<PrismaClient["$transaction"]>[1],
        ) => {
          if (typeof fnOrBatch === "function") {
            return target.$transaction(
              (tx) =>
                hook(
                  tx,
                  fnOrBatch as (
                    t: Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0],
                  ) => Promise<unknown>,
                ),
              opts,
            );
          }
          return target.$transaction(fnOrBatch as never, opts as never);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as unknown as T;
}

test(
  "M13.3 deterministic L1 barriers: (1) block wins L1 -> zero emit, (2) relay wins L1 -> emit strictly precedes block commit",
  { skip: !runAll },
  async () => {
    const prisma = new PrismaClient();
    const blockClient = new PrismaClient();
    const relayClient = new PrismaClient();
    const tag = randomUUID().slice(0, 8);
    const eA = `m133d1a-${tag}@test.local`;
    const eB = `m133d1b-${tag}@test.local`;
    const eC = `m133d2c-${tag}@test.local`;
    const eD = `m133d2d-${tag}@test.local`;
    const allEmails = [eA, eB, eC, eD];
    let podA: Awaited<ReturnType<typeof createMessagingPod>> | null = null;
    let podB: Awaited<ReturnType<typeof createMessagingPod>> | null = null;
    const sockets: Socket[] = [];

    try {
      await cleanupByEmails(prisma, allEmails);
      podA = await createMessagingPod(process.env.REDIS_URL!);
      podB = await createMessagingPod(process.env.REDIS_URL!);

      // --- Scenario 1: Block transaction deterministically WINS L1 ---
      const a = await registerVerifiedUser(podA, eA);
      const b = await registerVerifiedUser(podB, eB);
      await makeFriends(podA, a.user.uid, b.user.uid);
      const conv1 = await podA.messagingService.openConversation(a.user.uid, b.user.uid);
      const sB = await connectSocket(podB.port, b.sessionToken);
      sockets.push(sB);

      const m1 = await podA.messagingRepo.persistMessage({
        conversationId: conv1.id,
        senderUid: a.user.uid,
        kind: "text",
        body: "Barrier block-first",
        clientIdempotencyKey: randomUUID(),
        now: new Date(),
      });
      assert.equal(m1.ok, true);
      if (!m1.ok) return;
      const ev1 = `msg-new:${m1.message.id}:${b.user.uid}`;
      const claim1 = (
        await podA.messagingRepo.claimDueMessageOutboxEvents(new Date(), 10, 15_000, 12)
      ).find((r) => r.eventId === ev1)!;
      assert.equal(claim1.status, "processing");

      const blockHoldsL1 = createDeferred();
      const releaseBlock = createDeferred();
      const barrierBlockPrisma = wrapPrismaWithTxBarrier<PrismaService>(
        blockClient,
        async (tx, fn) => {
          const txProxy = new Proxy(tx, {
            get(t, prop, recv) {
              if (prop === "blockRelationship") {
                const br = Reflect.get(t, prop, recv) as typeof tx.blockRelationship;
                return new Proxy(br, {
                  get(brTarget, brProp, brRecv) {
                    if (brProp === "create") {
                      return async (...args: Parameters<typeof br.create>) => {
                        const created = await br.create(...args);
                        blockHoldsL1.resolve();
                        await releaseBlock.promise;
                        return created;
                      };
                    }
                    const v = Reflect.get(brTarget, brProp, brRecv);
                    return typeof v === "function" ? v.bind(brTarget) : v;
                  },
                });
              }
              const v = Reflect.get(t, prop, recv);
              return typeof v === "function" ? v.bind(t) : v;
            },
          });
          return fn(txProxy);
        },
      );
      const barrierSocialRepo = new PrismaSocialRepository(barrierBlockPrisma);

      let emitCalls1 = 0;
      const blockPromise = barrierSocialRepo.createBlockAndCleanup(
        a.user.uid,
        b.user.uid,
        new Date(),
        new Date(Date.now() + 86_400_000),
      );
      await blockHoldsL1.promise;

      const relayPromise1 = podA.messagingRepo.authorizeAndEmitMessageOutbox({
        item: claim1,
        now: new Date(),
        maxAttempts: 12,
        emitSync: () => {
          emitCalls1 += 1;
        },
      });
      await waitForAdvisoryLockWaiter(prisma);
      releaseBlock.resolve();

      const [blockOk, relayRes1] = await Promise.all([blockPromise, relayPromise1]);
      assert.equal(blockOk, true);
      assert.equal(emitCalls1, 0);
      assert.ok(
        relayRes1.outcome === "skipped_stale_lease" || relayRes1.outcome === "suppressed_by_block",
      );

      const row1 = await prisma.messageDeliveryOutbox.findUniqueOrThrow({ where: { eventId: ev1 } });
      assert.equal(row1.status, "failed");
      assert.equal(row1.lastError, MESSAGE_OUTBOX_SUPPRESSED_ERROR);
      assert.equal(row1.leaseToken, null);
      assert.equal(row1.deliveryAttemptId, null);
      assert.equal(row1.lockedUntil, null);

      const lateAck1 = await emitWithAck(sB, "message:delivered_ack", {
        eventId: ev1,
        deliveryAttemptId: claim1.deliveryAttemptId!,
      });
      assert.equal(lateAck1.ok, false);
      if (!lateAck1.ok) assert.equal(lateAck1.error.code, "CONVERSATION_NOT_FOUND");

      // --- Scenario 2: Relay transaction deterministically WINS L1 ---
      const c = await registerVerifiedUser(podA, eC);
      const d = await registerVerifiedUser(podB, eD);
      await makeFriends(podA, c.user.uid, d.user.uid);
      const conv2 = await podA.messagingService.openConversation(c.user.uid, d.user.uid);
      const sD = await connectSocket(podB.port, d.sessionToken);
      sockets.push(sD);
      const tombstonesD: ConversationRemovedEventDTO[] = [];
      sD.on("conversation:removed", (ev: ConversationRemovedEventDTO) => tombstonesD.push(ev));

      const m2 = await podA.messagingRepo.persistMessage({
        conversationId: conv2.id,
        senderUid: c.user.uid,
        kind: "text",
        body: "Barrier relay-first",
        clientIdempotencyKey: randomUUID(),
        now: new Date(),
      });
      assert.equal(m2.ok, true);
      if (!m2.ok) return;
      const ev2 = `msg-new:${m2.message.id}:${d.user.uid}`;
      const claim2 = (
        await podA.messagingRepo.claimDueMessageOutboxEvents(new Date(), 10, 15_000, 12)
      ).find((r) => r.eventId === ev2)!;
      assert.equal(claim2.status, "processing");

      let emitTs2: bigint | null = null;
      let emitCalls2 = 0;
      let blockCommitTs2: bigint | null = null;
      const relayHoldsL1 = createDeferred();
      const releaseRelay = createDeferred();
      const barrierRelayPrisma = wrapPrismaWithTxBarrier<PrismaService>(
        relayClient,
        async (tx, fn) => {
          const result = await fn(tx);
          if (emitTs2 !== null) {
            relayHoldsL1.resolve();
            await releaseRelay.promise;
          }
          return result;
        },
      );
      const barrierMsgRepo = new PrismaMessagingRepository(barrierRelayPrisma);

      const relayPromise2 = barrierMsgRepo.authorizeAndEmitMessageOutbox({
        item: claim2,
        now: new Date(),
        maxAttempts: 12,
        emitSync: () => {
          emitTs2 = process.hrtime.bigint();
          emitCalls2 += 1;
        },
      });
      await relayHoldsL1.promise;

      const blockPromise2 = podB.socialService.blockPlayer(c.user.uid, d.user.uid).then(() => {
        blockCommitTs2 = process.hrtime.bigint();
      });
      await waitForAdvisoryLockWaiter(prisma);
      releaseRelay.resolve();

      const [relayRes2] = await Promise.all([relayPromise2, blockPromise2]);
      assert.equal(relayRes2.outcome, "emitted");
      assert.equal(emitCalls2, 1);
      assert.ok(emitTs2 !== null && blockCommitTs2 !== null);
      assert.ok(emitTs2 < blockCommitTs2, "emitSync must strictly precede block commit");

      const row2 = await prisma.messageDeliveryOutbox.findUniqueOrThrow({ where: { eventId: ev2 } });
      assert.equal(row2.status, "failed");
      assert.equal(row2.lastError, MESSAGE_OUTBOX_SUPPRESSED_ERROR);
      assert.equal(row2.leaseToken, null);
      assert.equal(row2.deliveryAttemptId, null);
      assert.equal(row2.lockedUntil, null);

      await waitFor(() => tombstonesD.length === 1, 4_000, "tombstone delivered to D");
      assert.equal(tombstonesD[0]?.conversationId, conv2.id);
      assert.equal("blockedBy" in tombstonesD[0]!, false);

      // No subsequent emit possible after block committed, and late ACK returns 404.
      let postBlockEmits = 0;
      const postBlockRes = await podA.messagingRepo.authorizeAndEmitMessageOutbox({
        item: claim2,
        now: new Date(),
        maxAttempts: 12,
        emitSync: () => {
          postBlockEmits += 1;
        },
      });
      assert.equal(postBlockRes.outcome, "skipped_stale_lease");
      assert.equal(postBlockEmits, 0);

      const lateAck2 = await emitWithAck(sD, "message:delivered_ack", {
        eventId: ev2,
        deliveryAttemptId: claim2.deliveryAttemptId!,
      });
      assert.equal(lateAck2.ok, false);
      if (!lateAck2.ok) assert.equal(lateAck2.error.code, "CONVERSATION_NOT_FOUND");
    } finally {
      for (const s of sockets) s.disconnect();
      await podA?.close();
      await podB?.close();
      await cleanupByEmails(prisma, allEmails);
      await blockClient.$disconnect();
      await relayClient.$disconnect();
      await prisma.$disconnect();
    }
  },
);
