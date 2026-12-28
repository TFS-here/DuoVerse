import type { LeaderboardEntryInput } from "@/features/ranks/ranking";
import { MOCK_PLAYERS } from "@/mocks/fixtures/home";
import type { GameId } from "@/types";

export type RankPeriod = "week" | "all_time";

/**
 * Sample mock leaderboard records for Milestone 5 UI verification only.
 * Real rankings must be computed server-side from verified match outcomes.
 */
export const MOCK_RANK_DATA: Record<
  GameId,
  Record<RankPeriod, LeaderboardEntryInput[]>
> = {
  "tic-tac-toe": {
    week: [
      { ...MOCK_PLAYERS.mahin, wins: 7, draws: 1, losses: 2 }, // 70% (#1)
      { ...MOCK_PLAYERS.nusrat, wins: 5, draws: 2, losses: 1 }, // 63% (#2)
      { ...MOCK_PLAYERS.tasnim, wins: 4, draws: 1, losses: 3, isSelf: true }, // 50% (#3 tie)
      { ...MOCK_PLAYERS.rafi, wins: 4, draws: 1, losses: 3 }, // 50% (#3 tie)
      { ...MOCK_PLAYERS.sadia, wins: 2, draws: 1, losses: 4 }, // 29% (#5)
    ],
    all_time: [
      { ...MOCK_PLAYERS.mahin, wins: 22, draws: 3, losses: 10 },
      { ...MOCK_PLAYERS.nusrat, wins: 19, draws: 4, losses: 8 },
      { ...MOCK_PLAYERS.tasnim, wins: 14, draws: 5, losses: 7, isSelf: true },
      { ...MOCK_PLAYERS.rafi, wins: 11, draws: 6, losses: 9 },
      { ...MOCK_PLAYERS.arif, wins: 5, draws: 2, losses: 6 },
    ],
  },
  "four-in-a-row": {
    week: [
      { ...MOCK_PLAYERS.sadia, wins: 6, draws: 0, losses: 2 },
      { ...MOCK_PLAYERS.mahin, wins: 5, draws: 1, losses: 1 },
      { ...MOCK_PLAYERS.tasnim, wins: 3, draws: 0, losses: 2, isSelf: true },
      { ...MOCK_PLAYERS.nusrat, wins: 3, draws: 0, losses: 4 },
      { ...MOCK_PLAYERS.rafi, wins: 1, draws: 0, losses: 3 },
    ],
    all_time: [
      { ...MOCK_PLAYERS.mahin, wins: 18, draws: 1, losses: 4 },
      { ...MOCK_PLAYERS.sadia, wins: 15, draws: 2, losses: 7 },
      { ...MOCK_PLAYERS.nusrat, wins: 12, draws: 1, losses: 5 },
      { ...MOCK_PLAYERS.tasnim, wins: 9, draws: 1, losses: 6, isSelf: true },
      { ...MOCK_PLAYERS.rafi, wins: 6, draws: 0, losses: 8 },
    ],
  },
  "memory-match": {
    week: [
      { ...MOCK_PLAYERS.nusrat, wins: 6, draws: 0, losses: 1 },
      { ...MOCK_PLAYERS.tasnim, wins: 3, draws: 0, losses: 2, isSelf: true },
      { ...MOCK_PLAYERS.sadia, wins: 3, draws: 0, losses: 2 },
      { ...MOCK_PLAYERS.mahin, wins: 1, draws: 0, losses: 2 },
    ],
    all_time: [
      { ...MOCK_PLAYERS.nusrat, wins: 14, draws: 0, losses: 6 },
      { ...MOCK_PLAYERS.sadia, wins: 8, draws: 0, losses: 5 },
      { ...MOCK_PLAYERS.tasnim, wins: 6, draws: 0, losses: 4, isSelf: true },
      { ...MOCK_PLAYERS.mahin, wins: 4, draws: 0, losses: 5 },
    ],
  },
};
