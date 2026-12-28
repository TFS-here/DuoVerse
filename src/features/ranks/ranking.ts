/**
 * Pure ranking helper for Friends leaderboard (Stage 5 p.21):
 * - Sort by wins DESC, then win rate DESC
 * - Ties on both wins & win rate share the same position (1, 2, 2, 4)
 */

import type { AvatarConfig, UID } from "@/types";

export interface LeaderboardEntryInput {
  readonly uid: UID;
  readonly nickname: string;
  readonly avatar: AvatarConfig;
  readonly wins: number;
  readonly losses: number;
  readonly draws: number;
  readonly isSelf?: boolean;
}

export interface RankedLeaderboardEntry extends LeaderboardEntryInput {
  readonly position: number;
  readonly totalMatches: number;
  readonly winRatePercent: number;
}

function toSafeNonNegativeInt(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

export function computeWinRatePercent(wins: number, draws: number, losses: number): number {
  const safeWins = toSafeNonNegativeInt(wins);
  const safeDraws = toSafeNonNegativeInt(draws);
  const safeLosses = toSafeNonNegativeInt(losses);
  const total = safeWins + safeDraws + safeLosses;
  if (total <= 0) return 0;
  return Math.round((safeWins / total) * 100);
}

export function rankLeaderboardEntries(
  entries: readonly LeaderboardEntryInput[],
): RankedLeaderboardEntry[] {
  if (!Array.isArray(entries) || entries.length === 0) return [];

  const sanitized = entries
    .filter((entry): entry is LeaderboardEntryInput => Boolean(entry && entry.uid))
    .map((entry) => {
      const wins = toSafeNonNegativeInt(entry.wins);
      const draws = toSafeNonNegativeInt(entry.draws);
      const losses = toSafeNonNegativeInt(entry.losses);
      const nickname =
        typeof entry.nickname === "string" && entry.nickname.trim().length > 0
          ? entry.nickname.trim()
          : "Unknown player";
      return {
        ...entry,
        nickname,
        wins,
        draws,
        losses,
        totalMatches: wins + draws + losses,
        winRatePercent: computeWinRatePercent(wins, draws, losses),
      };
    });

  sanitized.sort((a, b) => {
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (b.winRatePercent !== a.winRatePercent) return b.winRatePercent - a.winRatePercent;
    return a.nickname.localeCompare(b.nickname);
  });

  const ranked: RankedLeaderboardEntry[] = [];
  for (let i = 0; i < sanitized.length; i += 1) {
    const item = sanitized[i]!;
    const prev = ranked[i - 1];
    const isTie =
      prev !== undefined &&
      prev.wins === item.wins &&
      prev.winRatePercent === item.winRatePercent;

    ranked.push({
      ...item,
      position: isTie ? prev.position : i + 1,
    });
  }

  return ranked;
}

/** Next Monday 00:00 UTC countdown for Weekly leaderboard reset label. */
export function getWeeklyResetCountdown(now: Date = new Date()): string {
  const day = now.getUTCDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
  const daysUntilMonday = day === 0 ? 1 : day === 1 ? 7 : 8 - day;
  const target = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysUntilMonday, 0, 0, 0),
  );
  const diffMs = Math.max(0, target.getTime() - now.getTime());
  const totalMinutes = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  const minutes = totalMinutes % 60;
  return `${hours}h ${minutes}m`;
}
