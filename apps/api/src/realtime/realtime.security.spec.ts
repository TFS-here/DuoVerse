import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  BOT_DISPLAY_NAMES,
  BOT_PLAYER_UID,
  CONTRACT_VERSION,
  type BotDifficulty,
  type GameId,
  type MatchEndedEventDTO,
  type Presence,
} from "@duoverse/contracts";
import { applyXpGain, DAILY_BOT_XP_CAP, MATCH_XP_REWARDS } from "@duoverse/game-engines";
import type { AuthContext, AuthRepository, RateLimiter } from "../auth/auth.types";
import { sha256Hex } from "../auth/crypto.util";
import { RealtimeInfraStatusService } from "../cache/realtime-infra-status.service";
import { ApiException } from "../common/api-exception";
import type { AppEnv } from "../config/env.schema";
import { GamesService } from "../games/games.service";
import type {
  ClientOutboxAckResult,
  DailyQuestProgressRecord,
  FinalizeMatchInput,
  FinalizeMatchResult,
  GamesRepository,
  MatchEndedOutboxItem,
  StoredMatchRecord,
} from "../games/games.types";
import { StructuredLoggerService } from "../observability/structured-logger.service";
import type {
  PrivacySettingsRecord,
  SocialRepository,
  SocialUserRecord,
} from "../social/social.types";
import { DEFAULT_PRIVACY_SETTINGS } from "../social/social.types";
import { DistributedTimerService } from "./distributed-timer.service";
import { MatchEngineService } from "./match-engine.service";
import { RoomsController } from "./rooms.controller";
import { MatchmakingService } from "./matchmaking.service";
import { OutboxRelayService } from "./outbox-relay.service";
import { PresenceService } from "./presence.service";
import {
  buildEmbeddedIdempotencyKey,
  MATCHMAKING_TTL_SECONDS,
  MAX_IDEMPOTENCY_RECORDS,
  MAX_ROOM_RECORD_BYTES,
  ROOM_CODE_ALPHABET,
} from "./realtime.constants";
import { RealtimeGateway } from "./realtime.gateway";
import type {
  CasSaveRoomInput,
  CasSaveRoomResult,
  CasTimerOp,
  ControlDisconnectEvent,
  CreateRoomResult,
  DistributedTimerJob,
  DistributedTimerType,
  QueueEnqueueResult,
  RealtimeKvStore,
  RoomInviteRecord,
  RoomInviteRepository,
  ServerRoomRecord,
} from "./realtime.types";
import { RoomsService } from "./rooms.service";

// ---------- Deterministic In-Memory Double Mirroring Single-Key Authoritative Redis Lua Semantics ----------
// NOTE: This double mirrors the authoritative single-SET room JSON (`timerIntents` + bounded
// `idempotencyRecords`), pre-write validation, and derived ZSET pcall degradation.
// Real Redis Lua atomicity & OOM behavior MUST still be verified in CI (`realtime.infra.integration.spec.ts`).

class InMemoryKvStore implements RealtimeKvStore {
  presenceSessions = new Map<string, Set<string>>();
  presenceStatus = new Map<string, Presence>();
  rooms = new Map<string, ServerRoomRecord>();
  activeRooms = new Map<string, string>();
  queues = new Map<GameId, Array<{ uid: string; ticketId: string; enqueuedAtMs: number }>>();
  userTickets = new Map<string, { gameId: GameId; ticketId: string; enqueuedAtMs: number }>();
  timerJobs = new Map<string, DistributedTimerJob>();
  timerPointers = new Map<string, string>();
  disconnectEvents: ControlDisconnectEvent[] = [];
  /** Simulates derived timer ZSET failure (e.g., OOM or WRONGTYPE) AFTER authoritative room SET. */
  simulateIndexFailure: string | null = null;
  /** Simulates room key having wrong Redis type before any write occurs. */
  corruptedKeyTypes = new Set<string>();
  /** Raw corrupted JSON payloads simulating unreadable room state. */
  corruptedRoomJson = new Set<string>();

  private applyTimerOpsSync(roomCode: string, timerOps?: CasTimerOp[]): { ok: boolean; reason?: string } {
    if (!timerOps || timerOps.length === 0) return { ok: true };
    if (this.simulateIndexFailure) {
      return { ok: false, reason: this.simulateIndexFailure };
    }
    for (const op of timerOps) {
      const pk = `${roomCode}:${op.op === "cancel" ? op.type : op.job.type}`;
      const oldId = this.timerPointers.get(pk);
      if (op.op === "cancel") {
        if (oldId) {
          this.timerJobs.delete(oldId);
          this.timerPointers.delete(pk);
        }
      } else {
        if (oldId && oldId !== op.job.jobId) {
          this.timerJobs.delete(oldId);
        }
        this.timerPointers.set(pk, op.job.jobId);
        this.timerJobs.set(op.job.jobId, { ...op.job });
      }
    }
    return { ok: true };
  }

  async addPresenceSession(uid: string, socketId: string) {
    const set = this.presenceSessions.get(uid) ?? new Set<string>();
    set.add(socketId);
    this.presenceSessions.set(uid, set);
    return set.size;
  }
  async removePresenceSession(uid: string, socketId: string) {
    const set = this.presenceSessions.get(uid);
    if (!set) return 0;
    set.delete(socketId);
    return set.size;
  }
  async countPresenceSessions(uid: string) {
    return this.presenceSessions.get(uid)?.size ?? 0;
  }
  async setPresenceStatus(uid: string, status: Exclude<Presence, "offline">) {
    this.presenceStatus.set(uid, status);
  }
  async getPresenceStatus(uid: string): Promise<Presence> {
    return this.presenceStatus.get(uid) ?? "offline";
  }
  async clearPresenceStatus(uid: string) {
    this.presenceStatus.delete(uid);
  }
  async getRoom(code: string) {
    if (this.corruptedRoomJson.has(code)) return null;
    const r = this.rooms.get(code);
    return r ? (JSON.parse(JSON.stringify(r)) as ServerRoomRecord) : null;
  }
  async createRoomIfAbsent(
    room: ServerRoomRecord,
    ttlSeconds: number,
    timerOps?: CasTimerOp[],
  ): Promise<CreateRoomResult> {
    if (ttlSeconds <= 0) return { status: "invalid_input" };
    const json = JSON.stringify(room);
    if (Buffer.byteLength(json, "utf8") > MAX_ROOM_RECORD_BYTES) {
      return { status: "record_too_large" };
    }
    if (this.corruptedKeyTypes.has(room.code)) {
      return { status: "wrong_type" };
    }
    if (this.rooms.has(room.code)) return { status: "already_exists" };
    this.rooms.set(room.code, JSON.parse(json) as ServerRoomRecord);
    const idx = this.applyTimerOpsSync(room.code, timerOps);
    if (!idx.ok) {
      return { status: "created_index_degraded", reason: idx.reason ?? "INDEX_DEGRADED" };
    }
    return { status: "created" };
  }
  /** Synchronous check+commit mirroring single-SET authoritative CAS_SAVE_ROOM_LUA + derived pcall index. */
  async casSaveRoom(input: CasSaveRoomInput): Promise<CasSaveRoomResult> {
    const maxBytes = input.maxBytes ?? MAX_ROOM_RECORD_BYTES;
    const nextJson = JSON.stringify(input.nextRoom);
    if (!input.deleteRoom && Buffer.byteLength(nextJson, "utf8") > maxBytes) {
      return { status: "record_too_large" };
    }
    if (this.corruptedKeyTypes.has(input.code)) {
      return { status: "wrong_type" };
    }
    if (this.corruptedRoomJson.has(input.code)) {
      return { status: "corrupted_room" };
    }

    const current = this.rooms.get(input.code);
    if (!current) return { status: "not_found" };

    const nowMs = input.nowMs ?? Date.now();
    if (input.idempotency && current.idempotencyRecords) {
      const ek = buildEmbeddedIdempotencyKey(
        input.idempotency.matchId,
        input.idempotency.actorUid,
        input.idempotency.idempotencyKey,
      );
      const existing = current.idempotencyRecords[ek];
      if (existing && existing.expiresAtMs > nowMs) {
        if (existing.fingerprint === input.idempotency.fingerprint) {
          return { status: "idempotent_hit", responseJson: existing.responseJson };
        }
        return { status: "idempotency_conflict" };
      }
    }

    if (current.version !== input.expectedVersion) {
      return {
        status: "version_conflict",
        latestRoom: JSON.parse(JSON.stringify(current)) as ServerRoomRecord,
      };
    }

    // Single authoritative commit: room + version + timerIntents + idempotencyRecords.
    if (input.deleteRoom) {
      this.rooms.delete(input.code);
    } else {
      this.rooms.set(input.code, JSON.parse(nextJson) as ServerRoomRecord);
    }

    // Derived index updates run AFTER authoritative commit (failure degrades index only).
    const idx = this.applyTimerOpsSync(input.code, input.timerOps);

    for (const uid of input.clearActiveRoomUids ?? []) {
      this.activeRooms.delete(uid);
    }
    if (!idx.ok) {
      return { status: "ok_index_degraded", reason: idx.reason ?? "INDEX_DEGRADED" };
    }
    return { status: "ok" };
  }
  async scanRoomCodesBatch(
    cursor: string,
    count = 100,
  ): Promise<{ nextCursor: string; codes: string[] }> {
    const keys = [...this.rooms.keys()];
    const start = Number.parseInt(cursor, 10) || 0;
    const end = Math.min(keys.length, start + Math.max(1, count));
    return {
      nextCursor: end >= keys.length ? "0" : String(end),
      codes: keys.slice(start, end),
    };
  }
  async listAllRoomCodes(limit?: number): Promise<string[]> {
    const all = [...this.rooms.keys()];
    return limit !== undefined ? all.slice(0, limit) : all;
  }
  async syncTimerIndexForRoom(room: ServerRoomRecord): Promise<{ synced: number; skipped: number }> {
    const intents = room.timerIntents;
    if (!intents) return { synced: 0, skipped: 0 };
    let synced = 0;
    let skipped = 0;
    for (const job of Object.values(intents) as Array<DistributedTimerJob | undefined>) {
      if (!job) continue;
      if (this.timerJobs.has(job.jobId) && this.timerPointers.get(`${job.roomCode}:${job.type}`) === job.jobId) {
        skipped += 1;
        continue;
      }
      if (this.simulateIndexFailure) {
        throw new Error(this.simulateIndexFailure);
      }
      await this.scheduleTimer(job);
      synced += 1;
    }
    return { synced, skipped };
  }
  async setUserActiveRoom(uid: string, code: string) {
    this.activeRooms.set(uid, code);
  }
  async getUserActiveRoom(uid: string) {
    return this.activeRooms.get(uid) ?? null;
  }
  async clearUserActiveRoom(uid: string) {
    this.activeRooms.delete(uid);
  }
  async enqueueOrMatch(input: {
    gameId: GameId;
    uid: string;
    ticketId: string;
    nowMs: number;
    ttlSeconds: number;
    excludeUids?: string[];
  }): Promise<QueueEnqueueResult> {
    if (this.activeRooms.has(input.uid)) return { status: "already_in_room" };
    if (this.userTickets.has(input.uid)) return { status: "already_queued" };

    const excluded = new Set(input.excludeUids ?? []);
    const q = this.queues.get(input.gameId) ?? [];
    const cutoff = input.nowMs - input.ttlSeconds * 1_000;
    const fresh = q
      .filter((e) => {
        if (e.enqueuedAtMs <= cutoff) {
          this.userTickets.delete(e.uid);
          return false;
        }
        return true;
      })
      .sort((a, b) => a.enqueuedAtMs - b.enqueuedAtMs);
    this.queues.set(input.gameId, fresh);

    const matchIdx = fresh.findIndex(
      (e) => e.uid !== input.uid && !excluded.has(e.uid) && !this.activeRooms.has(e.uid),
    );
    if (matchIdx !== -1) {
      const [opp] = fresh.splice(matchIdx, 1);
      if (opp) {
        this.userTickets.delete(opp.uid);
        return {
          status: "matched",
          opponentUid: opp.uid,
          opponentTicketId: opp.ticketId,
          opponentEnqueuedAtMs: opp.enqueuedAtMs,
        };
      }
    }

    const entry = { uid: input.uid, ticketId: input.ticketId, enqueuedAtMs: input.nowMs };
    fresh.push(entry);
    this.userTickets.set(input.uid, {
      gameId: input.gameId,
      ticketId: input.ticketId,
      enqueuedAtMs: input.nowMs,
    });
    return { status: "queued", ticketId: input.ticketId };
  }
  async requeueWaitingPlayer(input: {
    gameId: GameId;
    uid: string;
    ticketId: string;
    enqueuedAtMs: number;
    nowMs: number;
    ttlSeconds: number;
  }) {
    const q = this.queues.get(input.gameId) ?? [];
    q.push({ uid: input.uid, ticketId: input.ticketId, enqueuedAtMs: input.enqueuedAtMs });
    this.queues.set(input.gameId, q);
    this.userTickets.set(input.uid, {
      gameId: input.gameId,
      ticketId: input.ticketId,
      enqueuedAtMs: input.enqueuedAtMs,
    });
  }
  async cancelQueue(uid: string) {
    const t = this.userTickets.get(uid);
    if (!t) return { cancelled: false };
    this.userTickets.delete(uid);
    const q = this.queues.get(t.gameId) ?? [];
    this.queues.set(
      t.gameId,
      q.filter((e) => e.uid !== uid),
    );
    return { cancelled: true, gameId: t.gameId };
  }
  async getQueueEntry(uid: string) {
    return this.userTickets.get(uid) ?? null;
  }
  async pruneStaleQueueEntries(gameId: GameId, nowMs: number, ttlSeconds: number) {
    const cutoff = nowMs - ttlSeconds * 1_000;
    const q = this.queues.get(gameId) ?? [];
    const timedOut: string[] = [];
    this.queues.set(
      gameId,
      q.filter((e) => {
        if (e.enqueuedAtMs <= cutoff) {
          timedOut.push(e.uid);
          this.userTickets.delete(e.uid);
          return false;
        }
        return true;
      }),
    );
    return timedOut;
  }
  async scheduleTimer(job: DistributedTimerJob) {
    const pk = `${job.roomCode}:${job.type}`;
    const oldId = this.timerPointers.get(pk);
    if (oldId && oldId !== job.jobId) {
      this.timerJobs.delete(oldId);
    }
    this.timerPointers.set(pk, job.jobId);
    this.timerJobs.set(job.jobId, { ...job });
  }
  async cancelTimer(roomCode: string, type: DistributedTimerType) {
    const pk = `${roomCode}:${type}`;
    const id = this.timerPointers.get(pk);
    if (id) {
      this.timerJobs.delete(id);
      this.timerPointers.delete(pk);
    }
  }
  async claimDueTimers(nowMs: number, limit: number, leaseMs: number) {
    const due = [...this.timerJobs.values()]
      .filter((j) => j.dueAtMs <= nowMs)
      .sort((a, b) => a.dueAtMs - b.dueAtMs)
      .slice(0, limit);
    for (const j of due) {
      j.dueAtMs = nowMs + leaseMs; // atomic lease prevents duplicate worker claim
    }
    return due.map((j) => ({ ...j }));
  }
  async completeTimer(jobId: string, roomCode: string, type: DistributedTimerType) {
    this.timerJobs.delete(jobId);
    const pk = `${roomCode}:${type}`;
    if (this.timerPointers.get(pk) === jobId) {
      this.timerPointers.delete(pk);
    }
  }
  async publishControlDisconnect(event: ControlDisconnectEvent) {
    this.disconnectEvents.push(event);
  }
}

