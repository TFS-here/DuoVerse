import type {
  AvatarConfigDTO,
  BotDifficulty,
  GameId,
  MatchEndedEventDTO,
  MatchOutcomeDTO,
  PlayerCardDTO,
  Presence,
  RoomStatus,
} from "@duoverse/contracts";
import type {
  fourInARow,
  memoryMatch,
  ticTacToe,
} from "@duoverse/game-engines";

export interface ServerRoomSlot {
  player: {
    uid: string;
    nickname: string;
    avatar: AvatarConfigDTO;
    level: number;
  };
  ready: boolean;
  connected: boolean;
  wantsRematch: boolean;
  disconnectedAtIso: string | null;
}

/**
 * Internal server-side match state stored ONLY in Redis (or test store).
 * Memory Match `deck` stays strictly server-side and is NEVER broadcast verbatim.
 */
export type InternalGameEngineState =
  | { kind: "tic-tac-toe"; state: ticTacToe.TicTacToeState }
  | { kind: "four-in-a-row"; state: fourInARow.FourInARowState }
  | { kind: "memory-match"; state: memoryMatch.MemoryMatchState };

export interface ServerMatchRecord {
  id: string;
  gameId: GameId;
  version: number;
  startedAtIso: string;
  turnDeadlineIso: string;
  mismatchResolveAtIso: string | null;
  engine: InternalGameEngineState;
  /** Strictly server-side observed Memory Match faces for DuoBot (NEVER broadcast). */
  botMemory?: Record<number, memoryMatch.MemoryFaceId>;
  outcome: MatchOutcomeDTO;
  finalized: boolean;
}

export interface RoomIdempotencyEntry {
  fingerprint: string;
  responseJson: string;
  /** Logical UTC epoch ms expiry (pruned on write so room JSON stays strictly bounded). */
  expiresAtMs: number;
}

export type VoiceRevocationEventType =
  | "duo_ended"
  | "player_blocked"
  | "account_suspended"
  | "voice_restricted"
  | "room_closed"
  | "session_revoked";

export type RoomVoiceStatus = "open" | "revoked" | "closed";

export interface VoiceIssuanceReservation {
  uid: string;
  epoch: number;
  expiresAtMs: number;
}

export interface RoomVoiceRevocationIntent {
  intentId: string;
  eventId: string;
  eventType: VoiceRevocationEventType;
  parentEventId?: string;
  roomType: "room";
  roomRef: string;
  oldEpoch: number;
  targetEpoch: number;
  targetUids: string[];
  createdAtMs: number;
}

