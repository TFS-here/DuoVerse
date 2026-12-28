import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient, type InfiniteData } from "@tanstack/react-query";
import type {
  ConversationDetailDTO,
  ConversationsInboxResponseDTO,
  MessageDTO,
  SocketAck,
} from "@duoverse/contracts";
import {
  applyConversationTombstoneToCache,
  applyConversationUpdatedToCache,
  applyDeliveredEventToCache,
  applyReadReceiptEventToCache,
  flattenMessagePages,
  mergeMessagesIntoCache,
  MESSAGING_QUERY_KEYS,
  type MessagesPage,
} from "./messaging-cache.ts";
import { resyncConversationOverSocket } from "./messaging-resync.ts";
import type { SocketClientAdapter } from "../../lib/socket/client.ts";
import { useMessagingUiStore } from "../../stores/use-messaging-ui-store.ts";

const SELF = "DV-7K3M-9QPX";
const PEER = "DV-3N7P-4KWA";
const CONV_ID = "11111111-1111-4111-8111-111111111001";

function msg(seq: number, overrides?: Partial<MessageDTO>): MessageDTO {
  return {
    id: `22222222-2222-4222-8222-${String(seq).padStart(12, "0")}`,
    conversationId: CONV_ID,
    seq,
    senderUid: SELF,
    kind: "text",
    body: `m-${seq}`,
    deliveredAtIso: null,
    deliveryStatus: "sent",
    createdAtIso: new Date(1_700_000_000_000 + seq * 1_000).toISOString(),
    ...overrides,
  };
}

function detail(): ConversationDetailDTO {
  return {
    id: CONV_ID,
    peer: {
      uid: PEER,
      nickname: "Bob",
      avatar: {
        bg: "#3D3178",
        outfit: "#A78BFA",
        skin: "#E2A681",
        hair: "#1F1638",
        hairStyle: "short",
        accessory: "none",
      },
      level: 5,
    },
    lastMessage: msg(2),
    unreadCount: 0,
    lastDeliveredSeq: 2,
    lastReadSeq: 1,
    peerLastDeliveredSeq: 1,
    peerLastReadSeq: 1,
    mutedUntilIso: null,
    readOnly: false,
  };
}

test("mergeMessagesIntoCache deduplicates across paginated older pages and updates statuses monotonically", () => {
  const qc = new QueryClient();
  // Page 0 = newer messages (3,4); Page 1 = older messages (1,2)
  qc.setQueryData<InfiniteData<MessagesPage>>(MESSAGING_QUERY_KEYS.messages(CONV_ID), {
    pageParams: [undefined, "3"],
    pages: [
      { items: [msg(3), msg(4)], nextCursor: "3" },
      { items: [msg(1), msg(2)], nextCursor: null },
    ],
  });

  // Socket delivers seq 2 (already in older page) and seq 5 (new).
  mergeMessagesIntoCache(qc, CONV_ID, [msg(2, { deliveryStatus: "delivered" }), msg(5)], {});
  const state = qc.getQueryData<InfiniteData<MessagesPage>>(MESSAGING_QUERY_KEYS.messages(CONV_ID))!;
  assert.deepEqual(
    state.pages[1]!.items.map((m) => m.seq),
    [1, 2],
  );
  assert.equal(state.pages[1]!.items[1]!.deliveryStatus, "delivered");
  assert.deepEqual(
    state.pages[0]!.items.map((m) => m.seq),
    [3, 4, 5],
  );
  assert.deepEqual(
    flattenMessagePages(state).map((m) => m.seq),
    [1, 2, 3, 4, 5],
  );

  applyDeliveredEventToCache(
    qc,
    {
      conversationId: CONV_ID,
      messageId: msg(4).id,
      messageSeq: 4,
      recipientUid: PEER,
      lastDeliveredSeq: 4,
      deliveredAtIso: "2026-01-01T00:00:10.000Z",
    },
    SELF,
    {},
  );
  applyReadReceiptEventToCache(
    qc,
    {
      conversationId: CONV_ID,
      readerUid: PEER,
      lastReadSeq: 3,
      readAtIso: "2026-01-01T00:00:11.000Z",
    },
    SELF,
    {},
  );
  const flat = flattenMessagePages(
    qc.getQueryData<InfiniteData<MessagesPage>>(MESSAGING_QUERY_KEYS.messages(CONV_ID)),
  );
  assert.equal(flat.find((m) => m.seq === 3)?.deliveryStatus, "read");
  assert.equal(flat.find((m) => m.seq === 4)?.deliveryStatus, "delivered");
});