class InMemoryInviteRepo implements RoomInviteRepository {
  invites = new Map<string, RoomInviteRecord>();

  async createInvite(input: {
    roomCode: string;
    gameId: GameId;
    inviterUid: string;
    targetUid: string;
    expiresAt: Date;
  }) {
    for (const inv of this.invites.values()) {
      if (
        inv.status === "pending" &&
        inv.roomCode === input.roomCode &&
        inv.inviterUid === input.inviterUid &&
        inv.targetUid === input.targetUid
      ) {
        return { ok: false as const, reason: "duplicate_pending" as const };
      }
    }
    const record: RoomInviteRecord = {
      id: randomUUID(),
      ...input,
      status: "pending",
      resolvedAt: null,
      createdAt: new Date(),
    };
    this.invites.set(record.id, record);
    return { ok: true as const, record };
  }
  async findInviteById(id: string) {
    return this.invites.get(id) ?? null;
  }
  async resolveInvite(
    id: string,
    expected: "pending",
    next: "accepted" | "declined" | "cancelled" | "expired",
    now: Date,
  ) {
    const inv = this.invites.get(id);
    if (!inv || inv.status !== expected) return false;
    inv.status = next;
    inv.resolvedAt = now;
    return true;
  }
}

class InMemoryGamesRepo implements GamesRepository {
  matches = new Map<string, StoredMatchRecord>();
  users = new Map<string, { nickname: string; level: number; xp: number }>();
  stats = new Map<string, { wins: number; draws: number; losses: number }>();
  quests = new Map<string, DailyQuestProgressRecord>();
  outbox = new Map<string, MatchEndedOutboxItem>();

  async finalizeMatchAtomic(input: FinalizeMatchInput): Promise<FinalizeMatchResult> {
    if (this.matches.has(input.matchId)) {
      const stored = this.matches.get(input.matchId)!;
      return {
        alreadyFinalized: true,
        players: stored.players.map((p) => {
          const u = this.users.get(p.userUid) ?? { nickname: p.userUid, level: 1, xp: 0 };
          return {
            userUid: p.userUid,
            xpAwarded: p.xpAwarded,
            newLevel: u.level,
            newXp: u.xp,
            leveledUp: false,
            questBonusXp: 0,
          };
        }),
        outboxEvents: [],
      };
    }

    const isVoid = input.status === "void";
    const isBot = Boolean(input.isBot);
    const botDifficulty = isBot ? (input.botDifficulty ?? null) : null;
    const storedPlayers: StoredMatchRecord["players"] = [];
    const outcomes: FinalizeMatchResult["players"] = [];
    const outboxEvents: MatchEndedOutboxItem[] = [];
    const utcDate = input.endedAt.toISOString().slice(0, 10);

    for (const p of input.players) {
      const rawMatchXp = isVoid ? 0 : Math.max(0, p.xpAwarded);
      let remainingBefore = Number.POSITIVE_INFINITY;
      let baseXp = rawMatchXp;
      let botXpCapped = false;

      if (isBot && !isVoid) {
        let usedToday = 0;
        for (const m of this.matches.values()) {
          if (m.endedAt.toISOString().slice(0, 10) !== utcDate) continue;
          const mBot = (m as StoredMatchRecord & { isBot?: boolean }).isBot;
          if (!mBot) continue;
          const mp = m.players.find((row) => row.userUid === p.userUid);
          if (mp) usedToday += mp.xpAwarded;
        }
        remainingBefore = Math.max(0, DAILY_BOT_XP_CAP - usedToday);
        baseXp = Math.min(rawMatchXp, remainingBefore);
        botXpCapped = baseXp < rawMatchXp || remainingBefore === 0;
      }

      let totalXp = baseXp;
      let questBonusXp = 0;

      if (!isVoid) {
        if (!isBot) {
          const sk = `${p.userUid}:${input.gameId}`;
          const prev = this.stats.get(sk) ?? { wins: 0, draws: 0, losses: 0 };
          if (p.result === "won") prev.wins += 1;
          if (p.result === "draw") prev.draws += 1;
          if (p.result === "lost") prev.losses += 1;
          this.stats.set(sk, prev);
        }

        const qk = `${p.userUid}:${utcDate}:play_matches`;
        const q = this.quests.get(qk) ?? {
          questKey: "play_matches",
          progress: 0,
          target: 2,
          xpReward: 40,
          rewardClaimed: false,
        };
        const wouldComplete = !q.rewardClaimed && q.progress + 1 >= q.target;
        const remainingForQuests = isBot ? Math.max(0, remainingBefore - totalXp) : Number.POSITIVE_INFINITY;
        if (!(isBot && wouldComplete && remainingForQuests < q.xpReward)) {
          q.progress = Math.min(q.target, q.progress + 1);
          if (!q.rewardClaimed && q.progress >= q.target) {
            q.rewardClaimed = true;
            questBonusXp += q.xpReward;
          }
          this.quests.set(qk, q);
        }
      }

      totalXp += questBonusXp;
      const botDailyXpRemaining =
        isBot && Number.isFinite(remainingBefore)
          ? Math.max(0, remainingBefore - totalXp)
          : undefined;
      const u = this.users.get(p.userUid) ?? { nickname: p.userUid, level: 1, xp: 0 };
      const next = applyXpGain(u.level, u.xp, totalXp);
      this.users.set(p.userUid, { nickname: u.nickname, level: next.level, xp: next.xp });

      storedPlayers.push({
        userUid: p.userUid,
        seat: p.seat,
        result: p.result,
        score: p.score,
        xpAwarded: totalXp,
      });
      outcomes.push({
        userUid: p.userUid,
        xpAwarded: totalXp,
        newLevel: next.level,
        newXp: next.xp,
        leveledUp: next.leveledUp,
        questBonusXp,
        ...(isBot
          ? {
              botXpCapped,
              ...(botDailyXpRemaining !== undefined ? { botDailyXpRemaining } : {}),
            }
          : {}),
      });

      const eventId = `match-ended:${input.matchId}:${p.userUid}`;
      const event: MatchEndedEventDTO = {
        eventId,
        code: input.roomCode,
        matchId: input.matchId,
        outcome: input.outcome,
        xpAwardedForYou: totalXp,
        newLevel: next.level,
        newXp: next.xp,
        ...(isBot
          ? {
              botXpCapped,
              ...(botDailyXpRemaining !== undefined ? { botDailyXpRemaining } : {}),
            }
          : {}),
      };
      const row: MatchEndedOutboxItem = {
        id: randomUUID(),
        eventId,
        matchId: input.matchId,
        recipientUid: p.userUid,
        event,
        status: "pending",
        attempts: 0,
        nextAttemptAt: input.endedAt,
        lockedUntil: null,
        leaseToken: null,
        deliveryAttemptId: null,
        lastError: null,
        createdAt: input.endedAt,
        deliveredAt: null,
      };
      this.outbox.set(eventId, row);
      outboxEvents.push({ ...row });
    }

    const storedRecord = {
      id: input.matchId,
      roomCode: input.roomCode,
      gameId: input.gameId,
      status: input.status,
      winnerUid: input.winnerUid,
      moveCount: input.moveCount,
      xpFinalized: true,
      startedAt: input.startedAt,
      endedAt: input.endedAt,
      players: storedPlayers,
      isBot,
      botDifficulty,
    };
    this.matches.set(input.matchId, storedRecord);
    return { alreadyFinalized: false, players: outcomes, outboxEvents };
  }
  async findMatchById(matchId: string) {
    return this.matches.get(matchId) ?? null;
  }
  async listMatchHistory(userUid: string) {
    const items = [...this.matches.values()]
      .filter((m) => m.status !== "void" && m.players.some((p) => p.userUid === userUid))
      .map((m) => {
        const self = m.players.find((p) => p.userUid === userUid)!;
        const meta = m as StoredMatchRecord & { isBot?: boolean; botDifficulty?: BotDifficulty | null };
        const opp = meta.isBot ? undefined : m.players.find((p) => p.userUid !== userUid);
        const diff = (meta.botDifficulty ?? "medium") as BotDifficulty;
        return {
          id: m.id,
          matchId: m.id,
          gameId: m.gameId,
          opponentUid: meta.isBot ? BOT_PLAYER_UID : (opp?.userUid ?? userUid),
          opponentName: meta.isBot
            ? (BOT_DISPLAY_NAMES[diff] ?? "DuoBot")
            : (opp ? (this.users.get(opp.userUid)?.nickname ?? opp.userUid) : "Player"),
          result: self.result === "won" ? ("won" as const) : self.result === "draw" ? ("draw" as const) : ("lost" as const),
          xpEarned: self.xpAwarded,
          playedAt: m.endedAt,
        };
      });
    return { items, nextCursor: null };
  }
  async getDailyQuestProgress(userUid: string, utcDate: string) {
    return [...this.quests.entries()]
      .filter(([k]) => k.startsWith(`${userUid}:${utcDate}:`))
      .map(([, v]) => v);
  }
  async getAggregatedStatsForUsers(userUids: string[], gameId: GameId | "all") {
    return userUids.map((uid) => {
      let wins = 0;
      let draws = 0;
      let losses = 0;
      for (const [k, s] of this.stats.entries()) {
        if (!k.startsWith(`${uid}:`)) continue;
        if (gameId !== "all" && !k.endsWith(`:${gameId}`)) continue;
        wins += s.wins;
        draws += s.draws;
        losses += s.losses;
      }
      return {
        userUid: uid,
        nickname: this.users.get(uid)?.nickname ?? uid,
        avatarJson: null,
        wins,
        draws,
        losses,
      };
    });
  }
  async claimDueOutboxEvents(now: Date, limit: number, leaseMs: number, maxAttempts: number) {
    for (const row of this.outbox.values()) {
      if (
        row.status === "processing" &&
        row.lockedUntil !== null &&
        row.lockedUntil.getTime() <= now.getTime() &&
        row.attempts >= maxAttempts
      ) {
        row.status = "failed";
        row.lockedUntil = null;
        row.leaseToken = null;
        row.deliveryAttemptId = null;
        row.lastError = "ACK_TIMEOUT_EXHAUSTED";
      }
    }

    const due = [...this.outbox.values()]
      .filter(
        (r) =>
          (r.status === "pending" && r.nextAttemptAt.getTime() <= now.getTime()) ||
          (r.status === "failed" &&
            r.attempts < maxAttempts &&
            r.nextAttemptAt.getTime() <= now.getTime()) ||
          (r.status === "processing" &&
            r.lockedUntil !== null &&
            r.lockedUntil.getTime() <= now.getTime() &&
            r.attempts < maxAttempts),
      )
      .sort((a, b) => a.nextAttemptAt.getTime() - b.nextAttemptAt.getTime())
      .slice(0, limit);

    const leaseUntil = new Date(now.getTime() + leaseMs);
    for (const row of due) {
      row.status = "processing";
      row.lockedUntil = leaseUntil;
      row.leaseToken = randomUUID();
      row.deliveryAttemptId = randomUUID();
      row.attempts += 1;
    }
    return due.map((r) => ({ ...r }));
  }
  async claimPendingOutboxForRecipient(
    recipientUid: string,
    now: Date,
    limit = 20,
    leaseMs = 15_000,
    maxAttempts = 12,
  ) {
    for (const row of this.outbox.values()) {
      if (
        row.recipientUid === recipientUid &&
        row.status === "processing" &&
        row.lockedUntil !== null &&
        row.lockedUntil.getTime() <= now.getTime() &&
        row.attempts >= maxAttempts
      ) {
        row.status = "failed";
        row.lockedUntil = null;
        row.leaseToken = null;
        row.deliveryAttemptId = null;
        row.lastError = "ACK_TIMEOUT_EXHAUSTED";
      }
    }

    const due = [...this.outbox.values()]
      .filter(
        (r) =>
          r.recipientUid === recipientUid &&
          (r.status === "pending" ||
            (r.status === "failed" && r.attempts < maxAttempts) ||
            (r.status === "processing" &&
              r.lockedUntil !== null &&
              r.lockedUntil.getTime() <= now.getTime() &&
              r.attempts < maxAttempts)),
      )
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .slice(0, limit);
    const leaseUntil = new Date(now.getTime() + leaseMs);
    for (const row of due) {
      row.status = "processing";
      row.lockedUntil = leaseUntil;
      row.leaseToken = randomUUID();
      row.deliveryAttemptId = randomUUID();
      row.attempts += 1;
    }
    return due.map((r) => ({ ...r }));
  }
  async markOutboxDelivered(eventId: string, deliveredAt: Date, leaseToken: string) {
    const row = this.outbox.get(eventId);
    if (!row || row.status !== "processing" || row.leaseToken !== leaseToken) return false;
    row.status = "delivered";
    row.deliveredAt = deliveredAt;
    row.lockedUntil = null;
    row.leaseToken = null;
    row.deliveryAttemptId = null;
    row.lastError = null;
    return true;
  }
  async acknowledgeOutboxByClient(input: {
    eventId: string;
    recipientUid: string;
    deliveryAttemptId: string;
    ackedAt: Date;
  }): Promise<ClientOutboxAckResult> {
    const row = this.outbox.get(input.eventId);
    if (!row) return { ok: false, status: "rejected_not_found" };
    if (row.recipientUid !== input.recipientUid) return { ok: false, status: "rejected_forbidden" };
    if (row.status === "delivered") return { ok: true, status: "already_delivered" };
    if (
      row.status !== "processing" ||
      !row.leaseToken ||
      row.deliveryAttemptId !== input.deliveryAttemptId ||
      !row.lockedUntil ||
      row.lockedUntil.getTime() <= input.ackedAt.getTime()
    ) {
      return { ok: false, status: "rejected_stale_attempt" };
    }
    row.status = "delivered";
    row.deliveredAt = input.ackedAt;
    row.lockedUntil = null;
    row.leaseToken = null;
    row.deliveryAttemptId = null;
    row.lastError = null;
    return { ok: true, status: "delivered" };
  }
  async markOutboxRetry(
    eventId: string,
    errorCode: string,
    nextAttemptAt: Date,
    terminal: boolean,
    leaseToken: string,
    refundAttempt = false,
  ) {
    const row = this.outbox.get(eventId);
    if (!row || row.status !== "processing" || row.leaseToken !== leaseToken) return false;
    row.status = terminal ? "failed" : "pending";
    row.lockedUntil = null;
    row.leaseToken = null;
    row.deliveryAttemptId = null;
    row.nextAttemptAt = nextAttemptAt;
    row.lastError = errorCode;
    if (refundAttempt && !terminal) {
      row.attempts = Math.max(0, row.attempts - 1);
    }
    return true;
  }
  async pruneOutboxEvents(input: {
    deliveredBefore: Date;
    pendingBefore: Date;
    failedBefore?: Date;
  }) {
    let deletedDelivered = 0;
    let deletedExpiredPending = 0;
    let deletedExpiredFailed = 0;
    for (const [key, row] of this.outbox.entries()) {
      if (row.status === "delivered" && row.deliveredAt && row.deliveredAt < input.deliveredBefore) {
        this.outbox.delete(key);
        deletedDelivered += 1;
      } else if (row.status === "pending" && row.createdAt < input.pendingBefore) {
        this.outbox.delete(key);
        deletedExpiredPending += 1;
      } else if (
        input.failedBefore &&
        row.status === "failed" &&
        row.createdAt < input.failedBefore
      ) {
        this.outbox.delete(key);
        deletedExpiredFailed += 1;
      }
      // Actively leased `processing` rows are NEVER deleted.
    }
    return { deletedDelivered, deletedExpiredPending, deletedExpiredFailed };
  }
  /** Mirrors PostgreSQL FK `ON DELETE RESTRICT` on `match_ended_outbox.match_id`. */
  deleteMatchRestricted(matchId: string): { deleted: boolean; blockedByOutbox: boolean } {
    for (const row of this.outbox.values()) {
      if (row.matchId === matchId) {
        return { deleted: false, blockedByOutbox: true };
      }
    }
    return { deleted: this.matches.delete(matchId), blockedByOutbox: false };
  }
}

