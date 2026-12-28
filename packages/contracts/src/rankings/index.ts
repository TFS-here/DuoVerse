import { z } from "zod";
import { IsoDateTimeSchema, UidSchema } from "../common/index.ts";
import { GameIdSchema } from "../games/index.ts";
import { AvatarConfigSchema } from "../profiles/index.ts";

export const RankingGameFilterSchema = z.union([z.literal("all"), GameIdSchema]);

export const LeaderboardEntrySchema = z.object({
  rank: z.number().int().min(1),
  uid: UidSchema,
  nickname: z.string().min(1),
  avatar: AvatarConfigSchema,
  wins: z.number().int().nonnegative(),
  matchesPlayed: z.number().int().nonnegative(),
  winRatePercent: z.number().min(0).max(100),
  isSelf: z.boolean(),
});

export const LeaderboardResponseSchema = z.object({
  gameId: RankingGameFilterSchema,
  resetAtIso: IsoDateTimeSchema,
  entries: z.array(LeaderboardEntrySchema),
});

export type LeaderboardEntryDTO = z.infer<typeof LeaderboardEntrySchema>;
export type LeaderboardResponseDTO = z.infer<typeof LeaderboardResponseSchema>;