export interface ServerRoomRecord {
  code: string;
  gameId: GameId;
  hostUid: string;
  version: number;
  status: RoomStatus;
  slots: [ServerRoomSlot | null, ServerRoomSlot | null];
  match: ServerMatchRecord | null;
  deadlineIso: string | null;
  /** Present when Seat 2 is server-authoritative DuoBot. */
  botDifficulty?: BotDifficulty;
  /** Authoritative pending timer intents stored inside the single room JSON value. */
  timerIntents?: Partial<Record<DistributedTimerType, DistributedTimerJob>>;
  /** Bounded successful idempotency acks stored inside the single room JSON value. */
  idempotencyRecords?: Record<string, RoomIdempotencyEntry>;
  /** M13.5 authoritative embedded voice lifecycle metadata inside the single room JSON value. */
  voiceEpoch?: number;
  voiceStatus?: RoomVoiceStatus;
  voiceIssuanceReservations?: Record<string, VoiceIssuanceReservation>;
  voiceRevocationIntent?: RoomVoiceRevocationIntent;
  needsCloseRevocation?: boolean;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface RoomInviteRecord {
  id: string;
  roomCode: string;
  gameId: GameId;
  inviterUid: string;
  targetUid: string;
  status: "pending" | "accepted" | "declined" | "cancelled" | "expired";
  expiresAt: Date;
  resolvedAt: Date | null;
  createdAt: Date;
}

export interface QueueEnqueueResult {
  status: "queued" | "already_queued" | "matched" | "already_in_room";
  ticketId?: string;
  opponentUid?: string;
  opponentTicketId?: string;
  opponentEnqueuedAtMs?: number;
}

export interface ControlDisconnectEvent {
  uid: string;
  sessionId?: string;
  reason: "logout" | "password_reset" | "suspended" | "blocked" | "revoked";
}

export interface IdempotencyCommitSpec {
  matchId: string;
  actorUid: string;
  idempotencyKey: string;
  fingerprint: string;
  responseJson: string;
  ttlSeconds: number;
}

export type CasTimerOp =
  | { op: "schedule"; job: DistributedTimerJob; ttlSeconds: number }
  | { op: "cancel"; type: DistributedTimerType };

export interface CasSaveRoomInput {
  code: string;
  expectedVersion: number;
  nextRoom: ServerRoomRecord;
  ttlSeconds: number;
  nowMs?: number;
  maxBytes?: number;
  deleteRoom?: boolean;
  /** Set when closing a room: commits `status="closed"`, `voiceStatus="closed"`, non-expiring intent/needsCloseRevocation (never blindly DELs). */
  closeRoomIntent?: RoomVoiceRevocationIntent;
  /** Verified against authoritative embedded `idempotencyRecords` inside Lua (no separate write key). */
  clearActiveRoomUids?: string[];
  idempotency?: IdempotencyCommitSpec;
  /** Derived scheduling-index updates executed safely via pcall AFTER authoritative SET. */
  timerOps?: CasTimerOp[];
}

export type CasSaveRoomResult =
  | { status: "ok" }
  | { status: "ok_index_degraded"; reason: string }
  | { status: "closed_with_pending_intent"; blockingIntentId: string; blockingEventId: string }
  | { status: "not_found" }
  | { status: "version_conflict"; latestRoom: ServerRoomRecord | null }
  | { status: "idempotent_hit"; responseJson: string }
  | { status: "idempotency_conflict" }
  | { status: "record_too_large" }
  | { status: "corrupted_room" }
  | { status: "wrong_type" }
  | { status: "invalid_input" };

export type ReserveVoiceIssuanceResult =
  | { status: "reserved"; epoch: number; expiresAtMs: number; seatedUids: string[] }
  | { status: "not_found" }
  | { status: "voice_forbidden" }
  | { status: "room_not_eligible" }
  | { status: "voice_revoked" }
  | { status: "voice_revocation_pending" }
  | { status: "version_conflict"; currentEpoch: number }
  | { status: "reservation_limit" }
  | { status: "record_too_large" }
  | { status: "wrong_type" }
  | { status: "invalid_input" };

export type FinalizeVoiceIssuanceResult =
  | { status: "committed"; epoch: number; seatedUids: string[] }
  | { status: "not_found" }
  | { status: "stale_or_revoked" }
  | { status: "version_conflict"; currentEpoch: number }
  | { status: "invalid_input" };

export type RevokeRoomVoiceOnlyResult =
  | { status: "ok"; idempotent: boolean; intent: RoomVoiceRevocationIntent; ttlPersisted: boolean }
  | { status: "not_found" }
  | { status: "seat_mismatch" }
  | { status: "intent_conflict"; blockingIntentId: string; blockingEventId: string }
  | { status: "record_too_large" }
  | { status: "invalid_input" };

export type ClearRevocationIntentResult =
  | { status: "cleared"; restoredTtlSeconds: number }
  | { status: "followup_intent_promoted"; intent: RoomVoiceRevocationIntent }
  | { status: "noop_mismatch" }
  | { status: "not_found" }
  | { status: "invalid_input" };

export type CreateRoomResult =
  | { status: "created" }
  | { status: "created_index_degraded"; reason: string }
  | { status: "already_exists" }
  | { status: "record_too_large" }
  | { status: "wrong_type" }
  | { status: "invalid_input" };

export interface StoredIdempotencyRecord {
  fingerprint: string;
  responseJson: string;
}

export type DistributedTimerType =
  | "countdown"
  | "turn_timeout"
  | "memory_mismatch"
  | "disconnect_grace"
  | "bot_move";

export interface DistributedTimerJob {
  jobId: string;
  type: DistributedTimerType;
  roomCode: string;
  matchId: string | null;
  expectedVersion: number;
  deadlineIso: string;
  dueAtMs: number;
}

export interface MatchEndedOutboxRecord {
  id: string;
  eventId: string;
  matchId: string;
  recipientUid: string;
  payload: MatchEndedEventDTO;
  status: "pending" | "processing" | "delivered" | "failed";
  attempts: number;
  nextAttemptAt: Date;
  lockedUntil: Date | null;
  lastError: string | null;
  createdAt: Date;
  deliveredAt: Date | null;
}

export interface RealtimeKvStore {
  // Presence
  addPresenceSession(uid: string, socketId: string, ttlSeconds: number): Promise<number>;
  removePresenceSession(uid: string, socketId: string): Promise<number>;
  countPresenceSessions(uid: string): Promise<number>;
  setPresenceStatus(uid: string, status: Exclude<Presence, "offline">, ttlSeconds: number): Promise<void>;
  getPresenceStatus(uid: string): Promise<Presence>;
  clearPresenceStatus(uid: string): Promise<void>;

