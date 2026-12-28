import { HttpStatus, Inject, Injectable } from "@nestjs/common";
import type {
  DailyQuestsResponseDTO,
  GameId,
  LeaderboardEntryDTO,
  LeaderboardResponseDTO,
} from "@duoverse/contracts";
import { DEFAULT_AVATAR_CONFIG } from "../auth/auth.constants";
import { ApiException } from "../common/api-exception";
import { clampPageLimit, decodeCursor, SOCIAL_REPOSITORY } from "../social/social.constants";
import type { SocialRepository } from "../social/social.types";
import {
  DAILY_QUEST_DEFINITIONS,
  GAMES_REPOSITORY,
  getNextMondayUtcIso,
  getNextUtcMidnightIso,
  getUtcDateKey,
} from "./games.constants";
import type {
  ClientOutboxAckResult,
  FinalizeMatchInput,
  FinalizeMatchResult,
  GamesRepository,
  MatchEndedOutboxItem,
  StoredMatchRecord,
} from "./games.types";

@Injectable()
export class GamesService {
  constructor(
    @Inject(GAMES_REPOSITORY) private readonly repo: GamesRepository,
    @Inject(SOCIAL_REPOSITORY) private readonly socialRepo: SocialRepository,
  ) {}

  async finalizeMatch(input: FinalizeMatchInput): Promise<FinalizeMatchResult> {
    return this.repo.finalizeMatchAtomic(input);
  }

  claimDueOutboxEvents(
    now: Date,
    limit: number,
    leaseMs: number,
    maxAttempts: number,
  ): Promise<MatchEndedOutboxItem[]> {
    return this.repo.claimDueOutboxEvents(now, limit, leaseMs, maxAttempts);
  }

  claimPendingOutboxForRecipient(
    recipientUid: string,
    now: Date,
    limit: number,
    leaseMs: number,
    maxAttempts: number,
  ): Promise<MatchEndedOutboxItem[]> {
    return this.repo.claimPendingOutboxForRecipient(
      recipientUid,
      now,
      limit,
      leaseMs,
      maxAttempts,
    );
  }

  markOutboxDelivered(
    eventId: string,
    deliveredAt: Date,
    leaseToken: string,
  ): Promise<boolean> {
    return this.repo.markOutboxDelivered(eventId, deliveredAt, leaseToken);
  }

  acknowledgeOutboxByClient(input: {
    eventId: string;
    recipientUid: string;
    deliveryAttemptId: string;
    ackedAt: Date;
  }): Promise<ClientOutboxAckResult> {
    return this.repo.acknowledgeOutboxByClient(input);
  }

  markOutboxRetry(
    eventId: string,
    errorCode: string,
    nextAttemptAt: Date,
    terminal: boolean,
    leaseToken: string,
    refundAttempt = false,
  ): Promise<boolean> {
    return this.repo.markOutboxRetry(
      eventId,
      errorCode,
      nextAttemptAt,
      terminal,
      leaseToken,
      refundAttempt,
    );
  }

  pruneOutboxEvents(input: {
    deliveredBefore: Date;
    pendingBefore: Date;
    failedBefore?: Date;
  }) {
    return this.repo.pruneOutboxEvents(input);
  }

  async getMatchResultForPlayer(
    actorUid: string,
    matchId: string,
  ): Promise<StoredMatchRecord> {
    const match = await this.repo.findMatchById(matchId);
    if (!match || !match.players.some((p) => p.userUid === actorUid)) {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "MATCH_NOT_FOUND",
        message: "Match not found.",
      });
    }
    return match;
  }

  async getMatchHistory(actorUid: string, rawLimit?: number, rawCursor?: string) {
    const limit = clampPageLimit(rawLimit);
    const cursor = decodeCursor(rawCursor);
    const page = await this.repo.listMatchHistory(actorUid, limit, cursor);
    return {
      items: page.items.map((item) => ({
        id: item.matchId,
        gameId: item.gameId,
        opponentUid: item.opponentUid,
        opponentName: item.opponentName,
        result: item.result,
        xpEarned: item.xpEarned,
        playedAtIso: item.playedAt.toISOString(),
      })),
      nextCursor: page.nextCursor,
    };
  }

  async getDailyQuests(actorUid: string, now = new Date()): Promise<DailyQuestsResponseDTO> {
    const utcDate = getUtcDateKey(now);
    const stored = await this.repo.getDailyQuestProgress(actorUid, utcDate);
    const byKey = new Map(stored.map((r) => [r.questKey, r]));

    return {
      utcDate,
      resetAtIso: getNextUtcMidnightIso(now),
      quests: DAILY_QUEST_DEFINITIONS.map((def) => ({
        id: `${utcDate}:${def.key}`,
        icon: def.icon,
        title: def.title,
        xpReward: def.xpReward,
        progress: Math.min(def.target, byKey.get(def.key)?.progress ?? 0),
        target: def.target,
      })),
    };
  }

  async getLeaderboard(
    actorUid: string,
    gameId: GameId | "all",
    now = new Date(),
  ): Promise<LeaderboardResponseDTO> {
    const friendUids = await this.socialRepo.listFriendUids(actorUid);
    const visibleUids: string[] = [actorUid];
    for (const uid of friendUids) {
      if (!(await this.socialRepo.isBlockedEitherWay(actorUid, uid))) {
        visibleUids.push(uid);
      }
    }

    const stats = await this.repo.getAggregatedStatsForUsers(visibleUids, gameId);
    const enriched = stats.map((row) => {
      const total = row.wins + row.draws + row.losses;
      const winRatePercent = total > 0 ? Math.round((row.wins / total) * 100) : 0;
      return {
        ...row,
        matchesPlayed: total,
        winRatePercent,
      };
    });

    enriched.sort((a, b) => {
      if (b.wins !== a.wins) return b.wins - a.wins;
      if (b.winRatePercent !== a.winRatePercent) return b.winRatePercent - a.winRatePercent;
      return a.nickname.localeCompare(b.nickname);
    });

    const entries: LeaderboardEntryDTO[] = [];
    for (let i = 0; i < enriched.length; i += 1) {
      const item = enriched[i]!;
      const prev = entries[i - 1];
      const tied =
        prev !== undefined &&
        prev.wins === item.wins &&
        prev.winRatePercent === item.winRatePercent;
      entries.push({
        rank: tied ? prev.rank : i + 1,
        uid: item.userUid,
        nickname: item.nickname,
        avatar: item.avatarJson ?? DEFAULT_AVATAR_CONFIG,
        wins: item.wins,
        matchesPlayed: item.matchesPlayed,
        winRatePercent: item.winRatePercent,
        isSelf: item.userUid === actorUid,
      });
    }

    return {
      gameId,
      resetAtIso: getNextMondayUtcIso(now),
      entries,
    };
  }
}
