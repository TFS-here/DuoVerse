import { randomUUID } from "node:crypto";
import { HttpStatus, Inject, Injectable, Optional } from "@nestjs/common";
import {
  BOT_AVATAR_CONFIG,
  BOT_DISPLAY_NAMES,
  BOT_PLAYER_UID,
  ROOM_PRESET_PHRASE_MAP,
  type BotDifficulty,
  type GameId,
  type MatchActionCommandDTO,
  type MatchEndedEventDTO,
  type RoomChatMessageDTO,
  type RoomInviteDTO,
  type RoomPresetPhraseId,
  type RoomStateDTO,
} from "@duoverse/contracts";
import { DEFAULT_AVATAR_CONFIG } from "../auth/auth.constants";
import { ApiException } from "../common/api-exception";
import { VoiceRealtimeBridgeService } from "../common/voice-realtime-bridge.service";
import { GamesService } from "../games/games.service";
import { SOCIAL_REPOSITORY } from "../social/social.constants";
import type { SocialRepository, SocialUserRecord } from "../social/social.types";
import { MatchEngineService } from "./match-engine.service";
import {
  BOT_MOVE_DELAY_MS,
  buildEmbeddedIdempotencyKey,
  computeActionFingerprint,
  COUNTDOWN_MS,
  DISCONNECT_GRACE_MS,
  generateRoomCode,
  IDEMPOTENCY_TTL_SECONDS,
  INVITE_TTL_MS,
  MAX_CAS_RETRIES,
  MAX_GAMEPLAY_ROOM_RECORD_BYTES,
  MAX_IDEMPOTENCY_RECORDS,
  MEMORY_MISMATCH_MS,
  REALTIME_KV_STORE,
  ROOM_INVITE_REPOSITORY,
  ROOM_TTL_SECONDS,
  TURN_DURATION_MS,
} from "./realtime.constants";
import type {
  CasSaveRoomResult,
  CasTimerOp,
  DistributedTimerJob,
  DistributedTimerType,
  RealtimeKvStore,
  RoomIdempotencyEntry,
  RoomInviteRepository,
  RoomVoiceRevocationIntent,
  ServerRoomRecord,
  ServerRoomSlot,
} from "./realtime.types";

function toSlotPlayer(user: SocialUserRecord): ServerRoomSlot["player"] {
  return {
    uid: user.uid,
    nickname: user.nickname ?? "Player",
    avatar: user.avatarJson ?? DEFAULT_AVATAR_CONFIG,
    level: user.level,
  };
}

export interface MatchActionResult {
  version: number;
  room: ServerRoomRecord | null;
  dto: RoomStateDTO | null;
  /** True when this call returned a cached idempotent response (caller MUST NOT re-broadcast). */
  replayed?: boolean;
  needsMismatchTimer?: boolean;
  endedEvents?: Array<{ uid: string; event: MatchEndedEventDTO }>;
}

export interface RoomActionOutcome {
  room: ServerRoomRecord;
  dto: RoomStateDTO;
  startCountdown?: boolean;
  needsMismatchTimer?: boolean;
  endedEvents?: Array<{ uid: string; event: MatchEndedEventDTO }>;
}

/**
 * Server-managed room, invitation, lifecycle, and match coordination service.
 * - ZERO unconditional `saveRoom()` calls: every mutation commits through atomic Redis Lua CAS
 *   (`casSaveRoom`) guarded by `expectedVersion`.
 * - Match action idempotency is scoped by `(matchId, actorUid, idempotencyKey)` with canonical
 *   SHA-256 payload fingerprint and committed atomically inside the same Lua script as the room.
 * - Match finalization respects `alreadyFinalized` and stores stable `eventId` entries in a
 *   retryable Redis outbox before emitting `match:ended`.
 */
@Injectable()
export class RoomsService {
  constructor(
    @Inject(REALTIME_KV_STORE) private readonly kv: RealtimeKvStore,
    @Inject(ROOM_INVITE_REPOSITORY) private readonly inviteRepo: RoomInviteRepository,
    @Inject(SOCIAL_REPOSITORY) private readonly socialRepo: SocialRepository,
    private readonly matchEngine: MatchEngineService,
    private readonly gamesService: GamesService,
    @Optional() private readonly voiceBridge?: VoiceRealtimeBridgeService,
  ) {}

  private bump(room: ServerRoomRecord, now: Date): void {
    room.version += 1;
    room.updatedAtIso = now.toISOString();
  }

  private buildScheduleOp(
    room: ServerRoomRecord,
    type: DistributedTimerType,
    delayMs: number,
    now: Date,
  ): CasTimerOp {
    const dueAtMs = now.getTime() + delayMs;
    return {
      op: "schedule",
      job: {
        jobId: randomUUID(),
        type,
        roomCode: room.code,
        matchId: room.match?.id ?? null,
        expectedVersion: room.version,
        deadlineIso: new Date(dueAtMs).toISOString(),
        dueAtMs,
      },
      ttlSeconds: Math.max(60, Math.ceil(delayMs / 1_000) + 120),
    };
  }

  /**
   * Keeps `room.timerIntents` (authoritative inside single Redis room JSON) synchronized with
   * the derived `timerOps` ZSET updates executed inside `pcall` after the authoritative `SET`.
   */
  private applyTimerIntents(room: ServerRoomRecord, timerOps?: CasTimerOp[]): void {
    if (!timerOps || timerOps.length === 0) return;
    const nextIntents: Partial<Record<DistributedTimerType, DistributedTimerJob>> = {
      ...(room.timerIntents ?? {}),
    };
    for (const op of timerOps) {
      if (op.op === "cancel") {
        delete nextIntents[op.type];
      } else {
        nextIntents[op.job.type] = op.job;
      }
    }
    room.timerIntents = nextIntents;
  }

  /**
   * Prunes expired entries and bounds embedded `idempotencyRecords` to MAX_IDEMPOTENCY_RECORDS
   * (evicting oldest `expiresAtMs` entries only when exceeding the cap).
   */
  private attachIdempotencyRecord(
    room: ServerRoomRecord,
    embeddedKey: string,
    entry: RoomIdempotencyEntry,
    nowMs: number,
  ): void {
    const kept: Array<[string, RoomIdempotencyEntry]> = [];
    for (const [k, v] of Object.entries(room.idempotencyRecords ?? {})) {
      if (k !== embeddedKey && v.expiresAtMs > nowMs) {
        kept.push([k, v]);
      }
    }
    kept.push([embeddedKey, entry]);
    if (kept.length > MAX_IDEMPOTENCY_RECORDS) {
      kept.sort((a, b) => a[1].expiresAtMs - b[1].expiresAtMs);
      kept.splice(0, kept.length - MAX_IDEMPOTENCY_RECORDS);
    }
    const nextMap: Record<string, RoomIdempotencyEntry> = {};
    for (const [k, v] of kept) {
      nextMap[k] = v;
    }
    room.idempotencyRecords = nextMap;
  }

