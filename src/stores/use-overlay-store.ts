"use client";

import { create } from "zustand";
import type { GameId } from "@/types";

export type ActiveDialog =
  | { type: "create-room"; gameId?: GameId }
  | { type: "join-code" }
  | null;

export type ActivePopover = "bell" | "party" | "account" | null;

interface OverlayState {
  dialog: ActiveDialog;
  popover: ActivePopover;
  openCreateRoom: (gameId?: GameId) => void;
  openJoinCode: () => void;
  closeDialog: () => void;
  setPopover: (popover: ActivePopover) => void;
  togglePopover: (popover: Exclude<ActivePopover, null>) => void;
  closePopover: () => void;
  closeAll: () => void;
}

export const useOverlayStore = create<OverlayState>((set) => ({
  dialog: null,
  popover: null,
  openCreateRoom: (gameId) => set({ dialog: { type: "create-room", gameId }, popover: null }),
  openJoinCode: () => set({ dialog: { type: "join-code" }, popover: null }),
  closeDialog: () => set({ dialog: null }),
  setPopover: (popover) => set({ popover }),
  togglePopover: (target) =>
    set((state) => ({ popover: state.popover === target ? null : target })),
  closePopover: () => set({ popover: null }),
  closeAll: () => set({ dialog: null, popover: null }),
}));
