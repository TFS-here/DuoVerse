"use client";

import { useCallback } from "react";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import {
  MessageSchema,
  type ConversationDetailDTO,
  type ConversationsInboxResponseDTO,
  type MessageDTO,
  type MessageSendCommandDTO,
} from "@duoverse/contracts";
import { useAuthSession } from "@/features/auth/hooks/use-auth-session";
import {
  applyConversationTombstoneToCache,
  flattenConversationPages,
  mergeMessagesIntoCache,
  MESSAGING_QUERY_KEYS,
  type MessagesPage,
} from "@/features/messaging/messaging-cache";
import {
  mapMessagingError,
  prepareOutgoingAttempt,
  type OutgoingMessageAttempt,
} from "@/features/messaging/messaging-logic";
import { DuoVerseApiError } from "@/lib/api/client";
import {
  fetchConversationsWithApi,
  fetchConversationWithApi,
  fetchMessagesWithApi,
  fetchUnreadMessagesCountWithApi,
  markConversationReadWithApi,
  openConversationWithApi,
  sendMessageWithApi,
  updateConversationPrefsWithApi,
} from "@/lib/api/messaging";
import { isMockMode } from "@/lib/env";
import { getRealtimeSocket } from "@/lib/socket/client";
import {
  fetchMockConversation,
  fetchMockConversations,
  fetchMockMessages,
  fetchMockUnreadMessagesCount,
  markMockConversationRead,
  openMockConversation,
  sendMockMessage,
  updateMockConversationPrefs,
} from "@/mocks/api/messaging";
import { useDevMockStore } from "@/stores/use-dev-mock-store";
import { useMessagingUiStore } from "@/stores/use-messaging-ui-store";
import { useMockAccountStore } from "@/stores/use-mock-account-store";
import { useRealtimeStore } from "@/stores/use-realtime-store";

/** Returns the active player's UID cleanly across mock and HTTP session modes. */
export function useCurrentMessagingUid(): string {
  const mockUid = useMockAccountStore((s) => s.uid);
  const { data: session } = useAuthSession();
  return isMockMode ? mockUid : (session?.user.uid ?? "");
}

export function useConversationsQuery(enabled = true) {
  const previewMode = useDevMockStore((s) => s.previewMode);
  const removedIds = useMessagingUiStore((s) => s.removedConversationIds);
  const query = useInfiniteQuery<
    ConversationsInboxResponseDTO,
    Error,
    InfiniteData<ConversationsInboxResponseDTO>,
    readonly unknown[],
    string | undefined
  >({
    queryKey: isMockMode
      ? [...MESSAGING_QUERY_KEYS.conversations, "mock", previewMode]
      : MESSAGING_QUERY_KEYS.conversations,
    initialPageParam: undefined,
    queryFn: ({ pageParam, signal }) =>
      isMockMode
        ? fetchMockConversations({ cursor: pageParam, limit: 20 })
        : fetchConversationsWithApi({ cursor: pageParam, limit: 20, signal }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled,
  });

  const items = flattenConversationPages(query.data, removedIds);
  const totalUnread = query.data?.pages[0]?.totalUnread ?? 0;
  return { ...query, items, totalUnread };
}

export function useUnreadMessagesQuery(enabled = true) {
  const previewMode = useDevMockStore((s) => s.previewMode);
  return useQuery({
    queryKey: isMockMode
      ? [...MESSAGING_QUERY_KEYS.unreadCount, "mock", previewMode]
      : MESSAGING_QUERY_KEYS.unreadCount,
    queryFn: ({ signal }) =>
      isMockMode ? fetchMockUnreadMessagesCount() : fetchUnreadMessagesCountWithApi(signal),
    enabled,
    staleTime: 15_000,
  });
}

export function useConversationDetailQuery(conversationId: string | null) {
  const isRemoved = useMessagingUiStore((s) =>
    conversationId ? conversationId in s.removedConversationIds : false,
  );
  return useQuery({
    queryKey: conversationId
      ? MESSAGING_QUERY_KEYS.conversation(conversationId)
      : ["messaging", "conversation", "none"],
    queryFn: ({ signal }) =>
      isMockMode
        ? fetchMockConversation(conversationId!)
        : fetchConversationWithApi(conversationId!, signal),
    enabled: Boolean(conversationId) && !isRemoved,
    retry: (count, error) => {
      if (
        error instanceof DuoVerseApiError &&
        (error.details.status === 404 || error.details.status === 401)
      ) {
        return false;
      }
      return count < 1;
    },
  });
}

export function useMessagesInfiniteQuery(conversationId: string | null) {
  const isRemoved = useMessagingUiStore((s) =>
    conversationId ? conversationId in s.removedConversationIds : false,
  );
  return useInfiniteQuery<
    MessagesPage,
    Error,
    InfiniteData<MessagesPage>,
    readonly unknown[],
    string | undefined
  >({
    queryKey: conversationId
      ? MESSAGING_QUERY_KEYS.messages(conversationId)
      : ["messaging", "messages", "none"],
    initialPageParam: undefined,
    queryFn: ({ pageParam, signal }) =>
      isMockMode
        ? fetchMockMessages(conversationId!, { cursor: pageParam, limit: 25 })
        : fetchMessagesWithApi(conversationId!, { cursor: pageParam, limit: 30, signal }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: Boolean(conversationId) && !isRemoved,
    retry: (count, error) => {
      if (
        error instanceof DuoVerseApiError &&
        (error.details.status === 404 || error.details.status === 401)
      ) {
        return false;
      }
      return count < 1;
    },
  });
}

export function useOpenConversationMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (peerUid: string) =>
      isMockMode ? openMockConversation(peerUid) : openConversationWithApi(peerUid),
    onSuccess: (detail) => {
      queryClient.setQueryData(MESSAGING_QUERY_KEYS.conversation(detail.id), detail);
      void queryClient.invalidateQueries({ queryKey: MESSAGING_QUERY_KEYS.conversations });
    },
  });
}

