"use client";

import { create } from "zustand";

const PENDING_KEY = "dv_anniversary_intro_pending";

interface AnniversaryIntroState {
  open: boolean;
  replayNonce: number;
  queueAfterLogin: () => void;
  consumePendingOnShellMount: () => void;
  openReplay: () => void;
  dismiss: () => void;
}

export const useAnniversaryIntroStore = create<AnniversaryIntroState>((set) => ({
  open: false,
  replayNonce: 0,
  queueAfterLogin: () => {
    try {
      window.sessionStorage.setItem(PENDING_KEY, "1");
    } catch {
      // Ignore storage restriction errors in private browsing.
    }
    set((s) => ({ open: true, replayNonce: s.replayNonce + 1 }));
  },
  consumePendingOnShellMount: () => {
    try {
      if (window.sessionStorage.getItem(PENDING_KEY) === "1") {
        window.sessionStorage.removeItem(PENDING_KEY);
        set((s) => ({ open: true, replayNonce: s.replayNonce + 1 }));
      }
    } catch {
      // Ignore storage restriction errors.
    }
  },
  openReplay: () => {
    set((s) => ({ open: true, replayNonce: s.replayNonce + 1 }));
  },
  dismiss: () => {
    try {
      window.sessionStorage.removeItem(PENDING_KEY);
    } catch {
      // Ignore storage restriction errors.
    }
    set({ open: false });
  },
}));
