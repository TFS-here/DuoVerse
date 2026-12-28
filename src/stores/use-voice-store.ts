"use client";

import { create } from "zustand";
import type { PartyMember, VoiceConnectionState } from "@/types";

interface VoiceState {
  inParty: boolean;
  connectionState: VoiceConnectionState;
  muted: boolean;
  deafened: boolean;
  wasMutedBeforeDeafen: boolean;
  members: PartyMember[];
  /** Explicitly signals this party state is mock UI preview only (no LiveKit/mic capture). */
  isMockPreview: boolean;
  toggleMute: () => void;
  toggleDeafen: () => void;
  leaveParty: () => void;
  seedMockParty: (members: PartyMember[]) => void;
}

/**
 * Voice UI state stored at the app-shell level so it survives route navigation.
 * Implements the Stage 5 deafen contract:
 *   Deafen also mutes you; undeafening restores your earlier mic state.
 */
export const useVoiceStore = create<VoiceState>((set) => ({
  inParty: false,
  connectionState: "idle",
  muted: true,
  deafened: false,
  wasMutedBeforeDeafen: true,
  members: [],
  isMockPreview: true,

  toggleMute: () =>
    set((state) => {
      if (!state.inParty) return state;
      if (state.deafened) {
        // Explicit unmute while deafened also undeafens and unmutes.
        return {
          deafened: false,
          muted: false,
          wasMutedBeforeDeafen: false,
        };
      }
      const nextMuted = !state.muted;
      return {
        muted: nextMuted,
        wasMutedBeforeDeafen: nextMuted,
      };
    }),

  toggleDeafen: () =>
    set((state) => {
      if (!state.inParty) return state;
      if (!state.deafened) {
        return {
          deafened: true,
          wasMutedBeforeDeafen: state.muted,
          muted: true,
        };
      }
      return {
        deafened: false,
        muted: state.wasMutedBeforeDeafen,
      };
    }),

  leaveParty: () =>
    set({
      inParty: false,
      connectionState: "idle",
      muted: true,
      deafened: false,
      wasMutedBeforeDeafen: true,
      members: [],
    }),

  seedMockParty: (members) =>
    set({
      inParty: members.length > 0,
      connectionState: members.length > 0 ? "connected" : "idle",
      // Matches prototype's active returning-party demo while documenting mic never auto-starts in real mode.
      muted: false,
      deafened: false,
      wasMutedBeforeDeafen: false,
      members,
      isMockPreview: true,
    }),
}));
