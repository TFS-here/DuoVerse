"use client";

import { create } from "zustand";
import type { GameId, RoomInviteBannerItem } from "@/types";

export interface ActiveRoomSummary {
  code: string;
  gameId?: GameId;
}

interface InviteBannerState {
  invite: RoomInviteBannerItem | null;
  activeRoom: ActiveRoomSummary | null;
  /** Shared invite-sent toggle state so Hero and Friends panel stay in sync. */
  invitedUids: Record<string, boolean>;
  showInvite: (invite: Omit<RoomInviteBannerItem, "expiresAt">) => void;
  dismissInvite: () => void;
  setActiveRoom: (room: ActiveRoomSummary | null) => void;
  /** Toggles invite state for a friend and returns the new invited boolean. */
  toggleFriendInvite: (uid: string) => boolean;
  clearFriendInvites: () => void;
}

const INVITE_TTL_MS = 30_000;
let expireTimer: number | undefined;

export const useInviteBannerStore = create<InviteBannerState>((set, get) => ({
  invite: null,
  activeRoom: null,
  invitedUids: {},
  showInvite: (payload) => {
    if (expireTimer !== undefined) {
      window.clearTimeout(expireTimer);
      expireTimer = undefined;
    }
    const expiresAt = Date.now() + INVITE_TTL_MS;
    set({ invite: { ...payload, expiresAt } });
    if (typeof window !== "undefined") {
      expireTimer = window.setTimeout(() => {
        expireTimer = undefined;
        set({ invite: null });
      }, INVITE_TTL_MS);
    }
  },
  dismissInvite: () => {
    if (expireTimer !== undefined) {
      window.clearTimeout(expireTimer);
      expireTimer = undefined;
    }
    set({ invite: null });
  },
  setActiveRoom: (activeRoom) => set({ activeRoom }),
  toggleFriendInvite: (uid) => {
    const nextInvited = !get().invitedUids[uid];
    set((state) => ({
      invitedUids: {
        ...state.invitedUids,
        [uid]: nextInvited,
      },
    }));
    return nextInvited;
  },
  clearFriendInvites: () => set({ invitedUids: {} }),
}));
