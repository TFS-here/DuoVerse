import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import type {
  ConversationDetailDTO,
  ConversationsInboxResponseDTO,
  ConversationSummaryDTO,
  ConversationUpdatedEventDTO,
  MessageDeliveredEventDTO,
  MessageDTO,
  MessageReadReceiptEventDTO,
  UnreadMessagesSummaryDTO,
} from "@duoverse/contracts";
import {
  applyConversationTombstoneToInbox,
  applyDeliveredSeq,
  applyReadReceiptSeq,
  mergeMessagesBySeq,
  shouldAcceptConversationEvent,
  sortConversationsByActivity,
} from "./messaging-logic.ts";

export interface MessagesPage {
  items: MessageDTO[];
  nextCursor: string | null;
}

export const MESSAGING_QUERY_KEYS = {
  all: ["messaging"] as const,
  conversations: ["messaging", "conversations"] as const,
  conversation: (conversationId: string) => ["messaging", "conversation", conversationId] as const,
  messages: (conversationId: string) => ["messaging", "messages", conversationId] as const,
  unreadCount: ["messaging", "unread-count"] as const,
};

/** Flattens TanStack Query infinite message pages into ascending `seq` order with deduplication. */
export function flattenMessagePages(
  data: InfiniteData<MessagesPage> | undefined,
): MessageDTO[] {
  if (!data || data.pages.length === 0) return [];
  let acc: MessageDTO[] = [];
  for (const page of data.pages) {
    acc = mergeMessagesBySeq(acc, page.items);
  }
  return acc;
}

/** Flattens TanStack Query infinite inbox pages and sorts newest-activity-first. */
export function flattenConversationPages(
  data: InfiniteData<ConversationsInboxResponseDTO> | undefined,
  removedIds: Record<string, string>,
): ConversationSummaryDTO[] {
  if (!data || data.pages.length === 0) return [];
  const seen = new Set<string>();
  const items: ConversationSummaryDTO[] = [];
  for (const page of data.pages) {
    for (const item of page.items) {
      if (seen.has(item.id)) continue;
      if (!shouldAcceptConversationEvent(removedIds, item.id)) continue;
      seen.add(item.id);
      items.push(item);
    }
  }
  return sortConversationsByActivity(items);
}

/** Merges new/updated messages into page 0 (newest page) without losing older paginated cursors. */
export function mergeMessagesIntoCache(
  queryClient: QueryClient,
  conversationId: string,
  incoming: readonly MessageDTO[],
  removedIds: Record<string, string>,
): MessageDTO[] | null {
  if (!shouldAcceptConversationEvent(removedIds, conversationId)) return null;
  let mergedAll: MessageDTO[] | null = null;
  queryClient.setQueryData<InfiniteData<MessagesPage>>(
    MESSAGING_QUERY_KEYS.messages(conversationId),
    (current) => {
      if (!current || current.pages.length === 0) {
        const merged = mergeMessagesBySeq([], incoming);
        mergedAll = merged;
        return {
          pageParams: [undefined],
          pages: [{ items: merged, nextCursor: null }],
        };
      }
      const pages = current.pages.map((p) => ({ ...p, items: [...p.items] }));
      // Deduplicate across all loaded pages so an older-page message isn't duplicated into page 0.
      const allExisting = flattenMessagePages(current);
      const nextAll = mergeMessagesBySeq(allExisting, incoming);
      mergedAll = nextAll;
      const olderIds = new Set<string>();
      for (let i = 1; i < pages.length; i += 1) {
        pages[i]!.items = pages[i]!.items.map((m) => {
          olderIds.add(m.id);
          return nextAll.find((n) => n.id === m.id) ?? m;
        });
      }
      pages[0]!.items = nextAll.filter((m) => !olderIds.has(m.id));
      return { ...current, pages };
    },
  );
  return mergedAll;
}

export function applyDeliveredEventToCache(
  queryClient: QueryClient,
  event: MessageDeliveredEventDTO,
  selfUid: string,
  removedIds: Record<string, string>,
): void {
  if (!shouldAcceptConversationEvent(removedIds, event.conversationId)) return;
  queryClient.setQueryData<InfiniteData<MessagesPage>>(
    MESSAGING_QUERY_KEYS.messages(event.conversationId),
    (current) => {
      if (!current) return current;
      return {
        ...current,
        pages: current.pages.map((page) => ({
          ...page,
          items: applyDeliveredSeq(page.items, selfUid, event.lastDeliveredSeq, event.deliveredAtIso),
        })),
      };
    },
  );
  queryClient.setQueryData<ConversationDetailDTO>(
    MESSAGING_QUERY_KEYS.conversation(event.conversationId),
    (current) => {
      if (!current) return current;
      return {
        ...current,
        peerLastDeliveredSeq: Math.max(current.peerLastDeliveredSeq, event.lastDeliveredSeq),
        lastMessage:
          current.lastMessage &&
          current.lastMessage.senderUid === selfUid &&
          current.lastMessage.seq <= event.lastDeliveredSeq &&
          current.lastMessage.deliveryStatus !== "read"
            ? {
                ...current.lastMessage,
                deliveredAtIso: current.lastMessage.deliveredAtIso ?? event.deliveredAtIso,
                deliveryStatus: "delivered",
              }
            : current.lastMessage,
      };
    },
  );
}

