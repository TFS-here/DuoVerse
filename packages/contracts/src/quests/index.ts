import { z } from "zod";
import { IsoDateTimeSchema, NonEmptyIdSchema, UtcDateSchema } from "../common/index.ts";

export const QuestIconSchema = z.enum(["play", "ranks", "friends"]);

export const QuestItemSchema = z.object({
  id: NonEmptyIdSchema,
  icon: QuestIconSchema,
  title: z.string().min(1),
  xpReward: z.number().int().nonnegative(),
  progress: z.number().int().nonnegative(),
  target: z.number().int().positive(),
});

export const DailyQuestsResponseSchema = z.object({
  utcDate: UtcDateSchema,
  resetAtIso: IsoDateTimeSchema, // Next 00:00 UTC boundary
  quests: z.array(QuestItemSchema),
});

export type QuestItemDTO = z.infer<typeof QuestItemSchema>;
export type DailyQuestsResponseDTO = z.infer<typeof DailyQuestsResponseSchema>;
