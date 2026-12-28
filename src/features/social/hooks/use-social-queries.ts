"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  fetchBlockedWithApi,
  fetchDuoWithApi,
  fetchFriendsWithApi,
  fetchMyReportsWithApi,
  fetchNotificationsWithApi,
  fetchSettingsWithApi,
  markAllNotificationsReadWithApi,
  markNotificationReadWithApi,
  updateSettingsWithApi,
} from "@/lib/api/social";
import { isMockMode } from "@/lib/env";
import type { SettingsDTO } from "@duoverse/contracts";

export const SOCIAL_QUERY_KEYS = {
  friends: ["friends"] as const,
  duo: ["duo"] as const,
  blocked: ["blocks"] as const,
  reports: ["my-reports"] as const,
  notifications: (filter: "all" | "unread") => ["notifications", filter] as const,
  settings: ["settings"] as const,
};

/**
 * Progressive TanStack Query hooks for `NEXT_PUBLIC_API_MODE=http`.
 * Disabled in `mock` mode so all M0–M10 local previews stay intact.
 */
export function useFriendsQuery() {
  return useQuery({
    queryKey: SOCIAL_QUERY_KEYS.friends,
    queryFn: fetchFriendsWithApi,
    enabled: !isMockMode,
  });
}

export function useDuoQuery() {
  return useQuery({
    queryKey: SOCIAL_QUERY_KEYS.duo,
    queryFn: fetchDuoWithApi,
    enabled: !isMockMode,
  });
}

export function useBlockedQuery() {
  return useQuery({
    queryKey: SOCIAL_QUERY_KEYS.blocked,
    queryFn: fetchBlockedWithApi,
    enabled: !isMockMode,
  });
}

export function useMyReportsQuery() {
  return useQuery({
    queryKey: SOCIAL_QUERY_KEYS.reports,
    queryFn: fetchMyReportsWithApi,
    enabled: !isMockMode,
  });
}

export function useNotificationsQuery(filter: "all" | "unread" = "all") {
  return useQuery({
    queryKey: SOCIAL_QUERY_KEYS.notifications(filter),
    queryFn: () => fetchNotificationsWithApi(filter),
    enabled: !isMockMode,
  });
}

export function useMarkNotificationReadMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: markNotificationReadWithApi,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
}

export function useMarkAllNotificationsReadMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: markAllNotificationsReadWithApi,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["notifications"] });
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