export function applyReadReceiptEventToCache(
  queryClient: QueryClient,
  event: MessageReadReceiptEventDTO,
  selfUid: string,
  removedIds: Record<string, string>,
): void {
  if (!shouldAcceptConversationEvent(removedIds, event.conversationId)) return;
  // Server emits `message:read_receipt` ONLY when mutual `readReceipts` allows.
  queryClient.setQueryData<InfiniteData<MessagesPage>>(
    MESSAGING_QUERY_KEYS.messages(event.conversationId),
    (current) => {
      if (!current) return current;
      return {
        ...current,
        pages: current.pages.map((page) => ({
          ...page,
          items: applyReadReceiptSeq(page.items, selfUid, event.lastReadSeq, true),
        })),
      };
    },
  );
  queryClient.setQueryData<ConversationDetailDTO>(
    MESSAGING_QUERY_KEYS.conversation(event.conversationId),
    (current) => {
      if (!current) return current;
      return {
        ...current,
        peerLastReadSeq: Math.max(current.peerLastReadSeq ?? 0, event.lastReadSeq),
        lastMessage:
          current.lastMessage &&
          current.lastMessage.senderUid === selfUid &&
          current.lastMessage.seq <= event.lastReadSeq
            ? { ...current.lastMessage, deliveryStatus: "read" }
            : current.lastMessage,
      };
    },
  );
}

export function applyConversationUpdatedToCache(
  queryClient: QueryClient,
  event: ConversationUpdatedEventDTO,
  removedIds: Record<string, string>,
): boolean {
  if (!shouldAcceptConversationEvent(removedIds, event.conversationId)) return false;

  queryClient.setQueryData<UnreadMessagesSummaryDTO>(MESSAGING_QUERY_KEYS.unreadCount, {
    totalUnread: event.totalUnread,
  });

  let foundInInbox = false;
  queryClient.setQueryData<InfiniteData<ConversationsInboxResponseDTO>>(
    MESSAGING_QUERY_KEYS.conversations,
    (current) => {
      if (!current) return current;
      const flat = flattenConversationPages(current, removedIds);
      const updated = flat.map((item) => {
        if (item.id !== event.conversationId) return item;
        foundInInbox = true;
        return {
          ...item,
          lastMessage: event.lastMessage ?? item.lastMessage,
          unreadCount: event.unreadCount,
          readOnly: event.readOnly ?? item.readOnly,
        };
      });
      if (!foundInInbox) return current;
      const sorted = sortConversationsByActivity(updated);
      const firstPage = current.pages[0]!;
      return {
        ...current,
        pages: [
          { ...firstPage, items: sorted, totalUnread: event.totalUnread },
          ...current.pages.slice(1).map((p) => ({ ...p, items: [], totalUnread: event.totalUnread })),
        ],
      };
    },
  );

  queryClient.setQueryData<ConversationDetailDTO>(
    MESSAGING_QUERY_KEYS.conversation(event.conversationId),
    (current) => {
      if (!current) return current;
      return {
        ...current,
        lastMessage: event.lastMessage ?? current.lastMessage,
        unreadCount: event.unreadCount,
        readOnly: event.readOnly ?? current.readOnly,
      };
    },
  );

  return foundInInbox;
}

export function applyConversationTombstoneToCache(
  queryClient: QueryClient,
  conversationId: string,
): void {
  queryClient.setQueryData<InfiniteData<ConversationsInboxResponseDTO>>(
    MESSAGING_QUERY_KEYS.conversations,
    (current) => {
      if (!current) return current;
      return {
        ...current,
        pages: current.pages.map((page) => ({
          ...page,
          items: applyConversationTombstoneToInbox(page.items, conversationId),
        })),
      };
    },
  );
  queryClient.removeQueries({ queryKey: MESSAGING_QUERY_KEYS.conversation(conversationId) });
  queryClient.removeQueries({ queryKey: MESSAGING_QUERY_KEYS.messages(conversationId) });
  void queryClient.invalidateQueries({ queryKey: MESSAGING_QUERY_KEYS.unreadCount });
}
