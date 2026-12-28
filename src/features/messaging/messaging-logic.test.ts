import assert from "node:assert/strict";
import test from "node:test";
import {
  ConversationSummarySchema,
  MessageNewDeliveryEnvelopeSchema,
  type ConversationSummaryDTO,
  type MessageDTO,
} from "@duoverse/contracts";
import {
  applyConversationTombstoneToInbox,
  applyDeliveredSeq,
  applyReadReceiptSeq,
  chunkSeqsForBatchAck,
  computeContiguousLoadedSeq,
  computeUnreadSeparatorIndex,
  detectSeqGap,
  groupMessagesForDisplay,
  isMutedActive,
  mapMessagingError,
  mergeMessagesBySeq,
  prepareOutgoingAttempt,
  shouldAcceptConversationEvent,
  sortConversationsByActivity,
} from "./messaging-logic.ts";
import { useMessagingUiStore } from "../../stores/use-messaging-ui-store.ts";

const SELF = "DV-7K3M-9QPX";
const PEER = "DV-3N7P-4KWA";
const CONV_ID = "11111111-1111-4111-8111-111111111001";

function makeMsg(overrides: Partial<MessageDTO> & { seq: number; id?: string }): MessageDTO {
  return {
    id: overrides.id ?? `22222222-2222-4222-8222-${String(overrides.seq).padStart(12, "0")}`,
    conversationId: overrides.conversationId ?? CONV_ID,
    seq: overrides.seq,
    senderUid: overrides.senderUid ?? SELF,
    kind: "text",
    body: overrides.body ?? `Message ${overrides.seq}`,
    deliveredAtIso: overrides.deliveredAtIso ?? null,
    deliveryStatus: overrides.deliveryStatus ?? "sent",
    redacted: overrides.redacted,
    createdAtIso: overrides.createdAtIso ?? new Date(1_700_000_000_000 + overrides.seq * 10_000).toISOString(),
  };
}

function makeSummary(id: string, lastMsgAtIso: string | null, unreadCount = 0): ConversationSummaryDTO {
  return {
    id,
    peer: {
      uid: PEER,
      nickname: "Nusrat",
      avatar: {
        bg: "#3D3178",
        outfit: "#A78BFA",
        skin: "#E2A681",
        hair: "#1F1638",
        hairStyle: "short",
        accessory: "none",
      },
      level: 10,
    },
    lastMessage: lastMsgAtIso ? makeMsg({ seq: 1, conversationId: id, createdAtIso: lastMsgAtIso }) : null,
    unreadCount,
    lastDeliveredSeq: 0,
    lastReadSeq: 0,
    mutedUntilIso: null,
    readOnly: false,
  };
}

test("mergeMessagesBySeq deduplicates REST/socket arrivals in either order and never downgrades deliveryStatus", () => {
  const m1Read = makeMsg({ seq: 1, deliveryStatus: "read", deliveredAtIso: "2026-01-01T00:00:05.000Z" });
  const m1Sent = makeMsg({ seq: 1, deliveryStatus: "sent", deliveredAtIso: null });
  const m2 = makeMsg({ seq: 2, body: "হ্যালো\u200C বন্ধু 👨\u200D👩\u200D👧\u200D👦" });
  const m3 = makeMsg({ seq: 3, redacted: true, body: "[Removed by moderation]" });

  // Socket arrives after REST read status: must NOT downgrade to sent or drop deliveredAtIso.
  const mergedA = mergeMessagesBySeq([m1Read, m3], [m1Sent, m2, m2]);
  assert.deepEqual(
    mergedA.map((m) => m.seq),
    [1, 2, 3],
  );
  assert.equal(mergedA[0]!.deliveryStatus, "read");
  assert.equal(mergedA[0]!.deliveredAtIso, "2026-01-01T00:00:05.000Z");
  assert.equal(mergedA[1]!.body, "হ্যালো\u200C বন্ধু 👨\u200D👩\u200D👧\u200D👦");
  assert.equal(mergedA[2]!.redacted, true);

  // Reverse order (socket first, REST later): identical result.
  const mergedB = mergeMessagesBySeq([m2, m1Sent], [m3, m1Read]);
  assert.deepEqual(mergedB, mergedA);
});

