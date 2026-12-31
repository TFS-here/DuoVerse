import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import {
  BOT_DISPLAY_NAMES,
  BOT_PLAYER_UID,
  type AvatarConfigDTO,
  type BotDifficulty,
  type MatchEndedEventDTO,
} from "@duoverse/contracts";
import { applyXpGain, DAILY_BOT_XP_CAP } from "@duoverse/game-engines";
import { PrismaService } from "../database/prisma.service";
import { encodeCursor, type KeysetCursor } from "../social/social.constants";
import {
  DAILY_QUEST_DEFINITIONS,
  fromDbGameId,
  getUtcDateKey,
  toDbGameId,
} from "./games.constants";
import type {
  ClientOutboxAckResult,
  DailyQuestProgressRecord,
  FinalizedPlayerOutcome,
  FinalizeMatchInput,
  FinalizeMatchResult,
  GameId,
  GamesRepository,
  MatchEndedOutboxItem,
  MatchHistoryRow,
  PlayerGameStatRecord,
  StoredMatchRecord,
} from "./games.types";

function mapOutboxRow(row: {
  id: string;
  eventId: string;
  matchId: string;
  recipientUid: string;
  payloadJson: unknown;
  status: "pending" | "processing" | "delivered" | "failed";
  attempts: number;
  nextAttemptAt: Date;
  lockedUntil: Date | null;
  leaseToken: string | null;
  deliveryAttemptId: string | null;
  lastError: string | null;
  createdAt: Date;
  deliveredAt: Date | null;
}): MatchEndedOutboxItem {
  return {
    id: row.id,
    eventId: row.eventId,
    matchId: row.matchId,
    recipientUid: row.recipientUid,
    event: row.payloadJson as MatchEndedEventDTO,
    status: row.status,
    attempts: row.attempts,
    nextAttemptAt: row.nextAttemptAt,
    lockedUntil: row.lockedUntil,
    leaseToken: row.leaseToken,
    deliveryAttemptId: row.deliveryAttemptId,
    lastError: row.lastError,
    createdAt: row.createdAt,
    deliveredAt: row.deliveredAt,
  };
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

class MatchAlreadyFinalizedSentinel extends Error {
  constructor() {
    super("MATCH_ALREADY_FINALIZED");
  }
}

@Injectable()
export class PrismaGamesRepository implements GamesRepository {
  constructor(private readonly prisma: PrismaService) {}

  async finalizeMatchAtomic(input: FinalizeMatchInput): Promise<FinalizeMatchResult> {
    const dbGameId = toDbGameId(input.gameId);
    const utcDate = getUtcDateKey(input.endedAt);

    try {
      return await this.prisma.$transaction(async (tx) => {
        // Advisory-lock player UID(s) in canonical order so XP / quest / stats updates never race.
        const sortedUids = [...new Set(input.players.map((p) => p.userUid))].sort();
        for (const uid of sortedUids) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`progression:${uid}`}, 0))`;
        }

        const existing = await tx.match.findUnique({ where: { id: input.matchId } });
        if (existing) {
          throw new MatchAlreadyFinalizedSentinel();
        }

        const isBot = Boolean(input.isBot);
        const botDifficulty = isBot ? (input.botDifficulty ?? null) : null;

        await tx.match.create({
          data: {
            id: input.matchId,
            roomCode: input.roomCode,
            gameId: dbGameId,
            status: input.status,
            winnerUid: input.winnerUid,
            moveCount: Math.max(0, input.moveCount),
            xpFinalized: true,
            isBot,
            botDifficulty,
            startedAt: input.startedAt,
            endedAt: input.endedAt,
          },
        });

        const outcomes: FinalizedPlayerOutcome[] = [];
        const outboxEvents: MatchEndedOutboxItem[] = [];
        const isVoid = input.status === "void";
        const startOfUtcDay = new Date(
          Date.UTC(
            input.endedAt.getUTCFullYear(),
            input.endedAt.getUTCMonth(),
            input.endedAt.getUTCDate(),
            0,
            0,
            0,
            0,
          ),
        );

        for (const p of input.players) {
          const rawMatchXp = isVoid ? 0 : Math.max(0, Math.floor(p.xpAwarded));
          let remainingBefore = Number.POSITIVE_INFINITY;
          let baseXp = rawMatchXp;
          let botXpCapped = false;

          if (isBot && !isVoid) {
            const agg = await tx.matchPlayer.aggregate({
              _sum: { xpAwarded: true },
              where: {
                userUid: p.userUid,
                match: {
                  isBot: true,
                  endedAt: { gte: startOfUtcDay },
                },
              },
            });
            const usedToday = agg._sum.xpAwarded ?? 0;
            remainingBefore = Math.max(0, DAILY_BOT_XP_CAP - usedToday);
            baseXp = Math.min(rawMatchXp, remainingBefore);
            botXpCapped = baseXp < rawMatchXp || remainingBefore === 0;
          }

          let totalXpAwarded = baseXp;
          let questBonusXp = 0;

          if (!isVoid) {
            // Rankings leaderboard stays strictly PvP-only.
            if (!isBot) {
              const winDelta = p.result === "won" ? 1 : 0;
              const drawDelta = p.result === "draw" ? 1 : 0;
              const lossDelta = p.result === "lost" ? 1 : 0;
              await tx.playerGameStats.upsert({
                where: { userUid_gameId: { userUid: p.userUid, gameId: dbGameId } },
                create: {
                  userUid: p.userUid,
                  gameId: dbGameId,
                  wins: winDelta,
                  draws: drawDelta,
                  losses: lossDelta,
                },
                update: {
                  wins: { increment: winDelta },
                  draws: { increment: drawDelta },
                  losses: { increment: lossDelta },
                },
              });
            }

            // Advance UTC daily quests only for valid, non-void matches.
            // Bot matches exclude `play_with_friend` and never claim bonuses that would exceed the daily bot XP cap.
            let remainingForQuests = isBot
              ? Math.max(0, remainingBefore - totalXpAwarded)
              : Number.POSITIVE_INFINITY;

            for (const def of DAILY_QUEST_DEFINITIONS) {
              let delta = 0;
              if (def.key === "play_matches") delta = 1;
              if (def.key === "win_match" && p.result === "won") delta = 1;
              if (def.key === "play_with_friend" && !isBot && p.playedWithFriend) delta = 1;
              if (delta <= 0) continue;

              const currentQuest = await tx.dailyQuestProgress.findUnique({
                where: {
                  userUid_utcDate_questKey: {
                    userUid: p.userUid,
                    utcDate,
                    questKey: def.key,
                  },
                },
              });

              const nextProgress = Math.min(def.target, (currentQuest?.progress ?? 0) + delta);
              const wouldComplete =
                !(currentQuest?.rewardClaimed ?? false) && nextProgress >= def.target;

              if (isBot && wouldComplete && remainingForQuests < def.xpReward) {
                continue;
              }

              if (wouldComplete) {
                questBonusXp += def.xpReward;
                if (isBot) {
                  remainingForQuests -= def.xpReward;
                }
              }

              await tx.dailyQuestProgress.upsert({
                where: {
                  userUid_utcDate_questKey: {
                    userUid: p.userUid,
                    utcDate,
                    questKey: def.key,
                  },
                },
                create: {
                  userUid: p.userUid,
                  utcDate,
                  questKey: def.key,
                  progress: nextProgress,
                  target: def.target,
                  xpReward: def.xpReward,
                  rewardClaimed: wouldComplete,
                  claimedAt: wouldComplete ? input.endedAt : null,
                },
                update: {
                  progress: nextProgress,
                  ...(wouldComplete
                    ? { rewardClaimed: true, claimedAt: input.endedAt }
                    : {}),
                },
              });
            }
          }

          totalXpAwarded += questBonusXp;
          const botDailyXpRemaining =
            isBot && Number.isFinite(remainingBefore)
              ? Math.max(0, remainingBefore - totalXpAwarded)
              : undefined;

          const userRow = await tx.user.findUnique({
            where: { uid: p.userUid },
            select: { id: true, level: true, xp: true },
          });

          const nextProg = applyXpGain(
            userRow?.level ?? 1,
            userRow?.xp ?? 0,
            totalXpAwarded,
          );

          if (userRow && totalXpAwarded > 0) {
            await tx.user.update({
              where: { id: userRow.id },
              data: { level: nextProg.level, xp: nextProg.xp },
            });
          }

          await tx.matchPlayer.create({
            data: {
              matchId: input.matchId,
              userUid: p.userUid,
              seat: p.seat,
              result: p.result,
              score: Math.max(0, p.score),
              xpAwarded: totalXpAwarded,
              xpGrantedAt: totalXpAwarded > 0 ? input.endedAt : null,
            },
          });

          outcomes.push({
            userUid: p.userUid,
            xpAwarded: totalXpAwarded,
            newLevel: nextProg.level,
            newXp: nextProg.xp,
            leveledUp: nextProg.leveledUp,
            questBonusXp,
            ...(isBot
              ? {
                  botXpCapped,
                  ...(botDailyXpRemaining !== undefined ? { botDailyXpRemaining } : {}),
                }
              : {}),
          });

          // Durable transactional outbox insert — committed atomically with match, stats, quests & XP.
          const eventId = `match-ended:${input.matchId}:${p.userUid}`;
          const payload: MatchEndedEventDTO = {
            eventId,
            code: input.roomCode,
            matchId: input.matchId,
            outcome: input.outcome,
            xpAwardedForYou: totalXpAwarded,
            newLevel: nextProg.level,
            newXp: nextProg.xp,
            ...(isBot
              ? {
                  botXpCapped,
                  ...(botDailyXpRemaining !== undefined ? { botDailyXpRemaining } : {}),
                }
              : {}),
          };
          const outboxRow = await tx.matchEndedOutbox.create({
            data: {
              eventId,
              matchId: input.matchId,
              recipientUid: p.userUid,
              payloadJson: payload as unknown as Prisma.InputJsonValue,
              status: "pending",
              attempts: 0,
              nextAttemptAt: input.endedAt,
            },
          });
          outboxEvents.push(mapOutboxRow(outboxRow));
        }

        return { alreadyFinalized: false, players: outcomes, outboxEvents };
      });
    } catch (error) {
      if (error instanceof MatchAlreadyFinalizedSentinel || isUniqueViolation(error)) {
        const players = await this.prisma.matchPlayer.findMany({
          where: { matchId: input.matchId },
          include: { user: { select: { level: true, xp: true } } },
        });
        return {
          alreadyFinalized: true,
          players: players.map((mp) => ({
            userUid: mp.userUid,
            xpAwarded: mp.xpAwarded,
            newLevel: mp.user.level,
            newXp: mp.user.xp,
            leveledUp: false,
            questBonusXp: 0,
          })),
          // Never create or re-emit outbox events on duplicate finalization.
          outboxEvents: [],
        };
      }
      throw error;
    }
  }

  async findMatchById(matchId: string): Promise<StoredMatchRecord | null> {
    const row = await this.prisma.match.findUnique({
      where: { id: matchId },
      include: { players: { orderBy: { seat: "asc" } } },
    });
    if (!row) return null;
    return {
      id: row.id,
      roomCode: row.roomCode,
      gameId: fromDbGameId(row.gameId),
      status: row.status,
      winnerUid: row.winnerUid,
      moveCount: row.moveCount,
      xpFinalized: row.xpFinalized,
      startedAt: row.startedAt,
      endedAt: row.endedAt,
      players: row.players.map((p) => ({
        userUid: p.userUid,
        seat: p.seat,
        result: p.result,
        score: p.score,
        xpAwarded: p.xpAwarded,
      })),
    };
  }

  async listMatchHistory(
    userUid: string,
    limit: number,
    cursor: KeysetCursor | null,
  ): Promise<{ items: MatchHistoryRow[]; nextCursor: string | null }> {
    const cursorDate = cursor ? new Date(cursor.createdAtIso) : null;
    const rows = await this.prisma.matchPlayer.findMany({
      where: {
        userUid,
        result: { not: "void" },
        ...(cursor && cursorDate
          ? {
              OR: [
                { createdAt: { lt: cursorDate } },
                { createdAt: cursorDate, id: { lt: cursor.id } },
              ],
            }
          : {}),
      },
      include: {
        match: {
          include: {
            players: {
              include: { user: { select: { uid: true, nickname: true } } },
            },
          },
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
    });

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];

    const items: MatchHistoryRow[] = page.map((mp) => {
      const isBot = mp.match.isBot;
      const diff = (mp.match.botDifficulty ?? "medium") as BotDifficulty;
      const opp = isBot ? undefined : mp.match.players.find((other) => other.userUid !== userUid);
      return {
        id: mp.id,
        matchId: mp.matchId,
        gameId: fromDbGameId(mp.match.gameId),
        opponentUid: isBot ? BOT_PLAYER_UID : (opp?.userUid ?? userUid),
        opponentName: isBot
          ? (BOT_DISPLAY_NAMES[diff] ?? "DuoBot")
          : (opp?.user.nickname ?? "Player"),
        result: mp.result === "won" ? "won" : mp.result === "draw" ? "draw" : "lost",
        xpEarned: mp.xpAwarded,
        playedAt: mp.match.endedAt,
      };
    });

    return {
      items,
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
    };
  }

  async getDailyQuestProgress(
    userUid: string,
    utcDate: string,
  ): Promise<DailyQuestProgressRecord[]> {
    const rows = await this.prisma.dailyQuestProgress.findMany({
      where: { userUid, utcDate },
    });
    return rows.map((r) => ({
      questKey: r.questKey,
      progress: r.progress,
      target: r.target,
      xpReward: r.xpReward,
      rewardClaimed: r.rewardClaimed,
    }));
  }

  async getAggregatedStatsForUsers(
    userUids: string[],
    gameId: GameId | "all",
  ): Promise<PlayerGameStatRecord[]> {
    if (userUids.length === 0) return [];
    const users = await this.prisma.user.findMany({
      where: { uid: { in: userUids } },
      select: { uid: true, nickname: true, avatarJson: true },
    });
    const stats = await this.prisma.playerGameStats.findMany({
      where: {
        userUid: { in: userUids },
        ...(gameId !== "all" ? { gameId: toDbGameId(gameId) } : {}),
      },
    });
    const agg = new Map<string, { wins: number; draws: number; losses: number }>();
    for (const s of stats) {
      const prev = agg.get(s.userUid) ?? { wins: 0, draws: 0, losses: 0 };
      prev.wins += s.wins;
      prev.draws += s.draws;
      prev.losses += s.losses;
      agg.set(s.userUid, prev);
    }

    return users.map((u) => {
      const row = agg.get(u.uid) ?? { wins: 0, draws: 0, losses: 0 };
      return {
        userUid: u.uid,
        nickname: u.nickname ?? "Player",
        avatarJson: u.avatarJson as AvatarConfigDTO | null,
        wins: row.wins,
        draws: row.draws,
        losses: row.losses,
      };
    });
  }

  /**
   * Multi-instance safe PostgreSQL atomic outbox claim using `FOR UPDATE SKIP LOCKED`.
   * Rotates a unique UUID `lease_token` on every claim so stale workers cannot overwrite newer leases.
   */
  async claimDueOutboxEvents(
    now: Date,
    limit: number,
    leaseMs: number,
    maxAttempts: number,
  ): Promise<MatchEndedOutboxItem[]> {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const leaseUntil = new Date(now.getTime() + leaseMs);
    // Finalize expired leases that already hit maxAttempts so unacked rows stop retrying forever.
    await this.prisma.$executeRaw`
      UPDATE "match_ended_outbox"
      SET
        "status" = 'failed',
        "locked_until" = NULL,
        "lease_token" = NULL,
        "delivery_attempt_id" = NULL,
        "last_error" = 'ACK_TIMEOUT_EXHAUSTED'
      WHERE "status" = 'processing'
        AND "locked_until" <= ${now}
        AND "attempts" >= ${maxAttempts};
    `;
    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        event_id: string;
        match_id: string;
        recipient_uid: string;
        payload_json: unknown;
        status: "pending" | "processing" | "delivered" | "failed";
        attempts: number;
        next_attempt_at: Date;
        locked_until: Date | null;
        lease_token: string | null;
        delivery_attempt_id: string | null;
        last_error: string | null;
        created_at: Date;
        delivered_at: Date | null;
      }>
    >`
      WITH claimed AS (
        SELECT "id"
        FROM "match_ended_outbox"
        WHERE (
          ("status" = 'pending' AND "next_attempt_at" <= ${now})
          OR ("status" = 'failed' AND "attempts" < ${maxAttempts} AND "next_attempt_at" <= ${now})
          OR ("status" = 'processing' AND "locked_until" <= ${now} AND "attempts" < ${maxAttempts})
        )
        ORDER BY "next_attempt_at" ASC, "created_at" ASC
        LIMIT ${safeLimit}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE "match_ended_outbox" o
      SET
        "status" = 'processing',
        "locked_until" = ${leaseUntil},
        "lease_token" = gen_random_uuid(),
        "delivery_attempt_id" = gen_random_uuid(),
        "attempts" = o."attempts" + 1
      FROM claimed
      WHERE o."id" = claimed."id"
      RETURNING
        o."id",
        o."event_id",
        o."match_id",
        o."recipient_uid",
        o."payload_json",
        o."status",
        o."attempts",
        o."next_attempt_at",
        o."locked_until",
        o."lease_token",
        o."delivery_attempt_id",
        o."last_error",
        o."created_at",
        o."delivered_at";
    `;

    return rows.map((r) =>
      mapOutboxRow({
        id: r.id,
        eventId: r.event_id,
        matchId: r.match_id,
        recipientUid: r.recipient_uid,
        payloadJson: r.payload_json,
        status: r.status,
        attempts: r.attempts,
        nextAttemptAt: r.next_attempt_at,
        lockedUntil: r.locked_until,
        leaseToken: r.lease_token,
        deliveryAttemptId: r.delivery_attempt_id,
        lastError: r.last_error,
        createdAt: r.created_at,
        deliveredAt: r.delivered_at,
      }),
    );
  }

  /** Claims pending/expired-lease outbox rows strictly for a reconnecting user with fencing tokens. */
  async claimPendingOutboxForRecipient(
    recipientUid: string,
    now: Date,
    limit: number,
    leaseMs: number,
    maxAttempts: number,
  ): Promise<MatchEndedOutboxItem[]> {
    const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
    const leaseUntil = new Date(now.getTime() + leaseMs);
    await this.prisma.$executeRaw`
      UPDATE "match_ended_outbox"
      SET
        "status" = 'failed',
        "locked_until" = NULL,
        "lease_token" = NULL,
        "delivery_attempt_id" = NULL,
        "last_error" = 'ACK_TIMEOUT_EXHAUSTED'
      WHERE "recipient_uid" = ${recipientUid}
        AND "status" = 'processing'
        AND "locked_until" <= ${now}
        AND "attempts" >= ${maxAttempts};
    `;
    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        event_id: string;
        match_id: string;
        recipient_uid: string;
        payload_json: unknown;
        status: "pending" | "processing" | "delivered" | "failed";
        attempts: number;
        next_attempt_at: Date;
        locked_until: Date | null;
        lease_token: string | null;
        delivery_attempt_id: string | null;
        last_error: string | null;
        created_at: Date;
        delivered_at: Date | null;
      }>
    >`
      WITH claimed AS (
        SELECT "id"
        FROM "match_ended_outbox"
        WHERE "recipient_uid" = ${recipientUid}
          AND (
            "status" = 'pending'
            OR ("status" = 'failed' AND "attempts" < ${maxAttempts})
            OR ("status" = 'processing' AND "locked_until" <= ${now} AND "attempts" < ${maxAttempts})
          )
        ORDER BY "created_at" ASC
        LIMIT ${safeLimit}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE "match_ended_outbox" o
      SET
        "status" = 'processing',
        "locked_until" = ${leaseUntil},
        "lease_token" = gen_random_uuid(),
        "delivery_attempt_id" = gen_random_uuid(),
        "attempts" = o."attempts" + 1
      FROM claimed
      WHERE o."id" = claimed."id"
      RETURNING
        o."id",
        o."event_id",
        o."match_id",
        o."recipient_uid",
        o."payload_json",
        o."status",
        o."attempts",
        o."next_attempt_at",
        o."locked_until",
        o."lease_token",
        o."delivery_attempt_id",
        o."last_error",
        o."created_at",
        o."delivered_at";
    `;

    return rows.map((r) =>
      mapOutboxRow({
        id: r.id,
        eventId: r.event_id,
        matchId: r.match_id,
        recipientUid: r.recipient_uid,
        payloadJson: r.payload_json,
        status: r.status,
        attempts: r.attempts,
        nextAttemptAt: r.next_attempt_at,
        lockedUntil: r.locked_until,
        leaseToken: r.lease_token,
        deliveryAttemptId: r.delivery_attempt_id,
        lastError: r.last_error,
        createdAt: r.created_at,
        deliveredAt: r.delivered_at,
      }),
    );
  }

  /** Conditional ack verifying caller still holds the active `lease_token`. */
  async markOutboxDelivered(
    eventId: string,
    deliveredAt: Date,
    leaseToken: string,
  ): Promise<boolean> {
    const res = await this.prisma.matchEndedOutbox.updateMany({
      where: {
        eventId,
        status: "processing",
        leaseToken,
      },
      data: {
        status: "delivered",
        deliveredAt,
        lockedUntil: null,
        leaseToken: null,
        deliveryAttemptId: null,
        lastError: null,
      },
    });
    return res.count === 1;
  }

  /**
   * Conditional client receipt ACK verifying:
   * 1. Row exists and belongs strictly to authenticated `recipientUid`.
   * 2. Row is currently `processing` with non-expired lease (`lockedUntil > ackedAt`).
   * 3. `deliveryAttemptId` matches the active attempt AND DB `leaseToken` is unchanged.
   * 4. Repeated ACKs on an already-`delivered` row owned by the same recipient are harmless.
   */
  async acknowledgeOutboxByClient(input: {
    eventId: string;
    recipientUid: string;
    deliveryAttemptId: string;
    ackedAt: Date;
  }): Promise<ClientOutboxAckResult> {
    const row = await this.prisma.matchEndedOutbox.findUnique({
      where: { eventId: input.eventId },
      select: {
        recipientUid: true,
        status: true,
        leaseToken: true,
        deliveryAttemptId: true,
        lockedUntil: true,
      },
    });
    if (!row) {
      return { ok: false, status: "rejected_not_found" };
    }
    if (row.recipientUid !== input.recipientUid) {
      return { ok: false, status: "rejected_forbidden" };
    }
    if (row.status === "delivered") {
      return { ok: true, status: "already_delivered" };
    }
    if (
      row.status !== "processing" ||
      !row.leaseToken ||
      row.deliveryAttemptId !== input.deliveryAttemptId ||
      !row.lockedUntil ||
      row.lockedUntil.getTime() <= input.ackedAt.getTime()
    ) {
      return { ok: false, status: "rejected_stale_attempt" };
    }

    const updated = await this.prisma.matchEndedOutbox.updateMany({
      where: {
        eventId: input.eventId,
        recipientUid: input.recipientUid,
        status: "processing",
        leaseToken: row.leaseToken,
        deliveryAttemptId: input.deliveryAttemptId,
        lockedUntil: { gt: input.ackedAt },
      },
      data: {
        status: "delivered",
        deliveredAt: input.ackedAt,
        lockedUntil: null,
        leaseToken: null,
        deliveryAttemptId: null,
        lastError: null,
      },
    });
    if (updated.count === 1) {
      return { ok: true, status: "delivered" };
    }

    const after = await this.prisma.matchEndedOutbox.findUnique({
      where: { eventId: input.eventId },
      select: { recipientUid: true, status: true },
    });
    if (after && after.recipientUid === input.recipientUid && after.status === "delivered") {
      return { ok: true, status: "already_delivered" };
    }
    return { ok: false, status: "rejected_stale_attempt" };
  }

  /**
   * Conditional retry/failure update verifying caller still holds the active `lease_token`.
   * When `refundAttempt === true` (offline recipient — zero sockets received an envelope),
   * atomically decrements `attempts` with `GREATEST(0, attempts - 1)` so offline time never
   * exhausts the connected-delivery ACK retry budget.
   */
  async markOutboxRetry(
    eventId: string,
    errorCode: string,
    nextAttemptAt: Date,
    terminal: boolean,
    leaseToken: string,
    refundAttempt = false,
  ): Promise<boolean> {
    const safeError = errorCode.slice(0, 240);
    if (refundAttempt && !terminal) {
      const count = await this.prisma.$executeRaw`
        UPDATE "match_ended_outbox"
        SET
          "status" = 'pending',
          "locked_until" = NULL,
          "lease_token" = NULL,
          "delivery_attempt_id" = NULL,
          "next_attempt_at" = ${nextAttemptAt},
          "last_error" = ${safeError},
          "attempts" = GREATEST(0, "attempts" - 1)
        WHERE "event_id" = ${eventId}
          AND "status" = 'processing'
          AND "lease_token" = ${leaseToken}::uuid;
      `;
      return count === 1;
    }

    const res = await this.prisma.matchEndedOutbox.updateMany({
      where: {
        eventId,
        status: "processing",
        leaseToken,
      },
      data: {
        status: terminal ? "failed" : "pending",
        lockedUntil: null,
        leaseToken: null,
        deliveryAttemptId: null,
        nextAttemptAt,
        lastError: safeError,
      },
    });
    return res.count === 1;
  }

  /**
   * Safe separate retention cleanup:
   * - Deletes `delivered` rows older than `deliveredBefore` (e.g. 7d).
   * - Deletes `pending` rows older than `pendingBefore` (e.g. 30d abandoned offline users).
   * - NEVER deletes `processing` rows (actively leased or awaiting recovery).
   * - NEVER deletes `failed` rows unless explicit `failedBefore` is supplied by operator policy.
   */
  async pruneOutboxEvents(input: {
    deliveredBefore: Date;
    pendingBefore: Date;
    failedBefore?: Date;
  }): Promise<{
    deletedDelivered: number;
    deletedExpiredPending: number;
    deletedExpiredFailed: number;
  }> {
    return this.prisma.$transaction(async (tx) => {
      const del = await tx.matchEndedOutbox.deleteMany({
        where: { status: "delivered", deliveredAt: { lt: input.deliveredBefore } },
      });
      const pendingExp = await tx.matchEndedOutbox.deleteMany({
        where: { status: "pending", createdAt: { lt: input.pendingBefore } },
      });
      const failedExp = input.failedBefore
        ? await tx.matchEndedOutbox.deleteMany({
            where: { status: "failed", createdAt: { lt: input.failedBefore } },
          })
        : { count: 0 };
      return {
        deletedDelivered: del.count,
        deletedExpiredPending: pendingExp.count,
        deletedExpiredFailed: failedExp.count,
      };
    });
  }
}