  // Rooms & Active Room Guard
  getRoom(code: string): Promise<ServerRoomRecord | null>;
  /** Initial room creation with pre-write validation + single authoritative SET NX EX. */
  createRoomIfAbsent(
    room: ServerRoomRecord,
    ttlSeconds: number,
    timerOps?: CasTimerOp[],
  ): Promise<CreateRoomResult>;
  /** Single-command authoritative room CAS (+ embedded timerIntents & idempotencyRecords). */
  casSaveRoom(input: CasSaveRoomInput): Promise<CasSaveRoomResult>;
  /** Cursor-based single SCAN batch over `dv:room:*` (never uses Redis KEYS). */
  scanRoomCodesBatch(cursor: string, count?: number): Promise<{ nextCursor: string; codes: string[] }>;
  /** Cursor-complete room iteration (optional soft cap only when explicitly requested). */
  listAllRoomCodes(limit?: number): Promise<string[]>;
  /** Idempotently rebuilds derived timer index entries from an authoritative room record. */
  syncTimerIndexForRoom(room: ServerRoomRecord): Promise<{ synced: number; skipped: number }>;
  setUserActiveRoom(uid: string, code: string, ttlSeconds: number): Promise<void>;
  getUserActiveRoom(uid: string): Promise<string | null>;
  clearUserActiveRoom(uid: string): Promise<void>;

  // Atomic Matchmaking Queue
  enqueueOrMatch(input: {
    gameId: GameId;
    uid: string;
    ticketId: string;
    nowMs: number;
    ttlSeconds: number;
    excludeUids?: string[];
  }): Promise<QueueEnqueueResult>;
  requeueWaitingPlayer(input: {
    gameId: GameId;
    uid: string;
    ticketId: string;
    enqueuedAtMs: number;
    nowMs: number;
    ttlSeconds: number;
  }): Promise<void>;
  cancelQueue(uid: string): Promise<{ cancelled: boolean; gameId?: GameId }>;
  getQueueEntry(uid: string): Promise<{ gameId: GameId; ticketId: string; enqueuedAtMs: number } | null>;
  pruneStaleQueueEntries(gameId: GameId, nowMs: number, ttlSeconds: number): Promise<string[]>;

  // Distributed Timer Scheduler (Redis ZSET + atomic lease claims)
  scheduleTimer(job: DistributedTimerJob): Promise<void>;
  cancelTimer(roomCode: string, type: DistributedTimerType): Promise<void>;
  claimDueTimers(nowMs: number, limit: number, leaseMs: number): Promise<DistributedTimerJob[]>;
  completeTimer(jobId: string, roomCode: string, type: DistributedTimerType): Promise<void>;

  // Forced disconnect pub/sub
  publishControlDisconnect(event: ControlDisconnectEvent): Promise<void>;

  // M13.5 Voice Epoch & Embedded Single-Key Room Intent Operations
  getDuoEpochCache?(duoId: string): Promise<number | null>;
  setMaxEpoch?(key: string, targetEpoch: number): Promise<number>;
  getRoomTtlSeconds?(code: string): Promise<number>;
  reserveVoiceIssuance?(input: {
    code: string;
    actorUid: string;
    reservationId: string;
    expectedEpoch?: number;
    nowMs: number;
    ttlMs: number;
    maxReservations: number;
  }): Promise<ReserveVoiceIssuanceResult>;
  finalizeVoiceIssuance?(input: {
    code: string;
    reservationId: string;
    expectedEpoch: number;
    nowMs: number;
  }): Promise<FinalizeVoiceIssuanceResult>;
  cancelVoiceReservation?(code: string, reservationId: string): Promise<void>;
  revokeRoomVoiceOnly?(input: {
    code: string;
    intentId: string;
    eventType: VoiceRevocationEventType;
    parentEventId?: string;
    targetUids: string[];
    nowMs: number;
  }): Promise<RevokeRoomVoiceOnlyResult>;
  clearRevocationIntent?(input: {
    code: string;
    expectedIntentId: string;
    followupIntentId: string;
    nowMs: number;
    restoreTtlSeconds: number;
  }): Promise<ClearRevocationIntentResult>;
  listPendingRevokeHintCodes?(): Promise<string[]>;
  removePendingRevokeHint?(code: string): Promise<void>;
}

export interface RoomInviteRepository {
  createInvite(input: {
    roomCode: string;
    gameId: GameId;
    inviterUid: string;
    targetUid: string;
    expiresAt: Date;
  }): Promise<{ ok: true; record: RoomInviteRecord } | { ok: false; reason: "duplicate_pending" }>;
  findInviteById(id: string): Promise<RoomInviteRecord | null>;
  resolveInvite(
    id: string,
    expectedStatus: "pending",
    nextStatus: "accepted" | "declined" | "cancelled" | "expired",
    now: Date,
  ): Promise<boolean>;
}

export interface PublicPlayerSnapshot {
  card: PlayerCardDTO;
}
