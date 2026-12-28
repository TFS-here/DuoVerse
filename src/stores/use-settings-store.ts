"use client";

import { create } from "zustand";
import {
  cancelAccountDeletion,
  completeDataExport,
  INITIAL_ACCOUNT_DELETION_STATE,
  INITIAL_ACCOUNT_EXPORT_STATE,
  requestAccountDeletion,
  resetDataExport,
  startDataExport,
  type AccountDeletionState,
  type AccountDeletionStatus,
  type AccountExportState,
  type DeletionTransitionResult,
  type ExportLifecycleStatus,
  type ExportTransitionResult,
} from "@/features/settings/account-lifecycle";

export type FriendRequestPolicy = "everyone" | "no_one";
export type { AccountDeletionStatus, ExportLifecycleStatus };

interface SettingsState {
  // Privacy (UI-only mock previews — see docs/settings-persistence-boundary.md)
  findableByNickname: boolean;
  friendRequestPolicy: FriendRequestPolicy;
  showOnlineStatus: boolean;
  readReceipts: boolean;

  // Notifications (UI-only mock previews; moderation notices always stay locked ON)
  notifyRequests: boolean;
  notifyInvites: boolean;
  notifyMessages: boolean;
  notifyAnnouncements: boolean;

  // Audio (UI stubs — no real devices, LiveKit, or audio playback connected)
  selectedInputDevice: string;
  selectedOutputDevice: string;
  gameVolume: number;

  // Account export lifecycle UI (mock only — pure state machine in account-lifecycle.ts)
  exportState: AccountExportState;

  // Account deletion lifecycle UI (mock 14-day cancel window — pure state machine)
  deletionState: AccountDeletionState;

  setFindableByNickname: (value: boolean) => void;
  setFriendRequestPolicy: (value: FriendRequestPolicy) => void;
  setShowOnlineStatus: (value: boolean) => void;
  setReadReceipts: (value: boolean) => void;

  setNotifyRequests: (value: boolean) => void;
  setNotifyInvites: (value: boolean) => void;
  setNotifyMessages: (value: boolean) => void;
  setNotifyAnnouncements: (value: boolean) => void;

  setSelectedInputDevice: (value: string) => void;
  setSelectedOutputDevice: (value: string) => void;
  setGameVolume: (value: number) => void;

  startMockExport: (requestedAtLabel: string) => ExportTransitionResult;
  completeMockExport: () => ExportTransitionResult;
  resetMockExport: () => ExportTransitionResult;

  scheduleMockDeletion: (nowMs?: number) => DeletionTransitionResult;
  cancelMockDeletion: () => DeletionTransitionResult;
}

/**
 * Ephemeral in-memory mock store for Milestone 6 Settings UI.
 * Nothing here is persisted to a backend database or localStorage.
 * See docs/settings-persistence-boundary.md for the client vs server boundary.
 */
export const useSettingsStore = create<SettingsState>((set, get) => ({
  findableByNickname: true,
  friendRequestPolicy: "everyone",
  showOnlineStatus: true,
  readReceipts: true,

  notifyRequests: true,
  notifyInvites: true,
  notifyMessages: true,
  notifyAnnouncements: true,

  selectedInputDevice: "default-mic",
  selectedOutputDevice: "default-speaker",
  gameVolume: 70,

  exportState: { ...INITIAL_ACCOUNT_EXPORT_STATE },
  deletionState: { ...INITIAL_ACCOUNT_DELETION_STATE },

  setFindableByNickname: (findableByNickname) => set({ findableByNickname }),
  setFriendRequestPolicy: (friendRequestPolicy) => set({ friendRequestPolicy }),
  setShowOnlineStatus: (showOnlineStatus) => set({ showOnlineStatus }),
  setReadReceipts: (readReceipts) => set({ readReceipts }),

  setNotifyRequests: (notifyRequests) => set({ notifyRequests }),
  setNotifyInvites: (notifyInvites) => set({ notifyInvites }),
  setNotifyMessages: (notifyMessages) => set({ notifyMessages }),
  setNotifyAnnouncements: (notifyAnnouncements) => set({ notifyAnnouncements }),

  setSelectedInputDevice: (selectedInputDevice) => set({ selectedInputDevice }),
  setSelectedOutputDevice: (selectedOutputDevice) => set({ selectedOutputDevice }),
  setGameVolume: (gameVolume) =>
    set({ gameVolume: Math.max(0, Math.min(100, Math.round(gameVolume))) }),

  startMockExport: (requestedAtLabel) => {
    const res = startDataExport(get().exportState, requestedAtLabel);
    if (res.ok) set({ exportState: res.state });
    return res;
  },

  completeMockExport: () => {
    const res = completeDataExport(get().exportState);
    if (res.ok) set({ exportState: res.state });
    return res;
  },

  resetMockExport: () => {
    const res = resetDataExport(get().exportState);
    if (res.ok) set({ exportState: res.state });
    return res;
  },

  scheduleMockDeletion: (nowMs = Date.now()) => {
    const res = requestAccountDeletion(get().deletionState, nowMs);
    if (res.ok) set({ deletionState: res.state });
    return res;
  },

  cancelMockDeletion: () => {
    const res = cancelAccountDeletion(get().deletionState);
    if (res.ok) set({ deletionState: res.state });
    return res;
  },
}));