test("detectSeqGap, computeContiguousLoadedSeq, and chunkSeqsForBatchAck handle out-of-order recovery", () => {
  const withGap = [makeMsg({ seq: 1 }), makeMsg({ seq: 2 }), makeMsg({ seq: 5 })];
  assert.deepEqual(detectSeqGap(withGap), { hasGap: true, afterSeq: 2 });
  assert.equal(computeContiguousLoadedSeq(withGap), 2);
  assert.equal(computeContiguousLoadedSeq([makeMsg({ seq: 10 }), makeMsg({ seq: 11 })]), 11);

  const contiguous = [makeMsg({ seq: 1 }), makeMsg({ seq: 2 }), makeMsg({ seq: 3 })];
  assert.deepEqual(detectSeqGap(contiguous), { hasGap: false, afterSeq: 3 });

  const manySeqs = Array.from({ length: 120 }, (_, idx) => idx + 1).concat([1, 2, 0, -3]);
  const chunks = chunkSeqsForBatchAck(manySeqs);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0]!.length, 50);
  assert.equal(chunks[1]!.length, 50);
  assert.equal(chunks[2]!.length, 20);
  assert.equal(chunks[0]![0], 1);
});

test("applyDeliveredSeq and applyReadReceiptSeq strictly enforce mutual readReceipts privacy", () => {
  const msgs = [
    makeMsg({ seq: 1, senderUid: SELF, deliveryStatus: "sent" }),
    makeMsg({ seq: 2, senderUid: SELF, deliveryStatus: "delivered", deliveredAtIso: "2026-01-01T00:00:02.000Z" }),
    makeMsg({ seq: 3, senderUid: PEER, deliveryStatus: "sent" }),
  ];

  const delivered = applyDeliveredSeq(msgs, SELF, 2, "2026-01-01T00:00:03.000Z");
  assert.equal(delivered[0]!.deliveryStatus, "delivered");
  assert.equal(delivered[1]!.deliveryStatus, "delivered");
  assert.equal(delivered[2]!.deliveryStatus, "sent");

  // Mutual readReceipts FALSE -> must NOT upgrade to "read"
  const blockedRead = applyReadReceiptSeq(delivered, SELF, 2, false);
  assert.equal(blockedRead[0]!.deliveryStatus, "delivered");
  assert.equal(blockedRead[1]!.deliveryStatus, "delivered");

  // Mutual readReceipts TRUE -> upgrades sender's own msgs <= lastReadSeq to "read"
  const allowedRead = applyReadReceiptSeq(delivered, SELF, 2, true);
  assert.equal(allowedRead[0]!.deliveryStatus, "read");
  assert.equal(allowedRead[1]!.deliveryStatus, "read");
  assert.equal(allowedRead[2]!.deliveryStatus, "sent");
});

test("prepareOutgoingAttempt validates Decision 4 Unicode limits and reuses original idempotencyKey on retry", () => {
  const first = prepareOutgoingAttempt({
    conversationId: CONV_ID,
    senderUid: SELF,
    rawBody: "হ্যালো\u200C বন্ধু 👨\u200D👩\u200D👧\u200D👦",
    nowIso: "2026-01-01T00:00:00.000Z",
    generateKey: () => "33333333-3333-4333-8333-333333333333",
  });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.equal(first.attempt.state, "sending");
  assert.equal(first.attempt.attempts, 1);
  assert.equal(first.attempt.idempotencyKey, "33333333-3333-4333-8333-333333333333");

  const retry = prepareOutgoingAttempt({
    conversationId: CONV_ID,
    senderUid: SELF,
    rawBody: first.attempt.body,
    existingAttempt: { ...first.attempt, state: "failed", errorMessage: "Timeout" },
  });
  assert.equal(retry.ok, true);
  if (!retry.ok) return;
  assert.equal(retry.attempt.idempotencyKey, "33333333-3333-4333-8333-333333333333");
  assert.equal(retry.attempt.state, "retrying");
  assert.equal(retry.attempt.attempts, 2);
  assert.equal(retry.attempt.errorMessage, undefined);

  // Bidi-only payload rejected cleanly.
  const bidiOnly = prepareOutgoingAttempt({
    conversationId: CONV_ID,
    senderUid: SELF,
    rawBody: "\u202E\u2066",
  });
  assert.equal(bidiOnly.ok, false);

  // NFKC expansion exceeding 500 graphemes rejected cleanly.
  const nfkcTooLong = prepareOutgoingAttempt({
    conversationId: CONV_ID,
    senderUid: SELF,
    rawBody: "\uFDFA".repeat(120),
  });
  assert.equal(nfkcTooLong.ok, false);
});

