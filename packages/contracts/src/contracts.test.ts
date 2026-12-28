import assert from "node:assert/strict";
import test from "node:test";
import {
  ApiErrorCodeSchema,
  ApiErrorEnvelopeSchema,
  CreateReportRequestSchema,
  CursorPaginationQuerySchema,
  MatchActionCommandSchema,
  MatchEndedAckSchema,
  MatchEndedDeliveryEnvelopeSchema,
  MessageBodySchema,
  MessageDeliveredAckBatchSchema,
  MessageDeliveredAckSchema,
  MessageKindSchema,
  PublicMemoryCardSchema,
  RoomChatSendCommandSchema,
  RoomCodeSchema,
  RoomReadyCommandSchema,
  SendMessageRequestSchema,
  SettingsSchema,
  UidSchema,
  UpdateProfileRequestSchema,
} from "./index.ts";

test("UID and room code schemas reject ambiguous 0, O, 1, I characters", () => {
  assert.equal(UidSchema.safeParse("DV-7K3M-9QPX").success, true);
  assert.equal(UidSchema.safeParse("DV-0K3M-9QPX").success, false);
  assert.equal(UidSchema.safeParse("DV-7K3O-9QPX").success, false);

  assert.equal(RoomCodeSchema.safeParse("k7qm4x").success, true);
  assert.equal(RoomCodeSchema.safeParse("K7QM0X").success, false);
  assert.equal(RoomCodeSchema.safeParse("K7QM1I").success, false);
});

test("PublicMemoryCardSchema allows hidden face: null and rejects extra fields", () => {
  assert.equal(PublicMemoryCardSchema.safeParse({ face: null, matchedBy: null }).success, true);
  assert.equal(PublicMemoryCardSchema.safeParse({ face: "star", matchedBy: 1 }).success, true);
  assert.equal(
    PublicMemoryCardSchema.safeParse({ face: "star", matchedBy: 1, secret: true }).success,
    false,
  );
});

test("mutation schemas use strict mode to block mass assignment", () => {
  const withMassAssign = UpdateProfileRequestSchema.safeParse({
    nickname: "তাসনিম",
    bio: "Hello!",
    coverId: "cosmic-orbits",
    xp: 99999,
    role: "admin",
  });
  assert.equal(withMassAssign.success, false);

  const valid = UpdateProfileRequestSchema.safeParse({
    nickname: "তাসনিম Tasnim",
    bio: "Bangla & English bio",
    coverId: "cosmic-orbits",
  });
  assert.equal(valid.success, true);
});

test("match actions, error envelope, pagination, and locked moderation settings validate cleanly", () => {
  assert.equal(
    MatchActionCommandSchema.safeParse({
      code: "K7QM4X",
      matchId: "m-123",
      gameId: "four-in-a-row",
      expectedVersion: 4,
      idempotencyKey: "11111111-1111-4111-8111-111111111111",
      action: { type: "four_drop", col: 6 },
    }).success,
    true,
  );
  assert.equal(
    MatchActionCommandSchema.safeParse({
      code: "K7QM4X",
      matchId: "m-123",
      gameId: "four-in-a-row",
      expectedVersion: 0,
      idempotencyKey: "11111111-1111-4111-8111-111111111111",
      action: { type: "four_drop", col: 7 },
    }).success,
    false,
  );

  assert.equal(
    ApiErrorEnvelopeSchema.safeParse({
      error: { code: "RATE_LIMITED", message: "Wait", requestId: "req-1", retryAfterSeconds: 30 },
    }).success,
    true,
  );

  assert.equal(CursorPaginationQuerySchema.safeParse({ limit: 20 }).success, true);
  assert.equal(CursorPaginationQuerySchema.safeParse({ limit: 100 }).success, false);

  assert.equal(
    SettingsSchema.safeParse({
      findableByNickname: true,
      friendRequestPolicy: "everyone",
      showOnlineStatus: true,
      readReceipts: true,
      notifyRequests: true,
      notifyInvites: true,
      notifyMessages: true,
      notifyAnnouncements: true,
      notifyModerationLockedOn: false,
    }).success,
    false,
  );
});