test("tombstone removes conversation and blocks delayed conversation:updated and message:new resurrection", () => {
  const qc = new QueryClient();
  useMessagingUiStore.getState().resetTransientMessagingState();

  qc.setQueryData<InfiniteData<ConversationsInboxResponseDTO>>(MESSAGING_QUERY_KEYS.conversations, {
    pageParams: [undefined],
    pages: [{ items: [detail()], nextCursor: null, totalUnread: 2 }],
  });
  qc.setQueryData(MESSAGING_QUERY_KEYS.conversation(CONV_ID), detail());
  qc.setQueryData<InfiniteData<MessagesPage>>(MESSAGING_QUERY_KEYS.messages(CONV_ID), {
    pageParams: [undefined],
    pages: [{ items: [msg(1)], nextCursor: null }],
  });

  useMessagingUiStore.getState().markConversationRemoved(CONV_ID);
  applyConversationTombstoneToCache(qc, CONV_ID);

  const removedIds = useMessagingUiStore.getState().removedConversationIds;
  assert.equal(qc.getQueryData(MESSAGING_QUERY_KEYS.conversation(CONV_ID)), undefined);
  assert.equal(qc.getQueryData(MESSAGING_QUERY_KEYS.messages(CONV_ID)), undefined);
  const inboxAfter = qc.getQueryData<InfiniteData<ConversationsInboxResponseDTO>>(
    MESSAGING_QUERY_KEYS.conversations,
  )!;
  assert.equal(inboxAfter.pages[0]!.items.length, 0);

  // Delayed events arriving AFTER tombstone must NOT resurrect the conversation.
  const merged = mergeMessagesIntoCache(qc, CONV_ID, [msg(2)], removedIds);
  assert.equal(merged, null);
  assert.equal(qc.getQueryData(MESSAGING_QUERY_KEYS.messages(CONV_ID)), undefined);

  const updated = applyConversationUpdatedToCache(
    qc,
    {
      conversationId: CONV_ID,
      lastMessage: msg(2),
      lastSeq: 2,
      unreadCount: 1,
      totalUnread: 1,
      updatedAtIso: "2026-01-01T00:00:20.000Z",
    },
    removedIds,
  );
  assert.equal(updated, false);
  assert.equal(
    qc.getQueryData<InfiniteData<ConversationsInboxResponseDTO>>(MESSAGING_QUERY_KEYS.conversations)!
      .pages[0]!.items.length,
    0,
  );
});

test("resyncConversationOverSocket recovers missed messages, batch-ACKs undelivered incoming seqs, omits revoked readReceipts & handles tombstone", async () => {
  const qc = new QueryClient();
  useMessagingUiStore.getState().resetTransientMessagingState();
  qc.setQueryData(MESSAGING_QUERY_KEYS.conversation(CONV_ID), detail());
  qc.setQueryData<InfiniteData<MessagesPage>>(MESSAGING_QUERY_KEYS.messages(CONV_ID), {
    pageParams: [undefined],
    pages: [{ items: [msg(1)], nextCursor: null }],
  });

  const batchCalls: Array<{ conversationId: string; messageSeqs: number[] }> = [];
  const socket: SocketClientAdapter = {
    status: "connected",
    connect() {},
    disconnect() {},
    on: () => () => {},
    emit() {},
    sendMatchEndedAck() {},
    sendMessageDeliveredAck() {},
    onStatusChange: () => () => {},
    async sendMessageDeliveredAckBatch(payload) {
      batchCalls.push(payload);
      return {
        ok: true,
        data: {
          conversationId: payload.conversationId,
          ackedSeqs: payload.messageSeqs,
          alreadyDeliveredSeqs: [],
          lastDeliveredSeq: 3,
        },
        serverTimeIso: "2026-01-01T00:00:04.000Z",
      };
    },
    async emitWithAck<TPayload, TResult>(event: string, payload: TPayload): Promise<SocketAck<TResult>> {
      assert.equal(event, "conversation:resync");
      assert.equal((payload as { afterSeq: number }).afterSeq, 1);
      return {
        ok: true,
        data: {
          conversationId: CONV_ID,
          messages: [
            msg(2, { senderUid: PEER, deliveredAtIso: null }),
            msg(3, { senderUid: PEER, deliveredAtIso: "2026-01-01T00:00:03.000Z" }),
          ],
          hasMore: false,
          lastReadSeq: 1,
          lastDeliveredSeq: 1,
          peerLastDeliveredSeq: 1,
          // Server intentionally omitted peerLastReadSeq -> privacy disabled!
          readOnly: true,
        } as TResult,
        serverTimeIso: "2026-01-01T00:00:04.000Z",
      };
    },
  };

  const res = await resyncConversationOverSocket({
    socket,
    queryClient: qc,
    conversationId: CONV_ID,
    selfUid: SELF,
  });
  assert.equal(res.ok, true);
  assert.equal(res.recoveredCount, 2);
  assert.deepEqual(batchCalls, [{ conversationId: CONV_ID, messageSeqs: [2] }]);

  const updatedDetail = qc.getQueryData<ConversationDetailDTO>(
    MESSAGING_QUERY_KEYS.conversation(CONV_ID),
  )!;
  assert.equal(updatedDetail.readOnly, true);
  assert.equal("peerLastReadSeq" in updatedDetail, false);

  // Now simulate server returning CONVERSATION_NOT_FOUND -> client tombstones cleanly.
  const tombstoneSocket: SocketClientAdapter = {
    ...socket,
    async emitWithAck(): Promise<SocketAck<never>> {
      return {
        ok: false,
        error: { code: "CONVERSATION_NOT_FOUND", message: "Conversation not found.", requestId: "r1" },
      };
    },
  };
  const removedRes = await resyncConversationOverSocket({
    socket: tombstoneSocket,
    queryClient: qc,
    conversationId: CONV_ID,
    selfUid: SELF,
  });
  assert.deepEqual(removedRes, { ok: false, removed: true });
  assert.equal(useMessagingUiStore.getState().isConversationRemoved(CONV_ID), true);
  assert.equal(qc.getQueryData(MESSAGING_QUERY_KEYS.messages(CONV_ID)), undefined);
});
