import assert from "node:assert/strict";
import test from "node:test";
import {
  ApiErrorCodeSchema,
  ApiErrorEnvelopeSchema,
  AuthSessionResponseSchema,
  BOT_PLAYER_UID,
  BotDifficultySchema,
  ConversationDetailSchema,
  ConversationRemovedEventSchema,
  ConversationResyncCommandSchema,
  ConversationResyncResponseSchema,
  ConversationsInboxResponseSchema,
  ConversationUpdatedEventSchema,
  CreateReportRequestSchema,
  CreateRoomRequestSchema,
  CursorPaginationQuerySchema,
  MarkConversationReadResponseSchema,
  MatchActionCommandSchema,
  MatchEndedAckSchema,
  MatchEndedDeliveryEnvelopeSchema,
  MessageBodySchema,
  MessageDeliveredAckBatchSchema,
  MessageDeliveredAckSchema,
  MessageDeliveredEventSchema,
  MessageKindSchema,
  MessageNewDeliveryEnvelopeSchema,
  MessageReadCommandSchema,
  MessageReadReceiptEventSchema,
  MessageSendCommandSchema,
  MessagesQuerySchema,
  ModerationRestrictionSchema,
  PublicMemoryCardSchema,
  ROOM_CHAT_MAX_GRAPHEMES,
  RoomChatMessageSchema,
  RoomChatSendCommandSchema,
  RoomCodeSchema,
  RoomCreateCommandSchema,
  RoomReadyCommandSchema,
  SendMessageRequestSchema,
  SettingsSchema,
  UidSchema,
  UpdateConversationPrefsRequestSchema,
  UpdateProfileRequestSchema,
  validateMessageBody,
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

test("M12 Socket.IO command schemas allow preset phrases and validated room chat text/emoji", () => {
  assert.equal(
    RoomChatSendCommandSchema.safeParse({ code: "K7QM4X", phraseId: "good_game" }).success,
    true,
  );
  // Rejects invalid preset phrase IDs
  assert.equal(
    RoomChatSendCommandSchema.safeParse({ code: "K7QM4X", phraseId: "hello free text" }).success,
    false,
  );
  // Accepts normalized plain text, emoji ZWJ, and Bangla
  const textParsed = RoomChatSendCommandSchema.safeParse({
    code: "K7QM4X",
    text: "  ভালো খেলেছো! 🔥👨‍👩‍👧  ",
  });
  assert.equal(textParsed.success, true);
  if (textParsed.success && "text" in textParsed.data) {
    assert.equal(textParsed.data.text, "ভালো খেলেছো! 🔥👨‍👩‍👧");
  }
  // Rejects blank, control-char-only, oversized (>280 graphemes), and ambiguous dual payloads
  assert.equal(
    RoomChatSendCommandSchema.safeParse({ code: "K7QM4X", text: "   \u0007  " }).success,
    false,
  );
  assert.equal(
    RoomChatSendCommandSchema.safeParse({
      code: "K7QM4X",
      text: "a".repeat(ROOM_CHAT_MAX_GRAPHEMES + 1),
    }).success,
    false,
  );
  assert.equal(
    RoomChatSendCommandSchema.safeParse({
      code: "K7QM4X",
      phraseId: "good_game",
      text: "Extra",
    }).success,
    false,
  );
  // RoomChatMessageSchema permits messages without phraseId
  assert.equal(
    RoomChatMessageSchema.safeParse({
      id: "msg-1",
      code: "K7QM4X",
      senderUid: "DV-ALCE-2345",
      senderName: "Alice",
      text: "Nice!",
      createdAtIso: "2026-12-31T00:00:00.000Z",
    }).success,
    true,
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

test("M13.1 canonical Unicode pipeline handles NFKC expansion, bidi stripping, raw caps, and parity", () => {
  const cases: Array<{ name: string; raw: string; expectedOk: boolean; expectedValue?: string; expectedReason?: string }> = [
    { name: "FDFA*120 NFKC expansion", raw: "\uFDFA".repeat(120), expectedOk: false, expectedReason: "too_many_graphemes" },
    { name: "fi-ligature*500 NFKC expansion", raw: "\uFB01".repeat(500), expectedOk: false, expectedReason: "too_many_graphemes" },
    { name: "bidi-only empty after sanitize", raw: "\u202E\u2066", expectedOk: false, expectedReason: "empty" },
    { name: "600 bidi + hi sanitizes to hi", raw: `${"\u202E".repeat(600)}hi`, expectedOk: true, expectedValue: "hi" },
    { name: "raw payload > 8192 UTF-16 rejected pre-NFKC", raw: "a".repeat(20_000), expectedOk: false, expectedReason: "too_large_raw" },
    { name: "raw bidi payload > 8192 UTF-16 rejected pre-NFKC", raw: `${"\u202E".repeat(10_000)}hi`, expectedOk: false, expectedReason: "too_large_raw" },
    {
      name: "Bangla ZWNJ, emoji ZWJ, combining marks & English preserved",
      raw: "\u202Eহ্যালো\u200C ক্ষ্ম বন্ধু 👨\u200D👩\u200D👧\u200D👦 Hello!\u2069",
      expectedOk: true,
      expectedValue: "হ্যালো\u200C ক্ষ্ম বন্ধু 👨\u200D👩\u200D👧\u200D👦 Hello!",
    },
  ];

  for (const tc of cases) {
    const fnRes = validateMessageBody(tc.raw);
    const zodRes = MessageBodySchema.safeParse(tc.raw);
    assert.equal(fnRes.ok, tc.expectedOk, `${tc.name} validateMessageBody.ok`);
    assert.equal(zodRes.success, tc.expectedOk, `${tc.name} MessageBodySchema.success`);
    if (tc.expectedOk) {
      assert.equal(fnRes.ok && fnRes.value, tc.expectedValue, `${tc.name} fn value`);
      assert.equal(zodRes.success && zodRes.data, tc.expectedValue, `${tc.name} zod value`);
    } else if (tc.expectedReason) {
      assert.equal(!fnRes.ok && fnRes.reason, tc.expectedReason, `${tc.name} reason`);
    }
  }
});

test("M13.1 ModerationRestrictionSchema & AuthSessionResponseSchema support chat, voice, chat_and_voice, permanent & null", () => {
  const baseUser = {
    uid: "DV-ALCE-2345",
    nickname: "Alice",
    avatar: {
      bg: "#112233",
      skin: "#FFCCAA",
      hair: "#221100",
      outfit: "#334455",
      hairStyle: "short" as const,
      accessory: "none" as const,
    },
    level: 1,
    xp: 0,
    emailVerified: true,
    onboardingComplete: true,
    suspended: false,
  };

  for (const scope of ["chat", "voice", "chat_and_voice"] as const) {
    assert.equal(
      ModerationRestrictionSchema.safeParse({
        scope,
        reason: "Temporary moderation",
        untilIso: "2026-12-30T00:00:00.000Z",
      }).success,
      true,
    );
    assert.equal(
      AuthSessionResponseSchema.safeParse({
        user: {
          ...baseUser,
          restriction: { scope, reason: "Permanent moderation", untilIso: null },
        },
      }).success,
      true,
    );
  }
  assert.equal(AuthSessionResponseSchema.safeParse({ user: { ...baseUser, restriction: null } }).success, true);
  assert.equal(
    ModerationRestrictionSchema.safeParse({ scope: "invalid_scope", reason: "Bad", untilIso: null }).success,
    false,
  );
});

test("M13.2 messaging REST contracts validate detail, inbox, preferences, read response, and query bounds", () => {
  const peer = {
    uid: "DV-PEER-2345",
    nickname: "Peer",
    avatar: {
      bg: "#112233",
      skin: "#FFCCAA",
      hair: "#221100",
      outfit: "#334455",
      hairStyle: "short" as const,
      accessory: "none" as const,
    },
    level: 3,
  };
  const convId = "11111111-1111-4111-8111-111111111111";
  const msgId = "22222222-2222-4222-8222-222222222222";
  const baseSummary = {
    id: convId,
    peer,
    lastMessage: {
      id: msgId,
      conversationId: convId,
      seq: 1,
      senderUid: peer.uid,
      kind: "text" as const,
      body: "Hello",
      deliveredAtIso: null,
      deliveryStatus: "sent" as const,
      createdAtIso: "2026-12-28T17:00:00.000Z",
    },
    unreadCount: 1,
    lastDeliveredSeq: 0,
    lastReadSeq: 0,
    mutedUntilIso: null,
    readOnly: false,
  };
  assert.equal(
    ConversationDetailSchema.safeParse({ ...baseSummary, peerLastDeliveredSeq: 0 }).success,
    true,
  );
  assert.equal(
    ConversationDetailSchema.safeParse({
      ...baseSummary,
      peerLastDeliveredSeq: 1,
      peerLastReadSeq: 1,
    }).success,
    true,
  );
  assert.equal(
    ConversationsInboxResponseSchema.safeParse({
      items: [baseSummary],
      nextCursor: null,
      totalUnread: 1,
    }).success,
    true,
  );
  assert.equal(
    MarkConversationReadResponseSchema.safeParse({
      conversationId: convId,
      lastReadMessageId: msgId,
      lastReadSeq: 1,
      unreadCount: 0,
      totalUnread: 0,
    }).success,
    true,
  );
  assert.equal(UpdateConversationPrefsRequestSchema.safeParse({ muted: true }).success, true);
  assert.equal(
    UpdateConversationPrefsRequestSchema.safeParse({ muted: true, extra: 1 }).success,
    false,
  );
  assert.equal(MessagesQuerySchema.safeParse({ limit: 30 }).success, true);
  assert.equal(MessagesQuerySchema.safeParse({ afterSeq: 0, limit: 50 }).success, true);
  assert.equal(MessagesQuerySchema.safeParse({ afterSeq: -1 }).success, false);
});

test("M13.3 Socket.IO messaging contracts stay strict and never expose leaseToken or senderUid", () => {
  const convId = "11111111-1111-4111-8111-111111111111";
  const msgId = "22222222-2222-4222-8222-222222222222";
  const attemptId = "33333333-3333-4333-8333-333333333333";
  const msg = {
    id: msgId,
    conversationId: convId,
    seq: 2,
    senderUid: "DV-ALCE-2345",
    kind: "text" as const,
    body: "হ্যালো!",
    deliveredAtIso: null,
    deliveryStatus: "sent" as const,
    createdAtIso: "2026-12-28T18:00:00.000Z",
  };

  assert.equal(
    MessageSendCommandSchema.safeParse({
      conversationId: convId,
      body: "হ্যালো!",
      idempotencyKey: attemptId,
    }).success,
    true,
  );
  assert.equal(
    MessageSendCommandSchema.safeParse({
      conversationId: convId,
      senderUid: "DV-EVIL-2345",
      body: "Spoof",
      idempotencyKey: attemptId,
    }).success,
    false,
  );
  assert.equal(
    MessageNewDeliveryEnvelopeSchema.safeParse({
      eventId: `msg-new:${msgId}:DV-BBBB-2345`,
      deliveryAttemptId: attemptId,
      conversationId: convId,
      message: msg,
      unreadCount: 1,
    }).success,
    true,
  );
  assert.equal(
    MessageNewDeliveryEnvelopeSchema.safeParse({
      eventId: `msg-new:${msgId}:DV-BBBB-2345`,
      deliveryAttemptId: attemptId,
      leaseToken: attemptId,
      conversationId: convId,
      message: msg,
      unreadCount: 1,
    }).success,
    false,
  );
  assert.equal(
    MessageDeliveredEventSchema.safeParse({
      conversationId: convId,
      messageId: msgId,
      messageSeq: 2,
      recipientUid: "DV-BBBB-2345",
      lastDeliveredSeq: 1,
      deliveredAtIso: "2026-12-28T18:00:01.000Z",
    }).success,
    true,
  );
  assert.equal(
    MessageReadCommandSchema.safeParse({ conversationId: convId, lastReadMessageId: msgId }).success,
    true,
  );
  assert.equal(
    MessageReadCommandSchema.safeParse({
      conversationId: convId,
      lastReadMessageId: msgId,
      readerUid: "DV-EVIL-2345",
    }).success,
    false,
  );
  assert.equal(
    MessageReadReceiptEventSchema.safeParse({
      conversationId: convId,
      readerUid: "DV-BBBB-2345",
      lastReadSeq: 2,
      readAtIso: "2026-12-28T18:00:02.000Z",
    }).success,
    true,
  );
  assert.equal(
    ConversationUpdatedEventSchema.safeParse({
      conversationId: convId,
      lastMessage: msg,
      lastSeq: 2,
      unreadCount: 1,
      totalUnread: 3,
      readOnly: false,
      updatedAtIso: "2026-12-28T18:00:00.000Z",
    }).success,
    true,
  );
  assert.equal(
    ConversationRemovedEventSchema.safeParse({
      conversationId: convId,
      removedAtIso: "2026-12-28T18:00:03.000Z",
    }).success,
    true,
  );
  assert.equal(
    ConversationRemovedEventSchema.safeParse({
      conversationId: convId,
      removedAtIso: "2026-12-28T18:00:03.000Z",
      blockedBy: "DV-ALCE-2345",
    }).success,
    false,
  );
  assert.equal(
    ConversationResyncCommandSchema.safeParse({ conversationId: convId, afterSeq: 0 }).success,
    true,
  );
  assert.equal(
    ConversationResyncCommandSchema.safeParse({ conversationId: convId, afterSeq: -1 }).success,
    false,
  );
  assert.equal(
    ConversationResyncResponseSchema.safeParse({
      conversationId: convId,
      messages: [msg],
      hasMore: false,
      lastReadSeq: 1,
      lastDeliveredSeq: 2,
      peerLastDeliveredSeq: 2,
      readOnly: false,
    }).success,
    true,
  );
});

test("vs-Bot contracts validate BotDifficulty, reserved BOT_PLAYER_UID, and capped match:ended fields", () => {
  assert.equal(UidSchema.safeParse(BOT_PLAYER_UID).success, true);
  assert.equal(BotDifficultySchema.safeParse("easy").success, true);
  assert.equal(BotDifficultySchema.safeParse("medium").success, true);
  assert.equal(BotDifficultySchema.safeParse("hard").success, true);
  assert.equal(BotDifficultySchema.safeParse("impossible").success, false);

  assert.equal(
    CreateRoomRequestSchema.safeParse({ gameId: "tic-tac-toe", botDifficulty: "hard" }).success,
    true,
  );
  assert.equal(
    CreateRoomRequestSchema.safeParse({ gameId: "tic-tac-toe", botDifficulty: "bad" }).success,
    false,
  );
  assert.equal(
    RoomCreateCommandSchema.safeParse({ gameId: "memory-match", botDifficulty: "medium" }).success,
    true,
  );
  assert.equal(
    MatchEndedDeliveryEnvelopeSchema.safeParse({
      eventId: "match-ended:11111111-1111-4111-8111-111111111111:DV-ALCE-2345",
      deliveryAttemptId: "22222222-2222-4222-8222-222222222222",
      event: {
        eventId: "match-ended:11111111-1111-4111-8111-111111111111:DV-ALCE-2345",
        code: "K7QM4X",
        matchId: "11111111-1111-4111-8111-111111111111",
        outcome: { type: "win", winnerUid: "DV-ALCE-2345" },
        xpAwardedForYou: 0,
        newLevel: 2,
        newXp: 40,
        botXpCapped: true,
        botDailyXpRemaining: 0,
      },
    }).success,
    true,
  );
});