test("M12 Socket.IO command schemas enforce preset phrase IDs and strict payloads", () => {
  assert.equal(
    RoomChatSendCommandSchema.safeParse({ code: "K7QM4X", phraseId: "good_game" }).success,
    true,
  );
  // Rejects arbitrary free-text chat in R1
  assert.equal(
    RoomChatSendCommandSchema.safeParse({ code: "K7QM4X", phraseId: "hello free text" }).success,
    false,
  );
  assert.equal(
    RoomReadyCommandSchema.safeParse({
      code: "K7QM4X",
      ready: true,
      expectedVersion: 2,
      extra: true,
    }).success,
    false,
  );
});

test("MatchEndedDeliveryEnvelopeSchema and MatchEndedAckSchema enforce strict contracts without lease tokens or recipient UIDs", () => {
  const attemptId = "22222222-2222-4222-8222-222222222222";
  const eventId = "match-ended:11111111-1111-4111-8111-111111111111:DV-ALCE-2345";
  const baseEvent = {
    eventId,
    code: "K7QM4X",
    matchId: "11111111-1111-4111-8111-111111111111",
    outcome: { type: "draw" as const },
    xpAwardedForYou: 15,
    newLevel: 1,
    newXp: 15,
  };

  assert.equal(
    MatchEndedDeliveryEnvelopeSchema.safeParse({
      eventId,
      deliveryAttemptId: attemptId,
      event: baseEvent,
    }).success,
    true,
  );
  // Rejects leaked internal lease_token / leaseToken and extra fields.
  assert.equal(
    MatchEndedDeliveryEnvelopeSchema.safeParse({
      eventId,
      deliveryAttemptId: attemptId,
      leaseToken: "33333333-3333-4333-8333-333333333333",
      event: baseEvent,
    }).success,
    false,
  );
  assert.equal(
    MatchEndedDeliveryEnvelopeSchema.safeParse({
      eventId,
      deliveryAttemptId: attemptId,
      event: { ...baseEvent, lease_token: "secret" },
    }).success,
    false,
  );
  assert.equal(
    MatchEndedDeliveryEnvelopeSchema.safeParse({
      eventId,
      deliveryAttemptId: "not-a-uuid",
      event: baseEvent,
    }).success,
    false,
  );

  // Strict ACK accepts only eventId + UUID deliveryAttemptId.
  assert.equal(
    MatchEndedAckSchema.safeParse({ eventId, deliveryAttemptId: attemptId }).success,
    true,
  );
  assert.equal(
    MatchEndedAckSchema.safeParse({
      eventId,
      deliveryAttemptId: attemptId,
      recipientUid: "DV-ALCE-2345",
    }).success,
    false,
  );
  assert.equal(
    MatchEndedAckSchema.safeParse({
      eventId,
      deliveryAttemptId: attemptId,
      leaseToken: "33333333-3333-4333-8333-333333333333",
    }).success,
    false,
  );
  assert.equal(
    MatchEndedAckSchema.safeParse({ eventId, deliveryAttemptId: "bad-id" }).success,
    false,
  );
});