function createHarness() {
  const users = new Map<string, SocialUserRecord>();
  const settings = new Map<string, PrivacySettingsRecord>();
  const friends = new Set<string>();
  const blocks = new Set<string>();
  const notifications: Array<{ recipientUid: string; type: string; roomCode?: string | null }> = [];

  const seed = (uid: string, nickname: string, patch: Partial<SocialUserRecord> = {}) => {
    const u: SocialUserRecord = {
      id: randomUUID(),
      uid,
      nickname,
      bio: "",
      coverId: "cosmic-orbits",
      avatarJson: null,
      level: 1,
      suspendedAt: null,
      suspendedUntil: null,
      ...patch,
    };
    users.set(uid, u);
    gamesRepo.users.set(uid, { nickname, level: 1, xp: 0 });
    return u;
  };

  const socialRepo = {
    findUserByUid: async (uid: string) => users.get(uid) ?? null,
    findUsersByUids: async (uids: string[]) =>
      uids.map((u) => users.get(u)).filter((u): u is SocialUserRecord => Boolean(u)),
    getPrivacySettings: async (uid: string) => settings.get(uid) ?? DEFAULT_PRIVACY_SETTINGS(uid),
    isBlockedEitherWay: async (a: string, b: string) =>
      blocks.has(`${a}:${b}`) || blocks.has(`${b}:${a}`),
    areFriends: async (a: string, b: string) => {
      const [low, high] = a < b ? [a, b] : [b, a];
      return friends.has(`${low}:${high}`);
    },
    listFriendUids: async (uid: string) =>
      [...friends]
        .filter((k) => k.startsWith(`${uid}:`) || k.endsWith(`:${uid}`))
        .map((k) => {
          const [l, h] = k.split(":") as [string, string];
          return l === uid ? h : l;
        }),
    createNotification: async (input: {
      recipientUid: string;
      type: string;
      roomCode?: string | null;
    }) => {
      notifications.push(input);
      return input;
    },
  } as unknown as SocialRepository;

  const kv = new InMemoryKvStore();
  const inviteRepo = new InMemoryInviteRepo();
  const gamesRepo = new InMemoryGamesRepo();
  const gamesService = new GamesService(gamesRepo, socialRepo);
  const matchEngine = new MatchEngineService();
  const presence = new PresenceService(kv, socialRepo);
  const rooms = new RoomsService(kv, inviteRepo, socialRepo, matchEngine, gamesService);
  // Second independent RoomsService instance simulating a second NestJS pod sharing Redis.
  const roomsInstanceB = new RoomsService(kv, inviteRepo, socialRepo, matchEngine, gamesService);
  const matchmaking = new MatchmakingService(kv, socialRepo, rooms);

  const sessions = new Map<string, AuthContext>();
  const authRepo = {
    findActiveSessionByTokenHash: async (hash: string) => sessions.get(hash) ?? null,
  } as unknown as AuthRepository;

  const rateLimiter: RateLimiter = {
    consume: async () => ({ allowed: true, retryAfterSeconds: 0 }),
  };

  const env = {
    NODE_ENV: "test",
    PORT: 4000,
    HOST: "127.0.0.1",
    DATABASE_URL: "postgresql://u:p@localhost:5432/db",
    REDIS_URL: "redis://localhost:6379",
    SESSION_SECRET: "test-secret-must-be-at-least-32-characters-long",
    ALLOWED_ORIGINS: ["http://localhost:3000"],
    LIVEKIT_URL: "",
    LIVEKIT_API_KEY: "",
    LIVEKIT_API_SECRET: "",
    EMAIL_PROVIDER: "console",
    EMAIL_API_KEY: "",
    EMAIL_FROM: "noreply@example.com",
    STORAGE_ENDPOINT: "",
    STORAGE_BUCKET: "",
    STORAGE_ACCESS_KEY: "",
    STORAGE_SECRET_KEY: "",
    STORAGE_REGION: "auto",
  } as AppEnv;

  const logger = new StructuredLoggerService();
  const infraStatus = new RealtimeInfraStatusService();
  const timerWorkerA = new DistributedTimerService(env, kv, rooms, logger);
  const timerWorkerB = new DistributedTimerService(env, kv, roomsInstanceB, logger);
  const outboxRelay = new OutboxRelayService(env, gamesService, logger);
  const gateway = new RealtimeGateway(
    env,
    authRepo,
    rateLimiter,
    kv,
    presence,
    rooms,
    matchmaking,
    timerWorkerA,
    outboxRelay,
    gamesService,
    logger,
    infraStatus,
  );

  const alice = seed("DV-ALCE-2345", "Alice");
  const bob = seed("DV-BBBB-2345", "Bob");
  const carol = seed("DV-CARL-2345", "Carol");

  const makeFriend = (a: string, b: string) => {
    const [low, high] = a < b ? [a, b] : [b, a];
    friends.add(`${low}:${high}`);
  };
  const makeBlock = (blocker: string, blocked: string) => blocks.add(`${blocker}:${blocked}`);

  return {
    kv,
    inviteRepo,
    gamesRepo,
    gamesService,
    matchEngine,
    presence,
    rooms,
    roomsInstanceB,
    matchmaking,
    timerWorkerA,
    timerWorkerB,
    gateway,
    sessions,
    settings,
    notifications,
    makeFriend,
    makeBlock,
    alice,
    bob,
    carol,
    seed,
  };
}