export function useMarkConversationReadMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { conversationId: string; lastReadMessageId: string }) =>
      isMockMode
        ? markMockConversationRead(input.conversationId, input.lastReadMessageId)
        : markConversationReadWithApi(input.conversationId, input.lastReadMessageId),
    onSuccess: (res) => {
      queryClient.setQueryData<ConversationDetailDTO>(
        MESSAGING_QUERY_KEYS.conversation(res.conversationId),
        (current) =>
          current
            ? {
                ...current,
                lastReadSeq: Math.max(current.lastReadSeq, res.lastReadSeq),
                unreadCount: res.unreadCount,
              }
            : current,
      );
      queryClient.setQueryData(MESSAGING_QUERY_KEYS.unreadCount, { totalUnread: res.totalUnread });
      void queryClient.invalidateQueries({ queryKey: MESSAGING_QUERY_KEYS.conversations });
      if (isMockMode) {
        void queryClient.invalidateQueries({ queryKey: MESSAGING_QUERY_KEYS.unreadCount });
      }
    },
  });
}

export function useUpdateConversationPrefsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      conversationId: string;
      patch: { hidden?: boolean; muted?: boolean };
    }) =>
      isMockMode
        ? updateMockConversationPrefs(input.conversationId, input.patch)
        : updateConversationPrefsWithApi(input.conversationId, input.patch),
    onSuccess: (res) => {
      queryClient.setQueryData<ConversationDetailDTO>(
        MESSAGING_QUERY_KEYS.conversation(res.conversationId),
        (current) => (current ? { ...current, mutedUntilIso: res.mutedUntilIso } : current),
      );
      void queryClient.invalidateQueries({ queryKey: MESSAGING_QUERY_KEYS.conversations });
      void queryClient.invalidateQueries({ queryKey: MESSAGING_QUERY_KEYS.unreadCount });
    },
  });
}

/**
 * Reliable send/retry hook:
 * - Preserves exact original `idempotencyKey` on retry of a failed logical message.
 * - Prefers authenticated Socket.IO `message:send` when connected in HTTP mode; falls back cleanly
 *   to REST `POST /api/v1/conversations/:id/messages` with the SAME `idempotencyKey` when disconnected.
 * - Never fabricates `delivered` or `read` status — strictly renders server-returned state.
 */
