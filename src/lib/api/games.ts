import {
  DailyQuestsResponseSchema,
  LeaderboardResponseSchema,
  MatchHistoryPageSchema,
  MatchmakingQueueStatusSchema,
  RoomInviteSchema,
  RoomStateSchema,
  type BotDifficulty,
  type GameId,
} from "@duoverse/contracts";
import { apiRequest } from "@/lib/api/client";

export function fetchMatchHistory(params?: { cursor?: string; limit?: number }) {
  const qs = new URLSearchParams();
  if (params?.cursor) qs.set("cursor", params.cursor);
  if (params?.limit) qs.set("limit", String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiRequest(`/api/v1/me/match-history${suffix}`, {
    method: "GET",
    responseSchema: MatchHistoryPageSchema,
  });
}

export function fetchDailyQuests() {
  return apiRequest("/api/v1/quests", {
    method: "GET",
    responseSchema: DailyQuestsResponseSchema,
  });
}

export function fetchRankings(gameId: GameId | "all" = "all") {
  return apiRequest(`/api/v1/rankings?gameId=${encodeURIComponent(gameId)}`, {
    method: "GET",
    responseSchema: LeaderboardResponseSchema,
  });
}

export function createLiveRoom(gameId: GameId, botDifficulty?: BotDifficulty) {
  return apiRequest("/api/v1/rooms", {
    method: "POST",
    body: botDifficulty ? { gameId, botDifficulty } : { gameId },
    responseSchema: RoomStateSchema,
  });
}

export function fetchLiveRoom(code: string) {
  return apiRequest(`/api/v1/rooms/${encodeURIComponent(code)}`, {
    method: "GET",
    responseSchema: RoomStateSchema,
  });
}

export function joinLiveRoom(code: string) {
  return apiRequest(`/api/v1/rooms/${encodeURIComponent(code)}/join`, {
    method: "POST",
    responseSchema: RoomStateSchema,
  });
}

export function leaveLiveRoom(code: string) {
  return apiRequest<{ ok: boolean; forfeited: boolean }>(
    `/api/v1/rooms/${encodeURIComponent(code)}/leave`,
    { method: "POST" },
  );
}

export function sendLiveRoomInvite(code: string, targetUid: string) {
  return apiRequest(`/api/v1/rooms/${encodeURIComponent(code)}/invites`, {
    method: "POST",
    body: { targetUid },
    responseSchema: RoomInviteSchema,
  });
}

export function joinMatchmakingQueue(gameId: GameId) {
  return apiRequest("/api/v1/matchmaking/queue", {
    method: "POST",
    body: { gameId },
  });
}

export function cancelMatchmakingQueue() {
  return apiRequest<void>("/api/v1/matchmaking/queue", {
    method: "DELETE",
  });
}

export function fetchMatchmakingStatus() {
  return apiRequest("/api/v1/matchmaking/queue", {
    method: "GET",
    responseSchema: MatchmakingQueueStatusSchema,
  });
}