  private async allocateRoom(
    build: (code: string) => ServerRoomRecord,
    buildTimerOps?: (room: ServerRoomRecord) => CasTimerOp[],
  ): Promise<ServerRoomRecord> {
    for (let i = 0; i < 10; i += 1) {
      const code = generateRoomCode();
      const candidate = build(code);
      const timerOps = buildTimerOps ? buildTimerOps(candidate) : undefined;
      this.applyTimerIntents(candidate, timerOps);
      const res = await this.kv.createRoomIfAbsent(candidate, ROOM_TTL_SECONDS, timerOps);
      if (res.status === "created" || res.status === "created_index_degraded") {
        return candidate;
      }
      if (res.status === "record_too_large") {
        throw new ApiException({
          status: HttpStatus.BAD_REQUEST,
          code: "VALIDATION_ERROR",
          message: "Room payload exceeds safe size limit.",
        });
      }
      if (res.status === "wrong_type" || res.status === "invalid_input") {
        throw new ApiException({
          status: HttpStatus.INTERNAL_SERVER_ERROR,
          code: "INTERNAL_ERROR",
          message: "Unable to allocate a room right now.",
        });
      }
    }
    throw new ApiException({
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      code: "INTERNAL_ERROR",
      message: "Unable to allocate a room code right now.",
    });
  }

  private throwForUnexpectedCasFailure(
    status: Exclude<
      CasSaveRoomResult["status"],
      "ok" | "ok_index_degraded" | "version_conflict" | "idempotent_hit"
    >,
  ): never {
    switch (status) {
      case "record_too_large":
        throw new ApiException({
          status: HttpStatus.BAD_REQUEST,
          code: "VALIDATION_ERROR",
          message: "Room payload exceeds safe size limit.",
        });
      case "idempotency_conflict":
        throw new ApiException({
          status: HttpStatus.CONFLICT,
          code: "VERSION_CONFLICT",
          message: "Idempotency key was already used with a different action payload.",
        });
      case "not_found":
        throw new ApiException({
          status: HttpStatus.NOT_FOUND,
          code: "ROOM_NOT_FOUND",
          message: "Room not found or has closed.",
        });
      case "closed_with_pending_intent":
      case "corrupted_room":
      case "wrong_type":
      case "invalid_input":
        throw new ApiException({
          status: HttpStatus.INTERNAL_SERVER_ERROR,
          code: "INTERNAL_ERROR",
          message: "Room state is temporarily unavailable.",
        });
    }
  }

