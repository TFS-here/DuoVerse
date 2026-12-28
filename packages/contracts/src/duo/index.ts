import { z } from "zod";
import { IsoDateTimeSchema, NonEmptyIdSchema, UidSchema } from "../common/index.ts";
import { PlayerCardSchema } from "../profiles/index.ts";

export const DuoHeadToHeadRowSchema = z.object({
  gameId: z.enum(["tic-tac-toe", "four-in-a-row", "memory-match"]),
  myWins: z.number().int().nonnegative(),
  draws: z.number().int().nonnegative(),
  partnerWins: z.number().int().nonnegative(),
});

export const DuoRequestSchema = z.object({
  id: NonEmptyIdSchema,
  from: PlayerCardSchema,
  toUid: UidSchema,
  direction: z.enum(["incoming", "outgoing"]),
  createdAtIso: IsoDateTimeSchema,
});

export const DuoOverviewSchema = z.object({
  active: z
    .object({
      duoId: NonEmptyIdSchema,
      partner: PlayerCardSchema,
      streakDays: z.number().int().nonnegative(),
      matchesTogether: z.number().int().nonnegative(),
      headToHead: z.array(DuoHeadToHeadRowSchema),
      sinceIso: IsoDateTimeSchema,
    })
    .nullable(),
  pendingRequests: z.array(DuoRequestSchema),
  /** Non-null during the 24-hour UTC cooldown after ending a Duo. */
  cooldownUntilIso: IsoDateTimeSchema.nullable(),
});

export const CreateDuoRequestSchema = z
  .object({
    partnerUid: UidSchema,
  })
  .strict();

export type DuoOverviewDTO = z.infer<typeof DuoOverviewSchema>;
export type DuoRequestDTO = z.infer<typeof DuoRequestSchema>;