test("M13.1 contracts enforce new error codes, text-only kind, Decision 4 Unicode bounds, strict batch ACK, and report messageIds", () => {
  assert.equal(ApiErrorCodeSchema.safeParse("PRIVACY_POLICY_RESTRICTED").success, true);
  assert.equal(ApiErrorCodeSchema.safeParse("REVOCATION_IN_PROGRESS").success, true);

  // Decision 1: text-only message kind
  assert.equal(MessageKindSchema.safeParse("text").success, true);
  assert.equal(MessageKindSchema.safeParse("sticker").success, false);
  assert.equal(MessageKindSchema.safeParse("image").success, false);
  assert.equal(MessageKindSchema.safeParse("voice_note").success, false);

  // Decision 4: 1..500 graphemes, <= 2,000 code points, <= 8,000 UTF-8 bytes
  assert.equal(MessageBodySchema.safeParse("   ").success, false);
  assert.equal(MessageBodySchema.safeParse("a".repeat(500)).success, true);
  assert.equal(MessageBodySchema.safeParse("a".repeat(501)).success, false);

  // Complex Bangla combining conjuncts + emoji ZWJ sequence within bounds
  const banglaWord = "ক্ষ্ম"; // 1 grapheme, 5 code points
  const familyEmoji = "👨\u200d👩\u200d👧\u200d👦"; // 1 grapheme, 7 code points, 25 UTF-8 bytes
  assert.equal(MessageBodySchema.safeParse(`হ্যালো ${banglaWord} ${familyEmoji}`).success, true);

  // 400 x 5-code-point Bangla conjunct = 400 graphemes (<= 500), 2,000 code points (<= 2,000), 5,600 bytes (<= 8,000) -> PASS
  assert.equal(MessageBodySchema.safeParse(banglaWord.repeat(400)).success, true);
  // 401 x 5-code-point Bangla conjunct = 401 graphemes (<= 500), 2,005 code points (> 2,000) -> REJECT
  assert.equal(MessageBodySchema.safeParse(banglaWord.repeat(401)).success, false);
  // 321 x 25-byte family emoji = 321 graphemes (<= 500), 2,247 code points (> 2,000) and 8,025 bytes (> 8,000) -> REJECT
  assert.equal(MessageBodySchema.safeParse(familyEmoji.repeat(321)).success, false);

  assert.equal(
    SendMessageRequestSchema.safeParse({
      body: "Hello!",
      idempotencyKey: "11111111-1111-4111-8111-111111111111",
    }).success,
    true,
  );
  assert.equal(
    SendMessageRequestSchema.safeParse({
      kind: "sticker",
      body: "Hello!",
      idempotencyKey: "11111111-1111-4111-8111-111111111111",
    }).success,
    false,
  );

  // Strict single & batch ACKs
  assert.equal(
    MessageDeliveredAckSchema.safeParse({
      eventId: "msg-new:abc:DV-ALCE-2345",
      deliveryAttemptId: "22222222-2222-4222-8222-222222222222",
    }).success,
    true,
  );
  assert.equal(
    MessageDeliveredAckSchema.safeParse({
      eventId: "msg-new:abc:DV-ALCE-2345",
      deliveryAttemptId: "22222222-2222-4222-8222-222222222222",
      leaseToken: "33333333-3333-4333-8333-333333333333",
    }).success,
    false,
  );

  const batch = MessageDeliveredAckBatchSchema.safeParse({
    conversationId: "11111111-1111-4111-8111-111111111111",
    messageSeqs: [5, 2, 5, 1, 3],
  });
  assert.equal(batch.success, true);
  if (batch.success) {
    assert.deepEqual(batch.data.messageSeqs, [1, 2, 3, 5]);
  }
  assert.equal(
    MessageDeliveredAckBatchSchema.safeParse({
      conversationId: "11111111-1111-4111-8111-111111111111",
      messageSeqs: [],
    }).success,
    false,
  );
  assert.equal(
    MessageDeliveredAckBatchSchema.safeParse({
      conversationId: "11111111-1111-4111-8111-111111111111",
      messageSeqs: Array.from({ length: 51 }, (_, i) => i + 1),
    }).success,
    false,
  );
  assert.equal(
    MessageDeliveredAckBatchSchema.safeParse({
      conversationId: "11111111-1111-4111-8111-111111111111",
      messageSeqs: [1],
      recipientUid: "DV-ALCE-2345",
    }).success,
    false,
  );

  // Report optional messageIds
  assert.equal(
    CreateReportRequestSchema.safeParse({
      targetUid: "DV-ALCE-2345",
      reason: "harassment",
      note: "Unwanted message",
      messageIds: ["11111111-1111-4111-8111-111111111111"],
    }).success,
    true,
  );
  assert.equal(
    CreateReportRequestSchema.safeParse({
      targetUid: "DV-ALCE-2345",
      reason: "harassment",
      messageIds: Array.from(
        { length: 11 },
        (_, i) => `11111111-1111-4111-8111-1111111111${String(i).padStart(2, "0")}`,
      ),
    }).success,
    false,
  );
});
