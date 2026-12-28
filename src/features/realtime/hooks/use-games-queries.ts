"use client";

import { useQuery } from "@tanstack/react-query";
import type { GameId } from "@duoverse/contracts";
import { fetchDailyQuests, fetchMatchHistory, fetchRankings } from "@/lib/api/games";
import { isMockMode } from "@/lib/env";

export function useMatchHistoryQuery(params?: { cursor?: string; limit?: number }) {
  return useQuery({
    queryKey: ["match-history", params?.cursor ?? null, params?.limit ?? 20],
    queryFn: () => fetchMatchHistory(params),
    enabled: !isMockMode,
  });
}

export function useDailyQuestsQuery() {
  return useQuery({
    queryKey: ["quests"],
    queryFn: () => fetchDailyQuests(),
    enabled: !isMockMode,
  });
}

export function useRankingsQuery(gameId: GameId | "all" = "all") {
  return useQuery({
    queryKey: ["rankings", gameId],
    queryFn: () => fetchRankings(gameId),
    enabled: !isMockMode,
  });
}