test("WebSocket handshake enforces Origin, contractVersion, HttpOnly session cookie, and suspension checks", async () => {
  const { gateway, sessions, alice } = createHarness();
  const validToken = "opaque-session-token-123";
  sessions.set(sha256Hex(validToken), {
    user: {
      id: alice.id,
      uid: alice.uid,
      email: "a@test.local",
      role: "player",
      nickname: "Alice",
      avatarJson: null,
      level: 1,
      xp: 0,
      birthDate: new Date("2000-01-01"),
      emailVerifiedAt: new Date(),
      onboardingCompletedAt: new Date(),
      suspendedAt: null,
      suspendedUntil: null,
      suspensionReason: null,
      restrictedScope: null,
      restrictedUntil: null,
      restrictionReason: null,
      mfaEnabled: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    session: {
      id: "sess-1",
      userId: alice.id,
      tokenHash: sha256Hex(validToken),
      reauthValidUntil: null,
      mfaVerifiedAt: null,
      ipAddress: null,
      userAgent: null,
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      createdAt: new Date(),
      lastSeenAt: new Date(),
    },
  });

  assert.deepEqual(
    await gateway.authenticateHandshake({
      headers: { origin: "https://evil.example", cookie: `dv_session=${validToken}` },
      auth: { contractVersion: CONTRACT_VERSION },
    }),
    { ok: false, reason: "ORIGIN_DENIED" },
  );
  assert.deepEqual(
    await gateway.authenticateHandshake({
      headers: { origin: "http://localhost:3000", cookie: `dv_session=${validToken}` },
      auth: { contractVersion: "v999" },
    }),
    { ok: false, reason: "UNSUPPORTED_CONTRACT" },
  );
  assert.deepEqual(
    await gateway.authenticateHandshake({
      headers: { origin: "http://localhost:3000" },
      auth: { contractVersion: CONTRACT_VERSION },
    }),
    { ok: false, reason: "UNAUTHENTICATED" },
  );

  const ok = await gateway.authenticateHandshake({
    headers: { origin: "http://localhost:3000", cookie: `dv_session=${validToken}` },
    auth: { contractVersion: CONTRACT_VERSION },
  });
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.data.uid, alice.uid);

  sessions.get(sha256Hex(validToken))!.user.suspendedAt = new Date();
  assert.deepEqual(
    await gateway.authenticateHandshake({
      headers: { origin: "http://localhost:3000", cookie: `dv_session=${validToken}` },
      auth: { contractVersion: CONTRACT_VERSION },
    }),
    { ok: false, reason: "ACCOUNT_SUSPENDED" },
  );
});

test("Presence tracks multiple sessions, respects showOnlineStatus, and excludes blocked users", async () => {
  const { presence, settings, makeFriend, makeBlock, alice, bob, carol } = createHarness();
  makeFriend(alice.uid, bob.uid);
  makeFriend(alice.uid, carol.uid);
  makeBlock(carol.uid, alice.uid);

  const c1 = await presence.handleConnect(alice.uid, "sock-1");
  assert.deepEqual(c1.recipients, [bob.uid]);
  const c2 = await presence.handleConnect(alice.uid, "sock-2");
  assert.equal(c2.event, null);
  const d1 = await presence.handleDisconnect(alice.uid, "sock-1");
  assert.equal(d1.event, null);
  assert.equal(await presence.getPresenceForViewer(bob.uid, alice.uid), "online");
  assert.equal(await presence.getPresenceForViewer(carol.uid, alice.uid), undefined);

  settings.set(alice.uid, { ...DEFAULT_PRIVACY_SETTINGS(alice.uid), showOnlineStatus: false });
  assert.equal(await presence.getPresenceForViewer(bob.uid, alice.uid), undefined);
  assert.equal((await presence.handleDisconnect(alice.uid, "sock-2")).event, null);
});

test("Atomic CAS prevents two distinct actions with same expectedVersion across two NestJS instances", async () => {
  const { rooms, roomsInstanceB, alice, bob } = createHarness();
  const room = await rooms.createRoom(alice.uid, "tic-tac-toe");
  await rooms.joinRoom(bob.uid, room.code);
  const rA = await rooms.setReady(alice.uid, room.code, true, 2);
  await rooms.setReady(bob.uid, room.code, true, rA.dto.version);
  const started = (await rooms.startMatchFromCountdown(
    room.code,
    undefined,
    new Date(Date.now() + 5_000),
  ))!;
  const matchId = started.match!.id;

  // Two distinct moves sharing expectedVersion sent simultaneously to Instance A & Instance B.
  const [a, b] = await Promise.allSettled([
    rooms.applyMatchAction(alice.uid, {
      code: room.code,
      matchId,
      gameId: "tic-tac-toe",
      expectedVersion: started.version,
      idempotencyKey: randomUUID(),
      action: { type: "ttt_place", cell: 0 },
    }),
    roomsInstanceB.applyMatchAction(alice.uid, {
      code: room.code,
      matchId,
      gameId: "tic-tac-toe",
      expectedVersion: started.version,
      idempotencyKey: randomUUID(),
      action: { type: "ttt_place", cell: 4 },
    }),
  ]);
  assert.equal([a, b].filter((r) => r.status === "fulfilled").length, 1);
  assert.equal([a, b].filter((r) => r.status === "rejected").length, 1);

  const latest = await rooms.getRoomForPlayer(alice.uid, room.code);
  assert.equal(latest.version, started.version + 1);
});

test("Scoped idempotency supports identical replay, rejects payload mismatch, isolates players, and never burns invalid keys", async () => {
  const { rooms, alice, bob } = createHarness();
  const room = await rooms.createRoom(alice.uid, "tic-tac-toe");
  await rooms.joinRoom(bob.uid, room.code);
  const rA = await rooms.setReady(alice.uid, room.code, true, 2);
  await rooms.setReady(bob.uid, room.code, true, rA.dto.version);
  const started = (await rooms.startMatchFromCountdown(
    room.code,
    undefined,
    new Date(Date.now() + 5_000),
  ))!;
  const matchId = started.match!.id;
  const sharedKey = randomUUID();

  // 1. Invalid action (out-of-turn by Bob) MUST NOT burn sharedKey.
  await assert.rejects(
    () =>
      rooms.applyMatchAction(bob.uid, {
        code: room.code,
        matchId,
        gameId: "tic-tac-toe",
        expectedVersion: started.version,
        idempotencyKey: sharedKey,
        action: { type: "ttt_place", cell: 0 },
      }),
    (e: unknown) => e instanceof ApiException && e.code === "NOT_YOUR_TURN",
  );

  // 2. Alice uses the EXACT same key cleanly (cross-player isolation).
  const firstMove = await rooms.applyMatchAction(alice.uid, {
    code: room.code,
    matchId,
    gameId: "tic-tac-toe",
    expectedVersion: started.version,
    idempotencyKey: sharedKey,
    action: { type: "ttt_place", cell: 0 },
  });
  assert.equal(firstMove.replayed, undefined);

  // 3. Same player + same key + IDENTICAL payload returns stored ack without mutating room.
  const replay = await rooms.applyMatchAction(alice.uid, {
    code: room.code,
    matchId,
    gameId: "tic-tac-toe",
    expectedVersion: started.version,
    idempotencyKey: sharedKey,
    action: { type: "ttt_place", cell: 0 },
  });
  assert.equal(replay.replayed, true);
  assert.equal(replay.version, firstMove.version);

  // 4. Same player + same key + DIFFERENT payload returns explicit conflict.
  await assert.rejects(
    () =>
      rooms.applyMatchAction(alice.uid, {
        code: room.code,
        matchId,
        gameId: "tic-tac-toe",
        expectedVersion: started.version,
        idempotencyKey: sharedKey,
        action: { type: "ttt_place", cell: 4 },
      }),
    (e: unknown) => e instanceof ApiException && e.code === "VERSION_CONFLICT",
  );

  // 5. Bob retries valid move with the SAME sharedKey -> succeeds (never poisoned by Alice or own prior invalid move!).
  const bobMove = await rooms.applyMatchAction(bob.uid, {
    code: room.code,
    matchId,
    gameId: "tic-tac-toe",
    expectedVersion: firstMove.version,
    idempotencyKey: sharedKey,
    action: { type: "ttt_place", cell: 3 },
  });
  assert.equal(bobMove.version, firstMove.version + 1);
});

test("Distributed timers claim once across workers, cancel on move, and ignore stale expectedVersion", async () => {
  const { rooms, timerWorkerA, timerWorkerB, kv, alice, bob } = createHarness();
  const room = await rooms.createRoom(alice.uid, "tic-tac-toe");
  await rooms.joinRoom(bob.uid, room.code);
  const rA = await rooms.setReady(alice.uid, room.code, true, 2);
  await rooms.setReady(bob.uid, room.code, true, rA.dto.version);

  // Both workers poll when countdown is due -> ONLY ONE executes startMatchFromCountdown.
  const startedRooms: string[] = [];
  timerWorkerA.start({
    onRoomUpdated: () => {},
    onMatchStarted: (dto) => startedRooms.push(dto.code),
    onMatchEnded: () => {},
  });
  timerWorkerB.start({
    onRoomUpdated: () => {},
    onMatchStarted: (dto) => startedRooms.push(dto.code),
    onMatchEnded: () => {},
  });

  const future = new Date(Date.now() + 5_000);
  await Promise.all([timerWorkerA.pollOnce(future), timerWorkerB.pollOnce(future)]);
  assert.equal(startedRooms.length, 1);

  const live = await rooms.getRoomForPlayer(alice.uid, room.code);
  assert.equal(live.status, "playing");

  // Schedule a stale turn_timeout job at an old version, then verify polling ignores it harmlessly.
  await kv.scheduleTimer({
    jobId: "stale-timer-1",
    type: "turn_timeout",
    roomCode: room.code,
    matchId: live.match!.id,
    expectedVersion: 1, // stale!
    deadlineIso: new Date(Date.now() - 10_000).toISOString(),
    dueAtMs: Date.now() - 1_000,
  });
  await timerWorkerA.pollOnce(new Date(Date.now() + 40_000));
  const afterStale = await rooms.getRoomForPlayer(alice.uid, room.code);
  assert.equal(afterStale.version, live.version);
});

