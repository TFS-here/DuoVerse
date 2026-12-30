"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { logoutAllWithApi, logoutWithApi } from "@/lib/api/auth";
import { ROUTES } from "@/lib/constants/routes";
import { isMockMode } from "@/lib/env";
import { getRealtimeSocket } from "@/lib/socket/client";
import { useVoiceSession } from "@/providers/voice-provider";
import { useInviteBannerStore } from "@/stores/use-invite-banner-store";
import { useMessagingUiStore } from "@/stores/use-messaging-ui-store";
import { useOverlayStore } from "@/stores/use-overlay-store";
import { useRealtimeStore } from "@/stores/use-realtime-store";
import { useToastStore } from "@/stores/use-toast-store";

/**
 * Shared client logout action:
 *  - Disconnects LiveKit voice and Socket.IO cleanly
 *  - Revokes the HttpOnly server session via POST /api/v1/auth/logout
 *  - Clears ephemeral stores and TanStack Query caches
 *  - Navigates to /login even if the session was already expired
 */
export function useLogout() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { leaveParty } = useVoiceSession();
  const pushToast = useToastStore((s) => s.push);
  const closePopover = useOverlayStore((s) => s.closePopover);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const logout = useCallback(async () => {
    if (isLoggingOut) return;
    setIsLoggingOut(true);
    closePopover();
    try {
      await leaveParty().catch(() => {});
      if (!isMockMode) {
        getRealtimeSocket().disconnect();
        await logoutWithApi().catch(() => {});
      }
      useRealtimeStore.getState().clearLiveRoom();
      useRealtimeStore.getState().setIncomingInvite(null);
      useRealtimeStore.getState().setRevokedReason(null);
      useInviteBannerStore.getState().setActiveRoom(null);
      useMessagingUiStore.getState().resetTransientMessagingState();
      queryClient.clear();
      pushToast(isMockMode ? "Logged out (mock preview)" : "Logged out", "info");
      router.push(ROUTES.login);
    } finally {
      setIsLoggingOut(false);
    }
  }, [closePopover, isLoggingOut, leaveParty, pushToast, queryClient, router]);

  const logoutAll = useCallback(async () => {
    if (isLoggingOut) return;
    setIsLoggingOut(true);
    closePopover();
    try {
      await leaveParty().catch(() => {});
      if (!isMockMode) {
        getRealtimeSocket().disconnect();
        await logoutAllWithApi().catch(() => {});
      }
      useRealtimeStore.getState().clearLiveRoom();
      useRealtimeStore.getState().setIncomingInvite(null);
      useRealtimeStore.getState().setRevokedReason(null);
      useInviteBannerStore.getState().setActiveRoom(null);
      useMessagingUiStore.getState().resetTransientMessagingState();
      queryClient.clear();
      pushToast(
        isMockMode ? "Logged out all devices (mock preview)" : "Logged out from all devices",
        "info",
      );
      router.push(ROUTES.login);
    } finally {
      setIsLoggingOut(false);
    }
  }, [closePopover, isLoggingOut, leaveParty, pushToast, queryClient, router]);

  return { logout, logoutAll, isLoggingOut };
}
