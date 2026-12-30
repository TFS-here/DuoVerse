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
  /** Active backend party identifier (e.g. "duo:<uuid>" or "room:<code>"). */
  partyId: string | null;
  roomName: string | null;
  roomType: "duo" | "room" | null;
  lastError: string | null;
  toggleMute: () => void;
  toggleDeafen: () => void;
  leaveParty: () => void;
  seedMockParty: (members: PartyMember[]) => void;
  setLiveJoining: (input: {
    partyId: string;
    roomType: "duo" | "room";
    members: PartyMember[];
  }) => void;
  setLiveConnected: (input: {
    partyId: string;
    roomType: "duo" | "room";
    roomName: string;
    members: PartyMember[];
  }) => void;
  setLiveConnectionState: (state: VoiceConnectionState) => void;
  setLiveMembers: (members: PartyMember[]) => void;
  setLiveMuted: (muted: boolean) => void;
  setLiveDeafened: (deafened: boolean, muted: boolean, wasMutedBeforeDeafen: boolean) => void;
  setLiveEnded: (input: { connectionState: VoiceConnectionState; error: string | null }) => void;
}

/**
 * Voice UI state stored at the app-shell level so it survives route navigation.
 * Implements the Stage 5 deafen contract:
 *   Deafen also mutes you; undeafening restores your earlier mic state.
 * Never stores LiveKit JWTs in state or browser storage.
 */
export const useVoiceStore = create<VoiceState>((set) => ({
  inParty: false,
  connectionState: "idle",
  muted: true,
  deafened: false,
  wasMutedBeforeDeafen: true,
  members: [],
  isMockPreview: true,
  partyId: null,
  roomName: null,
  roomType: null,
  lastError: null,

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
      partyId: null,
      roomName: null,
      roomType: null,
      lastError: null,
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
      partyId: null,
      roomName: null,
      roomType: null,
      lastError: null,
    }),

  setLiveJoining: ({ partyId, roomType, members }) =>
    set({
      inParty: true,
      connectionState: "connecting",
      muted: true,
      deafened: false,
      wasMutedBeforeDeafen: true,
      members,
      isMockPreview: false,
      partyId,
      roomName: null,
      roomType,
      lastError: null,
    }),

  setLiveConnected: ({ partyId, roomType, roomName, members }) =>
    set({
      inParty: true,
      connectionState: "connected",
      muted: true,
      deafened: false,
      wasMutedBeforeDeafen: true,
      members,
      isMockPreview: false,
      partyId,
      roomName,
      roomType,
      lastError: null,
    }),

  setLiveConnectionState: (connectionState) => set({ connectionState }),

  setLiveMembers: (members) => set({ members }),

  setLiveMuted: (muted) =>
    set((state) => ({
      muted,
      wasMutedBeforeDeafen: state.deafened ? state.wasMutedBeforeDeafen : muted,
    })),

  setLiveDeafened: (deafened, muted, wasMutedBeforeDeafen) =>
    set({ deafened, muted, wasMutedBeforeDeafen }),

  setLiveEnded: ({ connectionState, error }) =>
    set({
      inParty: false,
      connectionState,
      muted: true,
      deafened: false,
      wasMutedBeforeDeafen: true,
      members: [],
      partyId: null,
      roomName: null,
      roomType: null,
      lastError: error,
    }),
}));