test("Rooms, invites, matchmaking, zero-leak Memory Match, outbox dedupe, and UTC quests work cleanly", async () => {
  const { rooms, matchmaking, gamesRepo, gamesService, kv, makeFriend, makeBlock, alice, bob, carol, seed } =
    createHarness();
  makeFriend(alice.uid, bob.uid);
  makeFriend(alice.uid, carol.uid);

  // Matchmaking skips blocked candidate and preserves original timestamp priority
  const dave = seed("DV-DAVE-2345", "Dave");
  makeBlock(alice.uid, bob.uid);
  makeBlock(bob.uid, dave.uid); // keep Bob & Dave queued separately until Alice arrives
  const t0 = new Date("2026-12-26T12:00:00.000Z");
  await matchmaking.joinQueue(bob.uid, "four-in-a-row", t0);
  await matchmaking.joinQueue(dave.uid, "four-in-a-row", new Date(t0.getTime() + 1_000));
  const paired = await matchmaking.joinQueue(alice.uid, "four-in-a-row", new Date(t0.getTime() + 2_000));
  assert.equal(paired.status, "matched");
  assert.equal(paired.room?.slots.some((s) => s?.player.uid === dave.uid), true);
  // Bob was NOT lost — restored with original enqueue timestamp!
  assert.equal((await kv.getQueueEntry(bob.uid))?.enqueuedAtMs, t0.getTime());
  await rooms.leaveRoom(alice.uid, paired.room!.code);
  await rooms.leaveRoom(dave.uid, paired.room!.code);
  await matchmaking.cancelQueue(bob.uid);

  // Memory Match zero-leakage check + 0-move forfeit is void (0 XP, 0 quest progress)
  const mm = await rooms.createRoom(alice.uid, "memory-match");
  assert.equal(mm.code.length, 6);
  for (const ch of mm.code) assert.ok(ROOM_CODE_ALPHABET.includes(ch));
  await rooms.joinRoom(carol.uid, mm.code);
  const ra = await rooms.setReady(alice.uid, mm.code, true, 2);
  await rooms.setReady(carol.uid, mm.code, true, ra.dto.version);
  const mmStart = (await rooms.startMatchFromCountdown(
    mm.code,
    undefined,
    new Date(Date.now() + 5_000),
  ))!;
  for (const card of mmStart.match!.board) {
    assert.ok(card !== null && typeof card === "object" && "face" in card);
    assert.equal(card.face, null);
  }
  await rooms.leaveRoom(alice.uid, mm.code);
  await rooms.leaveRoom(carol.uid, mm.code);

  // Reconnect-vs-move CAS safety + complete Tic Tac Toe win + outbox eventId dedupe
  const ttt = await rooms.createRoom(alice.uid, "tic-tac-toe");
  await rooms.joinRoom(carol.uid, ttt.code);
  const rtA = await rooms.setReady(alice.uid, ttt.code, true, 2);
  await rooms.setReady(carol.uid, ttt.code, true, rtA.dto.version);
  const s0 = (await rooms.startMatchFromCountdown(
    ttt.code,
    undefined,
    new Date(Date.now() + 5_000),
  ))!;
  const matchId = s0.match!.id;

  const [m1Settled, reconnSettled] = await Promise.allSettled([
    rooms.applyMatchAction(alice.uid, {
      code: ttt.code,
      matchId,
      gameId: "tic-tac-toe",
      expectedVersion: s0.version,
      idempotencyKey: randomUUID(),
      action: { type: "ttt_place", cell: 0 },
    }),
    rooms.joinRoom(carol.uid, ttt.code),
  ]);
  // Reconnect CAS always completes (retries internally); move either commits or cleanly gets VERSION_CONFLICT.
  assert.equal(reconnSettled.status, "fulfilled");
  if (m1Settled.status === "rejected") {
    assert.ok(m1Settled.reason instanceof ApiException && m1Settled.reason.code === "VERSION_CONFLICT");
    const latest = await rooms.getRoomForPlayer(alice.uid, ttt.code);
    await rooms.applyMatchAction(alice.uid, {
      code: ttt.code,
      matchId,
      gameId: "tic-tac-toe",
      expectedVersion: latest.version,
      idempotencyKey: randomUUID(),
      action: { type: "ttt_place", cell: 0 },
    });
  }
  assert.equal((await rooms.getRoomForPlayer(alice.uid, ttt.code)).match!.board[0], 1);

  const cur = await rooms.getRoomForPlayer(alice.uid, ttt.code);
  const m2 = await rooms.applyMatchAction(carol.uid, {
    code: ttt.code,
    matchId,
    gameId: "tic-tac-toe",
    expectedVersion: cur.version,
    idempotencyKey: randomUUID(),
    action: { type: "ttt_place", cell: 3 },
  });
  const m3 = await rooms.applyMatchAction(alice.uid, {
    code: ttt.code,
    matchId,
    gameId: "tic-tac-toe",
    expectedVersion: m2.version,
    idempotencyKey: randomUUID(),
    action: { type: "ttt_place", cell: 1 },
  });
  const m4 = await rooms.applyMatchAction(carol.uid, {
    code: ttt.code,
    matchId,
    gameId: "tic-tac-toe",
    expectedVersion: m3.version,
    idempotencyKey: randomUUID(),
    action: { type: "ttt_place", cell: 4 },
  });
  const win = await rooms.applyMatchAction(alice.uid, {
    code: ttt.code,
    matchId,
    gameId: "tic-tac-toe",
    expectedVersion: m4.version,
    idempotencyKey: randomUUID(),
    action: { type: "ttt_place", cell: 2 },
  });

  // Exact win XP (30 — zero-move Memory Match forfeit did NOT advance play_matches quest!)
  const aliceEnded = win.endedEvents!.find((e) => e.uid === alice.uid)!;
  assert.equal(aliceEnded.event.xpAwardedForYou, MATCH_XP_REWARDS.win);
  assert.ok(aliceEnded.event.eventId);

  // Outbox row was written atomically inside PostgreSQL transaction alongside match & XP.
  const claimNow = new Date();
  const claimedOutbox = await gamesService.claimPendingOutboxForRecipient(
    alice.uid,
    claimNow,
    20,
    15_000,
    12,
  );
  const aliceOutboxItem = claimedOutbox.find((e) => e.eventId === aliceEnded.event.eventId);
  assert.ok(aliceOutboxItem?.leaseToken);
  assert.equal(
    await gamesService.markOutboxDelivered(aliceOutboxItem.eventId, claimNow, aliceOutboxItem.leaseToken),
    true,
  );
  assert.equal(
    (await gamesService.claimPendingOutboxForRecipient(alice.uid, claimNow, 20, 15_000, 12)).some(
      (e) => e.eventId === aliceEnded.event.eventId,
    ),
    false,
  );

  // Duplicate DB finalize returns alreadyFinalized: true with 0 extra XP and 0 new outbox rows
  const xpBefore = gamesRepo.users.get(alice.uid)!.xp;
  const outboxCountBefore = gamesRepo.outbox.size;
  const dup = await gamesRepo.finalizeMatchAtomic({
    matchId,
    roomCode: ttt.code,
    gameId: "tic-tac-toe",
    status: "win",
    outcome: { type: "win", winnerUid: alice.uid, line: [0, 1, 2] },
    winnerUid: alice.uid,
    moveCount: 5,
    startedAt: new Date(),
    endedAt: new Date(),
    players: [
      { userUid: alice.uid, seat: 1, result: "won", score: 1, xpAwarded: 30, playedWithFriend: true },
      { userUid: carol.uid, seat: 2, result: "lost", score: 0, xpAwarded: 10, playedWithFriend: true },
    ],
  });
  assert.equal(dup.alreadyFinalized, true);
  assert.equal(dup.outboxEvents.length, 0);
  assert.equal(gamesRepo.outbox.size, outboxCountBefore);
  assert.equal(gamesRepo.users.get(alice.uid)!.xp, xpBefore);

  // Stale matchmaking queue sweep
  await matchmaking.joinQueue(bob.uid, "memory-match", t0);
  const swept = await matchmaking.sweepTimeouts(
    "memory-match",
    new Date(t0.getTime() + (MATCHMAKING_TTL_SECONDS + 5) * 1_000),
  );
  assert.deepEqual(swept, [bob.uid]);

  // Leaderboard excludes blocked Bob from Alice's circle
  const lb = await gamesService.getLeaderboard(alice.uid, "tic-tac-toe");
  assert.equal(lb.entries.some((e) => e.uid === bob.uid), false);
});

test("Atomic CAS timer consistency: failed CAS preserves timers, move supersedes timer, and restarted worker recovers leased jobs", async () => {
  const { rooms, kv, timerWorkerA, alice, bob } = createHarness();
  const room = await rooms.createRoom(alice.uid, "tic-tac-toe");
  await rooms.joinRoom(bob.uid, room.code);
  const rA = await rooms.setReady(alice.uid, room.code, true, 2);
  await rooms.setReady(bob.uid, room.code, true, rA.dto.version);

  // Countdown timer was committed atomically INSIDE setReady CAS.
  const countdownPtr = kv.timerPointers.get(`${room.code}:countdown`);
  assert.ok(countdownPtr);

  // Failed CAS with stale expectedVersion MUST NOT modify or cancel the active countdown timer.
  const rejected = await kv.casSaveRoom({
    code: room.code,
    expectedVersion: 1, // stale!
    nextRoom: (await kv.getRoom(room.code))!,
    ttlSeconds: 60,
    timerOps: [{ op: "cancel", type: "countdown" }],
  });
  assert.equal(rejected.status, "version_conflict");
  assert.equal(kv.timerPointers.get(`${room.code}:countdown`), countdownPtr);

  // Worker A claims due countdown timer then simulates crash before completing -> lease expires -> Worker B recovers!
  const dueAt = Date.now() + 5_000;
  const leased = await kv.claimDueTimers(dueAt, 10, 10_000);
  assert.equal(leased.length, 1);
  assert.equal(leased[0]?.jobId, countdownPtr);
  // Immediately before lease expires, no other worker can claim it.
  assert.equal((await kv.claimDueTimers(dueAt + 5_000, 10, 10_000)).length, 0);

  // After lease expires, restarted worker claims & starts the match cleanly.
  const startedRooms: string[] = [];
  timerWorkerA.start({
    onRoomUpdated: () => {},
    onMatchStarted: (dto) => startedRooms.push(dto.code),
    onMatchEnded: () => {},
  });
  await timerWorkerA.pollOnce(new Date(dueAt + 11_000));
  assert.deepEqual(startedRooms, [room.code]);

  // Countdown timer was atomically replaced by turn_timeout inside startMatchFromCountdown CAS.
  assert.equal(kv.timerPointers.get(`${room.code}:countdown`), undefined);
  const turnPtr1 = kv.timerPointers.get(`${room.code}:turn_timeout`);
  assert.ok(turnPtr1);

  // Move atomically replaces old turn_timeout pointer with a new job ID.
  const live = await rooms.getRoomForPlayer(alice.uid, room.code);
  await rooms.applyMatchAction(alice.uid, {
    code: room.code,
    matchId: live.match!.id,
    gameId: "tic-tac-toe",
    expectedVersion: live.version,
    idempotencyKey: randomUUID(),
    action: { type: "ttt_place", cell: 0 },
  });
  const turnPtr2 = kv.timerPointers.get(`${room.code}:turn_timeout`);
  assert.ok(turnPtr2 && turnPtr2 !== turnPtr1);
  assert.equal(kv.timerJobs.has(turnPtr1), false);
});

test("Durable PostgreSQL outbox survives crash before emit, retains failed deliveries with backoff, marks delivered only on success, and prunes cleanly", async () => {
  const { gamesRepo, gamesService, alice, bob } = createHarness();
  const logger = new StructuredLoggerService();
  const testEnv = { NODE_ENV: "test" } as AppEnv;
  const relay = new OutboxRelayService(testEnv, gamesService, logger);
  const t0 = new Date("2026-12-27T01:00:00.000Z");
  const matchId = randomUUID();

  // Finalize commits match + 2 durable outbox rows; simulate crash before any Socket.IO emit!
  const fin = await gamesRepo.finalizeMatchAtomic({
    matchId,
    roomCode: "OUT234",
    gameId: "tic-tac-toe",
    status: "win",
    outcome: { type: "win", winnerUid: alice.uid, line: [0, 1, 2] },
    winnerUid: alice.uid,
    moveCount: 5,
    startedAt: t0,
    endedAt: t0,
    players: [
      { userUid: alice.uid, seat: 1, result: "won", score: 1, xpAwarded: 30, playedWithFriend: false },
      { userUid: bob.uid, seat: 2, result: "lost", score: 0, xpAwarded: 10, playedWithFriend: false },
    ],
  });
  assert.equal(fin.outboxEvents.length, 2);

  // Delivery attempt 1: Alice throws network error; Bob is offline (returns false).
  // NEITHER event may be deleted or marked delivered!
  const emittedEnvelopes: Array<{
    uid: string;
    eventId: string;
    deliveryAttemptId: string;
    hasLeaseToken: boolean;
  }> = [];
  let offlinePass = true;
  relay.start(async (uid, envelope) => {
    if (offlinePass && uid === alice.uid) {
      throw new Error("SOCKET_WRITE_FAILED");
    }
    if (offlinePass && uid === bob.uid) {
      return false;
    }
    emittedEnvelopes.push({
      uid,
      eventId: envelope.eventId,
      deliveryAttemptId: envelope.deliveryAttemptId,
      hasLeaseToken: "leaseToken" in envelope || "lease_token" in envelope,
    });
    return true;
  });

  const pass1 = await relay.pollOnce(t0);
  assert.deepEqual(pass1, { emitted: 0, retried: 2 });
  assert.equal(gamesRepo.outbox.size, 2);
  for (const row of gamesRepo.outbox.values()) {
    assert.equal(row.status, "pending");
    assert.equal(row.deliveredAt, null);
    assert.ok(row.nextAttemptAt.getTime() > t0.getTime());
    if (row.recipientUid === bob.uid) {
      // Offline recipient refunds claim attempt (F-06).
      assert.equal(row.attempts, 0);
    } else {
      assert.equal(row.attempts, 1);
    }
  }

  // Delivery attempt 2 (after both Alice's error backoff and Bob's 60s offline backoff expire):
  // emit succeeds -> rows MUST STAY `processing` awaiting client ACK!
  offlinePass = false;
  const emitTime = new Date(t0.getTime() + 65_000);
  const pass2 = await relay.pollOnce(emitTime);
  assert.deepEqual(pass2, { emitted: 2, retried: 0 });
  assert.equal(emittedEnvelopes.length, 2);
  for (const envItem of emittedEnvelopes) {
    assert.equal(envItem.hasLeaseToken, false);
    const row = gamesRepo.outbox.get(envItem.eventId)!;
    assert.equal(row.status, "processing");
    assert.equal(row.deliveredAt, null);
    assert.notEqual(row.leaseToken, envItem.deliveryAttemptId);
  }

  // Valid client ACKs transition rows from `processing` -> `delivered`.
  for (const envItem of emittedEnvelopes) {
    const ack = await gamesService.acknowledgeOutboxByClient({
      eventId: envItem.eventId,
      recipientUid: envItem.uid,
      deliveryAttemptId: envItem.deliveryAttemptId,
      ackedAt: new Date(emitTime.getTime() + 500),
    });
    assert.deepEqual(ack, { ok: true, status: "delivered" });
  }
  for (const row of gamesRepo.outbox.values()) {
    assert.equal(row.status, "delivered");
    assert.ok(row.deliveredAt !== null);
  }

  // Retention pruning deletes old delivered rows while preserving recent ones
  const prunedNone = await gamesRepo.pruneOutboxEvents({
    deliveredBefore: new Date(t0.getTime() + 1_000),
    pendingBefore: new Date(t0.getTime() - 10_000),
  });
  assert.deepEqual(prunedNone, {
    deletedDelivered: 0,
    deletedExpiredPending: 0,
    deletedExpiredFailed: 0,
  });

  const prunedOld = await gamesRepo.pruneOutboxEvents({
    deliveredBefore: new Date(t0.getTime() + 8 * 86_400_000),
    pendingBefore: new Date(t0.getTime() - 10_000),
  });
  assert.deepEqual(prunedOld, {
    deletedDelivered: 2,
    deletedExpiredPending: 0,
    deletedExpiredFailed: 0,
  });
});

