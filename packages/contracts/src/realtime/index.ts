import { z } from "zod";
import {
  IsoDateTimeSchema,
  NonEmptyIdSchema,
  RoomCodeSchema,
  UidSchema,
} from "../common/index.ts";
import { BotDifficultySchema, GameIdSchema, MatchOutcomeSchema } from "../games/index.ts";
import { countGraphemeClusters, PlayerCardSchema, PresenceSchema } from "../profiles/index.ts";
import { validateMessageBody } from "../messaging/index.ts";
import { RoomInviteSchema, RoomStateSchema } from "../rooms/index.ts";

/**
 * Milestone 12+ — Socket.IO v1 Realtime Event Contracts.
 * Room chat supports both preset phrases and validated short text/emoji messages.
 */

export const REALTIME_NAMESPACE = "/realtime" as const;
export const ROOM_CHAT_MAX_GRAPHEMES = 280 as const;

export const ROOM_PRESET_PHRASE_MAP = {
  good_luck: "Good luck",
  nice_move: "Nice move",
  good_game: "Good game",
  one_more: "One more?",
  give_me_a_second: "Give me a second.",
} as const;

export const RoomPresetPhraseIdSchema = z.enum([
  "good_luck",
  "nice_move",
  "good_game",
  "one_more",
  "give_me_a_second",
]);

export type RoomPresetPhraseId = z.infer<typeof RoomPresetPhraseIdSchema>;

export const SocketErrorSchema = z.object({
  code: z.string().min(1),
  message: z.string().min(1),
  requestId: z.string().min(1),
  retryAfterSeconds: z.number().int().nonnegative().optional(),
});

export type SocketAck<T> =
  | { ok: true; data: T; serverTimeIso: string }
  | {
      ok: false;
      error: {
        code: string;
        message: string;
        requestId: string;
        retryAfterSeconds?: number;
      };
    };

export const RoomCreateCommandSchema = z
  .object({
    gameId: GameIdSchema,
    botDifficulty: BotDifficultySchema.optional(),
  })
  .strict();

export const RoomJoinCommandSchema = z
  .object({
    code: RoomCodeSchema,
    lastSeenVersion: z.number().int().min(0).optional(),
  })
  .strict();

export const RoomLeaveCommandSchema = z
  .object({
    code: RoomCodeSchema,
  })
  .strict();

export const RoomReadyCommandSchema = z
  .object({
    code: RoomCodeSchema,
    ready: z.boolean(),
    expectedVersion: z.number().int().min(1),
  })
  .strict();

export const RoomSelectGameCommandSchema = z
  .object({
    code: RoomCodeSchema,
    gameId: GameIdSchema,
    expectedVersion: z.number().int().min(1),
  })
  .strict();

export const RoomResyncCommandSchema = z
  .object({
    code: RoomCodeSchema,
    lastSeenVersion: z.number().int().min(0),
  })
  .strict();

export const RoomChatTextSchema = z.string().transform((raw, ctx) => {
  const result = validateMessageBody(raw);
  if (!result.ok) {
    ctx.addIssue({ code: "custom", message: result.message });
    return z.NEVER;
  }
  if (countGraphemeClusters(result.value) > ROOM_CHAT_MAX_GRAPHEMES) {
    ctx.addIssue({
      code: "custom",
      message: `Keep room messages to ${ROOM_CHAT_MAX_GRAPHEMES} characters or fewer.`,
    });
    return z.NEVER;
  }
  return result.value;
});

export const RoomChatSendCommandSchema = z.union([
  z
    .object({
      code: RoomCodeSchema,
      phraseId: RoomPresetPhraseIdSchema,
    })
    .strict(),
  z
    .object({
      code: RoomCodeSchema,
      text: RoomChatTextSchema,
    })
    .strict(),
]);

