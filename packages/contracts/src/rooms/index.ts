import { z } from "zod";
import {
  IsoDateTimeSchema,
  NonEmptyIdSchema,
  RoomCodeSchema,
  UidSchema,
} from "../common/index.ts";
import { BotDifficultySchema, GameIdSchema, MatchStateSchema } from "../games/index.ts";
import { PlayerCardSchema } from "../profiles/index.ts";

export const RoomStatusSchema = z.enum([
  "waiting",
  "countdown",
  "playing",
  "reconnecting",
  "result",
  "closed",
]);

export const RoomSlotSchema = z.object({
  player: PlayerCardSchema,
  ready: z.boolean(),
  connected: z.boolean(),
  wantsRematch: z.boolean(),
});

export const RoomStateSchema = z.object({
  code: RoomCodeSchema,
  gameId: GameIdSchema,
  hostUid: UidSchema,
  /** Strictly monotonic integer version starting at 1. */
  version: z.number().int().min(1),
  status: RoomStatusSchema,
  slots: z.tuple([RoomSlotSchema.nullable(), RoomSlotSchema.nullable()]),
  match: MatchStateSchema.nullable(),
  deadlineIso: IsoDateTimeSchema.nullable(),
  botDifficulty: BotDifficultySchema.optional(),
});

export const CreateRoomRequestSchema = z
  .object({
    gameId: GameIdSchema,
    botDifficulty: BotDifficultySchema.optional(),
  })
  .strict();

export const CreateRoomInviteRequestSchema = z
  .object({
    targetUid: UidSchema,
  })
  .strict();

export const RoomInviteSchema = z.object({
  id: NonEmptyIdSchema,
  inviter: PlayerCardSchema,
  gameId: GameIdSchema,
  roomCode: RoomCodeSchema,
  expiresAtIso: IsoDateTimeSchema,
});

export const JoinQueueRequestSchema = z
  .object({
    gameId: GameIdSchema,
  })
  .strict();

export type RoomStatus = z.infer<typeof RoomStatusSchema>;
export type RoomStateDTO = z.infer<typeof RoomStateSchema>;
export type RoomInviteDTO = z.infer<typeof RoomInviteSchema>;