  private assertCasWriteSucceeded(cas: CasSaveRoomResult): void {
    if (cas.status === "ok" || cas.status === "ok_index_degraded") return;
    if (cas.status === "version_conflict") {
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "VERSION_CONFLICT",
        message: "Room state changed. Resynchronizing.",
      });
    }
    if (cas.status === "idempotent_hit") {
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "VERSION_CONFLICT",
        message: "Action already committed. Resynchronizing.",
      });
    }
    this.throwForUnexpectedCasFailure(cas.status);
  }

  private isBotsTurn(room: ServerRoomRecord): boolean {
    if (!room.botDifficulty || !room.match) return false;
    const seat = room.match.engine.state.turn;
    return room.slots[seat - 1]?.player.uid === BOT_PLAYER_UID;
  }

  async createRoom(
    hostUid: string,
    gameId: GameId,
    now = new Date(),
    botDifficulty?: BotDifficulty,
  ): Promise<RoomStateDTO> {
    const existingCode = await this.kv.getUserActiveRoom(hostUid);
    if (existingCode) {
      const existing = await this.kv.getRoom(existingCode);
      const isStillSeated =
        existing !== null &&
        existing.status !== "closed" &&
        existing.slots.some((s) => s?.player.uid === hostUid);
      if (isStillSeated) {
        throw new ApiException({
          status: HttpStatus.CONFLICT,
          code: "ALREADY_IN_ROOM",
          message: "You are already in an active room.",
        });
      }
      await this.kv.clearUserActiveRoom(hostUid);
    }

    const host = await this.socialRepo.findUserByUid(hostUid);
    if (!host) {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "PLAYER_NOT_FOUND",
        message: "Player not found.",
      });
    }

    const iso = now.toISOString();
    const botSlot: ServerRoomSlot | null = botDifficulty
      ? {
          player: {
            uid: BOT_PLAYER_UID,
            nickname: BOT_DISPLAY_NAMES[botDifficulty],
            avatar: { ...BOT_AVATAR_CONFIG },
            level: 1,
          },
          ready: true,
          connected: true,
          wantsRematch: true,
          disconnectedAtIso: null,
        }
      : null;

    const writeSoloRoom = (initialVoiceStatus: "open" | "revoked") =>
      this.allocateRoom((code) => ({
        code,
        gameId,
        hostUid,
        version: 1,
        status: "waiting",
        voiceEpoch: 1,
        voiceStatus: botDifficulty ? "revoked" : initialVoiceStatus,
        ...(botDifficulty ? { botDifficulty } : {}),
        slots: [
          {
            player: toSlotPlayer(host),
            ready: false,
            connected: true,
            wantsRematch: false,
            disconnectedAtIso: null,
          },
          botSlot,
        ],
        match: null,
        deadlineIso: null,
        createdAtIso: iso,
        updatedAtIso: iso,
      }));

    const room = this.voiceBridge
      ? await this.voiceBridge.runSerializedRoomAdmission({
          resultingSeatUids: [hostUid],
          now,
          onWrite: writeSoloRoom,
          onCompensate: async () => {
            await this.kv.clearUserActiveRoom(hostUid);
          },
        })
      : await writeSoloRoom("open");

    await this.kv.setUserActiveRoom(hostUid, room.code, ROOM_TTL_SECONDS);
    return this.matchEngine.projectRoomState(room);
  }

  /** Creates a pre-seated 2-player room directly from matchmaking pairing + schedules countdown. */
  async createMatchedRoom(
    uidA: string,
    uidB: string,
    gameId: GameId,
    now = new Date(),
  ): Promise<ServerRoomRecord> {
    const [userA, userB] = await Promise.all([
      this.socialRepo.findUserByUid(uidA),
      this.socialRepo.findUserByUid(uidB),
    ]);
    if (!userA || !userB) {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "PLAYER_NOT_FOUND",
        message: "Matched player not found.",
      });
    }

    const iso = now.toISOString();
    const countdownDeadline = new Date(now.getTime() + COUNTDOWN_MS).toISOString();
    // Atomic room allocation + countdown timer scheduling inside one Lua script,
    // serialized under `lockUidList([uidA, uidB])` against `all_active` revocations.
    const writeMatchedRoom = (initialVoiceStatus: "open" | "revoked") =>
      this.allocateRoom(
        (code) => ({
          code,
          gameId,
          hostUid: uidA,
          version: 1,
          status: "countdown",
          voiceEpoch: 1,
          voiceStatus: initialVoiceStatus,
          slots: [
            {
              player: toSlotPlayer(userA),
              ready: true,
              connected: true,
              wantsRematch: false,
              disconnectedAtIso: null,
            },
            {
              player: toSlotPlayer(userB),
              ready: true,
              connected: true,
              wantsRematch: false,
              disconnectedAtIso: null,
            },
          ],
          match: null,
          deadlineIso: countdownDeadline,
          createdAtIso: iso,
          updatedAtIso: iso,
        }),
        (candidate) => [this.buildScheduleOp(candidate, "countdown", COUNTDOWN_MS, now)],
      );

    const room = this.voiceBridge
      ? await this.voiceBridge.runSerializedRoomAdmission({
          resultingSeatUids: [uidA, uidB],
          now,
          onWrite: writeMatchedRoom,
        })
      : await writeMatchedRoom("open");

    await this.kv.setUserActiveRoom(uidA, room.code, ROOM_TTL_SECONDS);
    await this.kv.setUserActiveRoom(uidB, room.code, ROOM_TTL_SECONDS);
    return room;
  }

  async getRoomForPlayer(actorUid: string, code: string): Promise<RoomStateDTO> {
    const room = await this.kv.getRoom(code);
    if (!room || room.status === "closed") {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "ROOM_NOT_FOUND",
        message: "Room not found or has closed.",
      });
    }
    for (const slot of room.slots) {
      if (slot && slot.player.uid !== actorUid) {
        if (await this.socialRepo.isBlockedEitherWay(actorUid, slot.player.uid)) {
          throw new ApiException({
            status: HttpStatus.NOT_FOUND,
            code: "ROOM_NOT_FOUND",
            message: "Room not found or has closed.",
          });
        }
      }
    }
    return this.matchEngine.projectRoomState(room);
  }

  /**
   * Reconnects existing seat or fills open slot using atomic CAS retry loop.
   * Reconnects can NEVER overwrite a newer concurrent move.
   */
  async joinRoom(actorUid: string, code: string, now = new Date()): Promise<RoomStateDTO> {
    let lockTargetUids: string[] | null = null;

    for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt += 1) {
      const preRoom = await this.kv.getRoom(code);
      if (!preRoom || preRoom.status === "closed") {
        throw new ApiException({
          status: HttpStatus.NOT_FOUND,
          code: "ROOM_NOT_FOUND",
          message: "Room not found or has closed.",
        });
      }

      const preExistingIdx = preRoom.slots.findIndex((s) => s?.player.uid === actorUid);
      const isNewSeat = preExistingIdx === -1;

      const executeAttempt = async (
        initialVoiceStatus?: "open" | "revoked",
        lockedSet?: ReadonlySet<string>,
      ): Promise<
        | { done: true; dto: RoomStateDTO }
        | { done: false; retryWithUids?: string[] }
      > => {
        const room = await this.kv.getRoom(code);
        if (!room || room.status === "closed") {
          throw new ApiException({
            status: HttpStatus.NOT_FOUND,
            code: "ROOM_NOT_FOUND",
            message: "Room not found or has closed.",
          });
        }

        const expectedVersion = room.version;
        const existingIdx = room.slots.findIndex((s) => s?.player.uid === actorUid);
        let cancelGrace = false;

        if (existingIdx !== -1) {
          const slot = room.slots[existingIdx]!;
          slot.connected = true;
          slot.disconnectedAtIso = null;
          if (room.status === "reconnecting" && room.slots.every((s) => !s || s.connected)) {
            room.status = "playing";
            room.deadlineIso = room.match?.turnDeadlineIso ?? null;
            cancelGrace = true;
          }
        } else {
          // Ensure every currently seated peer is covered by the held L1 lock set.
          const currentSeated = room.slots
            .map((s) => s?.player.uid)
            .filter((u): u is string => Boolean(u));
          if (lockedSet && currentSeated.some((u) => !lockedSet.has(u))) {
            return {
              done: false,
              retryWithUids: [...new Set([...currentSeated, actorUid])].sort((a, b) =>
                a < b ? -1 : a > b ? 1 : 0,
              ),
            };
          }

          for (const slot of room.slots) {
            if (slot && (await this.socialRepo.isBlockedEitherWay(actorUid, slot.player.uid))) {
              throw new ApiException({
                status: HttpStatus.NOT_FOUND,
                code: "ROOM_NOT_FOUND",
                message: "Room not found or has closed.",
              });
            }
          }
          const openIdx = room.slots.findIndex((s) => s === null);
          if (openIdx === -1) {
            throw new ApiException({
              status: HttpStatus.CONFLICT,
              code: "ROOM_FULL",
              message: "This room is already full.",
            });
          }
          const user = await this.socialRepo.findUserByUid(actorUid);
          if (!user) {
            throw new ApiException({
              status: HttpStatus.NOT_FOUND,
              code: "PLAYER_NOT_FOUND",
              message: "Player not found.",
            });
          }
          if (initialVoiceStatus === "revoked" && room.voiceStatus !== "closed") {
            room.voiceStatus = "revoked";
          }
          room.slots[openIdx] = {
            player: toSlotPlayer(user),
            ready: false,
            connected: true,
            wantsRematch: false,
            disconnectedAtIso: null,
          };
        }

        this.bump(room, now);
        const joinTimerOps: CasTimerOp[] | undefined = cancelGrace
          ? [{ op: "cancel", type: "disconnect_grace" }]
          : undefined;
        this.applyTimerIntents(room, joinTimerOps);
        const cas = await this.kv.casSaveRoom({
          code,
          expectedVersion,
          nextRoom: room,
          ttlSeconds: ROOM_TTL_SECONDS,
          nowMs: now.getTime(),
          maxBytes: MAX_GAMEPLAY_ROOM_RECORD_BYTES,
          timerOps: joinTimerOps,
        });
        if (cas.status === "ok" || cas.status === "ok_index_degraded") {
          await this.kv.setUserActiveRoom(actorUid, code, ROOM_TTL_SECONDS);
          return { done: true, dto: this.matchEngine.projectRoomState(room) };
        }
        if (cas.status === "not_found") {
          throw new ApiException({
            status: HttpStatus.NOT_FOUND,
            code: "ROOM_NOT_FOUND",
            message: "Room not found or has closed.",
          });
        }
        if (cas.status !== "version_conflict") {
          this.assertCasWriteSucceeded(cas);
        }
        return { done: false };
      };

      if (isNewSeat && this.voiceBridge) {
        const preSeated = preRoom.slots
          .map((s) => s?.player.uid)
          .filter((u): u is string => Boolean(u));
        const resultingSeatUids: string[] =
          lockTargetUids ??
          [...new Set([...preSeated, actorUid])].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        const lockedSet = new Set<string>(resultingSeatUids);
        const res: { done: true; dto: RoomStateDTO } | { done: false; retryWithUids?: string[] } =
          await this.voiceBridge.runSerializedRoomAdmission({
            resultingSeatUids,
            now,
            onWrite: (initialVoiceStatus) => executeAttempt(initialVoiceStatus, lockedSet),
          });
        if (res.done) return res.dto;
        if (res.retryWithUids) lockTargetUids = res.retryWithUids;
      } else {
        const res = await executeAttempt();
        if (res.done) return res.dto;
      }
    }

    throw new ApiException({
      status: HttpStatus.CONFLICT,
      code: "VERSION_CONFLICT",
      message: "Room state changed concurrently. Please retry.",
    });
  }

  async selectGame(
    actorUid: string,
    code: string,
    gameId: GameId,
    expectedVersion: number,
    now = new Date(),
  ): Promise<RoomStateDTO> {
    const room = await this.requireSeatedRoom(actorUid, code);
    if (room.hostUid !== actorUid) {
      throw new ApiException({
        status: HttpStatus.FORBIDDEN,
        code: "HOST_ONLY",
        message: "Only the room host can change the game.",
      });
    }
    if (room.version !== expectedVersion) {
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "VERSION_CONFLICT",
        message: "Room state changed. Please retry.",
      });
    }
    if (room.status !== "waiting" && room.status !== "result" && room.status !== "countdown") {
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "INVALID_STATE_TRANSITION",
        message: "Cannot switch games during an active match.",
      });
    }

    room.gameId = gameId;
    room.status = "waiting";
    room.deadlineIso = null;
    for (const s of room.slots) {
      if (s) {
        s.ready = s.player.uid === BOT_PLAYER_UID;
        s.wantsRematch = s.player.uid === BOT_PLAYER_UID;
      }
    }
    this.bump(room, now);
    const selectTimerOps: CasTimerOp[] = [{ op: "cancel", type: "countdown" }];
    this.applyTimerIntents(room, selectTimerOps);
    const cas = await this.kv.casSaveRoom({
      code,
      expectedVersion,
      nextRoom: room,
      ttlSeconds: ROOM_TTL_SECONDS,
      nowMs: now.getTime(),
      maxBytes: MAX_GAMEPLAY_ROOM_RECORD_BYTES,
      timerOps: selectTimerOps,
    });
    this.assertCasWriteSucceeded(cas);
    return this.matchEngine.projectRoomState(room);
  }

  async setReady(
    actorUid: string,
    code: string,
    ready: boolean,
    expectedVersion: number,
    now = new Date(),
  ): Promise<RoomActionOutcome> {
    const room = await this.requireSeatedRoom(actorUid, code);
    if (room.version !== expectedVersion) {
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "VERSION_CONFLICT",
        message: "Room state changed. Resynchronizing.",
      });
    }
    if (room.status !== "waiting" && room.status !== "countdown") {
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "INVALID_STATE_TRANSITION",
        message: "Ready state can only change in the lobby.",
      });
    }

    const slot = room.slots.find((s) => s?.player.uid === actorUid)!;
    slot.ready = ready;

    const bothReady = Boolean(room.slots[0]?.ready && room.slots[1]?.ready);
    let startCountdown = false;
    if (bothReady && room.status === "waiting") {
      room.status = "countdown";
      room.deadlineIso = new Date(now.getTime() + COUNTDOWN_MS).toISOString();
      startCountdown = true;
    } else if (!bothReady && room.status === "countdown") {
      room.status = "waiting";
      room.deadlineIso = null;
    }

    this.bump(room, now);
    const readyTimerOps: CasTimerOp[] = startCountdown
      ? [this.buildScheduleOp(room, "countdown", COUNTDOWN_MS, now)]
      : room.status === "waiting"
        ? [{ op: "cancel", type: "countdown" }]
        : [];
    this.applyTimerIntents(room, readyTimerOps);
    const cas = await this.kv.casSaveRoom({
      code,
      expectedVersion,
      nextRoom: room,
      ttlSeconds: ROOM_TTL_SECONDS,
      nowMs: now.getTime(),
      maxBytes: MAX_GAMEPLAY_ROOM_RECORD_BYTES,
      timerOps: readyTimerOps,
    });
    this.assertCasWriteSucceeded(cas);

    return {
      room,
      dto: this.matchEngine.projectRoomState(room),
      startCountdown,
    };
  }

  async startMatchFromCountdown(
    code: string,
    expectedVersion?: number,
    now = new Date(),
  ): Promise<RoomStateDTO | null> {
    const room = await this.kv.getRoom(code);
    if (!room || room.status !== "countdown" || !room.slots[0] || !room.slots[1]) return null;
    if (expectedVersion !== undefined && room.version !== expectedVersion) return null;
    if (room.deadlineIso && Date.parse(room.deadlineIso) > now.getTime()) return null;

    const readVersion = room.version;
    const startingSeat = room.match?.engine.state.startingPlayer === 1 ? 2 : 1;
    room.match = this.matchEngine.createInitialMatch(room.gameId, startingSeat, now);
    room.status = "playing";
    room.deadlineIso = room.match.turnDeadlineIso;
    for (const s of room.slots) {
      if (s) s.wantsRematch = s.player.uid === BOT_PLAYER_UID;
    }
    this.bump(room, now);
    const startTimerOps: CasTimerOp[] = [
      { op: "cancel", type: "countdown" },
      this.buildScheduleOp(room, "turn_timeout", TURN_DURATION_MS[room.gameId] + 250, now),
      ...(this.isBotsTurn(room)
        ? [this.buildScheduleOp(room, "bot_move", BOT_MOVE_DELAY_MS, now)]
        : [{ op: "cancel" as const, type: "bot_move" as const }]),
    ];
    this.applyTimerIntents(room, startTimerOps);
    const cas = await this.kv.casSaveRoom({
      code,
      expectedVersion: readVersion,
      nextRoom: room,
      ttlSeconds: ROOM_TTL_SECONDS,
      nowMs: now.getTime(),
      maxBytes: MAX_GAMEPLAY_ROOM_RECORD_BYTES,
      timerOps: startTimerOps,
    });
    if (cas.status !== "ok" && cas.status !== "ok_index_degraded") return null;

    return this.matchEngine.projectRoomState(room);
  }

  /**
   * Atomic server-authoritative game action execution:
   * 1. Check existing scoped idempotency record (read-only; never burns key pre-commit).
   * 2. Validate against current snapshot using canonical `@duoverse/game-engines`.
   * 3. Commit updated room + scoped idempotency record ATOMICALLY via Redis Lua CAS.
   * 4. Finalize match in PostgreSQL ONLY after CAS commit wins (exactly-once DB effects).
   * 5. Queue retryable `match:ended` outbox entries only when `alreadyFinalized === false`.
   */
  async applyMatchAction(
    actorUid: string,
    cmd: MatchActionCommandDTO,
    now = new Date(),
  ): Promise<MatchActionResult> {
    const nowMs = now.getTime();
    const fingerprint = computeActionFingerprint(actorUid, cmd);
    const embeddedKey = buildEmbeddedIdempotencyKey(cmd.matchId, actorUid, cmd.idempotencyKey);

    const room = await this.requireSeatedRoom(actorUid, cmd.code);

    // Recoverable read-only idempotency check directly from the authoritative room record.
    const priorIdem = room.idempotencyRecords?.[embeddedKey];
    if (priorIdem && priorIdem.expiresAtMs > nowMs) {
      if (priorIdem.fingerprint === fingerprint) {
        const parsed = JSON.parse(priorIdem.responseJson) as { version: number };
        return { version: parsed.version, room: null, dto: null, replayed: true };
      }
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "VERSION_CONFLICT",
        message: "Idempotency key was already used with a different action payload.",
      });
    }

    const readVersion = room.version;

    // Validate action WITHOUT mutating Redis or consuming idempotency records.
    const applied = this.matchEngine.applyAction(room, actorUid, cmd, now);
    if (!applied.ok) {
      throw new ApiException({
        status:
          applied.code === "FORBIDDEN_ROLE"
            ? HttpStatus.FORBIDDEN
            : applied.code === "MATCH_NOT_FOUND"
              ? HttpStatus.NOT_FOUND
              : HttpStatus.CONFLICT,
        code: applied.code,
        message: applied.message,
      });
    }

    room.match = applied.match;
    room.deadlineIso = applied.ended ? null : applied.match.turnDeadlineIso;
    if (applied.ended) {
      room.status = "result";
    }
    this.bump(room, now);

    // Prepare authoritative timer intents & bounded idempotency ack INSIDE the single room JSON.
    const actionTimerOps: CasTimerOp[] = applied.ended
      ? [
          { op: "cancel", type: "turn_timeout" },
          { op: "cancel", type: "memory_mismatch" },
          { op: "cancel", type: "bot_move" },
        ]
      : applied.needsMismatchTimer
        ? [
            { op: "cancel", type: "turn_timeout" },
            { op: "cancel", type: "bot_move" },
            this.buildScheduleOp(room, "memory_mismatch", MEMORY_MISMATCH_MS, now),
          ]
        : [
            this.buildScheduleOp(room, "turn_timeout", TURN_DURATION_MS[room.gameId] + 250, now),
            ...(this.isBotsTurn(room)
              ? [this.buildScheduleOp(room, "bot_move", BOT_MOVE_DELAY_MS, now)]
              : [{ op: "cancel" as const, type: "bot_move" as const }]),
          ];
    this.applyTimerIntents(room, actionTimerOps);

    const ackPayload = JSON.stringify({ version: room.version });
    this.attachIdempotencyRecord(
      room,
      embeddedKey,
      {
        fingerprint,
        responseJson: ackPayload,
        expiresAtMs: nowMs + IDEMPOTENCY_TTL_SECONDS * 1_000,
      },
      nowMs,
    );

    const cas = await this.kv.casSaveRoom({
      code: cmd.code,
      expectedVersion: readVersion,
      nextRoom: room,
      ttlSeconds: ROOM_TTL_SECONDS,
      nowMs,
      maxBytes: MAX_GAMEPLAY_ROOM_RECORD_BYTES,
      timerOps: actionTimerOps,
      idempotency: {
        matchId: cmd.matchId,
        actorUid,
        idempotencyKey: cmd.idempotencyKey,
        fingerprint,
        responseJson: ackPayload,
        ttlSeconds: IDEMPOTENCY_TTL_SECONDS,
      },
    });

    if (cas.status === "idempotent_hit") {
      const parsed = JSON.parse(cas.responseJson) as { version: number };
      return { version: parsed.version, room: null, dto: null, replayed: true };
    }
    if (cas.status === "version_conflict") {
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "VERSION_CONFLICT",
        message: "Game state has changed. Resynchronizing.",
      });
    }
    if (cas.status !== "ok" && cas.status !== "ok_index_degraded") {
      this.throwForUnexpectedCasFailure(cas.status);
    }

    // Only the single winner of the authoritative SET finalizes match results (+ transactional outbox).
    let endedEvents: Array<{ uid: string; event: MatchEndedEventDTO }> | undefined;
    if (applied.ended) {
      endedEvents = await this.finalizeRoomMatch(room, now);
    }

    return {
      version: room.version,
      room,
      dto: this.matchEngine.projectRoomState(room),
      needsMismatchTimer: applied.needsMismatchTimer,
      endedEvents,
    };
  }

  async resolveMismatch(
    code: string,
    expectedVersion?: number,
    now = new Date(),
  ): Promise<RoomStateDTO | null> {
    const room = await this.kv.getRoom(code);
    if (!room || !room.match || room.status !== "playing") return null;
    if (expectedVersion !== undefined && room.version !== expectedVersion) return null;
    if (room.match.engine.kind !== "memory-match" || !room.match.engine.state.pendingMismatch) {
      return null;
    }

    const readVersion = room.version;
    room.match = this.matchEngine.resolveMemoryMismatch(room.match, now);
    room.deadlineIso = room.match.turnDeadlineIso;
    this.bump(room, now);

    const mmTimerOps: CasTimerOp[] = [
      { op: "cancel", type: "memory_mismatch" },
      this.buildScheduleOp(room, "turn_timeout", TURN_DURATION_MS[room.gameId] + 250, now),
      ...(this.isBotsTurn(room)
        ? [this.buildScheduleOp(room, "bot_move", BOT_MOVE_DELAY_MS, now)]
        : [{ op: "cancel" as const, type: "bot_move" as const }]),
    ];
    this.applyTimerIntents(room, mmTimerOps);

    const cas = await this.kv.casSaveRoom({
      code,
      expectedVersion: readVersion,
      nextRoom: room,
      ttlSeconds: ROOM_TTL_SECONDS,
      nowMs: now.getTime(),
      maxBytes: MAX_GAMEPLAY_ROOM_RECORD_BYTES,
      timerOps: mmTimerOps,
    });
    if (cas.status !== "ok" && cas.status !== "ok_index_degraded") return null;

    return this.matchEngine.projectRoomState(room);
  }

  async triggerTurnTimeout(
    code: string,
    expectedVersion?: number,
    now = new Date(),
  ): Promise<RoomActionOutcome | null> {
    const room = await this.kv.getRoom(code);
    if (!room || room.status !== "playing" || !room.match) return null;
    if (expectedVersion !== undefined && room.version !== expectedVersion) return null;
    if (Date.parse(room.match.turnDeadlineIso) > now.getTime()) return null;

    const readVersion = room.version;
    const updated = this.matchEngine.applyTurnTimeout(room, now);
    if (!updated) return null;
    room.match = updated;
    const ended = Boolean(updated.outcome);
    room.deadlineIso = ended ? null : updated.turnDeadlineIso;
    if (ended) {
      room.status = "result";
    }
    this.bump(room, now);

    const needsMismatchTimer =
      updated.engine.kind === "memory-match" && updated.engine.state.pendingMismatch;
    const timeoutTimerOps: CasTimerOp[] = ended
      ? [
          { op: "cancel", type: "turn_timeout" },
          { op: "cancel", type: "memory_mismatch" },
          { op: "cancel", type: "bot_move" },
        ]
      : needsMismatchTimer
        ? [
            { op: "cancel", type: "turn_timeout" },
            { op: "cancel", type: "bot_move" },
            this.buildScheduleOp(room, "memory_mismatch", MEMORY_MISMATCH_MS, now),
          ]
        : [
            this.buildScheduleOp(room, "turn_timeout", TURN_DURATION_MS[room.gameId] + 250, now),
            ...(this.isBotsTurn(room)
              ? [this.buildScheduleOp(room, "bot_move", BOT_MOVE_DELAY_MS, now)]
              : [{ op: "cancel" as const, type: "bot_move" as const }]),
          ];

    this.applyTimerIntents(room, timeoutTimerOps);

    const cas = await this.kv.casSaveRoom({
      code,
      expectedVersion: readVersion,
      nextRoom: room,
      ttlSeconds: ROOM_TTL_SECONDS,
      nowMs: now.getTime(),
      maxBytes: MAX_GAMEPLAY_ROOM_RECORD_BYTES,
      timerOps: timeoutTimerOps,
    });
    if (cas.status !== "ok" && cas.status !== "ok_index_degraded") return null;

    let endedEvents: Array<{ uid: string; event: MatchEndedEventDTO }> | undefined;
    if (ended) {
      endedEvents = await this.finalizeRoomMatch(room, now);
    }

    return {
      room,
      dto: this.matchEngine.projectRoomState(room),
      needsMismatchTimer,
      endedEvents,
    };
  }

  /** Executes a scheduled server-authoritative DuoBot turn via CAS + distributed timer ops. */
  async executeBotMove(
    code: string,
    expectedVersion?: number,
    now = new Date(),
  ): Promise<RoomActionOutcome | null> {
    const room = await this.kv.getRoom(code);
    if (!room || !room.botDifficulty || room.status !== "playing" || !room.match) return null;
    if (expectedVersion !== undefined && room.version !== expectedVersion) return null;
    if (!this.isBotsTurn(room)) return null;

    const readVersion = room.version;
    const applied = this.matchEngine.applyBotMove(room, now);
    if (!applied) return null;

    room.match = applied.match;
    room.deadlineIso = applied.ended ? null : applied.match.turnDeadlineIso;
    if (applied.ended) {
      room.status = "result";
    }
    this.bump(room, now);

    const botTimerOps: CasTimerOp[] = applied.ended
      ? [
          { op: "cancel", type: "turn_timeout" },
          { op: "cancel", type: "memory_mismatch" },
          { op: "cancel", type: "bot_move" },
        ]
      : applied.needsMismatchTimer
        ? [
            { op: "cancel", type: "turn_timeout" },
            { op: "cancel", type: "bot_move" },
            this.buildScheduleOp(room, "memory_mismatch", MEMORY_MISMATCH_MS, now),
          ]
        : [
            this.buildScheduleOp(room, "turn_timeout", TURN_DURATION_MS[room.gameId] + 250, now),
            ...(this.isBotsTurn(room)
              ? [this.buildScheduleOp(room, "bot_move", BOT_MOVE_DELAY_MS, now)]
              : [{ op: "cancel" as const, type: "bot_move" as const }]),
          ];
    this.applyTimerIntents(room, botTimerOps);

    const cas = await this.kv.casSaveRoom({
      code,
      expectedVersion: readVersion,
      nextRoom: room,
      ttlSeconds: ROOM_TTL_SECONDS,
      nowMs: now.getTime(),
      maxBytes: MAX_GAMEPLAY_ROOM_RECORD_BYTES,
      timerOps: botTimerOps,
    });
    if (cas.status !== "ok" && cas.status !== "ok_index_degraded") return null;

    let endedEvents: Array<{ uid: string; event: MatchEndedEventDTO }> | undefined;
    if (applied.ended) {
      endedEvents = await this.finalizeRoomMatch(room, now);
    }

    return {
      room,
      dto: this.matchEngine.projectRoomState(room),
      needsMismatchTimer: applied.needsMismatchTimer,
      endedEvents,
    };
  }

  async voteRematch(
    actorUid: string,
    code: string,
    matchId: string,
    wantsRematch: boolean,
    now = new Date(),
  ): Promise<RoomActionOutcome> {
    for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt += 1) {
      const room = await this.requireSeatedRoom(actorUid, code);
      if (room.status !== "result" || !room.match || room.match.id !== matchId) {
        throw new ApiException({
          status: HttpStatus.CONFLICT,
          code: "INVALID_STATE_TRANSITION",
          message: "Rematch is only available after the match ends.",
        });
      }
      const readVersion = room.version;
      const slot = room.slots.find((s) => s?.player.uid === actorUid)!;
      slot.wantsRematch = wantsRematch;
      const bothWant = Boolean(room.slots[0]?.wantsRematch && room.slots[1]?.wantsRematch);
      let startCountdown = false;
      if (bothWant) {
        room.status = "countdown";
        room.deadlineIso = new Date(now.getTime() + COUNTDOWN_MS).toISOString();
        startCountdown = true;
      }
      this.bump(room, now);
      const rematchOps: CasTimerOp[] | undefined = startCountdown
        ? [this.buildScheduleOp(room, "countdown", COUNTDOWN_MS, now)]
        : undefined;
      this.applyTimerIntents(room, rematchOps);
      const cas = await this.kv.casSaveRoom({
        code,
        expectedVersion: readVersion,
        nextRoom: room,
        ttlSeconds: ROOM_TTL_SECONDS,
        nowMs: now.getTime(),
        maxBytes: MAX_GAMEPLAY_ROOM_RECORD_BYTES,
        timerOps: rematchOps,
      });
      if (cas.status === "ok" || cas.status === "ok_index_degraded") {
        return { room, dto: this.matchEngine.projectRoomState(room), startCountdown };
      }
      if (cas.status !== "version_conflict") {
        this.assertCasWriteSucceeded(cas);
      }
    }
    throw new ApiException({
      status: HttpStatus.CONFLICT,
      code: "VERSION_CONFLICT",
      message: "Room state changed concurrently. Please retry.",
    });
  }

  async leaveRoom(
    actorUid: string,
    code: string,
    now = new Date(),
  ): Promise<{
    room: ServerRoomRecord | null;
    forfeited: boolean;
    endedEvents?: Array<{ uid: string; event: MatchEndedEventDTO }>;
  }> {
    for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt += 1) {
      const room = await this.kv.getRoom(code);
      if (!room) {
        await this.kv.clearUserActiveRoom(actorUid);
        return { room: null, forfeited: false };
      }
      const idx = room.slots.findIndex((s) => s?.player.uid === actorUid);
      if (idx === -1) {
        return { room, forfeited: false };
      }

      const readVersion = room.version;
      const preLeaveSnapshot: ServerRoomRecord = JSON.parse(JSON.stringify(room)) as ServerRoomRecord;
      let forfeited = false;
      let shouldFinalize = false;

      if (
        (room.status === "playing" || room.status === "reconnecting") &&
        room.match &&
        !room.match.outcome
      ) {
        const seat = (idx + 1) as 1 | 2;
        const updated = this.matchEngine.applyForfeit(room, seat);
        if (updated) {
          room.match = updated;
          preLeaveSnapshot.match = updated;
          preLeaveSnapshot.status = "result";
          room.status = "result";
          room.deadlineIso = null;
          forfeited = true;
          shouldFinalize = true;
        }
      }

      room.slots[idx] = null;
      const remaining = room.slots.find((s) => s !== null && s.player.uid !== BOT_PLAYER_UID);
      const deleteRoom = !remaining;

      if (!deleteRoom && remaining) {
        if (room.hostUid === actorUid) {
          room.hostUid = remaining.player.uid;
        }
        if (room.status === "countdown") {
          room.status = "waiting";
          room.deadlineIso = null;
        }
      } else {
        room.status = "closed";
      }

      this.bump(room, now);
      const leaveTimerOps: CasTimerOp[] = [
        { op: "cancel", type: "countdown" },
        { op: "cancel", type: "turn_timeout" },
        { op: "cancel", type: "memory_mismatch" },
        { op: "cancel", type: "disconnect_grace" },
        { op: "cancel", type: "bot_move" },
      ];
      this.applyTimerIntents(room, leaveTimerOps);
      const preLeaveSeatedUids = preLeaveSnapshot.slots
        .map((s) => s?.player.uid)
        .filter((u): u is string => Boolean(u) && u !== BOT_PLAYER_UID);
      const closeRoomIntent: RoomVoiceRevocationIntent | undefined = deleteRoom
        ? {
            intentId: randomUUID(),
            eventId: "", // Computed atomically inside CAS_SAVE_ROOM_LUA from authoritative oldEpoch
            eventType: "room_closed",
            roomType: "room",
            roomRef: code,
            oldEpoch: 0,
            targetEpoch: 0,
            targetUids: preLeaveSeatedUids,
            createdAtMs: now.getTime(),
          }
        : undefined;

      const cas = await this.kv.casSaveRoom({
        code,
        expectedVersion: readVersion,
        nextRoom: room,
        ttlSeconds: ROOM_TTL_SECONDS,
        nowMs: now.getTime(),
        ...(deleteRoom ? {} : { maxBytes: MAX_GAMEPLAY_ROOM_RECORD_BYTES }),
        deleteRoom,
        closeRoomIntent,
        clearActiveRoomUids: [actorUid],
        timerOps: leaveTimerOps,
      });

      if (
        cas.status === "ok" ||
        cas.status === "ok_index_degraded" ||
        cas.status === "closed_with_pending_intent"
      ) {
        if (deleteRoom) {
          this.voiceBridge?.notifyRoomCloseIntentCommitted();
        }
        let endedEvents: Array<{ uid: string; event: MatchEndedEventDTO }> | undefined;
        if (shouldFinalize) {
          endedEvents = await this.finalizeRoomMatch(preLeaveSnapshot, now);
        }
        return { room: deleteRoom ? null : room, forfeited, endedEvents };
      }
      if (cas.status === "not_found") {
        await this.kv.clearUserActiveRoom(actorUid);
        return { room: null, forfeited: false };
      }
      if (cas.status !== "version_conflict") {
        this.assertCasWriteSucceeded(cas);
      }
    }

    throw new ApiException({
      status: HttpStatus.CONFLICT,
      code: "VERSION_CONFLICT",
      message: "Room state changed concurrently. Please retry.",
    });
  }

  async markDisconnected(
    actorUid: string,
    code: string,
    now = new Date(),
  ): Promise<RoomStateDTO | null> {
    for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt += 1) {
      const room = await this.kv.getRoom(code);
      if (!room) return null;
      const slot = room.slots.find((s) => s?.player.uid === actorUid);
      if (!slot) return null;

      const readVersion = room.version;
      let scheduleGrace = false;
      slot.connected = false;
      slot.disconnectedAtIso = now.toISOString();
      if (room.status === "playing") {
        room.status = "reconnecting";
        room.deadlineIso = new Date(now.getTime() + DISCONNECT_GRACE_MS).toISOString();
        scheduleGrace = true;
      }
      this.bump(room, now);

      const graceOps: CasTimerOp[] | undefined = scheduleGrace
        ? [this.buildScheduleOp(room, "disconnect_grace", DISCONNECT_GRACE_MS + 250, now)]
        : undefined;
      this.applyTimerIntents(room, graceOps);
      const cas = await this.kv.casSaveRoom({
        code,
        expectedVersion: readVersion,
        nextRoom: room,
        ttlSeconds: ROOM_TTL_SECONDS,
        nowMs: now.getTime(),
        maxBytes: MAX_GAMEPLAY_ROOM_RECORD_BYTES,
        timerOps: graceOps,
      });
      if (cas.status === "ok" || cas.status === "ok_index_degraded") {
        return this.matchEngine.projectRoomState(room);
      }
      if (cas.status === "not_found") return null;
    }
    return null;
  }

  async expireDisconnectGrace(
    code: string,
    expectedVersion?: number,
    now = new Date(),
  ): Promise<RoomActionOutcome | null> {
    const room = await this.kv.getRoom(code);
    if (!room || room.status !== "reconnecting" || !room.match) return null;
    if (expectedVersion !== undefined && room.version !== expectedVersion) return null;
    if (room.deadlineIso && Date.parse(room.deadlineIso) > now.getTime()) return null;

    const offlineIdx = room.slots.findIndex((s) => s && !s.connected);
    if (offlineIdx === -1) return null;

    const readVersion = room.version;
    const updated = this.matchEngine.applyForfeit(room, (offlineIdx + 1) as 1 | 2);
    if (!updated) return null;
    room.match = updated;
    room.status = "result";
    room.deadlineIso = null;
    this.bump(room, now);

    const expireOps: CasTimerOp[] = [
      { op: "cancel", type: "disconnect_grace" },
      { op: "cancel", type: "turn_timeout" },
      { op: "cancel", type: "memory_mismatch" },
      { op: "cancel", type: "bot_move" },
    ];
    this.applyTimerIntents(room, expireOps);
    const cas = await this.kv.casSaveRoom({
      code,
      expectedVersion: readVersion,
      nextRoom: room,
      ttlSeconds: ROOM_TTL_SECONDS,
      nowMs: now.getTime(),
      maxBytes: MAX_GAMEPLAY_ROOM_RECORD_BYTES,
      timerOps: expireOps,
    });
    if (cas.status !== "ok" && cas.status !== "ok_index_degraded") return null;

    const endedEvents = await this.finalizeRoomMatch(room, now);
    return { room, dto: this.matchEngine.projectRoomState(room), endedEvents };
  }

  sendPresetChat(
    actorUid: string,
    room: ServerRoomRecord,
    phraseId: RoomPresetPhraseId,
    now = new Date(),
  ): RoomChatMessageDTO {
    const slot = room.slots.find((s) => s?.player.uid === actorUid);
    if (!slot) {
      throw new ApiException({
        status: HttpStatus.FORBIDDEN,
        code: "FORBIDDEN_ROLE",
        message: "Only room participants can send preset phrases.",
      });
    }
    return {
      id: randomUUID(),
      code: room.code,
      senderUid: actorUid,
      senderName: slot.player.nickname,
      phraseId,
      text: ROOM_PRESET_PHRASE_MAP[phraseId],
      createdAtIso: now.toISOString(),
    };
  }

  async sendTextChat(
    actorUid: string,
    room: ServerRoomRecord,
    text: string,
    now = new Date(),
  ): Promise<RoomChatMessageDTO> {
    const slot = room.slots.find((s) => s?.player.uid === actorUid);
    if (!slot) {
      throw new ApiException({
        status: HttpStatus.FORBIDDEN,
        code: "FORBIDDEN_ROLE",
        message: "Only room participants can send chat messages.",
      });
    }
    const peerSlot = room.slots.find((s) => s && s.player.uid !== actorUid);
    if (
      peerSlot &&
      peerSlot.player.uid !== BOT_PLAYER_UID &&
      (await this.socialRepo.isBlockedEitherWay(actorUid, peerSlot.player.uid))
    ) {
      throw new ApiException({
        status: HttpStatus.FORBIDDEN,
        code: "FORBIDDEN_ROLE",
        message: "Cannot send messages to this player.",
      });
    }
    return {
      id: randomUUID(),
      code: room.code,
      senderUid: actorUid,
      senderName: slot.player.nickname,
      text,
      createdAtIso: now.toISOString(),
    };
  }

  // ---------- Game Invitations (enforcing M11 social policies) ----------

  async sendInvite(
    inviterUid: string,
    roomCode: string,
    targetUid: string,
    now = new Date(),
  ): Promise<RoomInviteDTO> {
    if (inviterUid === targetUid) {
      throw new ApiException({
        status: HttpStatus.BAD_REQUEST,
        code: "CANNOT_SELF_TARGET",
        message: "You cannot invite yourself.",
      });
    }
    const room = await this.requireSeatedRoom(inviterUid, roomCode);
    if (room.botDifficulty) {
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "INVALID_STATE_TRANSITION",
        message: "You can't invite players into a bot match.",
      });
    }
    const target = await this.socialRepo.findUserByUid(targetUid);
    const isSuspended =
      target &&
      target.suspendedAt !== null &&
      (target.suspendedUntil === null || target.suspendedUntil.getTime() > now.getTime());

    if (!target || isSuspended || (await this.socialRepo.isBlockedEitherWay(inviterUid, targetUid))) {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "PLAYER_NOT_FOUND",
        message: "Player not found.",
      });
    }
    if (!(await this.socialRepo.areFriends(inviterUid, targetUid))) {
      throw new ApiException({
        status: HttpStatus.FORBIDDEN,
        code: "NOT_FRIENDS",
        message: "Only accepted friends can receive direct room invites.",
      });
    }

    const inviter = (await this.socialRepo.findUserByUid(inviterUid))!;
    const expiresAt = new Date(now.getTime() + INVITE_TTL_MS);
    const created = await this.inviteRepo.createInvite({
      roomCode,
      gameId: room.gameId,
      inviterUid,
      targetUid,
      expiresAt,
    });
    if (!created.ok) {
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "REQUEST_ALREADY_PENDING",
        message: "An invitation to this room is already pending.",
      });
    }

    const targetSettings = await this.socialRepo.getPrivacySettings(targetUid);
    if (targetSettings.notifyInvites) {
      await this.socialRepo.createNotification({
        recipientUid: targetUid,
        type: "room_invite",
        title: `${inviter.nickname ?? "Friend"} invited you to play`,
        subtitle: `Room ${roomCode}`,
        actorUid: inviterUid,
        roomCode,
        requestId: created.record.id,
        dedupeKey: `room-inv:${created.record.id}`,
        now,
      });
    }

    return {
      id: created.record.id,
      inviter: toSlotPlayer(inviter),
      gameId: room.gameId,
      roomCode,
      expiresAtIso: expiresAt.toISOString(),
    };
  }

  async acceptInvite(targetUid: string, inviteId: string, now = new Date()): Promise<RoomStateDTO> {
    const invite = await this.inviteRepo.findInviteById(inviteId);
    if (!invite || invite.targetUid !== targetUid || invite.status !== "pending") {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "INVITE_NOT_FOUND",
        message: "Invitation is no longer available.",
      });
    }
    if (invite.expiresAt.getTime() <= now.getTime()) {
      await this.inviteRepo.resolveInvite(invite.id, "pending", "expired", now);
      throw new ApiException({
        status: HttpStatus.GONE,
        code: "INVITE_EXPIRED",
        message: "This room invitation has expired.",
      });
    }
    if (await this.socialRepo.isBlockedEitherWay(targetUid, invite.inviterUid)) {
      await this.inviteRepo.resolveInvite(invite.id, "pending", "cancelled", now);
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "PLAYER_NOT_FOUND",
        message: "Player not found.",
      });
    }

    const roomDto = await this.joinRoom(targetUid, invite.roomCode, now);
    await this.inviteRepo.resolveInvite(invite.id, "pending", "accepted", now);
    return roomDto;
  }

  async declineInvite(targetUid: string, inviteId: string, now = new Date()): Promise<void> {
    const invite = await this.inviteRepo.findInviteById(inviteId);
    if (!invite || invite.targetUid !== targetUid || invite.status !== "pending") {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "INVITE_NOT_FOUND",
        message: "Invitation is no longer available.",
      });
    }
    await this.inviteRepo.resolveInvite(invite.id, "pending", "declined", now);
  }

  async cancelInvite(inviterUid: string, inviteId: string, now = new Date()): Promise<void> {
    const invite = await this.inviteRepo.findInviteById(inviteId);
    if (!invite || invite.inviterUid !== inviterUid || invite.status !== "pending") {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "INVITE_NOT_FOUND",
        message: "Invitation is no longer available.",
      });
    }
    await this.inviteRepo.resolveInvite(invite.id, "pending", "cancelled", now);
  }

  private async requireSeatedRoom(actorUid: string, code: string): Promise<ServerRoomRecord> {
    const room = await this.kv.getRoom(code);
    if (!room || room.status === "closed") {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "ROOM_NOT_FOUND",
        message: "Room not found or has closed.",
      });
    }
    if (!room.slots.some((s) => s?.player.uid === actorUid)) {
      throw new ApiException({
        status: HttpStatus.FORBIDDEN,
        code: "FORBIDDEN_ROLE",
        message: "You are not a member of this room.",
      });
    }
    return room;
  }

  /**
   * Idempotent durable match finalization + outbox creation:
   * - Respects `finalized.alreadyFinalized` and suppresses duplicate `match:ended` emits.
   * - Writes stable `eventId = match-ended:<matchId>:<uid>` into Redis outbox before broadcast
   *   so crashed/interrupted deliveries can be retried cleanly on reconnect.
   */
  private async finalizeRoomMatch(
    room: ServerRoomRecord,
    now: Date,
  ): Promise<Array<{ uid: string; event: MatchEndedEventDTO }>> {
    const match = room.match;
    if (!match || !room.slots[0] || !room.slots[1]) return [];

    const outcome = match.outcome ?? this.matchEngine.projectOutcome(room, match);
    const moveCount = this.matchEngine.getMoveCount(match);
    const scores = this.matchEngine.getScores(match) ?? [0, 0];

    const isZeroMoveForfeit = outcome?.type === "forfeit" && moveCount === 0;
    const dbStatus =
      isZeroMoveForfeit || !outcome || outcome.type === "void"
        ? "void"
        : outcome.type === "win"
          ? "win"
          : outcome.type === "forfeit"
            ? "forfeit"
            : "draw";
    const winnerUid =
      !isZeroMoveForfeit && outcome && "winnerUid" in outcome ? outcome.winnerUid : null;

    if (room.botDifficulty) {
      const humanSeat: 1 | 2 | null =
        room.slots[0].player.uid !== BOT_PLAYER_UID
          ? 1
          : room.slots[1].player.uid !== BOT_PLAYER_UID
            ? 2
            : null;
      if (!humanSeat) return [];
      const humanUid = room.slots[humanSeat - 1]!.player.uid;
      const humanAward = this.matchEngine.computeXpForSeat(
        outcome,
        humanUid,
        moveCount,
        room.botDifficulty,
      );
      const finalized = await this.gamesService.finalizeMatch({
        matchId: match.id,
        roomCode: room.code,
        gameId: match.gameId,
        status: dbStatus,
        outcome,
        winnerUid,
        moveCount,
        isBot: true,
        botDifficulty: room.botDifficulty,
        startedAt: new Date(match.startedAtIso),
        endedAt: now,
        players: [
          {
            userUid: humanUid,
            seat: humanSeat,
            result: humanAward.result,
            score: scores[humanSeat - 1] ?? 0,
            xpAwarded: humanAward.xp,
            playedWithFriend: false,
          },
        ],
      });
      if (finalized.alreadyFinalized) {
        return [];
      }
      return finalized.outboxEvents.map((row) => ({
        uid: row.recipientUid,
        event: row.event,
      }));
    }

    const s1 = room.slots[0].player.uid;
    const s2 = room.slots[1].player.uid;
    const playedWithFriend = await this.socialRepo.areFriends(s1, s2);

    const p1Award = this.matchEngine.computeXpForSeat(outcome, s1, moveCount);
    const p2Award = this.matchEngine.computeXpForSeat(outcome, s2, moveCount);

    const finalized = await this.gamesService.finalizeMatch({
      matchId: match.id,
      roomCode: room.code,
      gameId: match.gameId,
      status: dbStatus,
      outcome,
      winnerUid,
      moveCount,
      startedAt: new Date(match.startedAtIso),
      endedAt: now,
      players: [
        {
          userUid: s1,
          seat: 1,
          result: p1Award.result,
          score: scores[0],
          xpAwarded: p1Award.xp,
          playedWithFriend,
        },
        {
          userUid: s2,
          seat: 2,
          result: p2Award.result,
          score: scores[1],
          xpAwarded: p2Award.xp,
          playedWithFriend,
        },
      ],
    });

    // Suppress duplicate Socket.IO completion broadcasts if another instance already finalized.
    // Outbox rows were already persisted atomically INSIDE the PostgreSQL transaction above.
    if (finalized.alreadyFinalized) {
      return [];
    }

    return finalized.outboxEvents.map((row) => ({
      uid: row.recipientUid,
      event: row.event,
    }));
  }
}