export function useSendMessageController(conversationId: string) {
  const queryClient = useQueryClient();
  const selfUid = useCurrentMessagingUid();

  const dispatchAttempt = useCallback(
    async (attempt: OutgoingMessageAttempt): Promise<{ ok: boolean; error?: ReturnType<typeof mapMessagingError> }> => {
      const ui = useMessagingUiStore.getState();
      if (conversationId in ui.removedConversationIds) {
        return {
          ok: false,
          error: mapMessagingError({ code: "CONVERSATION_NOT_FOUND" }),
        };
      }

      ui.upsertOutboxAttempt(attempt);

      try {
        let serverMessage: MessageDTO;

        if (isMockMode) {
          serverMessage = await sendMockMessage(conversationId, {
            body: attempt.body,
            idempotencyKey: attempt.idempotencyKey,
          });
        } else {
          const socket = getRealtimeSocket();
          if (socket.status === "connected") {
            const payload: MessageSendCommandDTO = {
              conversationId,
              kind: "text",
              body: attempt.body,
              idempotencyKey: attempt.idempotencyKey,
            };
            const ack = await socket.emitWithAck<
              MessageSendCommandDTO,
              { message: MessageDTO; deduped?: boolean }
            >("message:send", payload, 8_000);
            if (!ack.ok) {
              throw new DuoVerseApiError({
                code: ack.error.code,
                message: ack.error.message,
                retryAfterSeconds: ack.error.retryAfterSeconds,
              });
            }
            serverMessage = MessageSchema.parse(ack.data.message);
          } else {
            serverMessage = await sendMessageWithApi(conversationId, {
              body: attempt.body,
              idempotencyKey: attempt.idempotencyKey,
            });
          }
        }

        const removedIds = useMessagingUiStore.getState().removedConversationIds;
        if (!(conversationId in removedIds)) {
          mergeMessagesIntoCache(queryClient, conversationId, [serverMessage], removedIds);
          queryClient.setQueryData<ConversationDetailDTO>(
            MESSAGING_QUERY_KEYS.conversation(conversationId),
            (current) =>
              current
                ? {
                    ...current,
                    lastMessage: serverMessage,
                  }
                : current,
          );
          void queryClient.invalidateQueries({ queryKey: MESSAGING_QUERY_KEYS.conversations });
        }
        useMessagingUiStore.getState().removeOutboxAttempt(conversationId, attempt.idempotencyKey);
        return { ok: true };
      } catch (err) {
        const mapped =
          err instanceof DuoVerseApiError
            ? mapMessagingError(err.details)
            : mapMessagingError({
                code: err instanceof Error && err.name === "AbortError" ? "INTERNAL_ERROR" : "INTERNAL_ERROR",
                message:
                  err instanceof Error && err.name === "AbortError"
                    ? "Request timed out. Retry sends the same message safely."
                    : "Message couldn’t be sent. Tap Retry to try again.",
              });

        if (mapped.marksRemoved) {
          useMessagingUiStore.getState().markConversationRemoved(conversationId);
          applyConversationTombstoneToCache(queryClient, conversationId);
          return { ok: false, error: mapped };
        }

        if (mapped.code === "NOT_FRIENDS") {
          queryClient.setQueryData<ConversationDetailDTO>(
            MESSAGING_QUERY_KEYS.conversation(conversationId),
            (current) => (current ? { ...current, readOnly: true } : current),
          );
        }

        if (mapped.requiresAuth) {
          useRealtimeStore.getState().setRevokedReason("session_expired");
        }

        useMessagingUiStore.getState().updateOutboxAttempt(conversationId, attempt.idempotencyKey, {
          state: "failed",
          errorCode: mapped.code,
          errorMessage: mapped.message,
          retryable: mapped.retryable,
          retryAfterSeconds: mapped.retryAfterSeconds,
        });
        return { ok: false, error: mapped };
      }
    },
    [conversationId, queryClient],
  );

  const sendNewMessage = useCallback(
    async (rawBody: string) => {
      const prepared = prepareOutgoingAttempt({
        conversationId,
        senderUid: selfUid || "pending",
        rawBody,
      });
      if (!prepared.ok) {
        return { ok: false as const, validationError: prepared.message };
      }
      useMessagingUiStore.getState().clearDraft(conversationId);
      const res = await dispatchAttempt(prepared.attempt);
      return { ok: res.ok, error: res.error };
    },
    [conversationId, dispatchAttempt, selfUid],
  );

  const retryAttempt = useCallback(
    async (existingAttempt: OutgoingMessageAttempt) => {
      const prepared = prepareOutgoingAttempt({
        conversationId,
        senderUid: existingAttempt.senderUid,
        rawBody: existingAttempt.body,
        existingAttempt,
      });
      if (!prepared.ok) return { ok: false as const };
      return dispatchAttempt(prepared.attempt);
    },
    [conversationId, dispatchAttempt],
  );

  return { sendNewMessage, retryAttempt };
}
