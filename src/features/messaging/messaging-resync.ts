import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import {
  ConversationResyncResponseSchema,
  type ConversationDetailDTO,
  type ConversationResyncCommandDTO,
  type ConversationResyncResponseDTO,
} from "@duoverse/contracts";
import {
  applyConversationTombstoneToCache,
  flattenMessagePages,
  mergeMessagesIntoCache,
  MESSAGING_QUERY_KEYS,
  type MessagesPage,
} from "./messaging-cache.ts";
import {
  chunkSeqsForBatchAck,
  computeContiguousLoadedSeq,
  shouldAcceptConversationEvent,
} from "./messaging-logic.ts";
import type { SocketClientAdapter } from "../../lib/socket/client.ts";
import { useMessagingUiStore } from "../../stores/use-messaging-ui-store.ts";

/**
 * Shared reconnect & sequence-gap resync routine (`conversation:resync` -> `message:delivered_ack_batch`).
 * Never resurrects tombstoned conversations, strictly validates server responses,
 * and omits `peerLastReadSeq` whenever the server omits it (mutual readReceipts privacy).
 */
export async function resyncConversationOverSocket(input: {
  socket: SocketClientAdapter;
  queryClient: QueryClient;
  conversationId: string;
  selfUid: string;
  afterSeqOverride?: number;
}): Promise<{ ok: boolean; removed?: boolean; recoveredCount?: number }> {
  const { socket, queryClient, conversationId, selfUid, afterSeqOverride } = input;
  const ui = useMessagingUiStore.getState();
  if (!shouldAcceptConversationEvent(ui.removedConversationIds, conversationId)) {
    return { ok: false, removed: true };
  }

  const cachedPages = queryClient.getQueryData<InfiniteData<MessagesPage>>(
    MESSAGING_QUERY_KEYS.messages(conversationId),
  );
  const existing = flattenMessagePages(cachedPages);
  const afterSeq =
    afterSeqOverride !== undefined
      ? Math.max(0, afterSeqOverride)
      : existing.length > 0
        ? computeContiguousLoadedSeq(existing)
        : 0;

  let cursor = afterSeq;
  let recoveredCount = 0;

  // Drain up to 4 pages (200 messages) cleanly to catch up after a gap or brief disconnect.
  for (let page = 0; page < 4; page += 1) {
    const command: ConversationResyncCommandDTO = {
      conversationId,
      afterSeq: cursor,
      limit: 50,
    };
    const ack = await socket.emitWithAck<ConversationResyncCommandDTO, ConversationResyncResponseDTO>(
      "conversation:resync",
      command,
    );
    if (!ack.ok) {
      if (ack.error.code === "CONVERSATION_NOT_FOUND") {
        useMessagingUiStore.getState().markConversationRemoved(conversationId);
        applyConversationTombstoneToCache(queryClient, conversationId);
        return { ok: false, removed: true };
      }
      return { ok: false };
    }

    const parsed = ConversationResyncResponseSchema.safeParse(ack.data);
    if (!parsed.success) return { ok: false };

    const freshRemoved = useMessagingUiStore.getState().removedConversationIds;
    if (!shouldAcceptConversationEvent(freshRemoved, conversationId)) {
      return { ok: false, removed: true };
    }

    const data = parsed.data;
    if (data.messages.length > 0) {
      mergeMessagesIntoCache(queryClient, conversationId, data.messages, freshRemoved);
      recoveredCount += data.messages.length;
      const undeliveredIncomingSeqs = data.messages
        .filter((m) => m.senderUid !== selfUid && m.deliveredAtIso == null)
        .map((m) => m.seq);
      for (const chunk of chunkSeqsForBatchAck(undeliveredIncomingSeqs)) {
        const batchAck = await socket.sendMessageDeliveredAckBatch({
          conversationId,
          messageSeqs: chunk,
        });
        if (!batchAck.ok && batchAck.error.code === "CONVERSATION_NOT_FOUND") {
          useMessagingUiStore.getState().markConversationRemoved(conversationId);
          applyConversationTombstoneToCache(queryClient, conversationId);
          return { ok: false, removed: true };
        }
      }
      cursor = Math.max(cursor, data.messages[data.messages.length - 1]!.seq);
    }

    queryClient.setQueryData<ConversationDetailDTO>(
      MESSAGING_QUERY_KEYS.conversation(conversationId),
      (current) => {
        if (!current) return current;
        const { peerLastReadSeq: _dropped, ...rest } = current;
        void _dropped;
        return {
          ...rest,
          lastReadSeq: data.lastReadSeq,
          lastDeliveredSeq: data.lastDeliveredSeq,
          peerLastDeliveredSeq: data.peerLastDeliveredSeq,
          readOnly: data.readOnly,
          ...(data.peerLastReadSeq !== undefined ? { peerLastReadSeq: data.peerLastReadSeq } : {}),
        };
      },
    );

    if (!data.hasMore || data.messages.length === 0) break;
  }

  return { ok: true, recoveredCount };
}
