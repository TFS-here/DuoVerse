"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";
import { DuoVerseApiError } from "@/lib/api/client";
import { mintVoiceTokenWithApi } from "@/lib/api/voice";
import { ROUTES } from "@/lib/constants/routes";
import { isMockMode } from "@/lib/env";
import type { LiveKitSessionController } from "@/lib/voice/livekit-adapter";
import {
  buildVoicePartyMembers,
  FALLBACK_PEER_AVATAR,
  isVoiceSupportedBrowser,
  mapDisconnectReason,
  mapMicrophoneError,
  mapVoiceError,
  type RemoteVoiceParticipantSnapshot,
} from "@/lib/voice/voice-logic";
import { useAuthSession } from "@/features/auth/hooks/use-auth-session";
import { useToastStore } from "@/stores/use-toast-store";
import { useVoiceStore } from "@/stores/use-voice-store";
import type { PlayerCard } from "@/types";

export interface JoinVoiceInput {
  partyId: string;
  roomType: "duo" | "room";
  peerFallback?: PlayerCard | null;
}

interface VoiceSessionContextValue {
  joinParty: (input: JoinVoiceInput) => Promise<void>;
  leaveParty: () => Promise<void>;
  toggleMute: () => Promise<void>;
  toggleDeafen: () => Promise<void>;
}

const VoiceSessionContext = createContext<VoiceSessionContextValue | null>(null);

/**
 * Single app-wide LiveKit voice session provider (M13.6).
 *
 * Guarantees:
 *  - Zero `livekit-client` import at mount or SSR (lazy-loaded on click).
 *  - Zero `getUserMedia()` on load or join (`startMuted: true`).
 *  - Short-lived token stays strictly in local JS scope during `connect()`.
 *  - Disconnects cleanly on `/suspended`, `/maintenance`, `pagehide`, and unmount.
 */