test("Redis failure-safety: degraded ZSET preserves authoritative timerIntents, reconciles idempotently, rejects oversized & wrong-type records, and bounds embedded idempotency", async () => {
  const { rooms, kv, timerWorkerA, alice, bob } = createHarness();
  const room = await rooms.createRoom(alice.uid, "tic-tac-toe");
  await rooms.joinRoom(bob.uid, room.code);

  // 1. Oversized room JSON is rejected BEFORE any mutation to authoritative state.
  const cur = await kv.getRoom(room.code);
  assert.ok(cur);
  const oversized = { ...cur, createdAtIso: "x".repeat(MAX_ROOM_RECORD_BYTES + 100) };
  const tooBig = await kv.casSaveRoom({
    code: room.code,
    expectedVersion: cur.version,
    nextRoom: oversized,
    ttlSeconds: 60,
  });
  assert.equal(tooBig.status, "record_too_large");
  assert.equal((await kv.getRoom(room.code))?.version, cur.version);

  // 2. Wrong-type room key & corrupted JSON reject cleanly without overwriting.
  kv.corruptedKeyTypes.add(room.code);
  assert.equal(
    (
      await kv.casSaveRoom({
        code: room.code,
        expectedVersion: cur.version,
        nextRoom: { ...cur, version: cur.version + 1 },
        ttlSeconds: 60,
      })
    ).status,
    "wrong_type",
  );
  kv.corruptedKeyTypes.delete(room.code);

  kv.corruptedRoomJson.add(room.code);
  assert.equal(
    (
      await kv.casSaveRoom({
        code: room.code,
        expectedVersion: cur.version,
        nextRoom: { ...cur, version: cur.version + 1 },
        ttlSeconds: 60,
      })
    ).status,
    "corrupted_room",
  );
  kv.corruptedRoomJson.delete(room.code);

  // 3. Simulate derived timer ZSET failure (e.g. OOM or WRONGTYPE) AFTER authoritative room SET.
  kv.simulateIndexFailure = "OOM_SIMULATED";
  const rA = await rooms.setReady(alice.uid, room.code, true, 2);
  await rooms.setReady(bob.uid, room.code, true, rA.dto.version);

  // Authoritative room state & timerIntents MUST remain intact even though ZSET index is empty!
  const stored = await kv.getRoom(room.code);
  assert.equal(stored?.status, "countdown");
  assert.ok(stored?.timerIntents?.countdown);
  assert.equal(kv.timerPointers.get(`${room.code}:countdown`), undefined);
  assert.equal(kv.timerJobs.size, 0);

  // 4. After Redis pressure recovers, idempotent reconciliation rebuilds missing ZSET entry once.
  kv.simulateIndexFailure = null;
  const rec1 = await timerWorkerA.reconcileOnce();
  assert.equal(rec1.synced, 1);
  assert.ok(kv.timerPointers.get(`${room.code}:countdown`));

  // Duplicate reconciliation is strictly idempotent (no duplicate ZSET/job churn).
  const rec2 = await timerWorkerA.reconcileOnce();
  assert.equal(rec2.synced, 0);
  assert.equal(rec2.skipped, 1);

  // 5. Embedded idempotency recovers from authoritative room record, respects logical expiry, and stays bounded.
  const t0 = new Date(Date.now() + 5_000);
  const started = (await rooms.startMatchFromCountdown(
    room.code,
    undefined,
    t0,
  ))!;
  const matchId = started.match!.id;
  const live = (await kv.getRoom(room.code))!;
  const records: NonNullable<ServerRoomRecord["idempotencyRecords"]> = {};
  for (let i = 0; i < MAX_IDEMPOTENCY_RECORDS + 5; i += 1) {
    records[`${matchId}:${alice.uid}:k-${i}`] = {
      fingerprint: `fp-${i}`,
      responseJson: JSON.stringify({ version: live.version }),
      expiresAtMs: t0.getTime() + 10_000 + i,
    };
  }
  live.idempotencyRecords = records;
  // Save via CAS with 1 expired + 1 live entry test
  const saveSeed = await kv.casSaveRoom({
    code: room.code,
    expectedVersion: live.version,
    nextRoom: live,
    ttlSeconds: 120,
    nowMs: t0.getTime(),
  });
  assert.equal(saveSeed.status, "ok");

  // Re-send an active embedded entry -> recovers stored ack!
  const hit = await kv.casSaveRoom({
    code: room.code,
    expectedVersion: live.version + 999,
    nextRoom: live,
    ttlSeconds: 120,
    nowMs: t0.getTime() + 1_000,
    idempotency: {
      matchId,
      actorUid: alice.uid,
      idempotencyKey: "k-1",
      fingerprint: "fp-1",
      responseJson: "{}",
      ttlSeconds: 300,
    },
  });
  assert.equal(hit.status, "idempotent_hit");

  // After logical expiry passes, the same entry is ignored and normal CAS version checking applies.
  const afterExpiry = await kv.casSaveRoom({
    code: room.code,
    expectedVersion: live.version + 999,
    nextRoom: live,
    ttlSeconds: 120,
    nowMs: t0.getTime() + 60_000,
    idempotency: {
      matchId,
      actorUid: alice.uid,
      idempotencyKey: "k-1",
      fingerprint: "fp-1",
      responseJson: "{}",
      ttlSeconds: 300,
    },
  });
  assert.equal(afterExpiry.status, "version_conflict");

  // Making a real move prunes expired + enforces MAX_IDEMPOTENCY_RECORDS cap.
  await rooms.applyMatchAction(
    alice.uid,
    {
      code: room.code,
      matchId,
      gameId: "tic-tac-toe",
      expectedVersion: live.version,
      idempotencyKey: "real-move",
      action: { type: "ttt_place", cell: 0 },
    },
    t0,
  );
  const afterMove = (await kv.getRoom(room.code))!;
  assert.ok(Object.keys(afterMove.idempotencyRecords ?? {}).length <= MAX_IDEMPOTENCY_RECORDS);
});

test("PostgreSQL outbox policy: lease-token fencing rejects stale workers, preserves processing/failed rows on prune, and restricts parent deletion", async () => {
  const { gamesRepo, gamesService, alice, bob } = createHarness();
  const t0 = new Date("2026-12-27T01:00:00.000Z");
  const matchId = randomUUID();

  await gamesRepo.finalizeMatchAtomic({
    matchId,
    roomCode: "LSE234",
    gameId: "tic-tac-toe",
    status: "win",
    outcome: { type: "win", winnerUid: alice.uid, line: [0, 1, 2] },
    winnerUid: alice.uid,
    moveCount: 5,
    startedAt: t0,
    endedAt: t0,
    players: [
      { userUid: alice.uid, seat: 1, result: "won", score: 1, xpAwarded: 30, playedWithFriend: false },
      { userUid: bob.uid, seat: 2, result: "lost", score: 0, xpAwarded: 10, playedWithFriend: false },
    ],
  });

  // 1. Parent match cannot be deleted while outbox rows exist (ON DELETE RESTRICT contract).
  assert.deepEqual(gamesRepo.deleteMatchRestricted(matchId), {
    deleted: false,
    blockedByOutbox: true,
  });

  // 2. Worker A claims both rows with leaseTokenA.
  const workerAClaim = await gamesService.claimDueOutboxEvents(t0, 10, 15_000, 12);
  assert.equal(workerAClaim.length, 2);
  const rowA = workerAClaim[0]!;
  const rowB = workerAClaim[1]!;
  assert.ok(rowA.leaseToken && rowB.leaseToken);

  // 3. Actively leased `processing` rows are NEVER pruned even with aggressive cutoffs.
  const pruneActive = await gamesService.pruneOutboxEvents({
    deliveredBefore: new Date(t0.getTime() + 365 * 86_400_000),
    pendingBefore: new Date(t0.getTime() + 365 * 86_400_000),
    failedBefore: new Date(t0.getTime() + 365 * 86_400_000),
  });
  assert.deepEqual(pruneActive, {
    deletedDelivered: 0,
    deletedExpiredPending: 0,
    deletedExpiredFailed: 0,
  });

  // 4. Worker A lease expires -> Worker B reclaims rowA & rowB with brand-new leaseTokens.
  const tExpired = new Date(t0.getTime() + 16_000);
  const workerBClaim = await gamesService.claimDueOutboxEvents(tExpired, 10, 15_000, 12);
  assert.equal(workerBClaim.length, 2);
  const bRowA = workerBClaim.find((r) => r.eventId === rowA.eventId)!;
  const bRowB = workerBClaim.find((r) => r.eventId === rowB.eventId)!;
  assert.notEqual(bRowA.leaseToken, rowA.leaseToken);
  assert.notEqual(bRowB.leaseToken, rowB.leaseToken);

  // 5. Worker A late ack & retry MUST be rejected (returns false), leaving Worker B's lease untouched!
  assert.equal(
    await gamesService.markOutboxDelivered(rowA.eventId, tExpired, rowA.leaseToken!),
    false,
  );
  assert.equal(
    await gamesService.markOutboxRetry(rowB.eventId, "STALE_ERR", tExpired, true, rowB.leaseToken!),
    false,
  );
  assert.equal(gamesRepo.outbox.get(rowA.eventId)?.status, "processing");
  assert.equal(gamesRepo.outbox.get(rowB.eventId)?.status, "processing");

  // 6. Worker B succeeds on rowA and marks rowB terminally failed for operator investigation.
  assert.equal(
    await gamesService.markOutboxDelivered(bRowA.eventId, tExpired, bRowA.leaseToken!),
    true,
  );
  assert.equal(
    await gamesService.markOutboxRetry(bRowB.eventId, "MAX_ATTEMPTS", tExpired, true, bRowB.leaseToken!),
    true,
  );

  // 7. Pruning WITHOUT explicit `failedBefore` deletes old delivered rowA but PRESERVES failed rowB!
  const pruneDefault = await gamesService.pruneOutboxEvents({
    deliveredBefore: new Date(t0.getTime() + 10 * 86_400_000),
    pendingBefore: new Date(t0.getTime() + 40 * 86_400_000),
  });
  assert.deepEqual(pruneDefault, {
    deletedDelivered: 1,
    deletedExpiredPending: 0,
    deletedExpiredFailed: 0,
  });
  assert.equal(gamesRepo.outbox.has(rowB.eventId), true);

  // 8. Only explicit operator-approved `failedBefore` deletes aged failed rowB.
  const pruneExplicit = await gamesService.pruneOutboxEvents({
    deliveredBefore: new Date(t0.getTime() + 10 * 86_400_000),
    pendingBefore: new Date(t0.getTime() + 40 * 86_400_000),
    failedBefore: new Date(t0.getTime() + 95 * 86_400_000),
  });
  assert.deepEqual(pruneExplicit, {
    deletedDelivered: 0,
    deletedExpiredPending: 0,
    deletedExpiredFailed: 1,
  });
  assert.deepEqual(gamesRepo.deleteMatchRestricted(matchId), {
    deleted: true,
    blockedByOutbox: false,
  });
});

