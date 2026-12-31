"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  acceptDuoRequestWithApi,
  acceptFriendRequestWithApi,
  blockPlayerWithApi,
  cancelDuoRequestWithApi,
  cancelFriendRequestWithApi,
  declineDuoRequestWithApi,
  declineFriendRequestWithApi,
  endDuoWithApi,
  fetchBlockedWithApi,
  fetchDuoWithApi,
  fetchFriendRequestsWithApi,
  fetchFriendsWithApi,
  fetchMyReportsWithApi,
  fetchNotificationsWithApi,
  fetchPlayerProfileWithApi,
  fetchSettingsWithApi,
  markAllNotificationsReadWithApi,
  markNotificationReadWithApi,
  searchPlayersWithApi,
  sendDuoRequestWithApi,
  sendFriendRequestWithApi,
  submitReportWithApi,
  unblockPlayerWithApi,
  unfriendWithApi,
  updateSettingsWithApi,
} from "@/lib/api/social";
import { isMockMode } from "@/lib/env";
import type { NotificationsResponseDTO, ReportReason, SettingsDTO } from "@duoverse/contracts";

export const SOCIAL_QUERY_KEYS = {
  friends: ["friends"] as const,
  friendRequests: (direction: "incoming" | "outgoing") => ["friend-requests", direction] as const,
  duo: ["duo"] as const,
  blocked: ["blocks"] as const,
  reports: ["my-reports"] as const,
  notifications: (filter: "all" | "unread") => ["notifications", filter] as const,
  settings: ["settings"] as const,
  searchPlayers: (q: string) => ["players-search", q] as const,
  playerProfile: (uid: string) => ["player-profile", uid] as const,
};

/**
 * Progressive TanStack Query hooks for `NEXT_PUBLIC_API_MODE=http`.
 * Disabled in `mock` mode so all M0–M10 local previews stay intact.
 */
export function useFriendsQuery(enabled = true) {
  return useQuery({
    queryKey: SOCIAL_QUERY_KEYS.friends,
    queryFn: fetchFriendsWithApi,
    enabled: !isMockMode && enabled,
  });
}

export function useFriendRequestsQuery(direction: "incoming" | "outgoing", enabled = true) {
  return useQuery({
    queryKey: SOCIAL_QUERY_KEYS.friendRequests(direction),
    queryFn: () => fetchFriendRequestsWithApi(direction),
    enabled: !isMockMode && enabled,
  });
}

export function useSearchPlayersQuery(query: string, enabled = true) {
  const trimmed = query.trim();
  return useQuery({
    queryKey: SOCIAL_QUERY_KEYS.searchPlayers(trimmed),
    queryFn: () => searchPlayersWithApi(trimmed, 20),
    enabled: !isMockMode && enabled && trimmed.length >= 3,
  });
}

export function usePlayerProfileQuery(uid: string, enabled = true) {
  const normalized = uid.trim().toUpperCase();
  return useQuery({
    queryKey: SOCIAL_QUERY_KEYS.playerProfile(normalized),
    queryFn: () => fetchPlayerProfileWithApi(normalized),
    enabled: !isMockMode && enabled && Boolean(normalized),
    retry: false,
  });
}

export function useDuoQuery(enabled = true) {
  return useQuery({
    queryKey: SOCIAL_QUERY_KEYS.duo,
    queryFn: fetchDuoWithApi,
    enabled: !isMockMode && enabled,
  });
}

export function useBlockedQuery(enabled = true) {
  return useQuery({
    queryKey: SOCIAL_QUERY_KEYS.blocked,
    queryFn: fetchBlockedWithApi,
    enabled: !isMockMode && enabled,
  });
}

export function useMyReportsQuery(enabled = true) {
  return useQuery({
    queryKey: SOCIAL_QUERY_KEYS.reports,
    queryFn: fetchMyReportsWithApi,
    enabled: !isMockMode && enabled,
  });
}

export function useNotificationsQuery(filter: "all" | "unread" = "all", enabled = true) {
  return useQuery({
    queryKey: SOCIAL_QUERY_KEYS.notifications(filter),
    queryFn: () => fetchNotificationsWithApi(filter),
    enabled: !isMockMode && enabled,
  });
}

function useInvalidateSocialKeys() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: SOCIAL_QUERY_KEYS.friends });
    void queryClient.invalidateQueries({ queryKey: ["friend-requests"] });
    void queryClient.invalidateQueries({ queryKey: SOCIAL_QUERY_KEYS.duo });
    void queryClient.invalidateQueries({ queryKey: SOCIAL_QUERY_KEYS.blocked });
    void queryClient.invalidateQueries({ queryKey: ["notifications"] });
    void queryClient.invalidateQueries({ queryKey: ["players-search"] });
    void queryClient.invalidateQueries({ queryKey: ["player-profile"] });
  };
}

export function useSendFriendRequestMutation() {
  const invalidate = useInvalidateSocialKeys();
  return useMutation({
    mutationFn: sendFriendRequestWithApi,
    onSuccess: invalidate,
  });
}

