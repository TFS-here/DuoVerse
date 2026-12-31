import { randomUUID } from "node:crypto";
import { Inject, Injectable, Optional, type OnModuleDestroy } from "@nestjs/common";
import {
  ConnectedSocket,
  MessageBody,
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from "@nestjs/websockets";
import Redis from "ioredis";
import type { DefaultEventsMap, Namespace, Socket } from "socket.io";
import {
  BOT_PLAYER_UID,
  CONTRACT_VERSION,
  ConversationResyncCommandSchema,
  MatchActionCommandSchema,
  MatchEndedAckSchema,
  MatchmakingJoinCommandSchema,
  MatchRematchVoteCommandSchema,
  MessageDeliveredAckBatchSchema,
  MessageDeliveredAckSchema,
  MessageReadCommandSchema,
  MessageSendCommandSchema,
  REALTIME_NAMESPACE,
  RoomChatSendCommandSchema,
  RoomCreateCommandSchema,
  RoomInviteRespondCommandSchema,
  RoomInviteSendCommandSchema,
  RoomJoinCommandSchema,
  RoomLeaveCommandSchema,
  RoomReadyCommandSchema,
  RoomResyncCommandSchema,
  RoomSelectGameCommandSchema,
  validateMessageBody,
  type MatchEndedDeliveryEnvelopeDTO,
  type MatchEndedEventDTO,
  type MessageNewDeliveryEnvelopeDTO,
  type RoomInviteDTO,
  type RoomStateDTO,
  type SocketAck,
} from "@duoverse/contracts";
import { z } from "zod";
import {
  AUTH_REPOSITORY,
  RATE_LIMITER,
  SESSION_COOKIE_NAME,
} from "../auth/auth.constants";
import type { AuthRepository, RateLimiter } from "../auth/auth.types";
import { sha256Hex } from "../auth/crypto.util";
import { RealtimeInfraStatusService } from "../cache/realtime-infra-status.service";
import { ApiException } from "../common/api-exception";
import { MessagingRealtimeBridgeService } from "../common/messaging-realtime-bridge.service";
import { APP_ENV } from "../config/config.module";
import type { AppEnv } from "../config/env.schema";
import { MessageOutboxRelayService } from "../messaging/message-outbox-relay.service";
import { MessagingService } from "../messaging/messaging.service";
import { StructuredLoggerService } from "../observability/structured-logger.service";
import { GamesService } from "../games/games.service";
import { isUserCurrentlySuspended } from "../social/social.constants";
import { DistributedTimerService } from "./distributed-timer.service";
import { MatchmakingService } from "./matchmaking.service";
import { OutboxRelayService } from "./outbox-relay.service";
import { PresenceService } from "./presence.service";
import {
  CONTROL_DISCONNECT_CHANNEL,
  extractCookieValue,
  REALTIME_KV_STORE,
  REALTIME_RATE_LIMITS,
} from "./realtime.constants";
import type { ControlDisconnectEvent, RealtimeKvStore } from "./realtime.types";
import { RoomsService } from "./rooms.service";

export interface AuthedSocketData {
  uid: string;
  sessionId: string;
  /** Server-memory-only SHA-256 hash used to fail-closed re-verify session status on every command. */
  sessionTokenHash: string;
  nickname: string;
  emailVerified: boolean;
  activeRoomCode: string | null;
}

const CONTROL_SUB_RETRY_MS = 2_000;

type AuthedSocket = Socket<DefaultEventsMap, DefaultEventsMap, DefaultEventsMap, AuthedSocketData>;

function okAck<T>(data: T): SocketAck<T> {
  return { ok: true, data, serverTimeIso: new Date().toISOString() };
}

function errAck(
  code: string,
  message: string,
  retryAfterSeconds?: number,
): SocketAck<never> {
  return {
    ok: false,
    error: {
      code,
      message,
      requestId: randomUUID(),
      ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    },
  };
}

/**
 * Authenticated Socket.IO `/realtime` gateway.
 * - Zero process-local authoritative timer Maps (uses Redis-backed `DistributedTimerService`).
 * - Broadcasts authoritative state strictly AFTER Redis Lua CAS commits succeed.
 * - Replays pending `match:ended` outbox entries on connect/reconnect using stable `eventId`.
 */
@Injectable()
@WebSocketGateway({ namespace: REALTIME_NAMESPACE })
export class RealtimeGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy
{
  @WebSocketServer()
  private server!: Namespace;

  private readonly allowedOrigins: Set<string>;
  private readonly controlSub: Redis;
  private controlRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private controlSubscribeInFlight: Promise<void> | null = null;
  private destroyed = false;

  constructor(
    @Inject(APP_ENV) private readonly env: AppEnv,
    @Inject(AUTH_REPOSITORY) private readonly authRepo: AuthRepository,
    @Inject(RATE_LIMITER) private readonly rateLimiter: RateLimiter,
    @Inject(REALTIME_KV_STORE) private readonly kv: RealtimeKvStore,
    private readonly presence: PresenceService,
    private readonly rooms: RoomsService,
    private readonly matchmaking: MatchmakingService,
    private readonly timerService: DistributedTimerService,
    private readonly outboxRelay: OutboxRelayService,
    private readonly gamesService: GamesService,
    private readonly logger: StructuredLoggerService,
    private readonly infraStatus: RealtimeInfraStatusService,
    @Optional() private readonly messagingService?: MessagingService,
    @Optional() private readonly messageOutboxRelay?: MessageOutboxRelayService,
    @Optional() private readonly messagingBridge?: MessagingRealtimeBridgeService,
  ) {
    this.allowedOrigins = new Set(env.ALLOWED_ORIGINS);
    this.controlSub = new Redis(env.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 2_000,
      retryStrategy: (times) => (this.destroyed ? null : Math.min(times * 250, 5_000)),
    });
    this.controlSub.on("ready", () => {
      if (this.controlRetryTimer) {
        clearTimeout(this.controlRetryTimer);
        this.controlRetryTimer = null;
      }
      if (this.env.NODE_ENV !== "test" && !this.destroyed) {
        void this.subscribeControlChannel();
      }
    });
    this.controlSub.on("reconnecting", () => {
      this.infraStatus.setControlSubscribed(false);
    });
    this.controlSub.on("close", () => {
      this.infraStatus.setControlSubscribed(false);
    });
    this.controlSub.on("end", () => {
      this.infraStatus.setControlSubscribed(false);
    });
    this.controlSub.on("error", (err) => {
      this.infraStatus.setControlSubscribed(false);
      this.logger.warn("realtime_control_sub_error", { errorName: err.name });
    });
    this.controlSub.on("message", (_channel, raw) => {
      try {
        const event = JSON.parse(raw) as ControlDisconnectEvent;
        void this.forceDisconnectUser(event);
      } catch {
        this.logger.warn("realtime_control_bad_payload", {});
      }
    });
  }

  afterInit(): void {
    void this.initControlSubscriber();
    this.timerService.start({
      onRoomUpdated: (dto) => this.emitRoomState(dto),
      onMatchStarted: (dto) => {
        this.emitRoomState(dto);
        for (const slot of dto.slots) {
          if (slot && slot.player.uid !== BOT_PLAYER_UID) {
            void this.presence.setInMatch(slot.player.uid, true).then((u) => this.broadcastPresence(u));
          }
        }
      },
      onMatchEnded: (events) => this.emitMatchEnded(events),
    });
    this.outboxRelay.start((uid, envelope) => this.deliverMatchEndedToUser(uid, envelope));
    this.messageOutboxRelay?.start({
      isRecipientOnline: (uid) => this.hasActiveSocketsForUser(uid),
      emitToUserSync: (uid, envelope) => this.emitMessageNewSync(uid, envelope),
    });
    this.messagingBridge?.registerHandlers({
      onMessageCommitted: (event) => {
        if (!event.idempotentReplay) {
          void this.messageOutboxRelay?.pollOnce();
        }
        void this.emitConversationUpdated(event.conversationId, event.senderUid);
      },
      onConversationRead: (event) => {
        void this.emitConversationUpdated(event.conversationId, event.readerUid);
        if (event.mutualReadReceipts && this.server) {
          this.server.to(`user:${event.peerUid}`).emit("message:read_receipt", {
            conversationId: event.conversationId,
            readerUid: event.readerUid,
            lastReadSeq: event.lastReadSeq,
            readAtIso: event.readAtIso,
          });
        }
      },
      onConversationRemoved: (event) => {
        if (!this.server) return;
        const payload = {
          conversationId: event.conversationId,
          removedAtIso: event.removedAtIso,
        };
        for (const uid of event.participantUids) {
          this.server.to(`user:${uid}`).emit("conversation:removed", payload);
        }
      },
    });
  }

  private async hasActiveSocketsForUser(uid: string): Promise<boolean> {
    if (!this.server) return false;
    const sockets = await this.server.in(`user:${uid}`).fetchSockets();
    return sockets.length > 0;
  }

  /**
   * Synchronous non-blocking Socket.IO emit invoked strictly inside the L1 pre-emit lock.
   * ZERO `await`, ZERO `fetchSockets()`, ZERO network ACK wait.
   */
  private emitMessageNewSync(uid: string, envelope: MessageNewDeliveryEnvelopeDTO): void {
    if (!this.server) {
      throw new Error("Socket server not initialized");
    }
    this.server.to(`user:${uid}`).emit("message:new", envelope);
  }

  private async emitConversationUpdated(conversationId: string, viewerUid: string): Promise<void> {
    if (!this.server || !this.messagingService) return;
    try {
      const snapshot = await this.messagingService.getConversationUpdatedSnapshot(
        conversationId,
        viewerUid,
      );
      if (snapshot) {
        this.server.to(`user:${viewerUid}`).emit("conversation:updated", snapshot);
      }
    } catch (error) {
      this.logger.warn("conversation_updated_emit_failed", {
        conversationId,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
    }
  }

  private scheduleControlRetry(): void {
    if (this.destroyed || this.env.NODE_ENV === "test" || this.controlRetryTimer) return;
    this.controlRetryTimer = setTimeout(() => {
      this.controlRetryTimer = null;
      void this.initControlSubscriber();
    }, CONTROL_SUB_RETRY_MS);
  }

  private async subscribeControlChannel(): Promise<void> {
    if (this.destroyed || this.controlSubscribeInFlight) {
      return this.controlSubscribeInFlight ?? undefined;
    }
    const run = (async () => {
      try {
        await this.controlSub.subscribe(CONTROL_DISCONNECT_CHANNEL);
        if (!this.destroyed && this.controlSub.status === "ready") {
          if (this.controlRetryTimer) {
            clearTimeout(this.controlRetryTimer);
            this.controlRetryTimer = null;
          }
          this.infraStatus.setControlSubscribed(true);
        }
      } catch {
        this.infraStatus.setControlSubscribed(false);
        this.logger.warn("realtime_control_sub_subscribe_failed", {});
        this.scheduleControlRetry();
      } finally {
        this.controlSubscribeInFlight = null;
      }
    })();
    this.controlSubscribeInFlight = run;
    return run;
  }

  private async initControlSubscriber(): Promise<void> {
    if (this.destroyed || this.env.NODE_ENV === "test") return;
    try {
      if (this.controlSub.status === "wait") {
        await this.controlSub.connect();
      }
      if (this.controlSub.status === "ready") {
        await this.subscribeControlChannel();
      } else {
        this.scheduleControlRetry();
      }
    } catch {
      this.infraStatus.setControlSubscribed(false);
      this.logger.warn("realtime_control_sub_connect_failed", {});
      this.scheduleControlRetry();
    }
  }

  async forceDisconnectUser(event: ControlDisconnectEvent): Promise<void> {
    if (!this.server) return;
    // Disconnect local pod sockets directly (zero extra Redis adapter RPC needed).
    try {
      const localSockets = await this.server.local.in(`user:${event.uid}`).fetchSockets();
      for (const sock of localSockets) {
        const sData = sock.data as Partial<AuthedSocketData>;
        if (!event.sessionId || sData.sessionId === event.sessionId) {
          sock.emit("system:session_revoked", { reason: event.reason });
          sock.disconnect(true);
        }
      }
    } catch (error) {
      this.logger.warn("realtime_force_disconnect_local_failed", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
    }
    // Also sweep across pods via the Redis adapter in case another pod's control sub lagged.
    try {
      const remoteSockets = await this.server.in(`user:${event.uid}`).fetchSockets();
      for (const sock of remoteSockets) {
        const sData = sock.data as Partial<AuthedSocketData>;
        if (!event.sessionId || sData.sessionId === event.sessionId) {
          sock.emit("system:session_revoked", { reason: event.reason });
          sock.disconnect(true);
        }
      }
    } catch (error) {
      this.logger.warn("realtime_force_disconnect_remote_failed", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
    }
  }

  async authenticateHandshake(handshake: {
    headers: { origin?: string; cookie?: string };
    auth?: { contractVersion?: unknown };
  }): Promise<
    | { ok: true; data: AuthedSocketData }
    | { ok: false; reason: string }
  > {
    const origin = handshake.headers.origin;
    if (!origin || !this.allowedOrigins.has(origin)) {
      return { ok: false, reason: "ORIGIN_DENIED" };
    }
    if (handshake.auth?.contractVersion !== CONTRACT_VERSION) {
      return { ok: false, reason: "UNSUPPORTED_CONTRACT" };
    }
    const rawSession = extractCookieValue(handshake.headers.cookie, SESSION_COOKIE_NAME);
    if (!rawSession) {
      return { ok: false, reason: "UNAUTHENTICATED" };
    }
    const tokenHash = sha256Hex(rawSession);
    const authCtx = await this.authRepo.findActiveSessionByTokenHash(tokenHash, new Date());
    if (!authCtx) {
      return { ok: false, reason: "UNAUTHENTICATED" };
    }
    if (isUserCurrentlySuspended(authCtx.user, new Date())) {
      return { ok: false, reason: "ACCOUNT_SUSPENDED" };
    }

    return {
      ok: true,
      data: {
        uid: authCtx.user.uid,
        sessionId: authCtx.session.id,
        sessionTokenHash: tokenHash,
        nickname: authCtx.user.nickname ?? "Player",
        emailVerified: authCtx.user.emailVerifiedAt !== null,
        activeRoomCode: null,
      },
    };
  }

  /**
   * Fail-closed active session & suspension validation on every Socket.IO command.
   * Ensures revoked/suspended sockets cannot keep acting even if Pub/Sub disconnect messages drop.
   */
  private async validateActiveSocketSession(
    socket: AuthedSocket,
  ): Promise<SocketAck<never> | null> {
    const actor = socket.data;
    if (!actor?.uid || !actor.sessionTokenHash) {
      return errAck("UNAUTHENTICATED", "Authentication required.");
    }
    try {
      const now = new Date();
      const authCtx = await this.authRepo.findActiveSessionByTokenHash(actor.sessionTokenHash, now);
      if (!authCtx) {
        socket.emit("system:session_revoked", { reason: "revoked" });
        // Defer disconnect one tick so NestJS flushes the fail-closed ACK frame first.
        setTimeout(() => socket.disconnect(true), 25);
        return errAck("UNAUTHENTICATED", "Session expired or revoked.");
      }
      if (isUserCurrentlySuspended(authCtx.user, now)) {
        socket.emit("system:session_revoked", { reason: "suspended" });
        setTimeout(() => socket.disconnect(true), 25);
        return errAck("ACCOUNT_SUSPENDED", "Your account is currently suspended.");
      }
      actor.emailVerified = authCtx.user.emailVerifiedAt !== null;
      return null;
    } catch (error) {
      this.logger.warn("realtime_session_recheck_failed", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      return errAck("INTERNAL_ERROR", "Authentication check temporarily unavailable.");
    }
  }

  async handleConnection(socket: AuthedSocket): Promise<void> {
    try {
      const auth = await this.authenticateHandshake(socket.handshake);
      if (!auth.ok) {
        socket.emit("system:error", { code: auth.reason });
        socket.disconnect(true);
        return;
      }

      socket.data = auth.data;
      await socket.join(`user:${auth.data.uid}`);

      // Close logout-during-handshake race: verify session is still active after joining user room.
      const stillActive = await this.authRepo.findActiveSessionByTokenHash(
        auth.data.sessionTokenHash,
        new Date(),
      );
      if (!stillActive || isUserCurrentlySuspended(stillActive.user, new Date())) {
        socket.emit("system:session_revoked", {
          reason: stillActive ? "suspended" : "revoked",
        });
        socket.disconnect(true);
        return;
      }

      const update = await this.presence.handleConnect(auth.data.uid, socket.id);
      this.broadcastPresence(update);

      const friendsPresence = await this.presence.getVisibleFriendPresenceSnapshot(auth.data.uid);
      socket.emit("presence:snapshot", { items: friendsPresence });

      // Replay any pending/expired-lease match:ended & message:new outbox events via unified relays.
      // Never emits directly or marks delivered before receiving authenticated client ACKs.
      await this.outboxRelay.dispatchForRecipient(auth.data.uid);
      await this.messageOutboxRelay?.dispatchForRecipient(auth.data.uid);
    } catch (error) {
      this.logger.warn("realtime_handle_connection_failed", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      socket.emit("system:error", { code: "INTERNAL_ERROR" });
      socket.disconnect(true);
    }
  }

  async handleDisconnect(socket: AuthedSocket): Promise<void> {
    const uid = socket.data?.uid;
    if (!uid) return;
    try {
      const update = await this.presence.handleDisconnect(uid, socket.id);
      this.broadcastPresence(update);

      const activeCode = socket.data?.activeRoomCode ?? (await this.kv.getUserActiveRoom(uid));
      if (activeCode) {
        const remainingSessions = await this.kv.countPresenceSessions(uid);
        if (remainingSessions === 0) {
          const roomState = await this.rooms.markDisconnected(uid, activeCode);
          if (roomState) {
            this.server.to(`room:${activeCode}`).emit("room:state", { room: roomState });
          }
        }
      }
    } catch (error) {
      this.logger.warn("realtime_handle_disconnect_failed", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
    }
  }

  private broadcastPresence(update: { recipients: string[]; event: unknown | null }): void {
    if (!this.server || !update.event) return;
    for (const friendUid of update.recipients) {
      this.server.to(`user:${friendUid}`).emit("presence:update", update.event);
    }
  }

  emitRoomInviteReceived(targetUid: string, invite: RoomInviteDTO): void {
    if (!this.server) return;
    this.server.to(`user:${targetUid}`).emit("room:invite_received", { invite });
  }

  private emitRoomState(dto: RoomStateDTO): void {
    if (!this.server) return;
    this.server.to(`room:${dto.code}`).emit("room:state", { room: dto });
    if (dto.match) {
      this.server.to(`room:${dto.code}`).emit("match:state", {
        code: dto.code,
        matchId: dto.match.id,
        version: dto.version,
        gameId: dto.match.gameId,
        turnUid: dto.match.turnUid,
        deadlineIso: dto.deadlineIso,
        board: dto.match.board,
        scores: dto.match.scores,
        pendingMismatch: dto.match.pendingMismatch,
        outcome: dto.match.outcome,
      });
    }
  }

  /**
   * Attempts delivery of a `MatchEndedDeliveryEnvelopeDTO` to active sockets across pods.
   * Returns `true` strictly when ≥1 socket existed and emit was dispatched — NEVER proves receipt!
   * The outbox row remains `processing` until an authenticated `match:ended_ack` arrives.
   */
  private async deliverMatchEndedToUser(
    uid: string,
    envelope: MatchEndedDeliveryEnvelopeDTO,
  ): Promise<boolean> {
    if (!this.server) return false;
    const sockets = await this.server.in(`user:${uid}`).fetchSockets();
    if (sockets.length === 0) return false;
    this.server.to(`user:${uid}`).emit("match:ended", envelope);
    return true;
  }

  private emitMatchEnded(events?: Array<{ uid: string; event: MatchEndedEventDTO }>): void {
    if (!this.server || !events || events.length === 0) return;
    for (const item of events) {
      void this.presence.setInMatch(item.uid, false).then((u) => this.broadcastPresence(u));
    }
    // Single unified dispatch lifecycle: claim + envelope + await client `match:ended_ack`.
    void this.outboxRelay.pollOnce();
  }

  private async runSafeCommand<TSchema extends z.ZodTypeAny, TOut>(
    socket: AuthedSocket,
    bucket: keyof typeof REALTIME_RATE_LIMITS,
    schema: TSchema,
    rawPayload: unknown,
    opts: { requireVerified?: boolean },
    handler: (parsed: z.infer<TSchema>, actor: AuthedSocketData) => Promise<TOut>,
  ): Promise<SocketAck<TOut>> {
    const sessionErr = await this.validateActiveSocketSession(socket);
    if (sessionErr) return sessionErr;
    const actor = socket.data;
    if (opts.requireVerified && !actor.emailVerified) {
      return errAck("EMAIL_UNVERIFIED", "Verify your email address before playing.");
    }
    const cfg = REALTIME_RATE_LIMITS[bucket];
    const limit = await this.rateLimiter.consume(
      `ws:${bucket}:${actor.uid}`,
      cfg.limit,
      cfg.windowSeconds,
    );
    if (!limit.allowed) {
      return errAck("RATE_LIMITED", "Too many requests.", limit.retryAfterSeconds);
    }

    const parsed = schema.safeParse(rawPayload);
    if (!parsed.success) {
      return errAck("VALIDATION_ERROR", "Invalid event payload.");
    }

    try {
      const data = await handler(parsed.data, actor);
      return okAck(data);
    } catch (error) {
      if (error instanceof ApiException) {
        return errAck(error.code, error.message, error.retryAfterSeconds);
      }
      this.logger.warn("realtime_command_failed", {
        bucket,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      return errAck("INTERNAL_ERROR", "Something went wrong. Please try again.");
    }
  }

  @SubscribeMessage("presence:heartbeat")
  async onHeartbeat(@ConnectedSocket() socket: AuthedSocket): Promise<SocketAck<{ ok: true }>> {
    const sessionErr = await this.validateActiveSocketSession(socket);
    if (sessionErr) return sessionErr;
    await this.presence.handleHeartbeat(socket.data.uid, socket.id);
    return okAck({ ok: true });
  }

  @SubscribeMessage("room:create")
  async onRoomCreate(@ConnectedSocket() socket: AuthedSocket, @MessageBody() payload: unknown) {
    return this.runSafeCommand(
      socket,
      "roomCreate",
      RoomCreateCommandSchema,
      payload,
      { requireVerified: true },
      async (data, actor) => {
        const room = await this.rooms.createRoom(
          actor.uid,
          data.gameId,
          undefined,
          data.botDifficulty,
        );
        actor.activeRoomCode = room.code;
        await socket.join(`room:${room.code}`);
        this.emitRoomState(room);
        return { room };
      },
    );
  }

  @SubscribeMessage("room:join")
  async onRoomJoin(@ConnectedSocket() socket: AuthedSocket, @MessageBody() payload: unknown) {
    return this.runSafeCommand(
      socket,
      "roomJoin",
      RoomJoinCommandSchema,
      payload,
      { requireVerified: true },
      async (data, actor) => {
        const room = await this.rooms.joinRoom(actor.uid, data.code);
        actor.activeRoomCode = room.code;
        await socket.join(`room:${room.code}`);
        this.emitRoomState(room);
        return { room };
      },
    );
  }

  @SubscribeMessage("room:leave")
  async onRoomLeave(@ConnectedSocket() socket: AuthedSocket, @MessageBody() payload: unknown) {
    return this.runSafeCommand(
      socket,
      "roomAction",
      RoomLeaveCommandSchema,
      payload,
      {},
      async (data, actor) => {
        const res = await this.rooms.leaveRoom(actor.uid, data.code);
        actor.activeRoomCode = null;
        await socket.leave(`room:${data.code}`);
        if (res.endedEvents) this.emitMatchEnded(res.endedEvents);
        if (res.room) {
          this.server.to(`room:${data.code}`).emit("room:state", {
            room: await this.rooms.getRoomForPlayer(res.room.hostUid, data.code),
          });
        }
        return { ok: true as const };
      },
    );
  }

  @SubscribeMessage("room:ready")
  async onRoomReady(@ConnectedSocket() socket: AuthedSocket, @MessageBody() payload: unknown) {
    return this.runSafeCommand(
      socket,
      "roomAction",
      RoomReadyCommandSchema,
      payload,
      { requireVerified: true },
      async (data, actor) => {
        const res = await this.rooms.setReady(actor.uid, data.code, data.ready, data.expectedVersion);
        this.emitRoomState(res.dto);
        return { version: res.dto.version };
      },
    );
  }

  @SubscribeMessage("room:select_game")
  async onSelectGame(@ConnectedSocket() socket: AuthedSocket, @MessageBody() payload: unknown) {
    return this.runSafeCommand(
      socket,
      "roomAction",
      RoomSelectGameCommandSchema,
      payload,
      { requireVerified: true },
      async (data, actor) => {
        const room = await this.rooms.selectGame(actor.uid, data.code, data.gameId, data.expectedVersion);
        this.emitRoomState(room);
        return { version: room.version };
      },
    );
  }

  @SubscribeMessage("room:resync")
  async onResync(@ConnectedSocket() socket: AuthedSocket, @MessageBody() payload: unknown) {
    return this.runSafeCommand(
      socket,
      "roomAction",
      RoomResyncCommandSchema,
      payload,
      {},
      async (data, actor) => {
        const room = await this.rooms.getRoomForPlayer(actor.uid, data.code);
        if (room.slots.some((s) => s?.player.uid === actor.uid)) {
          actor.activeRoomCode = room.code;
          await socket.join(`room:${room.code}`);
        }
        return { room };
      },
    );
  }

  @SubscribeMessage("room:chat_send")
  async onChatSend(@ConnectedSocket() socket: AuthedSocket, @MessageBody() payload: unknown) {
    return this.runSafeCommand(
      socket,
      "roomChat",
      RoomChatSendCommandSchema,
      payload,
      { requireVerified: true },
      async (data, actor) => {
        const room = await this.kv.getRoom(data.code);
        if (!room) {
          throw new ApiException({
            status: 404,
            code: "ROOM_NOT_FOUND",
            message: "Room not found.",
          });
        }
        const message =
          "phraseId" in data
            ? this.rooms.sendPresetChat(actor.uid, room, data.phraseId)
            : await this.rooms.sendTextChat(actor.uid, room, data.text);
        this.server.to(`room:${data.code}`).emit("room:chat_message", { code: data.code, message });
        return { message };
      },
    );
  }

  @SubscribeMessage("room:invite_send")
  async onInviteSend(@ConnectedSocket() socket: AuthedSocket, @MessageBody() payload: unknown) {
    return this.runSafeCommand(
      socket,
      "roomInvite",
      RoomInviteSendCommandSchema,
      payload,
      { requireVerified: true },
      async (data, actor) => {
        const invite = await this.rooms.sendInvite(actor.uid, data.code, data.targetUid);
        this.emitRoomInviteReceived(data.targetUid, invite);
        return { invite };
      },
    );
  }

  @SubscribeMessage("room:invite_accept")
  async onInviteAccept(@ConnectedSocket() socket: AuthedSocket, @MessageBody() payload: unknown) {
    return this.runSafeCommand(
      socket,
      "roomJoin",
      RoomInviteRespondCommandSchema,
      payload,
      { requireVerified: true },
      async (data, actor) => {
        const room = await this.rooms.acceptInvite(actor.uid, data.inviteId);
        actor.activeRoomCode = room.code;
        await socket.join(`room:${room.code}`);
        this.emitRoomState(room);
        return { room };
      },
    );
  }

  @SubscribeMessage("room:invite_decline")
  async onInviteDecline(@ConnectedSocket() socket: AuthedSocket, @MessageBody() payload: unknown) {
    return this.runSafeCommand(
      socket,
      "roomAction",
      RoomInviteRespondCommandSchema,
      payload,
      {},
      async (data, actor) => {
        await this.rooms.declineInvite(actor.uid, data.inviteId);
        return { ok: true as const };
      },
    );
  }

  @SubscribeMessage("match:action")
  async onMatchAction(@ConnectedSocket() socket: AuthedSocket, @MessageBody() payload: unknown) {
    return this.runSafeCommand(
      socket,
      "matchAction",
      MatchActionCommandSchema,
      payload,
      { requireVerified: true },
      async (data, actor) => {
        const res = await this.rooms.applyMatchAction(actor.uid, data);
        if (!res.replayed && res.dto) {
          this.emitRoomState(res.dto);
          if (res.endedEvents && res.endedEvents.length > 0) {
            this.emitMatchEnded(res.endedEvents);
          }
        }
        return { version: res.version };
      },
    );
  }

  @SubscribeMessage("match:ended_ack")
  async onMatchEndedAck(
    @ConnectedSocket() socket: AuthedSocket,
    @MessageBody() payload: unknown,
  ) {
    return this.runSafeCommand(
      socket,
      "matchEndedAck",
      MatchEndedAckSchema,
      payload,
      {},
      async (data, actor) => {
        const res = await this.gamesService.acknowledgeOutboxByClient({
          eventId: data.eventId,
          recipientUid: actor.uid,
          deliveryAttemptId: data.deliveryAttemptId,
          ackedAt: new Date(),
        });
        if (!res.ok) {
          if (res.status === "rejected_not_found") {
            throw new ApiException({
              status: 404,
              code: "MATCH_NOT_FOUND",
              message: "Event not found.",
            });
          }
          if (res.status === "rejected_forbidden") {
            throw new ApiException({
              status: 403,
              code: "FORBIDDEN_ROLE",
              message: "Not authorized to acknowledge this event.",
            });
          }
          throw new ApiException({
            status: 409,
            code: "VERSION_CONFLICT",
            message: "Delivery attempt is stale or expired.",
          });
        }
        return { status: res.status };
      },
    );
  }

  @SubscribeMessage("match:rematch_vote")
  async onRematchVote(@ConnectedSocket() socket: AuthedSocket, @MessageBody() payload: unknown) {
    return this.runSafeCommand(
      socket,
      "roomAction",
      MatchRematchVoteCommandSchema,
      payload,
      { requireVerified: true },
      async (data, actor) => {
        const res = await this.rooms.voteRematch(
          actor.uid,
          data.code,
          data.matchId,
          data.wantsRematch,
        );
        this.emitRoomState(res.dto);
        return { ok: true as const };
      },
    );
  }

  @SubscribeMessage("matchmaking:join")
  async onMatchmakingJoin(
    @ConnectedSocket() socket: AuthedSocket,
    @MessageBody() payload: unknown,
  ) {
    return this.runSafeCommand(
      socket,
      "matchmaking",
      MatchmakingJoinCommandSchema,
      payload,
      { requireVerified: true },
      async (data, actor) => {
        const res = await this.matchmaking.joinQueue(actor.uid, data.gameId);
        if (res.status === "matched" && res.matchedEvents) {
          for (const item of res.matchedEvents) {
            this.server.to(`user:${item.uid}`).emit("matchmaking:matched", item.event);
          }
        }
        return res.queueStatus;
      },
    );
  }

  @SubscribeMessage("matchmaking:cancel")
  async onMatchmakingCancel(@ConnectedSocket() socket: AuthedSocket) {
    const sessionErr = await this.validateActiveSocketSession(socket);
    if (sessionErr) return sessionErr;
    const res = await this.matchmaking.cancelQueue(socket.data.uid);
    return okAck(res);
  }

  // ---------- M13.3 Realtime Messaging Events (/realtime) ----------

  @SubscribeMessage("message:send")
  async onMessageSend(
    @ConnectedSocket() socket: AuthedSocket,
    @MessageBody() payload: unknown,
  ) {
    return this.runSafeCommand(
      socket,
      "msgSend",
      z.unknown(),
      payload,
      { requireVerified: true },
      async (raw, actor) => {
        if (!this.messagingService) {
          throw new ApiException({
            status: 500,
            code: "INTERNAL_ERROR",
            message: "Messaging unavailable.",
          });
        }
        const parsed = MessageSendCommandSchema.safeParse(raw);
        if (!parsed.success) {
          const rawObj =
            typeof raw === "object" && raw !== null ? (raw as { body?: unknown }) : undefined;
          const bodyOnlyError =
            parsed.error.issues.length === 1 && parsed.error.issues[0]?.path[0] === "body";
          if (bodyOnlyError && typeof rawObj?.body === "string") {
            const check = validateMessageBody(rawObj.body);
            if (!check.ok && check.reason !== "empty") {
              throw new ApiException({
                status: 400,
                code: "MESSAGE_TOO_LONG",
                message: check.message,
              });
            }
          }
          throw new ApiException({
            status: 400,
            code: "VALIDATION_ERROR",
            message: "Invalid event payload.",
          });
        }
        const res = await this.messagingService.sendMessage(
          actor.uid,
          parsed.data.conversationId,
          {
            kind: parsed.data.kind,
            body: parsed.data.body,
            idempotencyKey: parsed.data.idempotencyKey,
          },
        );
        return { message: res.message, deduped: res.idempotentReplay };
      },
    );
  }

  @SubscribeMessage("message:delivered_ack")
  async onMessageDeliveredAck(
    @ConnectedSocket() socket: AuthedSocket,
    @MessageBody() payload: unknown,
  ) {
    return this.runSafeCommand(
      socket,
      "msgAck",
      MessageDeliveredAckSchema,
      payload,
      {},
      async (data, actor) => {
        if (!this.messagingService) {
          throw new ApiException({
            status: 500,
            code: "INTERNAL_ERROR",
            message: "Messaging unavailable.",
          });
        }
        const res = await this.messagingService.acknowledgeDeliveryByClient(
          actor.uid,
          data.eventId,
          data.deliveryAttemptId,
          new Date(),
        );
        if (res.status === "delivered" && this.server) {
          this.server.to(`user:${res.senderUid}`).emit("message:delivered", {
            conversationId: res.conversationId,
            messageId: res.messageId,
            messageSeq: Number(res.messageSeq),
            recipientUid: actor.uid,
            lastDeliveredSeq: Number(res.lastDeliveredSeq),
            deliveredAtIso: res.deliveredAt.toISOString(),
          });
        }
        return { status: res.status };
      },
    );
  }

  @SubscribeMessage("message:delivered_ack_batch")
  async onMessageDeliveredAckBatch(
    @ConnectedSocket() socket: AuthedSocket,
    @MessageBody() payload: unknown,
  ) {
    return this.runSafeCommand(
      socket,
      "msgAckBatch",
      MessageDeliveredAckBatchSchema,
      payload,
      {},
      async (data, actor) => {
        if (!this.messagingService) {
          throw new ApiException({
            status: 500,
            code: "INTERNAL_ERROR",
            message: "Messaging unavailable.",
          });
        }
        const res = await this.messagingService.acknowledgeDeliveryBatch(
          actor.uid,
          data.conversationId,
          data.messageSeqs,
          new Date(),
        );
        if (res.senderUid && res.deliveredMessages.length > 0 && this.server) {
          const deliveredAtIso = res.deliveredAt.toISOString();
          for (const dm of res.deliveredMessages) {
            this.server.to(`user:${res.senderUid}`).emit("message:delivered", {
              conversationId: res.conversationId,
              messageId: dm.messageId,
              messageSeq: dm.messageSeq,
              recipientUid: actor.uid,
              lastDeliveredSeq: Number(res.lastDeliveredSeq),
              deliveredAtIso,
            });
          }
        }
        return {
          conversationId: res.conversationId,
          ackedSeqs: res.ackedSeqs,
          alreadyDeliveredSeqs: res.alreadyDeliveredSeqs,
          lastDeliveredSeq: Number(res.lastDeliveredSeq),
        };
      },
    );
  }

  @SubscribeMessage("message:read")
  async onMessageRead(
    @ConnectedSocket() socket: AuthedSocket,
    @MessageBody() payload: unknown,
  ) {
    return this.runSafeCommand(
      socket,
      "msgRead",
      MessageReadCommandSchema,
      payload,
      {},
      async (data, actor) => {
        if (!this.messagingService) {
          throw new ApiException({
            status: 500,
            code: "INTERNAL_ERROR",
            message: "Messaging unavailable.",
          });
        }
        const res = await this.messagingService.markRead(
          actor.uid,
          data.conversationId,
          data.lastReadMessageId,
        );
        return {
          lastReadSeq: res.lastReadSeq,
          unreadCount: res.unreadCount,
          totalUnread: res.totalUnread,
        };
      },
    );
  }

  @SubscribeMessage("conversation:resync")
  async onConversationResync(
    @ConnectedSocket() socket: AuthedSocket,
    @MessageBody() payload: unknown,
  ) {
    return this.runSafeCommand(
      socket,
      "convResync",
      ConversationResyncCommandSchema,
      payload,
      {},
      async (data, actor) => {
        if (!this.messagingService) {
          throw new ApiException({
            status: 500,
            code: "INTERNAL_ERROR",
            message: "Messaging unavailable.",
          });
        }
        return this.messagingService.resyncConversation(
          actor.uid,
          data.conversationId,
          data.afterSeq,
          data.limit ?? 50,
        );
      },
    );
  }

  async onModuleDestroy(): Promise<void> {
    this.destroyed = true;
    this.messagingBridge?.clearHandlers();
    this.infraStatus.setControlSubscribed(false);
    if (this.controlRetryTimer) {
      clearTimeout(this.controlRetryTimer);
      this.controlRetryTimer = null;
    }
    if (this.controlSub.status === "end") return;
    if (this.controlSub.status !== "ready") {
      this.controlSub.disconnect();
      return;
    }
    try {
      await Promise.race([
        this.controlSub.quit(),
        new Promise<void>((resolve) => setTimeout(resolve, 1_500)),
      ]);
    } catch {
      // Fall through to force disconnect.
    } finally {
      this.controlSub.disconnect();
    }
  }
}
