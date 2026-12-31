import type { GameId, MatchResultKind, MatchStatus } from "./games.types.internal";
import type {
  AvatarConfigDTO,
  BotDifficulty,
  MatchEndedEventDTO,
  MatchOutcomeDTO,
} from "@duoverse/contracts";
import type { KeysetCursor } from "../social/social.constants";

export type { GameId, MatchResultKind, MatchStatus };

export interface FinalizeMatchPlayerInput {
  userUid: string;
  seat: 1 | 2;
  result: MatchResultKind;
  score: number;
  xpAwarded: number;
  playedWithFriend: boolean;
}

export interface FinalizeMatchInput {
  matchId: string;
  roomCode: string;
  gameId: GameId;
  status: MatchStatus;
  outcome: MatchOutcomeDTO;
  winnerUid: string | null;
  moveCount: number;
  isBot?: boolean;
  botDifficulty?: BotDifficulty | null;
  startedAt: Date;
  endedAt: Date;
  players:
    | readonly [FinalizeMatchPlayerInput]
    | readonly [FinalizeMatchPlayerInput, FinalizeMatchPlayerInput];
}

export interface FinalizedPlayerOutcome {
  userUid: string;
  xpAwarded: number;
  newLevel: number;
  newXp: number;
  leveledUp: boolean;
  questBonusXp: number;
  botXpCapped?: boolean;
  botDailyXpRemaining?: number;
}

export interface MatchEndedOutboxItem {
  id: string;
  eventId: string;
  matchId: string;
  recipientUid: string;
  event: MatchEndedEventDTO;
  status: "pending" | "processing" | "delivered" | "failed";
  attempts: number;
  nextAttemptAt: Date;
  lockedUntil: Date | null;
  /** Unique internal fencing token issued when claimed; required by server-side ack/retry. Never sent to clients. */
  leaseToken: string | null;
  /** Independent per-attempt UUID sent in the client `match:ended` delivery envelope. */
  deliveryAttemptId: string | null;
  lastError: string | null;
  createdAt: Date;
  deliveredAt: Date | null;
}

export interface FinalizeMatchResult {
  alreadyFinalized: boolean;
  players: FinalizedPlayerOutcome[];
  /** Non-empty ONLY when this call actually created & committed the match and outbox rows. */
  outboxEvents: MatchEndedOutboxItem[];
}

export interface MatchHistoryRow {
  id: string;
  matchId: string;
  gameId: GameId;
  opponentUid: string;
  opponentName: string;
  result: "won" | "lost" | "draw";
  xpEarned: number;
  playedAt: Date;
}

export interface StoredMatchRecord {
  id: string;
  roomCode: string;
  gameId: GameId;
  status: MatchStatus;
  winnerUid: string | null;
  moveCount: number;
  xpFinalized: boolean;
  startedAt: Date;
  endedAt: Date;
  players: Array<{
    userUid: string;
    seat: number;
    result: MatchResultKind;
    score: number;
    xpAwarded: number;
  }>;
}

export interface PlayerGameStatRecord {
  userUid: string;
  nickname: string;
  avatarJson: AvatarConfigDTO | null;
  wins: number;
  draws: number;
  losses: number;
}

export interface DailyQuestProgressRecord {
  questKey: string;
  progress: number;
  target: number;
  xpReward: number;
  rewardClaimed: boolean;
}

export type ClientOutboxAckResult =
  | { ok: true; status: "delivered" | "already_delivered" }
  | {
      ok: false;
      status: "rejected_not_found" | "rejected_forbidden" | "rejected_stale_attempt";
    };

export interface GamesRepository {
  finalizeMatchAtomic(input: FinalizeMatchInput): Promise<FinalizeMatchResult>;
  findMatchById(matchId: string): Promise<StoredMatchRecord | null>;
  listMatchHistory(
    userUid: string,
    limit: number,
    cursor: KeysetCursor | null,
  ): Promise<{ items: MatchHistoryRow[]; nextCursor: string | null }>;
  getDailyQuestProgress(userUid: string, utcDate: string): Promise<DailyQuestProgressRecord[]>;
  getAggregatedStatsForUsers(
    userUids: string[],
    gameId: GameId | "all",
  ): Promise<PlayerGameStatRecord[]>;

  // Durable transactional match-ended outbox operations with lease-token fencing
  claimDueOutboxEvents(
    now: Date,
    limit: number,
    leaseMs: number,
    maxAttempts: number,
  ): Promise<MatchEndedOutboxItem[]>;
  claimPendingOutboxForRecipient(
    recipientUid: string,
    now: Date,
    limit: number,
    leaseMs: number,
    maxAttempts: number,
  ): Promise<MatchEndedOutboxItem[]>;
  markOutboxDelivered(
    eventId: string,
    deliveredAt: Date,
    leaseToken: string,
  ): Promise<boolean>;
  /**
   * Client-initiated delivery receipt acknowledgement.
   * Verifies authenticated recipient, active `processing` lease, current `leaseToken`,
   * matching `deliveryAttemptId`, and non-expired `lockedUntil`.
   */
  acknowledgeOutboxByClient(input: {
    eventId: string;
    recipientUid: string;
    deliveryAttemptId: string;
    ackedAt: Date;
  }): Promise<ClientOutboxAckResult>;
  markOutboxRetry(
    eventId: string,
    errorCode: string,
    nextAttemptAt: Date,
    terminal: boolean,
    leaseToken: string,
    /** When true (e.g. recipient had 0 sockets online), refunds the claim attempt so offline time never exhausts the ACK retry budget. */
    refundAttempt?: boolean,
  ): Promise<boolean>;
  pruneOutboxEvents(input: {
    deliveredBefore: Date;
    pendingBefore: Date;
    /** Optional explicit operator-approved cutoff; failed rows are NEVER pruned when omitted. */
    failedBefore?: Date;
  }): Promise<{
    deletedDelivered: number;
    deletedExpiredPending: number;
    deletedExpiredFailed: number;
  }>;
}
