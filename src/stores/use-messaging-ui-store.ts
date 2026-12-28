"use client";

import { create } from "zustand";
import type { OutgoingMessageAttempt } from "@/features/messaging/messaging-logic";

/**
 * Ephemeral client-only messaging UI state (Zustand).
 * Server-owned conversations, messages, and unread counts live strictly in TanStack Query.
 * Nothing here is stored in localStorage.
 */
interface MessagingUiState {
  /** Active conversation currently open on screen (used for reconnect resync). */
  activeConversationId: string | null;
  /** Tombstoned conversation IDs (`conversationId -> removedAtIso`) blocking delayed resurrection. */
  removedConversationIds: Record<string, string>;
  /** Transient unsent/sending/retrying/failed outgoing attempts keyed by conversation ID. */
  outboxByConversation: Record<string, OutgoingMessageAttempt[]>;
  /** Unsent composer drafts per conversation ID (cleared on send or tombstone). */
  draftByConversation: Record<string, string>;
  /** Mock-only toggles for testing chat-restriction or next-send-failure recovery UX. */
  mockChatRestricted: boolean;
  mockFailNextSend: boolean;

  setActiveConversationId: (id: string | null) => void;
  markConversationRemoved: (conversationId: string, removedAtIso?: string) => void;
  isConversationRemoved: (conversationId: string) => boolean;

  upsertOutboxAttempt: (attempt: OutgoingMessageAttempt) => void;
  updateOutboxAttempt: (
    conversationId: string,
    idempotencyKey: string,
    patch: Partial<OutgoingMessageAttempt>,
  ) => void;
  removeOutboxAttempt: (conversationId: string, idempotencyKey: string) => void;

  setDraft: (conversationId: string, value: string) => void;
  clearDraft: (conversationId: string) => void;

  setMockChatRestricted: (value: boolean) => void;
  setMockFailNextSend: (value: boolean) => void;
  resetTransientMessagingState: () => void;
}

export const useMessagingUiStore = create<MessagingUiState>((set, get) => ({
  activeConversationId: null,
  removedConversationIds: {},
  outboxByConversation: {},
  draftByConversation: {},
  mockChatRestricted: false,
  mockFailNextSend: false,

  setActiveConversationId: (activeConversationId) => set({ activeConversationId }),

  markConversationRemoved: (conversationId, removedAtIso = new Date().toISOString()) =>
    set((state) => {
      const nextOutbox = { ...state.outboxByConversation };
      delete nextOutbox[conversationId];
      const nextDrafts = { ...state.draftByConversation };
      delete nextDrafts[conversationId];
      return {
        removedConversationIds: {
          ...state.removedConversationIds,
          [conversationId]: removedAtIso,
        },
        outboxByConversation: nextOutbox,
        draftByConversation: nextDrafts,
      };
    }),

  isConversationRemoved: (conversationId) => conversationId in get().removedConversationIds,

  upsertOutboxAttempt: (attempt) =>
    set((state) => {
      if (attempt.conversationId in state.removedConversationIds) return state;
      const list = state.outboxByConversation[attempt.conversationId] ?? [];
      const idx = list.findIndex((a) => a.idempotencyKey === attempt.idempotencyKey);
      const nextList =
        idx >= 0 ? list.map((a, i) => (i === idx ? attempt : a)) : [...list, attempt];
      return {
        outboxByConversation: {
          ...state.outboxByConversation,
          [attempt.conversationId]: nextList,
        },
      };
    }),

  updateOutboxAttempt: (conversationId, idempotencyKey, patch) =>
    set((state) => {
      const list = state.outboxByConversation[conversationId];
      if (!list) return state;
      return {
        outboxByConversation: {
          ...state.outboxByConversation,
          [conversationId]: list.map((item) =>
            item.idempotencyKey === idempotencyKey ? { ...item, ...patch } : item,
          ),
        },
      };
    }),

  removeOutboxAttempt: (conversationId, idempotencyKey) =>
    set((state) => {
      const list = state.outboxByConversation[conversationId];
      if (!list) return state;
      const filtered = list.filter((item) => item.idempotencyKey !== idempotencyKey);
      const nextOutbox = { ...state.outboxByConversation };
      if (filtered.length === 0) delete nextOutbox[conversationId];
      else nextOutbox[conversationId] = filtered;
      return { outboxByConversation: nextOutbox };
    }),

  setDraft: (conversationId, value) =>
    set((state) => {
      if (conversationId in state.removedConversationIds) return state;
      return {
        draftByConversation: {
          ...state.draftByConversation,
          [conversationId]: value,
        },
      };
    }),

  clearDraft: (conversationId) =>
    set((state) => {
      if (!(conversationId in state.draftByConversation)) return state;
      const nextDrafts = { ...state.draftByConversation };
      delete nextDrafts[conversationId];
      return { draftByConversation: nextDrafts };
    }),

  setMockChatRestricted: (mockChatRestricted) => set({ mockChatRestricted }),
  setMockFailNextSend: (mockFailNextSend) => set({ mockFailNextSend }),

  resetTransientMessagingState: () =>
    set({
      activeConversationId: null,
      removedConversationIds: {},
      outboxByConversation: {},
      draftByConversation: {},
    }),
}));
