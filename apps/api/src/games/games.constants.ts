import type { GameId, QuestIconSchema } from "@duoverse/contracts";
import type { MatchGameId } from "@prisma/client";
import type { z } from "zod";

export const GAMES_REPOSITORY = Symbol("GAMES_REPOSITORY");

export function toDbGameId(gameId: GameId): MatchGameId {
  switch (gameId) {
    case "tic-tac-toe":
      return "tic_tac_toe";
    case "four-in-a-row":
      return "four_in_a_row";
    case "memory-match":
      return "memory_match";
  }
}

export function fromDbGameId(gameId: MatchGameId): GameId {
  switch (gameId) {
    case "tic_tac_toe":
      return "tic-tac-toe";
    case "four_in_a_row":
      return "four-in-a-row";
    case "memory_match":
      return "memory-match";
  }
}

export function getUtcDateKey(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export function getNextUtcMidnightIso(now: Date): string {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0),
  ).toISOString();
}

export function getNextMondayUtcIso(now: Date): string {
  const day = now.getUTCDay();
  const daysUntilMonday = day === 0 ? 1 : day === 1 ? 7 : 8 - day;
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysUntilMonday, 0, 0, 0, 0),
  ).toISOString();
}

export interface DailyQuestDefinition {
  readonly key: string;
  readonly icon: z.infer<typeof QuestIconSchema>;
  readonly title: string;
  readonly target: number;
  readonly xpReward: number;
}

export const DAILY_QUEST_DEFINITIONS: readonly DailyQuestDefinition[] = [
  {
    key: "play_matches",
    icon: "play",
    title: "Finish 2 matches",
    target: 2,
    xpReward: 40,
  },
  {
    key: "win_match",
    icon: "ranks",
    title: "Win 1 match",
    target: 1,
    xpReward: 50,
  },
  {
    key: "play_with_friend",
    icon: "friends",
    title: "Play 1 match with a friend",
    target: 1,
    xpReward: 35,
  },
];
