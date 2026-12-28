import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import net from "node:net";
import test from "node:test";
import { Global, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { PrismaClient } from "@prisma/client";
import Redis from "ioredis";
import { io, type Socket } from "socket.io-client";
import { CONTRACT_VERSION, REALTIME_NAMESPACE, type MatchEndedDeliveryEnvelopeDTO, type SocketAck } from "@duoverse/contracts";
import {
  AUTH_REPOSITORY,
  EMAIL_SENDER,
  RATE_LIMITER,
  SESSION_REVOCATION_PUBLISHER,
} from "../src/auth/auth.constants";
import type { AuthRepository, EmailSender } from "../src/auth/auth.types";
import { AuthService } from "../src/auth/auth.service";
import { sha256Hex } from "../src/auth/crypto.util";
import { PrismaAuthRepository } from "../src/auth/prisma-auth.repository";
import { RedisRateLimiterService } from "../src/auth/redis-rate-limiter.service";
import { RedisSessionRevocationPublisher } from "../src/auth/redis-session-revocation-publisher.service";
import { CacheModule } from "../src/cache/cache.module";
import { RealtimeInfraStatusService } from "../src/cache/realtime-infra-status.service";
import { RedisService } from "../src/cache/redis.service";
import { APP_ENV } from "../src/config/config.module";
import type { AppEnv } from "../src/config/env.schema";
import { DatabaseModule } from "../src/database/database.module";
import { GAMES_REPOSITORY } from "../src/games/games.constants";
import { GamesService } from "../src/games/games.service";
import { PrismaGamesRepository } from "../src/games/prisma-games.repository";
import { HealthController } from "../src/health/health.controller";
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

/**
 * Stage A Real Integration Gate Suite (F-04, F-06, F-08).
 *
 * Uses REAL PostgreSQL 16, REAL Redis 7, REAL NestJS pods with `@socket.io/redis-adapter`,
 * REAL `CONTROL_DISCONNECT_CHANNEL` subscriber, and REAL `socket.io-client` sockets.
 * Skipped automatically when RUN_DB_TESTS !== "1" or RUN_REDIS_TESTS !== "1".
 */
const runAll =
  process.env.RUN_DB_TESTS === "1" &&
  process.env.RUN_REDIS_TESTS === "1" &&
  Boolean(process.env.DATABASE_URL) &&
  Boolean(process.env.REDIS_URL);

const G0_UIDS = ["DV-G0FA-2345", "DV-G0FB-2345", "DV-G0FC-2345"] as const;

interface CaptureEmail extends EmailSender {
  verifyTokens: string[];
  resetTokens: string[];
}

function makeCaptureEmail(): CaptureEmail {
  const verifyTokens: string[] = [];
  const resetTokens: string[] = [];
  return {
    verifyTokens,
    resetTokens,
    sendVerificationEmail: async (_to, token) => {
      verifyTokens.push(token);
    },
    sendPasswordResetEmail: async (_to, token) => {
      resetTokens.push(token);
    },
  };
}

function makePodEnv(redisUrl: string): AppEnv {
  return {
    NODE_ENV: "production",
    PORT: 0,
    HOST: "127.0.0.1",
    DATABASE_URL: process.env.DATABASE_URL!,
    REDIS_URL: redisUrl,
    SESSION_SECRET: "gate0-integration-secret-minimum-32-characters!!",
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

async function createPod(redisUrl: string) {
  const env = makePodEnv(redisUrl);
  const emails = makeCaptureEmail();

  @Global()
  @Module({
    providers: [{ provide: APP_ENV, useValue: env }],
    exports: [APP_ENV],
  })
  class TestPodConfigModule {}

  @Module({
    imports: [TestPodConfigModule, ObservabilityModule, DatabaseModule, CacheModule],
    controllers: [HealthController],
    providers: [
      PrismaAuthRepository,
      RedisRateLimiterService,
      RedisSessionRevocationPublisher,
      AuthService,
      PrismaSocialRepository,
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
      { provide: EMAIL_SENDER, useValue: emails },
      { provide: SESSION_REVOCATION_PUBLISHER, useExisting: RedisSessionRevocationPublisher },
      { provide: SOCIAL_REPOSITORY, useExisting: PrismaSocialRepository },
      { provide: GAMES_REPOSITORY, useExisting: PrismaGamesRepository },
      { provide: REALTIME_KV_STORE, useExisting: RedisRealtimeKvStore },
      { provide: ROOM_INVITE_REPOSITORY, useExisting: PrismaRoomInviteRepository },
    ],
  })
  class TestPodModule {}

  const app = await NestFactory.create<NestExpressApplication>(TestPodModule, {
    logger: false,
  });
  app.setGlobalPrefix("api/v1");
  const logger = app.get(StructuredLoggerService);
  const infraStatus = app.get(RealtimeInfraStatusService);
  const adapter = new RedisIoAdapter(app, env, logger, infraStatus);
  await adapter.connectToRedis();
  app.useWebSocketAdapter(adapter);
  await app.listen(0, "127.0.0.1");

  const addr = app.getHttpServer().address() as { port: number };
  // Wait until control subscriber finishes subscribing to CONTROL_DISCONNECT_CHANNEL.
  await waitFor(() => infraStatus.isControlSubscribed() && infraStatus.isAdapterReady(), 5_000, "pod ready");

  return {
    app,
    port: addr.port,
    emails,
    adapter,
    infraStatus,
    authService: app.get(AuthService),
    authRepo: app.get<AuthRepository>(AUTH_REPOSITORY),
    gamesRepo: app.get(PrismaGamesRepository),
    outboxRelay: app.get(OutboxRelayService),
    gateway: app.get(RealtimeGateway),
    revocationPublisher: app.get(RedisSessionRevocationPublisher),
    redisService: app.get(RedisService),
    close: async () => {
      await app.close();
      await adapter.disconnect();
    },
  };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for: ${label}`)), timeoutMs);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function waitFor(fn: () => boolean | Promise<boolean>, timeoutMs: number, label: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

async function connectSocket(port: number, rawSessionToken: string): Promise<Socket> {
  const socket = io(`http://127.0.0.1:${port}${REALTIME_NAMESPACE}`, {
    transports: ["websocket"],
    auth: { contractVersion: CONTRACT_VERSION },
    extraHeaders: {
      Origin: "http://localhost:3000",
      Cookie: `dv_session=${rawSessionToken}`,
    },
    reconnection: false,
    timeout: 4_000,
  });

  // Wait for `presence:snapshot` (proves handleConnection finished auth + socket.join("user:<uid>")).
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("socket ready timeout (presence:snapshot)")), 4_500);
    const done = () => {
      clearTimeout(timer);
      socket.off("system:error", onErr);
      socket.off("disconnect", onDisc);
      socket.off("connect_error", onConnErr);
      resolve();
    };
    const onErr = (err: { code?: string }) => {
      clearTimeout(timer);
      reject(new Error(`socket rejected with system:error ${err?.code ?? "unknown"}`));
    };
    const onDisc = (reason: string) => {
      clearTimeout(timer);
      reject(new Error(`socket disconnected before presence:snapshot: ${reason}`));
    };
    const onConnErr = (err: Error) => {
      clearTimeout(timer);
      reject(err);
    };
    socket.once("presence:snapshot", done);
    socket.once("system:error", onErr);
    socket.once("disconnect", onDisc);
    socket.once("connect_error", onConnErr);
  });
  return socket;
}

