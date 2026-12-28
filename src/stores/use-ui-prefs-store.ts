"use client";

import { create } from "zustand";

export type ReduceMotionPreference = "system" | "on" | "off";

interface UiPrefsState {
  reduceMotion: ReduceMotionPreference;
  singleKeyShortcuts: boolean;
  /** UI stub only in M0/M1 — no sound files are played. */
  soundEffectsStub: boolean;
  setReduceMotion: (pref: ReduceMotionPreference) => void;
  setSingleKeyShortcuts: (enabled: boolean) => void;
  setSoundEffectsStub: (enabled: boolean) => void;
}

export const useUiPrefsStore = create<UiPrefsState>((set) => ({
  reduceMotion: "system",
  singleKeyShortcuts: true,
  soundEffectsStub: false,
  setReduceMotion: (reduceMotion) => set({ reduceMotion }),
  setSingleKeyShortcuts: (singleKeyShortcuts) => set({ singleKeyShortcuts }),
  setSoundEffectsStub: (soundEffectsStub) => set({ soundEffectsStub }),
}));
