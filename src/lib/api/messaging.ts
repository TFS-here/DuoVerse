import {
  ConversationDetailSchema,
  ConversationsInboxResponseSchema,
  MarkConversationReadResponseSchema,
  MessageSchema,
  MessagesPageSchema,
  UnreadMessagesSummarySchema,
  UpdateConversationPrefsResponseSchema,
  type ConversationDetailDTO,
  type ConversationsInboxResponseDTO,
  type MarkConversationReadResponseDTO,
  type MessageDTO,
  type UnreadMessagesSummaryDTO,
  type UpdateConversationPrefsResponseDTO,
} from "@duoverse/contracts";
import { apiRequest } from "@/lib/api/client";

/**
 * Typed REST Messaging API adapter matching M13.2 `MessagingController` (`/api/v1/conversations`).
 * Validates every response strictly against `@duoverse/contracts`.
 * Never reads or writes tokens in localStorage; relies strictly on HttpOnly session cookies.
 */

export async function fetchConversationsWithApi(params?: {
  cursor?: string;
  limit?: number;
  signal?: AbortSignal;
}): Promise<ConversationsInboxResponseDTO> {
  const sp = new URLSearchParams();
  if (params?.limit) sp.set("limit", String(params.limit));
  if (params?.cursor) sp.set("cursor", params.cursor);
  const qs = sp.toString();
  return apiRequest(`/api/v1/conversations${qs ? `?${qs}` : ""}`, {
    method: "GET",
    responseSchema: ConversationsInboxResponseSchema,
    signal: params?.signal,
  });
}

export async function openConversationWithApi(peerUid: string): Promise<ConversationDetailDTO> {
  return apiRequest("/api/v1/conversations", {
    method: "POST",
    body: { peerUid },
    responseSchema: ConversationDetailSchema,
    requestId: crypto.randomUUID(),
  });
}

export async function fetchUnreadMessagesCountWithApi(
  signal?: AbortSignal,
): Promise<UnreadMessagesSummaryDTO> {
  return apiRequest("/api/v1/conversations/unread-count", {
    method: "GET",
    responseSchema: UnreadMessagesSummarySchema,
    signal,
  });
}

export async function fetchConversationWithApi(
  conversationId: string,
  signal?: AbortSignal,
): Promise<ConversationDetailDTO> {
  return apiRequest(`/api/v1/conversations/${encodeURIComponent(conversationId)}`, {
    method: "GET",
    responseSchema: ConversationDetailSchema,
    signal,
  });
}

export async function fetchMessagesWithApi(
  conversationId: string,
  params?: { cursor?: string; afterSeq?: number; limit?: number; signal?: AbortSignal },
): Promise<{ items: MessageDTO[]; nextCursor: string | null }> {
  const sp = new URLSearchParams();
  if (params?.limit) sp.set("limit", String(params.limit));
  if (params?.cursor) sp.set("cursor", params.cursor);
  if (params?.afterSeq !== undefined) sp.set("afterSeq", String(params.afterSeq));
  const qs = sp.toString();
  return apiRequest(`/api/v1/conversations/${encodeURIComponent(conversationId)}/messages${qs ? `?${qs}` : ""}`, {
    method: "GET",
    responseSchema: MessagesPageSchema,
    signal: params?.signal,
  });
}

export async function sendMessageWithApi(
  conversationId: string,
  input: { body: string; idempotencyKey: string },
): Promise<MessageDTO> {
  return apiRequest(`/api/v1/conversations/${encodeURIComponent(conversationId)}/messages`, {
    method: "POST",
    body: {
      kind: "text",
      body: input.body,
      idempotencyKey: input.idempotencyKey,
    },
    responseSchema: MessageSchema,
    requestId: input.idempotencyKey,
    timeoutMs: 12_000,
  });
}

export async function markConversationReadWithApi(
  conversationId: string,
  lastReadMessageId: string,
): Promise<MarkConversationReadResponseDTO> {
  return apiRequest(`/api/v1/conversations/${encodeURIComponent(conversationId)}/read`, {
    method: "POST",
    body: { lastReadMessageId },
    responseSchema: MarkConversationReadResponseSchema,
  });
}

export async function updateConversationPrefsWithApi(
  conversationId: string,
  patch: { hidden?: boolean; muted?: boolean },
): Promise<UpdateConversationPrefsResponseDTO> {
  return apiRequest(`/api/v1/conversations/${encodeURIComponent(conversationId)}/preferences`, {
    method: "PATCH",
    body: patch,
    responseSchema: UpdateConversationPrefsResponseSchema,
  });
}