test("Client delivery ACK lifecycle: emit never marks delivered, lost ACK retries on lease expiry, reconnect replays, wrong/stale/invalid ACKs rejected, multi-device & restart safe", async () => {
  const { gamesRepo, gamesService, kv, presence, rooms, matchmaking, timerWorkerA, alice, bob, carol } =
    createHarness();
  const logger = new StructuredLoggerService();
  const testEnv = {
    NODE_ENV: "test",
    REDIS_URL: "redis://localhost:6379",
    ALLOWED_ORIGINS: ["http://localhost:3000"],
  } as AppEnv;

  // Track explicit server-side markOutboxDelivered invocations (MUST stay 0 across emits!).
  let directMarkDeliveredCalls = 0;
  const origMarkDelivered = gamesRepo.markOutboxDelivered.bind(gamesRepo);
  gamesRepo.markOutboxDelivered = async (...args) => {
    directMarkDeliveredCalls += 1;
    return origMarkDelivered(...args);
  };

  const relayA = new OutboxRelayService(testEnv, gamesService, logger);
  const activeTokens = new Map<string, AuthContext>();
  for (const p of [alice, bob, carol]) {
    const tokHash = sha256Hex(`tok-${p.uid}`);
    activeTokens.set(tokHash, {
      user: {
        id: p.uid,
        uid: p.uid,
        email: `${p.uid.toLowerCase()}@example.com`,
        role: "player",
        nickname: p.nickname,
        avatarJson: null,
        level: p.level,
        xp: 0,
        birthDate: new Date("2000-01-01T00:00:00Z"),
        emailVerifiedAt: new Date(),
        onboardingCompletedAt: new Date(),
        suspendedAt: null,
        suspendedUntil: null,
        suspensionReason: null,
        restrictedScope: null,
        restrictedUntil: null,
        restrictionReason: null,
        mfaEnabled: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      session: {
        id: `sess-${p.uid}`,
        userId: p.uid,
        tokenHash: tokHash,
        reauthValidUntil: null,
        mfaVerifiedAt: null,
        ipAddress: "127.0.0.1",
        userAgent: "test",
        expiresAt: new Date(Date.now() + 60_000),
        revokedAt: null,
        createdAt: new Date(),
        lastSeenAt: new Date(),
      },
    });
  }
  const authRepo = {
    findActiveSessionByTokenHash: async (hash: string) => activeTokens.get(hash) ?? null,
  } as unknown as AuthRepository;
  const rateLimiter: RateLimiter = { consume: async () => ({ allowed: true, retryAfterSeconds: 0 }) };
  const gw = new RealtimeGateway(
    testEnv,
    authRepo,
    rateLimiter,
    kv,
    presence,
    rooms,
    matchmaking,
    timerWorkerA,
    relayA,
    gamesService,
    logger,
    new RealtimeInfraStatusService(),
  );

  const t0 = new Date();
  const matchId = randomUUID();
  await gamesRepo.finalizeMatchAtomic({
    matchId,
    roomCode: "ACK234",
    gameId: "tic-tac-toe",
    status: "win",
    outcome: { type: "win", winnerUid: alice.uid, line: [0, 1, 2] },
    winnerUid: alice.uid,
    moveCount: 5,
    startedAt: t0,
    endedAt: t0,
    players: [
      { userUid: alice.uid, seat: 1, result: "won", score: 1, xpAwarded: 30, playedWithFriend: false },
      { userUid: bob.uid, seat: 2, result: "lost", score: 0, xpAwarded: 10, playedWithFriend: false },
    ],
  });
  const aliceEventId = `match-ended:${matchId}:${alice.uid}`;
  const bobEventId = `match-ended:${matchId}:${bob.uid}`;

  const sent: Array<{ uid: string; eventId: string; deliveryAttemptId: string }> = [];
  relayA.start(async (uid, envelope) => {
    // Verify internal leaseToken is never leaked in the envelope.
    assert.equal("leaseToken" in envelope, false);
    assert.equal("lease_token" in envelope, false);
    sent.push({ uid, eventId: envelope.eventId, deliveryAttemptId: envelope.deliveryAttemptId });
    return true;
  });

  // 1. Emit succeeds, but neither client receives/ACKs -> markOutboxDelivered NEVER called; rows stay `processing`.
  const r1 = await relayA.pollOnce(t0);
  assert.deepEqual(r1, { emitted: 2, retried: 0 });
  assert.equal(directMarkDeliveredCalls, 0);
  assert.equal(gamesRepo.outbox.get(aliceEventId)?.status, "processing");
  assert.equal(gamesRepo.outbox.get(bobEventId)?.status, "processing");
  const aliceAttempt1 = sent.find((s) => s.eventId === aliceEventId)!.deliveryAttemptId;

  // Helper to invoke gateway match:ended_ack as an authenticated user socket.
  const ackAs = (uid: string, payload: unknown) =>
    gw.onMatchEndedAck(
      {
        data: {
          uid,
          sessionId: `sess-${uid}`,
          sessionTokenHash: sha256Hex(`tok-${uid}`),
          nickname: uid,
          emailVerified: true,
          activeRoomCode: null,
        },
        emit: () => {},
        disconnect: () => {},
      } as never,
      payload,
    );

  // 2. Invalid eventId, strict extra fields (recipientUid / leaseToken), and wrong recipient are ALL rejected.
  assert.equal((await ackAs(alice.uid, { eventId: "unknown", deliveryAttemptId: aliceAttempt1 })).ok, false);
  assert.equal(
    (await ackAs(alice.uid, { eventId: aliceEventId, deliveryAttemptId: aliceAttempt1, recipientUid: alice.uid })).ok,
    false,
  );
  assert.equal(
    (await ackAs(alice.uid, { eventId: aliceEventId, deliveryAttemptId: aliceAttempt1, leaseToken: randomUUID() })).ok,
    false,
  );
  const wrongUser = await ackAs(carol.uid, { eventId: aliceEventId, deliveryAttemptId: aliceAttempt1 });
  assert.equal(wrongUser.ok, false);
  if (!wrongUser.ok) assert.equal(wrongUser.error.code, "FORBIDDEN_ROLE");
  assert.equal(gamesRepo.outbox.get(aliceEventId)?.status, "processing");

  // 3. Simulated client received event but ACK was lost -> lease expires -> server restart (fresh relayB) replays via reconnect!
  const tAfterLease = new Date(t0.getTime() + 16_000);
  const relayB = new OutboxRelayService(testEnv, gamesService, logger);
  const replayed: Array<{ uid: string; eventId: string; deliveryAttemptId: string }> = [];
  relayB.start(async (uid, envelope) => {
    replayed.push({ uid, eventId: envelope.eventId, deliveryAttemptId: envelope.deliveryAttemptId });
    return true;
  });

  // Reconnect replay for Alice uses unified claimPendingOutboxForRecipient -> brand-new deliveryAttemptId!
  const aliceReplay = await relayB.dispatchForRecipient(alice.uid, tAfterLease);
  assert.deepEqual(aliceReplay, { emitted: 1, retried: 0 });
  assert.equal(directMarkDeliveredCalls, 0);
  const aliceAttempt2 = replayed.find((r) => r.eventId === aliceEventId)!.deliveryAttemptId;
  assert.notEqual(aliceAttempt2, aliceAttempt1);

  // 4. Stale ACK from Attempt 1 MUST be rejected and leave Attempt 2 active!
  const staleAck = await ackAs(alice.uid, { eventId: aliceEventId, deliveryAttemptId: aliceAttempt1 });
  assert.equal(staleAck.ok, false);
  if (!staleAck.ok) assert.equal(staleAck.error.code, "VERSION_CONFLICT");
  assert.equal(gamesRepo.outbox.get(aliceEventId)?.status, "processing");
  assert.equal(gamesRepo.outbox.get(aliceEventId)?.deliveryAttemptId, aliceAttempt2);

  // 5. Valid ACK from Device 1 marks Alice's event delivered; duplicate/Device 2 ACK is harmless (`already_delivered`).
  const device1Ack = await ackAs(alice.uid, { eventId: aliceEventId, deliveryAttemptId: aliceAttempt2 });
  assert.equal(device1Ack.ok, true);
  if (device1Ack.ok) assert.equal(device1Ack.data.status, "delivered");
  assert.equal(gamesRepo.outbox.get(aliceEventId)?.status, "delivered");

  const device2Ack = await ackAs(alice.uid, { eventId: aliceEventId, deliveryAttemptId: aliceAttempt2 });
  assert.equal(device2Ack.ok, true);
  if (device2Ack.ok) assert.equal(device2Ack.data.status, "already_delivered");

  // 6. Exhausted ACK timeouts on Bob stop retrying cleanly after OUTBOX_MAX_ATTEMPTS -> status = 'failed'.
  let clock = tAfterLease;
  for (let i = 0; i < 12; i += 1) {
    await relayB.pollOnce(clock);
    clock = new Date(clock.getTime() + 16_000);
  }
  assert.equal(gamesRepo.outbox.get(bobEventId)?.status, "failed");
  assert.equal(gamesRepo.outbox.get(bobEventId)?.lastError, "ACK_TIMEOUT_EXHAUSTED");
  assert.equal(directMarkDeliveredCalls, 0);
});

test("F-03: reconcileOnce iterates beyond 500 rooms using cursor-complete SCAN batches and heals missing pointers", async () => {
  const { kv, timerWorkerA, alice } = createHarness();
  const totalRooms = 650;
  const nowIso = new Date().toISOString();
  const targetCode = "R00625";

  for (let i = 0; i < totalRooms; i += 1) {
    const code = `R${String(i).padStart(5, "0")}`;
    const job: DistributedTimerJob = {
      jobId: randomUUID(),
      type: "turn_timeout",
      roomCode: code,
      matchId: randomUUID(),
      expectedVersion: 2,
      deadlineIso: nowIso,
      dueAtMs: Date.now() + 30_000,
    };
    const isTarget = code === targetCode;
    kv.rooms.set(code, {
      code,
      gameId: "tic-tac-toe",
      hostUid: alice.uid,
      version: 2,
      status: "playing",
      slots: [
        isTarget
          ? {
              player: { uid: alice.uid, nickname: alice.nickname ?? "Alice", avatar: alice.avatarJson!, level: 1 },
              ready: true,
              connected: true,
              wantsRematch: false,
              disconnectedAtIso: null,
            }
          : null,
        null,
      ],
      match: null,
      deadlineIso: nowIso,
      timerIntents: { turn_timeout: job },
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    });
    // Simulate room #625 having lost BOTH its derived timer ZSET entry AND its active-room pointer.
    if (!isTarget) {
      await kv.scheduleTimer(job);
    }
  }

  const res = await timerWorkerA.reconcileOnce(100);
  assert.equal(res.scanned, totalRooms);
  assert.equal(res.synced, 1);
  assert.equal(res.skipped, totalRooms - 1);
  assert.equal(res.pointersHealed, 1);
  assert.equal(await kv.getUserActiveRoom(alice.uid), targetCode);
  assert.ok(kv.timerPointers.get(`${targetCode}:turn_timeout`));
});

test("F-04: active Socket.IO commands fail closed and disconnect when session is revoked, suspended, or auth DB errors", async () => {
  const { gateway, sessions, alice } = createHarness();
  const rawToken = "active-ws-token-f04";
  const tokenHash = sha256Hex(rawToken);
  const authCtx: AuthContext = {
    user: {
      id: alice.uid,
      uid: alice.uid,
      email: "alice@example.com",
      role: "player",
      nickname: alice.nickname,
      avatarJson: null,
      level: 1,
      xp: 0,
      birthDate: new Date("2000-01-01T00:00:00Z"),
      emailVerifiedAt: new Date(),
      onboardingCompletedAt: new Date(),
      suspendedAt: null,
      suspendedUntil: null,
      suspensionReason: null,
      restrictedScope: null,
      restrictedUntil: null,
      restrictionReason: null,
      mfaEnabled: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    session: {
      id: "sess-f04",
      userId: alice.uid,
      tokenHash,
      reauthValidUntil: null,
      mfaVerifiedAt: null,
      ipAddress: "127.0.0.1",
      userAgent: "test",
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      createdAt: new Date(),
      lastSeenAt: new Date(),
    },
  };
  sessions.set(tokenHash, authCtx);

  let disconnected = 0;
  const emitted: Array<{ event: string; payload: unknown }> = [];
  const fakeSocket = {
    id: "sock-f04",
    data: {
      uid: alice.uid,
      sessionId: "sess-f04",
      sessionTokenHash: tokenHash,
      nickname: alice.nickname,
      emailVerified: true,
      activeRoomCode: null,
    },
    emit: (event: string, payload: unknown) => {
      emitted.push({ event, payload });
    },
    disconnect: () => {
      disconnected += 1;
    },
  };

  // Active session works
  assert.equal((await gateway.onHeartbeat(fakeSocket as never)).ok, true);

  // Revoked session (zero Pub/Sub message delivered) MUST fail closed & disconnect on heartbeat and cancel!
  sessions.delete(tokenHash);
  const hbRevoked = await gateway.onHeartbeat(fakeSocket as never);
  assert.equal(hbRevoked.ok, false);
  if (!hbRevoked.ok) assert.equal(hbRevoked.error.code, "UNAUTHENTICATED");
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(disconnected, 1);
  assert.equal(emitted[0]?.event, "system:session_revoked");

  const cancelRevoked = await gateway.onMatchmakingCancel(fakeSocket as never);
  assert.equal(cancelRevoked.ok, false);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(disconnected, 2);

  // Newly suspended account MUST fail closed & disconnect immediately
  sessions.set(tokenHash, {
    ...authCtx,
    user: { ...authCtx.user, suspendedAt: new Date(), suspendedUntil: null },
  });
  const roomCreateSuspended = await gateway.onRoomCreate(fakeSocket as never, { gameId: "tic-tac-toe" });
  assert.equal(roomCreateSuspended.ok, false);
  if (!roomCreateSuspended.ok) assert.equal(roomCreateSuspended.error.code, "ACCOUNT_SUSPENDED");
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(disconnected, 3);

  // Auth DB outage MUST fail closed with INTERNAL_ERROR and NOT run the protected command
  const origLookup = (gateway as unknown as { authRepo: AuthRepository }).authRepo.findActiveSessionByTokenHash;
  (gateway as unknown as { authRepo: AuthRepository }).authRepo.findActiveSessionByTokenHash = async () => {
    throw new Error("PG_CONNECTION_LOST");
  };
  try {
    const dbErrHb = await gateway.onHeartbeat(fakeSocket as never);
    assert.equal(dbErrHb.ok, false);
    if (!dbErrHb.ok) assert.equal(dbErrHb.error.code, "INTERNAL_ERROR");

    const dbErrCreate = await gateway.onRoomCreate(fakeSocket as never, { gameId: "tic-tac-toe" });
    assert.equal(dbErrCreate.ok, false);
    if (!dbErrCreate.ok) assert.equal(dbErrCreate.error.code, "INTERNAL_ERROR");
  } finally {
    (gateway as unknown as { authRepo: AuthRepository }).authRepo.findActiveSessionByTokenHash = origLookup;
  }
});

test("F-06: offline recipients never exhaust the connected-delivery ACK retry budget and still receive on reconnect", async () => {
  const { gamesRepo, gamesService, alice, bob } = createHarness();
  const logger = new StructuredLoggerService();
  const testEnv = { NODE_ENV: "test", REDIS_URL: "redis://localhost:6379" } as AppEnv;
  const relay = new OutboxRelayService(testEnv, gamesService, logger);

  const t0 = new Date();
  const matchId = randomUUID();
  await gamesRepo.finalizeMatchAtomic({
    matchId,
    roomCode: "OFF234",
    gameId: "tic-tac-toe",
    status: "win",
    outcome: { type: "win", winnerUid: alice.uid, line: [0, 1, 2] },
    winnerUid: alice.uid,
    moveCount: 5,
    startedAt: t0,
    endedAt: t0,
    players: [
      { userUid: alice.uid, seat: 1, result: "won", score: 1, xpAwarded: 30, playedWithFriend: false },
      { userUid: bob.uid, seat: 2, result: "lost", score: 0, xpAwarded: 10, playedWithFriend: false },
    ],
  });
  const aliceEventId = `match-ended:${matchId}:${alice.uid}`;
  let isAliceOnline = false;
  relay.start(async (uid) => uid === alice.uid && isAliceOnline);

  // Poll 15 times (> OUTBOX_MAX_ATTEMPTS = 12) while Alice is offline.
  let clock = t0;
  for (let i = 0; i < 15; i += 1) {
    await relay.pollOnce(clock);
    clock = new Date(clock.getTime() + 65_000);
  }
  const aliceRow = gamesRepo.outbox.get(aliceEventId)!;
  assert.equal(aliceRow.status, "pending");
  assert.equal(aliceRow.attempts, 0);
  assert.equal(aliceRow.lastError, "RECIPIENT_OFFLINE");

  // When Alice finally reconnects, dispatchForRecipient claims it with full fresh budget (attempts = 1)!
  isAliceOnline = true;
  const replay = await relay.dispatchForRecipient(alice.uid, clock);
  assert.deepEqual(replay, { emitted: 1, retried: 0 });
  assert.equal(gamesRepo.outbox.get(aliceEventId)?.status, "processing");
  assert.equal(gamesRepo.outbox.get(aliceEventId)?.attempts, 1);
});

test("F-14: invalid_input maps to 500 INTERNAL_ERROR and stale active-room pointers are cleaned up on createRoom", async () => {
  const { kv, rooms, alice, bob } = createHarness();
  const created = await rooms.createRoom(alice.uid, "tic-tac-toe");
  await rooms.joinRoom(bob.uid, created.code);

  // Simulate Lua returning `invalid_input`: must throw 500 INTERNAL_ERROR, NOT 409 VERSION_CONFLICT!
  let casCalls = 0;
  const origCas = kv.casSaveRoom.bind(kv);
  kv.casSaveRoom = async () => {
    casCalls += 1;
    return { status: "invalid_input" };
  };
  await assert.rejects(
    () => rooms.selectGame(alice.uid, created.code, "four-in-a-row", created.version + 1),
    (err: unknown) => err instanceof ApiException && err.getStatus() === 500 && err.code === "INTERNAL_ERROR",
  );
  assert.equal(casCalls, 1);
  kv.casSaveRoom = origCas;

  // Simulate stale dv:user:room:<alice> pointing to a live room where Alice is NOT seated anymore.
  const room = (await kv.getRoom(created.code))!;
  room.slots[0] = null;
  kv.rooms.set(created.code, room);
  await kv.setUserActiveRoom(alice.uid, created.code);
  const recreated = await rooms.createRoom(alice.uid, "tic-tac-toe");
  assert.notEqual(recreated.code, created.code);
  assert.equal(await kv.getUserActiveRoom(alice.uid), recreated.code);
});

test("HTTP room invites persist roomCode on notifications and emit room:invite_received", async () => {
  const { rooms, alice, bob, notifications, makeFriend } = createHarness();
  makeFriend(alice.uid, bob.uid);
  const created = await rooms.createRoom(alice.uid, "tic-tac-toe");
  const emitted: Array<{ targetUid: string; roomCode: string }> = [];
  const fakeGateway = {
    emitRoomInviteReceived(targetUid: string, invite: { roomCode: string }) {
      emitted.push({ targetUid, roomCode: invite.roomCode });
    },
  } as unknown as RealtimeGateway;

  const controller = new RoomsController(rooms, fakeGateway);
  const invite = await controller.invite(
    { auth: { user: { uid: alice.uid } } } as never,
    created.code,
    { targetUid: bob.uid },
  );

  assert.equal(invite.roomCode, created.code);
  assert.deepEqual(emitted, [{ targetUid: bob.uid, roomCode: created.code }]);
  const notif = notifications.find(
    (n) => n.recipientUid === bob.uid && n.type === "room_invite",
  );
  assert.equal(notif?.roomCode, created.code);
});

test("vs-Bot room seats DuoBot, blocks joins/invites, executes bot_move, awards capped XP, excludes rankings, and deletes room on leave", async () => {
  const { kv, rooms, gamesRepo, alice, bob } = createHarness();
  const t0 = new Date("2026-12-31T10:00:00.000Z");

  // 1. Create Hard Tic Tac Toe bot room
  const botRoom = await rooms.createRoom(alice.uid, "tic-tac-toe", t0, "hard");
  assert.equal(botRoom.botDifficulty, "hard");
  assert.equal(botRoom.slots[1]?.player.uid, BOT_PLAYER_UID);
  assert.equal(botRoom.slots[1]?.ready, true);
  assert.equal(botRoom.slots[1]?.wantsRematch, true);
  assert.equal((await kv.getRoom(botRoom.code))?.voiceStatus, "revoked");

  // 2. Rejects third player join & friend invites
  await assert.rejects(
    () => rooms.joinRoom(bob.uid, botRoom.code, t0),
    (err: unknown) => err instanceof ApiException && err.code === "ROOM_FULL",
  );
  await assert.rejects(
    () => rooms.sendInvite(alice.uid, botRoom.code, bob.uid, t0),
    (err: unknown) => err instanceof ApiException && err.code === "INVALID_STATE_TRANSITION",
  );

  // 3. Ready starts countdown immediately; countdown transitions to playing
  const readyRes = await rooms.setReady(alice.uid, botRoom.code, true, botRoom.version, t0);
  assert.equal(readyRes.startCountdown, true);
  const started = await rooms.startMatchFromCountdown(
    botRoom.code,
    readyRes.dto.version,
    new Date(t0.getTime() + 3_500),
  );
  assert.ok(started?.match);
  assert.equal(started.match.turnUid, alice.uid);

  // 4. Alice places center -> server schedules bot_move -> executeBotMove responds authoritatively
  const move1 = await rooms.applyMatchAction(
    alice.uid,
    {
      code: botRoom.code,
      matchId: started.match.id,
      gameId: "tic-tac-toe",
      expectedVersion: started.version,
      idempotencyKey: randomUUID(),
      action: { type: "ttt_place", cell: 4 },
    },
    new Date(t0.getTime() + 4_000),
  );
  assert.ok(move1.dto?.match);
  assert.equal(move1.dto.match.turnUid, BOT_PLAYER_UID);
  const botStep = await rooms.executeBotMove(
    botRoom.code,
    move1.version,
    new Date(t0.getTime() + 4_600),
  );
  assert.ok(botStep?.dto.match);
  assert.equal(botStep.dto.match.turnUid, alice.uid);

  // 5. Leaving bot room closes/deletes it immediately (no orphaned DuoBot room)
  const leaveRes = await rooms.leaveRoom(alice.uid, botRoom.code, new Date(t0.getTime() + 5_000));
  assert.equal(leaveRes.room, null);
  assert.equal(leaveRes.forfeited, true);
  assert.equal(await kv.getUserActiveRoom(alice.uid), null);

  // 6. Rankings stats exclude bot matches; match history includes DuoBot
  assert.equal(gamesRepo.stats.size, 0);
  const history = await gamesRepo.listMatchHistory(alice.uid);
  assert.equal(history.items.length, 1);
  assert.equal(history.items[0]?.opponentUid, BOT_PLAYER_UID);
  assert.equal(history.items[0]?.opponentName, BOT_DISPLAY_NAMES.hard);

  // 7. Memory Match botMemory stays strictly server-side (never exposed in RoomStateDTO)
  const memRoom = await rooms.createRoom(alice.uid, "memory-match", t0, "medium");
  const memReady = await rooms.setReady(alice.uid, memRoom.code, true, memRoom.version, t0);
  const memStart = await rooms.startMatchFromCountdown(
    memRoom.code,
    memReady.dto.version,
    new Date(t0.getTime() + 3_500),
  );
  assert.ok(memStart?.match);
  const memFlip = await rooms.applyMatchAction(
    alice.uid,
    {
      code: memRoom.code,
      matchId: memStart.match.id,
      gameId: "memory-match",
      expectedVersion: memStart.version,
      idempotencyKey: randomUUID(),
      action: { type: "memory_flip", index: 0 },
    },
    new Date(t0.getTime() + 4_000),
  );
  assert.equal("botMemory" in (memFlip.dto?.match ?? {}), false);
  const rawMem = await kv.getRoom(memRoom.code);
  assert.ok(rawMem?.match?.botMemory && 0 in rawMem.match.botMemory);

  // 8. Daily 150 XP cap enforced atomically across bot finalizations
  const capDate = new Date("2026-12-31T12:00:00.000Z");
  let totalCapDayXp = 0;
  for (let i = 0; i < 6; i += 1) {
    const res = await gamesRepo.finalizeMatchAtomic({
      matchId: randomUUID(),
      roomCode: "BOTCAP",
      gameId: "tic-tac-toe",
      status: "win",
      outcome: { type: "win", winnerUid: alice.uid },
      winnerUid: alice.uid,
      moveCount: 5,
      isBot: true,
      botDifficulty: "hard",
      startedAt: capDate,
      endedAt: capDate,
      players: [
        {
          userUid: alice.uid,
          seat: 1,
          result: "won",
          score: 0,
          xpAwarded: 25,
          playedWithFriend: false,
        },
      ],
    });
    totalCapDayXp += res.players[0]?.xpAwarded ?? 0;
  }
  assert.ok(totalCapDayXp <= DAILY_BOT_XP_CAP);

  const seventh = await gamesRepo.finalizeMatchAtomic({
    matchId: randomUUID(),
    roomCode: "BOTCAP",
    gameId: "tic-tac-toe",
    status: "win",
    outcome: { type: "win", winnerUid: alice.uid },
    winnerUid: alice.uid,
    moveCount: 5,
    isBot: true,
    botDifficulty: "hard",
    startedAt: capDate,
    endedAt: capDate,
    players: [
      {
        userUid: alice.uid,
        seat: 1,
        result: "won",
        score: 0,
        xpAwarded: 25,
        playedWithFriend: false,
      },
    ],
  });
  assert.equal(seventh.players[0]?.xpAwarded, 0);
  assert.equal(seventh.players[0]?.botXpCapped, true);
  assert.equal(seventh.players[0]?.botDailyXpRemaining, 0);
  assert.equal(seventh.outboxEvents[0]?.event.botXpCapped, true);
});
