import { z } from "zod";
import { IdempotencyKeySchema, NonEmptyIdSchema, RoomCodeSchema, UidSchema } from "../common/index.ts";

export const GameIdSchema = z.enum(["tic-tac-toe", "four-in-a-row", "memory-match"]);
export const CatalogGameIdSchema = z.enum([
  "fruit-drop",
  "tic-tac-toe",
  "four-in-a-row",
  "memory-match",
  "fruit-slicer",
]);

export const BotDifficultySchema = z.enum(["easy", "medium", "hard"]);
export type BotDifficulty = z.infer<typeof BotDifficultySchema>;

/** Reserved synthetic UID for DuoBot (matches UidSchema: omits 0, O, 1, I). */
export const BOT_PLAYER_UID = "DV-DBTT-PLR2" as const;

export const BOT_DISPLAY_NAMES: Readonly<Record<BotDifficulty, string>> = {
  easy: "DuoBot · Easy",
  medium: "DuoBot · Medium",
  hard: "DuoBot · Hard",
};

export const BOT_AVATAR_CONFIG = {
  bg: "#132E33",
  skin: "#C8D3DC",
  hair: "#1F2933",
  outfit: "#4DD0C4",
  hairStyle: "short",
  accessory: "phones",
} as const;

export const MemoryFaceIdSchema = z.enum([
  "star",
  "heart",
  "moon",
  "sun",
  "diamond",
  "clover",
  "bolt",
  "crown",
]);

/**
 * Stage 7 wire-safe Memory Match card contract:
 * unrevealed, unmatched cards MUST transmit `face: null`.
 */
export const PublicMemoryCardSchema = z
  .object({
    face: MemoryFaceIdSchema.nullable(),
    matchedBy: z.union([z.literal(1), z.literal(2)]).nullable(),
  })
  .strict();

export const CellSchema = z.union([z.literal(1), z.literal(2)]).nullable();

export const MatchOutcomeSchema = z
  .discriminatedUnion("type", [
    z.object({
      type: z.literal("win"),
      winnerUid: UidSchema,
      line: z.array(z.number().int().nonnegative()).optional(),
    }),
    z.object({
      type: z.literal("forfeit"),
      winnerUid: UidSchema,
    }),
    z.object({ type: z.literal("draw") }),
    z.object({ type: z.literal("void") }),
  ])
  .nullable();

export const MatchStateSchema = z.object({
  id: NonEmptyIdSchema,
  gameId: GameIdSchema,
  version: z.number().int().min(1),
  turnUid: UidSchema,
  board: z.union([z.array(CellSchema), z.array(PublicMemoryCardSchema)]),
  scores: z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]).optional(),
  pendingMismatch: z.boolean().optional(),
  outcome: MatchOutcomeSchema,
});

export const MatchActionPayloadSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ttt_place"), cell: z.number().int().min(0).max(8) }).strict(),
  z.object({ type: z.literal("four_drop"), col: z.number().int().min(0).max(6) }).strict(),
  z.object({ type: z.literal("memory_flip"), index: z.number().int().min(0).max(15) }).strict(),
]);

export const MatchActionCommandSchema = z
  .object({
    code: RoomCodeSchema,
    matchId: NonEmptyIdSchema,
    gameId: GameIdSchema,
    expectedVersion: z.number().int().min(1),
    idempotencyKey: IdempotencyKeySchema,
    action: MatchActionPayloadSchema,
  })
  .strict();

export type GameId = z.infer<typeof GameIdSchema>;
export type CatalogGameId = z.infer<typeof CatalogGameIdSchema>;
export type PublicMemoryCardDTO = z.infer<typeof PublicMemoryCardSchema>;
export type MatchOutcomeDTO = z.infer<typeof MatchOutcomeSchema>;
export type MatchStateDTO = z.infer<typeof MatchStateSchema>;
export type MatchActionCommandDTO = z.infer<typeof MatchActionCommandSchema>;