export const RoomChatMessageSchema = z.object({
  id: NonEmptyIdSchema,
  code: RoomCodeSchema,
  senderUid: UidSchema,
  senderName: z.string().min(1),
  phraseId: RoomPresetPhraseIdSchema.optional(),
  text: z.string().min(1),
  createdAtIso: IsoDateTimeSchema,
});

export const RoomInviteSendCommandSchema = z
  .object({
    code: RoomCodeSchema,
    targetUid: UidSchema,
  })
  .strict();

export const RoomInviteRespondCommandSchema = z
  .object({
    inviteId: NonEmptyIdSchema,
  })
  .strict();

export const MatchRematchVoteCommandSchema = z
  .object({
    code: RoomCodeSchema,
    matchId: NonEmptyIdSchema,
    wantsRematch: z.boolean(),
  })
  .strict();

export const MatchmakingJoinCommandSchema = z
  .object({
    gameId: GameIdSchema,
  })
  .strict();

export const MatchmakingMatchedEventSchema = z.object({
  roomCode: RoomCodeSchema,
  gameId: GameIdSchema,
  opponent: PlayerCardSchema,
  matchedAtIso: IsoDateTimeSchema,
});

export const PresenceUpdateEventSchema = z.object({
  uid: UidSchema,
  presence: PresenceSchema,
  updatedAtIso: IsoDateTimeSchema,
});

export const MatchEndedEventSchema = z.object({
  eventId: NonEmptyIdSchema.optional(),
  code: RoomCodeSchema,
  matchId: NonEmptyIdSchema,
  outcome: MatchOutcomeSchema,
  xpAwardedForYou: z.number().int().nonnegative(),
  newLevel: z.number().int().min(1),
  newXp: z.number().int().nonnegative(),
  botXpCapped: z.boolean().optional(),
  botDailyXpRemaining: z.number().int().nonnegative().optional(),
});

/**
 * Strict server-to-client delivery envelope for `match:ended`.
 * Exposes a per-attempt `deliveryAttemptId` (separate from internal DB `lease_token`).
 */
export const MatchEndedDeliveryEnvelopeSchema = z
  .object({
    eventId: NonEmptyIdSchema,
    deliveryAttemptId: z.string().uuid(),
    event: MatchEndedEventSchema.strict(),
  })
  .strict();

/**
 * Strict client-to-server receipt acknowledgement for `match:ended_ack`.
 * Never carries `lease_token` or client-supplied recipient UID (server derives UID from session).
 */
export const MatchEndedAckSchema = z
  .object({
    eventId: NonEmptyIdSchema,
    deliveryAttemptId: z.string().uuid(),
  })
  .strict();

export const RoomStateEventSchema = z.object({
  room: RoomStateSchema,
});

export const RoomInviteEventSchema = z.object({
  invite: RoomInviteSchema,
});

export const RoomInviteExpiredEventSchema = z.object({
  inviteId: NonEmptyIdSchema,
  roomCode: RoomCodeSchema,
});

export const MatchmakingQueueStatusSchema = z.object({
  status: z.enum(["idle", "queued", "matched", "timeout", "cancelled"]),
  gameId: GameIdSchema.optional(),
  ticketId: NonEmptyIdSchema.optional(),
  enqueuedAtIso: IsoDateTimeSchema.optional(),
  expiresAtIso: IsoDateTimeSchema.optional(),
});

export type RoomChatMessageDTO = z.infer<typeof RoomChatMessageSchema>;
export type PresenceUpdateEventDTO = z.infer<typeof PresenceUpdateEventSchema>;
export type MatchEndedEventDTO = z.infer<typeof MatchEndedEventSchema>;
export type MatchEndedDeliveryEnvelopeDTO = z.infer<typeof MatchEndedDeliveryEnvelopeSchema>;
export type MatchEndedAckDTO = z.infer<typeof MatchEndedAckSchema>;
export type MatchmakingMatchedEventDTO = z.infer<typeof MatchmakingMatchedEventSchema>;
export type MatchmakingQueueStatusDTO = z.infer<typeof MatchmakingQueueStatusSchema>;
