import { z } from "zod";
import {
  createCursorPageSchema,
  HexColorSchema,
  NonEmptyIdSchema,
  UidSchema,
} from "../common/index.ts";
import { ModerationRestrictionSchema } from "../users/index.ts";

export function countGraphemeClusters(text: string): number {
  if (!text) return 0;
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    let count = 0;
    for (const _ of segmenter.segment(text)) {
      void _;
      count += 1;
    }
    return count;
  }
  return Array.from(text).length;
}

export const NicknameSchema = z
  .string()
  .trim()
  .refine((v) => countGraphemeClusters(v) >= 3, "Use at least 3 characters.")
  .refine((v) => countGraphemeClusters(v) <= 20, "Keep your nickname to 20 characters or fewer.");

export const BioSchema = z
  .string()
  .refine((v) => countGraphemeClusters(v) <= 160, "Keep your bio to 160 characters or fewer.");

export const PresenceSchema = z.enum(["online", "offline", "in_match", "in_voice"]);

export const AvatarConfigSchema = z
  .object({
    bg: HexColorSchema,
    skin: HexColorSchema,
    hair: HexColorSchema,
    outfit: HexColorSchema,
    hairStyle: z.enum(["short", "long", "spike", "bun"]),
    accessory: z.enum(["none", "glasses", "phones"]),
  })
  .strict();

export const PlayerCardSchema = z.object({
  uid: UidSchema,
  nickname: z.string().min(1),
  avatar: AvatarConfigSchema,
  level: z.number().int().min(1),
  /** Omitted when hidden by privacy settings. */
  presence: PresenceSchema.optional(),
});

export const AllowedCoverIdSchema = z.enum([
  "cosmic-orbits",
  "board-grid",
  "calm-waves",
  "ember-diamonds",
]);

export const CurrentPlayerSchema = PlayerCardSchema.extend({
  xp: z.number().int().nonnegative(),
  emailVerified: z.boolean(),
  onboardingComplete: z.boolean(),
  suspended: z.boolean(),
  restriction: ModerationRestrictionSchema.nullable().optional(),
  bio: z.string().optional(),
  coverId: z.string().optional(),
});

export const GameStatRowSchema = z.object({
  gameId: z.enum(["tic-tac-toe", "four-in-a-row", "memory-match"]),
  wins: z.number().int().nonnegative(),
  draws: z.number().int().nonnegative(),
  losses: z.number().int().nonnegative(),
});

export const MatchHistoryEntrySchema = z.object({
  id: NonEmptyIdSchema,
  gameId: z.enum(["tic-tac-toe", "four-in-a-row", "memory-match"]),
  opponentUid: UidSchema,
  opponentName: z.string(),
  result: z.enum(["won", "lost", "draw"]),
  xpEarned: z.number().int().nonnegative(),
  playedAtIso: z.string().datetime({ offset: true }),
});

export const MatchHistoryPageSchema = createCursorPageSchema(MatchHistoryEntrySchema);

export const OnboardingNicknameRequestSchema = z.object({ nickname: NicknameSchema }).strict();

export const UpdateProfileRequestSchema = z
  .object({
    nickname: NicknameSchema,
    bio: BioSchema,
    coverId: AllowedCoverIdSchema,
  })
  .strict();

export const UpdateAvatarRequestSchema = z
  .object({
    avatar: AvatarConfigSchema,
  })
  .strict();

/** Server omits `bio` and `stats` when requester is not owner, friend, or Duo. */
export const PublicProfileSchema = PlayerCardSchema.extend({
  coverId: z.string(),
  relationship: z.enum([
    "none",
    "request_sent",
    "request_received",
    "friend",
    "duo_sent",
    "duo_received",
    "duo",
    "blocked",
  ]),
  bio: z.string().optional(),
  stats: z.array(GameStatRowSchema).optional(),
  hasOtherDuo: z.boolean().optional(),
});

export type Presence = z.infer<typeof PresenceSchema>;
export type AvatarConfigDTO = z.infer<typeof AvatarConfigSchema>;
export type PlayerCardDTO = z.infer<typeof PlayerCardSchema>;
export type CurrentPlayerDTO = z.infer<typeof CurrentPlayerSchema>;
export type PublicProfileDTO = z.infer<typeof PublicProfileSchema>;
export type UpdateProfileRequestDTO = z.infer<typeof UpdateProfileRequestSchema>;
export type UpdateAvatarRequestDTO = z.infer<typeof UpdateAvatarRequestSchema>;
export type AllowedCoverId = z.infer<typeof AllowedCoverIdSchema>;
