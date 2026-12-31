"use client";

import { create } from "zustand";
import { AVATAR_PRESET_PALETTES } from "@/lib/constants/artwork-palettes";
import type { AvatarConfig, GameId } from "@/types";

export interface MockGameStats {
  gameId: GameId;
  wins: number;
  draws: number;
  losses: number;
}

export interface MockMatchHistoryEntry {
  id: string;
  gameId: GameId;
  opponentName: string;
  result: "won" | "lost" | "draw";
  xpEarned: number;
  whenLabel: string;
}

interface MockAccountState {
  /** In-memory preview only — no passwords are ever stored here. */
  email: string;
  emailVerified: boolean;
  emailDeliveryFailed: boolean;
  resetRequestedFor: string | null;
  nickname: string;
  uid: string;
  level: number;
  xp: number;
  bio: string;
  coverId: string;
  avatar: AvatarConfig;
  stats: MockGameStats[];
  history: MockMatchHistoryEntry[];
  setPendingVerificationEmail: (email: string, verified?: boolean, deliveryFailed?: boolean) => void;
  markEmailVerified: () => void;
  setResetRequestedFor: (email: string | null) => void;
  setNickname: (nickname: string) => void;
  updateProfile: (patch: { nickname: string; bio: string; coverId: string }) => void;
  setAvatar: (avatar: AvatarConfig) => void;
  resetProfileToEmptyDemo: () => void;
  resetProfileToFilledDemo: () => void;
}

const DEFAULT_FILLED_STATS: MockGameStats[] = [
  { gameId: "tic-tac-toe", wins: 14, draws: 5, losses: 7 },
  { gameId: "four-in-a-row", wins: 9, draws: 1, losses: 6 },
  { gameId: "memory-match", wins: 6, draws: 0, losses: 4 },
];

const DEFAULT_FILLED_HISTORY: MockMatchHistoryEntry[] = [
  {
    id: "m-1",
    gameId: "four-in-a-row",
    opponentName: "Nusrat",
    result: "won",
    xpEarned: 30,
    whenLabel: "Today",
  },
  {
    id: "m-2",
    gameId: "tic-tac-toe",
    opponentName: "Rafi",
    result: "draw",
    xpEarned: 20,
    whenLabel: "Yesterday",
  },
  {
    id: "m-3",
    gameId: "memory-match",
    opponentName: "Sadia",
    result: "lost",
    xpEarned: 10,
    whenLabel: "2 days ago",
  },
];

/**
 * Ephemeral in-memory mock account store for Milestone 2 UI verification.
 * Changes are intentionally NOT persisted to a database or localStorage.
 */
export const useMockAccountStore = create<MockAccountState>((set) => ({
  email: "tasnim@example.com",
  emailVerified: false,
  emailDeliveryFailed: false,
  resetRequestedFor: null,
  nickname: "Tasnim",
  uid: "DV-7K3M-9QPX",
  level: 12,
  xp: 640,
  bio: "Always down for a quick Four in a Row rematch or late-night Memory Match.",
  coverId: "cosmic-orbits",
  avatar: { ...AVATAR_PRESET_PALETTES.tasnim },
  stats: DEFAULT_FILLED_STATS,
  history: DEFAULT_FILLED_HISTORY,

  setPendingVerificationEmail: (email, verified = false, deliveryFailed = false) =>
    set({ email, emailVerified: verified, emailDeliveryFailed: deliveryFailed }),
  markEmailVerified: () => set({ emailVerified: true }),
  setResetRequestedFor: (email) => set({ resetRequestedFor: email }),
  setNickname: (nickname) => set({ nickname }),
  updateProfile: (patch) =>
    set({
      nickname: patch.nickname,
      bio: patch.bio,
      coverId: patch.coverId,
    }),
  setAvatar: (avatar) => set({ avatar: { ...avatar } }),
  resetProfileToEmptyDemo: () =>
    set({
      bio: "",
      level: 1,
      xp: 0,
      stats: [],
      history: [],
    }),
  resetProfileToFilledDemo: () =>
    set({
      nickname: "Tasnim",
      level: 12,
      xp: 640,
      bio: "Always down for a quick Four in a Row rematch or late-night Memory Match.",
      coverId: "cosmic-orbits",
      stats: DEFAULT_FILLED_STATS,
      history: DEFAULT_FILLED_HISTORY,
    }),
}));