export function VoiceProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const pushToast = useToastStore((s) => s.push);
  const authQuery = useAuthSession();

  const controllerRef = useRef<LiveKitSessionController | null>(null);
  const joiningRef = useRef(false);
  const activeSelfRef = useRef<PlayerCard | null>(null);
  const peerFallbackRef = useRef<PlayerCard | null>(null);
  const lastRemotesRef = useRef<RemoteVoiceParticipantSnapshot[]>([]);
  const lastSelfSpeakingRef = useRef(false);

  const rebuildMembers = useCallback(() => {
    const self = activeSelfRef.current;
    if (!self) return;
    const state = useVoiceStore.getState();
    state.setLiveMembers(
      buildVoicePartyMembers({
        self,
        selfMuted: state.muted,
        selfDeafened: state.deafened,
        selfSpeaking: lastSelfSpeakingRef.current,
        remotes: lastRemotesRef.current,
        peerFallback: peerFallbackRef.current,
      }),
    );
  }, []);

  const teardownController = useCallback(async () => {
    const ctrl = controllerRef.current;
    controllerRef.current = null;
    lastRemotesRef.current = [];
    lastSelfSpeakingRef.current = false;
    activeSelfRef.current = null;
    peerFallbackRef.current = null;
    if (ctrl) {
      await ctrl.disconnect().catch(() => {});
    }
  }, []);

  const leaveParty = useCallback(async () => {
    const state = useVoiceStore.getState();
    if (state.isMockPreview || !controllerRef.current) {
      await teardownController();
      state.leaveParty();
      return;
    }
    await teardownController();
    useVoiceStore.getState().setLiveEnded({ connectionState: "idle", error: null });
    pushToast("Left party voice.", "info");
  }, [pushToast, teardownController]);

  const joinParty = useCallback(
    async ({ partyId, roomType, peerFallback = null }: JoinVoiceInput) => {
      if (isMockMode) {
        pushToast("Live voice requires HTTP mode (mock preview active).", "info");
        return;
      }
      if (joiningRef.current) return;
      if (!isVoiceSupportedBrowser()) {
        useVoiceStore.getState().setLiveEnded({
          connectionState: "unsupported",
          error: "This browser does not support WebRTC voice.",
        });
        pushToast("This browser does not support party voice.", "error");
        return;
      }

      const currentUser = authQuery.data?.user;
      if (!currentUser) {
        pushToast("Please log in to join party voice.", "error");
        return;
      }

      const selfCard: PlayerCard = {
        uid: currentUser.uid,
        nickname: currentUser.nickname,
        avatar: currentUser.avatar ?? FALLBACK_PEER_AVATAR,
        level: currentUser.level,
        presence: "in_voice",
      };

      joiningRef.current = true;
      try {
        await teardownController();

        activeSelfRef.current = selfCard;
        peerFallbackRef.current = peerFallback;
        lastRemotesRef.current = [];
        lastSelfSpeakingRef.current = false;

        useVoiceStore.getState().setLiveJoining({
          partyId,
          roomType,
          members: buildVoicePartyMembers({
            self: selfCard,
            selfMuted: true,
            selfDeafened: false,
            selfSpeaking: false,
            remotes: [],
            peerFallback,
          }),
        });

        // Token stays strictly in this local function scope (never persisted).
        const grant = await mintVoiceTokenWithApi(partyId);
        const { connectLiveKitSession } = await import("@/lib/voice/livekit-adapter");

        const controller = await connectLiveKitSession({
          url: grant.url,
          token: grant.token,
          callbacks: {
            onConnectionState(nextState) {
              useVoiceStore.getState().setLiveConnectionState(nextState);
            },
            onParticipantsChanged(remotes, selfSpeaking) {
              lastRemotesRef.current = remotes;
              lastSelfSpeakingRef.current = selfSpeaking;
              rebuildMembers();
            },
            onDisconnected(reasonName) {
              if (controllerRef.current !== null) {
                controllerRef.current = null;
              }
              lastRemotesRef.current = [];
              lastSelfSpeakingRef.current = false;
              activeSelfRef.current = null;
              peerFallbackRef.current = null;
              const mapped = mapDisconnectReason(reasonName);
              useVoiceStore.getState().setLiveEnded({
                connectionState: mapped.connectionState,
                error: mapped.message,
              });
              if (!mapped.intentional && mapped.message) {
                pushToast(mapped.message, "error");
              }
            },
          },
        });

        controllerRef.current = controller;
        useVoiceStore.getState().setLiveConnected({
          partyId,
          roomType,
          roomName: grant.roomName,
          members: buildVoicePartyMembers({
            self: selfCard,
            selfMuted: true,
            selfDeafened: false,
            selfSpeaking: false,
            remotes: lastRemotesRef.current,
            peerFallback,
          }),
        });
        pushToast("Joined voice muted. Tap Unmute to turn on your mic.", "success");
      } catch (err) {
        await teardownController();
        const mapped =
          err instanceof DuoVerseApiError ? mapVoiceError(err.details) : mapVoiceError({});
        useVoiceStore.getState().setLiveEnded({
          connectionState: mapped.connectionState,
          error: mapped.message,
        });
        pushToast(mapped.message, "error");
      } finally {
        joiningRef.current = false;
      }
    },
    [authQuery.data?.user, pushToast, rebuildMembers, teardownController],
  );

  const toggleMute = useCallback(async () => {
    const state = useVoiceStore.getState();
    if (!state.inParty) return;
    if (state.isMockPreview || !controllerRef.current) {
      state.toggleMute();
      return;
    }

    const ctrl = controllerRef.current;
    const targetMuted = state.deafened ? false : !state.muted;
    try {
      await ctrl.setMuted(targetMuted);
      if (state.deafened && !targetMuted) {
        ctrl.setDeafened(false);
        useVoiceStore.getState().setLiveDeafened(false, false, false);
      } else {
        useVoiceStore.getState().setLiveMuted(targetMuted);
      }
      useVoiceStore.getState().setLiveConnectionState("connected");
      rebuildMembers();
    } catch (err) {
      const mapped = mapMicrophoneError(err);
      useVoiceStore.getState().setLiveMuted(true);
      useVoiceStore.getState().setLiveConnectionState(mapped.connectionState);
      pushToast(mapped.message, "error");
      rebuildMembers();
    }
  }, [pushToast, rebuildMembers]);

  const toggleDeafen = useCallback(async () => {
    const state = useVoiceStore.getState();
    if (!state.inParty) return;
    if (state.isMockPreview || !controllerRef.current) {
      state.toggleDeafen();
      return;
    }

    const ctrl = controllerRef.current;
    if (!state.deafened) {
      ctrl.setDeafened(true);
      await ctrl.setMuted(true).catch(() => {});
      useVoiceStore.getState().setLiveDeafened(true, true, state.muted);
      rebuildMembers();
      return;
    }

    const restoreMuted = state.wasMutedBeforeDeafen;
    ctrl.setDeafened(false);
    try {
      await ctrl.setMuted(restoreMuted);
      useVoiceStore.getState().setLiveDeafened(false, restoreMuted, restoreMuted);
    } catch (err) {
      const mapped = mapMicrophoneError(err);
      useVoiceStore.getState().setLiveDeafened(false, true, true);
      useVoiceStore.getState().setLiveConnectionState(mapped.connectionState);
      pushToast(mapped.message, "error");
    }
    rebuildMembers();
  }, [pushToast, rebuildMembers]);

  // Disconnect voice automatically on suspended/maintenance routes.
  useEffect(() => {
    if (pathname === ROUTES.suspended || pathname === ROUTES.maintenance) {
      if (controllerRef.current) {
        void teardownController().then(() => {
          useVoiceStore.getState().setLiveEnded({ connectionState: "idle", error: null });
        });
      }
    }
  }, [pathname, teardownController]);

  // Ensure cleanup on tab close or provider unmount.
  useEffect(() => {
    const onPageHide = () => {
      void teardownController();
    };
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      void teardownController();
    };
  }, [teardownController]);

  const value = useMemo<VoiceSessionContextValue>(
    () => ({ joinParty, leaveParty, toggleMute, toggleDeafen }),
    [joinParty, leaveParty, toggleDeafen, toggleMute],
  );

  return <VoiceSessionContext.Provider value={value}>{children}</VoiceSessionContext.Provider>;
}

export function useVoiceSession(): VoiceSessionContextValue {
  const ctx = useContext(VoiceSessionContext);
  if (!ctx) {
    throw new Error("useVoiceSession must be used within VoiceProvider.");
  }
  return ctx;
}
