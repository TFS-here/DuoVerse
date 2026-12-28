import assert from "node:assert/strict";
import test from "node:test";
import {
  ApiErrorEnvelopeSchema,
  CursorPaginationQuerySchema,
  MatchActionCommandSchema,
  MatchEndedAckSchema,
  MatchEndedDeliveryEnvelopeSchema,
  PublicMemoryCardSchema,
  RoomChatSendCommandSchema,
  RoomCodeSchema,
  RoomReadyCommandSchema,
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