test("inbox sorting, empty list, mute check, unread separator, grouping, and tombstone guards behave accurately", () => {
  assert.deepEqual(sortConversationsByActivity([]), []);
  const a = makeSummary("a", "2026-01-01T10:00:00.000Z");
  const b = makeSummary("b", "2026-01-01T12:00:00.000Z");
  const c = makeSummary("c", null);
  assert.deepEqual(
    sortConversationsByActivity([a, c, b]).map((x) => x.id),
    ["b", "a", "c"],
  );
  assert.deepEqual(
    applyConversationTombstoneToInbox([a, b], "b").map((x) => x.id),
    ["a"],
  );

  assert.equal(isMutedActive("2099-12-31T23:59:59.999Z", Date.parse("2026-01-01T00:00:00Z")), true);
  assert.equal(isMutedActive("2020-01-01T00:00:00.000Z", Date.parse("2026-01-01T00:00:00Z")), false);
  assert.equal(isMutedActive(null), false);

  const msgs = [
    makeMsg({ seq: 1, senderUid: SELF, createdAtIso: "2026-01-01T10:00:00.000Z" }),
    makeMsg({ seq: 2, senderUid: SELF, createdAtIso: "2026-01-01T10:01:00.000Z" }),
    makeMsg({ seq: 3, senderUid: PEER, createdAtIso: "2026-01-01T10:02:00.000Z" }),
    makeMsg({ seq: 4, senderUid: PEER, createdAtIso: "2026-01-02T09:00:00.000Z" }),
  ];
  assert.equal(computeUnreadSeparatorIndex(msgs, SELF, 2), 2);
  assert.equal(computeUnreadSeparatorIndex(msgs, SELF, 4), -1);

  const grouped = groupMessagesForDisplay(msgs, SELF, new Date("2026-01-02T12:00:00.000Z"));
  assert.equal(grouped[0]!.isGroupStart, true);
  assert.equal(grouped[0]!.isGroupEnd, false);
  assert.equal(grouped[1]!.isGroupStart, false);
  assert.equal(grouped[1]!.isGroupEnd, true);
  assert.equal(grouped[3]!.showDayHeader, true);
  assert.equal(grouped[3]!.dayLabel, "Today");
});

test("mapMessagingError and shared contract schemas enforce non-enumeration and zero sensitive leaks", () => {
  assert.equal(mapMessagingError({ code: "RATE_LIMITED", retryAfterSeconds: 12 }).retryable, true);
  assert.equal(mapMessagingError({ code: "CHAT_RESTRICTED" }).locksComposer, true);
  assert.equal(mapMessagingError({ code: "NOT_FRIENDS" }).locksComposer, true);
  assert.equal(mapMessagingError({ code: "CONVERSATION_NOT_FOUND" }).marksRemoved, true);
  assert.equal(mapMessagingError({ code: "PLAYER_NOT_FOUND" }).code, "CONVERSATION_NOT_FOUND");
  assert.equal(mapMessagingError({ status: 401 }).requiresAuth, true);
  assert.equal(mapMessagingError({ code: "OFFLINE" }).retryable, true);
  assert.equal(mapMessagingError({ code: "VERSION_CONFLICT" }).retryable, false);

  // Strict Zod envelope rejects unexpected internal `lease_token` and never leaks minor metadata.
  const badEnvelope = MessageNewDeliveryEnvelopeSchema.safeParse({
    eventId: "msg-new:1:2",
    deliveryAttemptId: "33333333-3333-4333-8333-333333333333",
    conversationId: CONV_ID,
    message: makeMsg({ seq: 1 }),
    unreadCount: 1,
    lease_token: "must-never-leak",
  });
  assert.equal(badEnvelope.success, false);

  const summary = ConversationSummarySchema.parse(makeSummary(CONV_ID, "2026-01-01T10:00:00.000Z", 2));
  assert.equal("age" in summary.peer, false);
  assert.equal("birthDate" in summary.peer, false);
  assert.equal("isMinor" in summary.peer, false);
});

test("useMessagingUiStore tombstone clears drafts/outbox and blocks resurrection", () => {
  useMessagingUiStore.getState().resetTransientMessagingState();
  useMessagingUiStore.getState().setDraft(CONV_ID, "unsent draft");
  useMessagingUiStore.getState().upsertOutboxAttempt({
    idempotencyKey: "44444444-4444-4444-8444-444444444444",
    conversationId: CONV_ID,
    senderUid: SELF,
    body: "pending",
    createdAtIso: "2026-01-01T00:00:00.000Z",
    state: "failed",
    attempts: 1,
    retryable: true,
  });

  useMessagingUiStore.getState().markConversationRemoved(CONV_ID, "2026-01-01T01:00:00.000Z");
  assert.equal(
    shouldAcceptConversationEvent(useMessagingUiStore.getState().removedConversationIds, CONV_ID),
    false,
  );
  assert.equal(useMessagingUiStore.getState().draftByConversation[CONV_ID], undefined);
  assert.equal(useMessagingUiStore.getState().outboxByConversation[CONV_ID], undefined);

  // Attempting to write draft or outbox after tombstone is silently ignored.
  useMessagingUiStore.getState().setDraft(CONV_ID, "should not stick");
  assert.equal(useMessagingUiStore.getState().draftByConversation[CONV_ID], undefined);
});
