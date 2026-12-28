"use client";

import { create } from "zustand";

export type ToastVariant = "info" | "success" | "error";

export interface ToastItem {
  id: string;
  message: string;
  variant: ToastVariant;
}

interface ToastState {
  toasts: ToastItem[];
  push: (message: string, variant?: ToastVariant) => string;
  dismiss: (id: string) => void;
  clear: () => void;
}

const MAX_TOASTS = 3;
const AUTO_DISMISS_MS = 5_000;
const timers = new Map<string, number>();

export const useToastStore = create<ToastState>((set, get) => ({
  toasts: [],
  push: (message, variant = "success") => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    set((state) => {
      const next = [...state.toasts, { id, message, variant }];
      if (next.length > MAX_TOASTS) {
        const dropped = next.slice(0, next.length - MAX_TOASTS);
        for (const item of dropped) {
          const timer = timers.get(item.id);
          if (timer !== undefined) {
            window.clearTimeout(timer);
            timers.delete(item.id);
          }
        }
        return { toasts: next.slice(-MAX_TOASTS) };
      }
      return { toasts: next };
    });

    // Spec rule: error toasts persist until manually dismissed; info/success leave after 5s.
    if (variant !== "error" && typeof window !== "undefined") {
      const timer = window.setTimeout(() => {
        timers.delete(id);
        get().dismiss(id);
      }, AUTO_DISMISS_MS);
      timers.set(id, timer);
    }

    return id;
  },
  dismiss: (id) => {
    const timer = timers.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timers.delete(id);
    }
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
  },
  clear: () => {
    for (const timer of timers.values()) {
      window.clearTimeout(timer);
    }
    timers.clear();
    set({ toasts: [] });
  },
}));
