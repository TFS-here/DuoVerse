import { z } from "zod";
import {
  BlockedListPageSchema,
  createCursorPageSchema,
  DuoOverviewSchema,
  FriendListPageSchema,
  FriendRequestPageSchema,
  MyReportsPageSchema,
  MyReportSchema,
  NotificationsResponseSchema,
  PlayerCardSchema,
  PublicProfileSchema,
  SettingsSchema,
  type ReportReason,
} from "@duoverse/contracts";
import { apiRequest } from "@/lib/api/client";

const SearchPlayersResponseSchema = createCursorPageSchema(PlayerCardSchema);

export async function searchPlayersWithApi(q: string, limit = 20) {
  return apiRequest(`/api/v1/players/search?q=${encodeURIComponent(q)}&limit=${limit}`, {
    method: "GET",
    responseSchema: SearchPlayersResponseSchema,
  });
}

export async function fetchPlayerProfileWithApi(uid: string) {
  return apiRequest(`/api/v1/players/${encodeURIComponent(uid)}`, {
    method: "GET",
    responseSchema: PublicProfileSchema,
  });
}

export async function fetchFriendsWithApi() {
  return apiRequest("/api/v1/friends", { method: "GET", responseSchema: FriendListPageSchema });
}

export async function fetchFriendRequestsWithApi(direction: "incoming" | "outgoing") {
  return apiRequest(`/api/v1/friend-requests?direction=${direction}`, {
    method: "GET",
    responseSchema: FriendRequestPageSchema,
  });
}

export async function sendFriendRequestWithApi(targetUid: string) {
  return apiRequest("/api/v1/friend-requests", {
    method: "POST",
    body: { targetUid },
    requestId: crypto.randomUUID(),
  });
}

export async function acceptFriendRequestWithApi(id: string) {
  return apiRequest(`/api/v1/friend-requests/${encodeURIComponent(id)}/accept`, {
    method: "POST",
    requestId: crypto.randomUUID(),
  });
}

export async function declineFriendRequestWithApi(id: string) {
  return apiRequest<void>(`/api/v1/friend-requests/${encodeURIComponent(id)}/decline`, {
    method: "POST",
  });
}

export async function cancelFriendRequestWithApi(id: string) {
  return apiRequest<void>(`/api/v1/friend-requests/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function unfriendWithApi(uid: string) {
  return apiRequest<void>(`/api/v1/friends/${encodeURIComponent(uid)}`, {
    method: "DELETE",
  });
}

export async function fetchDuoWithApi() {
  return apiRequest("/api/v1/duo", { method: "GET", responseSchema: DuoOverviewSchema });
}

export async function sendDuoRequestWithApi(partnerUid: string) {
  return apiRequest("/api/v1/duo/requests", {
    method: "POST",
    body: { partnerUid },
    requestId: crypto.randomUUID(),
  });
}

export async function acceptDuoRequestWithApi(id: string) {
  return apiRequest(`/api/v1/duo/requests/${encodeURIComponent(id)}/accept`, {
    method: "POST",
    responseSchema: DuoOverviewSchema,
    requestId: crypto.randomUUID(),
  });
}

export async function declineDuoRequestWithApi(id: string) {
  return apiRequest<void>(`/api/v1/duo/requests/${encodeURIComponent(id)}/decline`, {
    method: "POST",
  });
}

export async function cancelDuoRequestWithApi(id: string) {
  return apiRequest<void>(`/api/v1/duo/requests/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function endDuoWithApi() {
  return apiRequest("/api/v1/duo/end", {
    method: "POST",
    responseSchema: z.object({ cooldownUntil: z.string() }),
    requestId: crypto.randomUUID(),
  });
}

export async function fetchBlockedWithApi() {
  return apiRequest("/api/v1/blocks", { method: "GET", responseSchema: BlockedListPageSchema });
}

export async function blockPlayerWithApi(targetUid: string) {
  return apiRequest("/api/v1/blocks", {
    method: "POST",
    body: { targetUid },
    requestId: crypto.randomUUID(),
  });
}

export async function unblockPlayerWithApi(uid: string) {
  return apiRequest<void>(`/api/v1/blocks/${encodeURIComponent(uid)}`, {
    method: "DELETE",
  });
}

export async function submitReportWithApi(input: {
  targetUid: string;
  reason: ReportReason;
  note: string;
  alsoBlock: boolean;
}) {
  return apiRequest("/api/v1/reports", {
    method: "POST",
    body: input,
    responseSchema: MyReportSchema,
    requestId: crypto.randomUUID(),
  });
}

export async function fetchMyReportsWithApi() {
  return apiRequest("/api/v1/me/reports", { method: "GET", responseSchema: MyReportsPageSchema });
}

export async function fetchNotificationsWithApi(filter: "all" | "unread" = "all") {
  return apiRequest(`/api/v1/notifications?filter=${filter}`, {
    method: "GET",
    responseSchema: NotificationsResponseSchema,
  });
}

export async function markNotificationReadWithApi(id: string) {
  return apiRequest(`/api/v1/notifications/${encodeURIComponent(id)}/read`, {
    method: "POST",
    responseSchema: z.object({
      id: z.string(),
      read: z.literal(true),
      unreadCount: z.number().int().nonnegative(),
    }),
  });
}

export async function markAllNotificationsReadWithApi() {
  return apiRequest("/api/v1/notifications/read-all", {
    method: "POST",
    responseSchema: z.object({ unreadCount: z.literal(0) }),
  });
}

export async function fetchSettingsWithApi() {
  return apiRequest("/api/v1/me/settings", { method: "GET", responseSchema: SettingsSchema });
}

export async function updateSettingsWithApi(patch: Record<string, unknown>) {
  return apiRequest("/api/v1/me/settings", {
    method: "PATCH",
    body: patch,
    responseSchema: SettingsSchema,
  });
}