export function useAcceptFriendRequestMutation() {
  const invalidate = useInvalidateSocialKeys();
  return useMutation({
    mutationFn: acceptFriendRequestWithApi,
    onSuccess: invalidate,
  });
}

export function useDeclineFriendRequestMutation() {
  const invalidate = useInvalidateSocialKeys();
  return useMutation({
    mutationFn: declineFriendRequestWithApi,
    onSuccess: invalidate,
  });
}

export function useCancelFriendRequestMutation() {
  const invalidate = useInvalidateSocialKeys();
  return useMutation({
    mutationFn: cancelFriendRequestWithApi,
    onSuccess: invalidate,
  });
}

export function useUnfriendMutation() {
  const invalidate = useInvalidateSocialKeys();
  return useMutation({
    mutationFn: unfriendWithApi,
    onSuccess: invalidate,
  });
}

export function useSendDuoRequestMutation() {
  const invalidate = useInvalidateSocialKeys();
  return useMutation({
    mutationFn: sendDuoRequestWithApi,
    onSuccess: invalidate,
  });
}

export function useAcceptDuoRequestMutation() {
  const invalidate = useInvalidateSocialKeys();
  return useMutation({
    mutationFn: acceptDuoRequestWithApi,
    onSuccess: invalidate,
  });
}

export function useDeclineDuoRequestMutation() {
  const invalidate = useInvalidateSocialKeys();
  return useMutation({
    mutationFn: declineDuoRequestWithApi,
    onSuccess: invalidate,
  });
}

export function useCancelDuoRequestMutation() {
  const invalidate = useInvalidateSocialKeys();
  return useMutation({
    mutationFn: cancelDuoRequestWithApi,
    onSuccess: invalidate,
  });
}

export function useEndDuoMutation() {
  const invalidate = useInvalidateSocialKeys();
  return useMutation({
    mutationFn: endDuoWithApi,
    onSuccess: invalidate,
  });
}

export function useBlockPlayerMutation() {
  const invalidate = useInvalidateSocialKeys();
  return useMutation({
    mutationFn: blockPlayerWithApi,
    onSuccess: invalidate,
  });
}

export function useUnblockPlayerMutation() {
  const invalidate = useInvalidateSocialKeys();
  return useMutation({
    mutationFn: unblockPlayerWithApi,
    onSuccess: invalidate,
  });
}

export function useSubmitReportMutation() {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateSocialKeys();
  return useMutation({
    mutationFn: (input: { targetUid: string; reason: ReportReason; note: string; alsoBlock: boolean }) =>
      submitReportWithApi(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: SOCIAL_QUERY_KEYS.reports });
      invalidate();
    },
  });
}

export function useMarkNotificationReadMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: markNotificationReadWithApi,
    onSuccess: (res, id) => {
      queryClient.setQueriesData<NotificationsResponseDTO>(
        { queryKey: SOCIAL_QUERY_KEYS.notifications("all") },
        (current) =>
          current
            ? {
                ...current,
                unreadCount: res.unreadCount,
                items: current.items.map((item) =>
                  item.id === id ? { ...item, read: true } : item,
                ),
              }
            : current,
      );
      queryClient.setQueriesData<NotificationsResponseDTO>(
        { queryKey: SOCIAL_QUERY_KEYS.notifications("unread") },
        (current) =>
          current
            ? {
                ...current,
                unreadCount: res.unreadCount,
                items: current.items.filter((item) => item.id !== id),
              }
            : current,
      );
      return queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
}

export function useMarkAllNotificationsReadMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: markAllNotificationsReadWithApi,
    onSuccess: () => {
      queryClient.setQueriesData<NotificationsResponseDTO>(
        { queryKey: SOCIAL_QUERY_KEYS.notifications("all") },
        (current) =>
          current
            ? {
                ...current,
                unreadCount: 0,
                items: current.items.map((item) => ({ ...item, read: true })),
              }
            : current,
      );
      queryClient.setQueriesData<NotificationsResponseDTO>(
        { queryKey: SOCIAL_QUERY_KEYS.notifications("unread") },
        (current) => (current ? { ...current, unreadCount: 0, items: [] } : current),
      );
      return queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
}

export function useSettingsQuery() {
  return useQuery({
    queryKey: SOCIAL_QUERY_KEYS.settings,
    queryFn: fetchSettingsWithApi,
    enabled: !isMockMode,
  });
}

export function useUpdateSettingsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<Omit<SettingsDTO, "notifyModerationLockedOn">>) =>
      updateSettingsWithApi(patch),
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: SOCIAL_QUERY_KEYS.settings });
      const previous = queryClient.getQueryData<SettingsDTO>(SOCIAL_QUERY_KEYS.settings);
      if (previous) {
        queryClient.setQueryData<SettingsDTO>(SOCIAL_QUERY_KEYS.settings, {
          ...previous,
          ...patch,
          notifyModerationLockedOn: true,
        });
      }
      return { previous };
    },
    onError: (_err, _patch, context) => {
      if (context?.previous) {
        queryClient.setQueryData(SOCIAL_QUERY_KEYS.settings, context.previous);
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: SOCIAL_QUERY_KEYS.settings });
    },
  });
}
