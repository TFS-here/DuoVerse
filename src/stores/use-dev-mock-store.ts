"use client";

import { create } from "zustand";

export type HomePreviewMode = "returning" | "new" | "loading" | "error";

interface DevMockState {
  previewMode: HomePreviewMode;
  simulateOffline: boolean;
  showBanglaSample: boolean;
  setPreviewMode: (mode: HomePreviewMode) => void;
  setSimulateOffline: (offline: boolean) => void;
  setShowBanglaSample: (show: boolean) => void;
}

/**
 * Dev-only preview state switcher (mirrors .proto in DuoVerse Home dashboard.html).
 * Never rendered when NEXT_PUBLIC_ENABLE_DEV_CONTROLS is disabled or in production builds.
 */
export const useDevMockStore = create<DevMockState>((set) => ({
  previewMode: "returning",
  simulateOffline: false,
  showBanglaSample: false,
  setPreviewMode: (previewMode) => set({ previewMode }),
  setSimulateOffline: (simulateOffline) => set({ simulateOffline }),
  setShowBanglaSample: (showBanglaSample) => set({ showBanglaSample }),
}));