function emitWithAck<T>(socket: Socket, event: string, payload?: unknown): Promise<SocketAck<T>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`ack timeout for ${event}`)), 5_000);
    const cb = (ack: SocketAck<T>) => {
      clearTimeout(timer);
      resolve(ack);
    };
    if (payload === undefined) {
      socket.emit(event, cb);
    } else {
      socket.emit(event, payload, cb);
    }
  });
}

async function cleanupGate0(prisma: PrismaClient, emails: string[]) {
  const users = await prisma.user.findMany({
    where: { OR: [{ uid: { in: [...G0_UIDS] } }, { email: { in: emails } }] },
    select: { id: true, uid: true },
  });
  const userIds = users.map((u) => u.id);
  const uids = users.map((u) => u.uid);
  if (uids.length > 0) {
    const outbox = await prisma.matchEndedOutbox.findMany({
      where: { recipientUid: { in: uids } },
      select: { matchId: true },
    });
    const matchIds = [...new Set(outbox.map((o) => o.matchId))];
    await prisma.matchEndedOutbox.deleteMany({ where: { recipientUid: { in: uids } } });
    if (matchIds.length > 0) {
      await prisma.matchPlayer.deleteMany({ where: { matchId: { in: matchIds } } });
      await prisma.match.deleteMany({ where: { id: { in: matchIds } } });
    }
    await prisma.dailyQuestProgress.deleteMany({ where: { userUid: { in: uids } } });
    await prisma.playerGameStats.deleteMany({ where: { userUid: { in: uids } } });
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

async function createTcpProxy(redisUrl: string) {
  const parsed = new URL(redisUrl);
  const targetHost = parsed.hostname;
  const targetPort = Number(parsed.port || 6379);
  const activeSockets = new Set<net.Socket>();
  let paused = false;

  const server = net.createServer((clientSock) => {
    if (paused) {
      clientSock.destroy();
      return;
    }
    const upstream = net.connect(targetPort, targetHost);
    activeSockets.add(clientSock);
    activeSockets.add(upstream);

    const dropBoth = () => {
      activeSockets.delete(clientSock);
      activeSockets.delete(upstream);
      clientSock.destroy();
      upstream.destroy();
    };
    clientSock.on("error", dropBoth);
    upstream.on("error", dropBoth);
    clientSock.on("close", () => {
      activeSockets.delete(clientSock);
      upstream.destroy();
    });
    upstream.on("close", () => {
      activeSockets.delete(upstream);
      clientSock.destroy();
    });
    clientSock.pipe(upstream);
    upstream.pipe(clientSock);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as { port: number };
  return {
    url: `redis://127.0.0.1:${port}`,
    dropAndPause: () => {
      paused = true;
      for (const s of [...activeSockets]) s.destroy();
      activeSockets.clear();
    },
    resume: () => {
      paused = false;
    },
    close: async () => {
      paused = true;
      for (const s of [...activeSockets]) s.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function getUnusedPort(): Promise<number> {
  const srv = net.createServer();
  await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", () => resolve()));
  const port = (srv.address() as { port: number }).port;
  await new Promise<void>((resolve) => srv.close(() => resolve()));
  return port;
}

test(
  "F-04: real AuthService -> Redis Pub/Sub -> 2 NestJS pods disconnect active Socket.IO clients and fail closed on missed Pub/Sub, suspension & DB outage",
  { skip: !runAll },
  async () => {
    const prisma = new PrismaClient();
    const email = `f04-${randomUUID().slice(0, 8)}@test.local`;
    const meta = { requestId: "req-f04", ipAddress: "127.0.0.1", userAgent: "gate0-test" };
    let podA: Awaited<ReturnType<typeof createPod>> | null = null;
    let podB: Awaited<ReturnType<typeof createPod>> | null = null;
    const sockets: Socket[] = [];

    try {
      await cleanupGate0(prisma, [email]);
      podA = await createPod(process.env.REDIS_URL!);
      podB = await createPod(process.env.REDIS_URL!);

      const reg = await podA.authService.register(
        { email, password: "StrongPassword123!", birthDate: "1998-05-01", acceptedTerms: true },
        meta,
      );
      await podA.authService.confirmVerification(podA.emails.verifyTokens[0]!, meta);

      // 1. Logout on Pod A disconnects active socket on Pod B (cross-pod Pub/Sub + Redis adapter!)
      const sLogout = await connectSocket(podB.port, reg.sessionToken);
      sockets.push(sLogout);
      const logoutRevoked = withTimeout(
        new Promise<{ reason: string }>((resolve) =>
          sLogout.once("system:session_revoked", (p) => resolve(p)),
        ),
        5_000,
        "logout system:session_revoked",
      );
      const logoutDisconnected = withTimeout(
        new Promise<string>((resolve) =>
          sLogout.once("disconnect", (reason) => resolve(reason)),
        ),
        5_000,
        "logout disconnect",
      );
      const authCtx1 = (await podA.authRepo.findActiveSessionByTokenHash(sha256Hex(reg.sessionToken), new Date()))!;
      await podA.authService.logout(authCtx1, meta);
      assert.equal((await logoutRevoked).reason, "logout");
      assert.ok((await logoutDisconnected).length > 0);
      assert.equal(
        await podA.authRepo.findActiveSessionByTokenHash(sha256Hex(reg.sessionToken), new Date()),
        null,
      );

      // 2. Logout-all revokes multiple active sessions in PG and disconnects sockets across Pod A & Pod B
      const dev1 = await podA.authService.login({ email, password: "StrongPassword123!" }, meta);
      const dev2 = await podB.authService.login({ email, password: "StrongPassword123!" }, meta);
      const sDev1 = await connectSocket(podA.port, dev1.sessionToken);
      const sDev2 = await connectSocket(podB.port, dev2.sessionToken);
      sockets.push(sDev1, sDev2);
      const disc1 = withTimeout(
        new Promise<void>((resolve) => sDev1.once("disconnect", () => resolve())),
        5_000,
        "logoutAll dev1 disconnect",
      );
      const disc2 = withTimeout(
        new Promise<void>((resolve) => sDev2.once("disconnect", () => resolve())),
        5_000,
        "logoutAll dev2 disconnect",
      );
      const ctxDev1 = (await podA.authRepo.findActiveSessionByTokenHash(sha256Hex(dev1.sessionToken), new Date()))!;
      const logoutAllRes = await podA.authService.logoutAll(ctxDev1, meta);
      assert.equal(logoutAllRes.revokedCount, 2);
      await Promise.all([disc1, disc2]);
      assert.equal(await podA.authRepo.findActiveSessionByTokenHash(sha256Hex(dev1.sessionToken), new Date()), null);
      assert.equal(await podA.authRepo.findActiveSessionByTokenHash(sha256Hex(dev2.sessionToken), new Date()), null);

      // 3. Password reset revokes sessions in PG and disconnects sockets across both pods
      const pr1 = await podA.authService.login({ email, password: "StrongPassword123!" }, meta);
      const pr2 = await podB.authService.login({ email, password: "StrongPassword123!" }, meta);
      const sPr1 = await connectSocket(podA.port, pr1.sessionToken);
      const sPr2 = await connectSocket(podB.port, pr2.sessionToken);
      sockets.push(sPr1, sPr2);
      const prEv1 = withTimeout(
        new Promise<{ reason: string }>((resolve) => sPr1.once("system:session_revoked", resolve)),
        5_000,
        "passwordReset ev1",
      );
      const prEv2 = withTimeout(
        new Promise<{ reason: string }>((resolve) => sPr2.once("system:session_revoked", resolve)),
        5_000,
        "passwordReset ev2",
      );
      const prDisc1 = withTimeout(
        new Promise<void>((resolve) => sPr1.once("disconnect", () => resolve())),
        5_000,
        "passwordReset disc1",
      );
      const prDisc2 = withTimeout(
        new Promise<void>((resolve) => sPr2.once("disconnect", () => resolve())),
        5_000,
        "passwordReset disc2",
      );
      await podA.authService.requestPasswordReset(email, meta);
      await podB.authService.resetPassword(
        { token: podA.emails.resetTokens[0]!, newPassword: "NewStrongPassword456!" },
        meta,
      );
      assert.equal((await prEv1).reason, "password_reset");
      assert.equal((await prEv2).reason, "password_reset");
      await Promise.all([prDisc1, prDisc2]);
      assert.equal(await podA.authRepo.findActiveSessionByTokenHash(sha256Hex(pr1.sessionToken), new Date()), null);
      assert.equal(await podA.authRepo.findActiveSessionByTokenHash(sha256Hex(pr2.sessionToken), new Date()), null);

      // 4. Missed Pub/Sub event: DB-only revocation still fails closed on next protected command
      const miss = await podA.authService.login({ email, password: "NewStrongPassword456!" }, meta);
      const sMiss = await connectSocket(podA.port, miss.sessionToken);
      sockets.push(sMiss);
      await prisma.session.updateMany({
        where: { tokenHash: sha256Hex(miss.sessionToken) },
        data: { revokedAt: new Date() },
      });
      const missDisc = withTimeout(
        new Promise<void>((resolve) => sMiss.once("disconnect", () => resolve())),
        5_000,
        "missed pubsub disconnect",
      );
      const missAck = await emitWithAck(sMiss, "room:create", { gameId: "tic-tac-toe" });
      assert.equal(missAck.ok, false);
      if (!missAck.ok) assert.equal(missAck.error.code, "UNAUTHENTICATED");
      await missDisc;

      // 5. Account suspension (no fake endpoint — direct DB state) fails closed & disconnects active socket
      const susp = await podA.authService.login({ email, password: "NewStrongPassword456!" }, meta);
      const sSusp = await connectSocket(podA.port, susp.sessionToken);
      sockets.push(sSusp);
      await prisma.user.update({
        where: { uid: reg.user.uid },
        data: { suspendedAt: new Date(), suspendedUntil: null },
      });
      const suspRev = withTimeout(
        new Promise<{ reason: string }>((resolve) => sSusp.once("system:session_revoked", resolve)),
        5_000,
        "suspension revoked",
      );
      const suspDisc = withTimeout(
        new Promise<void>((resolve) => sSusp.once("disconnect", () => resolve())),
        5_000,
        "suspension disconnect",
      );
      const suspAck = await emitWithAck(sSusp, "presence:heartbeat");
      assert.equal(suspAck.ok, false);
      if (!suspAck.ok) assert.equal(suspAck.error.code, "ACCOUNT_SUSPENDED");
      assert.equal((await suspRev).reason, "suspended");
      await suspDisc;
      await prisma.user.update({
        where: { uid: reg.user.uid },
        data: { suspendedAt: null, suspendedUntil: null },
      });

      // 6. Auth DB outage fails closed with INTERNAL_ERROR on protected command
      const dbOut = await podA.authService.login({ email, password: "NewStrongPassword456!" }, meta);
      const sDb = await connectSocket(podA.port, dbOut.sessionToken);
      sockets.push(sDb);
      const origFind = podA.authRepo.findActiveSessionByTokenHash.bind(podA.authRepo);
      podA.authRepo.findActiveSessionByTokenHash = async () => {
        throw new Error("SIMULATED_DB_OUTAGE");
      };
      try {
        const ack = await emitWithAck(sDb, "room:create", { gameId: "tic-tac-toe" });
        assert.equal(ack.ok, false);
        if (!ack.ok) assert.equal(ack.error.code, "INTERNAL_ERROR");
      } finally {
        podA.authRepo.findActiveSessionByTokenHash = origFind;
      }
    } finally {
      for (const s of sockets) s.disconnect();
      await podA?.close();
      await podB?.close();
      await cleanupGate0(prisma, [email]);
      await prisma.$disconnect();
    }
  },
);

test(
  "F-06: offline recipient survives >12 polls pending, real Socket.IO reconnect triggers delivery, ACK fences attempts, multi-device safe & 12-timeout exhausts",
  { skip: !runAll },
  async () => {
    const prisma = new PrismaClient();
    const emailA = `f06a-${randomUUID().slice(0, 8)}@test.local`;
    const emailB = `f06b-${randomUUID().slice(0, 8)}@test.local`;
    const meta = { requestId: "req-f06", ipAddress: "127.0.0.1", userAgent: "gate0-test" };
    let pod: Awaited<ReturnType<typeof createPod>> | null = null;
    const sockets: Socket[] = [];

    try {
      await cleanupGate0(prisma, [emailA, emailB]);
      pod = await createPod(process.env.REDIS_URL!);
      // Pause automatic 1s interval so simulated clock polls never race with wall clock.
      pod.outboxRelay.onModuleDestroy();

      const regA = await pod.authService.register(
        { email: emailA, password: "StrongPassword123!", birthDate: "1998-05-01", acceptedTerms: true },
        meta,
      );
      const regB = await pod.authService.register(
        { email: emailB, password: "StrongPassword123!", birthDate: "1998-05-01", acceptedTerms: true },
        meta,
      );
      const t0 = new Date();
      const matchId = randomUUID();
      await pod.gamesRepo.finalizeMatchAtomic({
        matchId,
        roomCode: "F06234",
        gameId: "tic-tac-toe",
        status: "win",
        outcome: { type: "win", winnerUid: regA.user.uid, line: [0, 1, 2] },
        winnerUid: regA.user.uid,
        moveCount: 5,
        startedAt: t0,
        endedAt: t0,
        players: [
          { userUid: regA.user.uid, seat: 1, result: "won", score: 1, xpAwarded: 30, playedWithFriend: false },
          { userUid: regB.user.uid, seat: 2, result: "lost", score: 0, xpAwarded: 10, playedWithFriend: false },
        ],
      });
      const eventA = `match-ended:${matchId}:${regA.user.uid}`;
      const eventB = `match-ended:${matchId}:${regB.user.uid}`;

      // 1. Keep BOTH offline across 15 polling intervals (> 12 max attempts).
      let clock = t0;
      for (let i = 0; i < 15; i += 1) {
        await pod.outboxRelay.pollOnce(clock);
        clock = new Date(clock.getTime() + 65_000);
      }
      const pendingA = await prisma.matchEndedOutbox.findUniqueOrThrow({ where: { eventId: eventA } });
      assert.equal(pendingA.status, "pending");
      assert.equal(pendingA.attempts, 0);
      assert.equal(pendingA.lastError, "RECIPIENT_OFFLINE");

      // 2. Connect real Socket.IO client for A (2 devices!) -> reconnect dispatches match:ended automatically.
      const dev1 = regA.sessionToken;
      const dev2 = (await pod.authService.login({ email: emailA, password: "StrongPassword123!" }, meta)).sessionToken;
      const envPromise = withTimeout(
        new Promise<MatchEndedDeliveryEnvelopeDTO>((resolve) => {
          const s = io(`http://127.0.0.1:${pod!.port}${REALTIME_NAMESPACE}`, {
            transports: ["websocket"],
            auth: { contractVersion: CONTRACT_VERSION },
            extraHeaders: { Origin: "http://localhost:3000", Cookie: `dv_session=${dev1}` },
            reconnection: false,
          });
          sockets.push(s);
          s.once("match:ended", (env: MatchEndedDeliveryEnvelopeDTO) => resolve(env));
        }),
        6_000,
        "F-06 reconnect match:ended replay",
      );
      const envelope = await envPromise;
      assert.equal(envelope.eventId, eventA);
      assert.equal("leaseToken" in envelope, false);
      assert.equal("lease_token" in envelope, false);

      // Connect device 2 while row is `processing` -> harmlessly joins user room; ACK fencing stays clean.
      const sDev2 = await connectSocket(pod.port, dev2);
      sockets.push(sDev2);

      // Wrong attemptId rejected with VERSION_CONFLICT.
      const badAttemptAck = await emitWithAck(sockets[0]!, "match:ended_ack", {
        eventId: eventA,
        deliveryAttemptId: randomUUID(),
      });
      assert.equal(badAttemptAck.ok, false);
      if (!badAttemptAck.ok) assert.equal(badAttemptAck.error.code, "VERSION_CONFLICT");

      // Valid ACK from device 1 marks delivered; duplicate ACK from device 2 returns already_delivered.
      const okAck1 = await emitWithAck<{ status: string }>(sockets[0]!, "match:ended_ack", {
        eventId: envelope.eventId,
        deliveryAttemptId: envelope.deliveryAttemptId,
      });
      assert.equal(okAck1.ok, true);
      if (okAck1.ok) assert.equal(okAck1.data.status, "delivered");

      const okAck2 = await emitWithAck<{ status: string }>(sDev2, "match:ended_ack", {
        eventId: envelope.eventId,
        deliveryAttemptId: envelope.deliveryAttemptId,
      });
      assert.equal(okAck2.ok, true);
      if (okAck2.ok) assert.equal(okAck2.data.status, "already_delivered");

      const deliveredA = await prisma.matchEndedOutbox.findUniqueOrThrow({ where: { eventId: eventA } });
      assert.equal(deliveredA.status, "delivered");
      assert.equal(deliveredA.leaseToken, null);
      assert.equal(deliveredA.deliveryAttemptId, null);

      // 3. Connected client B ignores match:ended -> 12 polls exhaust budget -> ACK_TIMEOUT_EXHAUSTED!
      const sB = await connectSocket(pod.port, regB.sessionToken);
      sockets.push(sB);
      let bClock = new Date(clock.getTime() + 65_000);
      await prisma.matchEndedOutbox.update({
        where: { eventId: eventB },
        data: { nextAttemptAt: bClock },
      });
      for (let i = 0; i < 13; i += 1) {
        await pod.outboxRelay.pollOnce(bClock);
        bClock = new Date(bClock.getTime() + 16_000);
      }
      const exhaustedB = await prisma.matchEndedOutbox.findUniqueOrThrow({ where: { eventId: eventB } });
      assert.equal(exhaustedB.status, "failed");
      assert.equal(exhaustedB.lastError, "ACK_TIMEOUT_EXHAUSTED");
      assert.equal(exhaustedB.attempts, 12);
    } finally {
      for (const s of sockets) s.disconnect();
      await pod?.close();
      await cleanupGate0(prisma, [emailA, emailB]);
      await prisma.$disconnect();
    }
  },
);

test(
  "F-08: production Redis adapter fails closed, readiness turns 503 on real TCP disconnect, recovers & resubscribes to CONTROL_DISCONNECT_CHANNEL",
  { skip: !runAll },
  async () => {
    const prisma = new PrismaClient();
    const email = `f08-${randomUUID().slice(0, 8)}@test.local`;
    const meta = { requestId: "req-f08", ipAddress: "127.0.0.1", userAgent: "gate0-test" };
    let proxy: Awaited<ReturnType<typeof createTcpProxy>> | null = null;
    let podA: Awaited<ReturnType<typeof createPod>> | null = null;
    let podB: Awaited<ReturnType<typeof createPod>> | null = null;
    const sockets: Socket[] = [];

    try {
      await cleanupGate0(prisma, [email]);
      // 1. Production adapter rejects unreachable Redis & never falls back to memory.
      const closedPort = await getUnusedPort();
      const dummyStatus = new RealtimeInfraStatusService();
      const badEnv = makePodEnv(`redis://127.0.0.1:${closedPort}`);
      const failAdapter = new RedisIoAdapter(
        { get: () => null } as never,
        badEnv,
        new StructuredLoggerService(),
        dummyStatus,
      );
      try {
        await assert.rejects(() => failAdapter.connectToRedis());
        assert.equal(dummyStatus.isAdapterReady(), false);
        assert.throws(() => failAdapter.createIOServer(0), /Redis adapter is required in production/);
      } finally {
        await failAdapter.disconnect();
      }

      // 2. Live TCP proxy drop -> readiness 503 & controlSubscribed false -> resume -> readiness 200 -> disconnect event delivered!
      proxy = await createTcpProxy(process.env.REDIS_URL!);
      podA = await createPod(proxy.url);
      podB = await createPod(process.env.REDIS_URL!);

      const readyBefore = await fetch(`http://127.0.0.1:${podA.port}/api/v1/health/ready`);
      assert.equal(readyBefore.status, 200);
      const beforeJson = (await readyBefore.json()) as { status: string; checks: Record<string, { ok: boolean }> };
      assert.equal(beforeJson.status, "ready");
      assert.equal(beforeJson.checks.socketioAdapter?.ok, true);
      assert.equal(beforeJson.checks.controlChannel?.ok, true);

      // Register user & connect client to Pod A before dropping TCP.
      const reg = await podB.authService.register(
        { email, password: "StrongPassword123!", birthDate: "1998-05-01", acceptedTerms: true },
        meta,
      );
      const clientOnPodA = await connectSocket(podA.port, reg.sessionToken);
      sockets.push(clientOnPodA);

      // Drop proxy TCP connections to simulate Redis/network outage.
      proxy.dropAndPause();
      await waitFor(
        () => !podA!.infraStatus.isControlSubscribed() && !podA!.infraStatus.isAdapterReady(),
        5_000,
        "podA unhealthy after Redis TCP drop",
      );
      const readyDown = await fetch(`http://127.0.0.1:${podA.port}/api/v1/health/ready`);
      assert.equal(readyDown.status, 503);
      const downJson = (await readyDown.json()) as { status: string; checks: Record<string, { ok: boolean }> };
      assert.equal(downJson.status, "degraded");
      assert.equal(downJson.checks.controlChannel?.ok, false);
      assert.equal(downJson.checks.socketioAdapter?.ok, false);

      // Restore proxy -> wait until BOTH adapter & control subscription recover automatically.
      proxy.resume();
      await waitFor(
        () => podA!.infraStatus.isControlSubscribed() && podA!.infraStatus.isAdapterReady(),
        10_000,
        "podA recovered and resubscribed",
      );
      const readyRecovered = await fetch(`http://127.0.0.1:${podA.port}/api/v1/health/ready`);
      assert.equal(readyRecovered.status, 200);
      const recJson = (await readyRecovered.json()) as { status: string; checks: Record<string, { ok: boolean }> };
      assert.equal(recJson.status, "ready");
      assert.equal(recJson.checks.controlChannel?.ok, true);
      assert.equal(recJson.checks.socketioAdapter?.ok, true);

      // Publish disconnect event from Pod B over real Redis Pub/Sub -> Pod A receives it after resubscription!
      const revokedEvt = withTimeout(
        new Promise<{ reason: string }>((resolve) =>
          clientOnPodA.once("system:session_revoked", resolve),
        ),
        5_000,
        "F-08 post-recovery system:session_revoked",
      );
      const discEvt = withTimeout(
        new Promise<void>((resolve) => clientOnPodA.once("disconnect", () => resolve())),
        5_000,
        "F-08 post-recovery disconnect",
      );
      await podB.revocationPublisher.publish({ uid: reg.user.uid, reason: "logout" });
      assert.equal((await revokedEvt).reason, "logout");
      await discEvt;

      // Keep Redis client check happy
      const pingClient = new Redis(process.env.REDIS_URL!, { lazyConnect: true });
      await pingClient.connect();
      assert.equal(await pingClient.ping(), "PONG");
      await pingClient.quit();
    } finally {
      proxy?.resume();
      for (const s of sockets) s.disconnect();
      await podA?.close();
      await podB?.close();
      await proxy?.close();
      await cleanupGate0(prisma, [email]);
      await prisma.$disconnect();
    }
  },
);
