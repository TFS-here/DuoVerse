import { z } from "zod";
import { IsoDateTimeSchema, NonEmptyIdSchema, UidSchema } from "../common/index.ts";

export const UserRoleSchema = z.enum(["player", "moderator", "admin"]);

export const RestrictedScopeSchema = z.enum(["chat", "voice", "chat_and_voice"]);

export const ModerationRestrictionSchema = z.object({
  scope: RestrictedScopeSchema,
  reason: z.string().min(1).max(300),
  /** Null represents an active permanent restriction until lifted by moderation. */
  untilIso: IsoDateTimeSchema.nullable(),
});

export const SuspensionSummarySchema = z.object({
  reason: z.string().min(1).max(300),
  untilIso: IsoDateTimeSchema.nullable(),
  appealStatus: z.enum(["none", "pending", "approved", "denied"]),
});

export const CreateAppealRequestSchema = z
  .object({
    message: z.string().trim().min(10).max(1000),
  })
  .strict();

export const AppealDTOSchema = z.object({
  id: NonEmptyIdSchema,
  userUid: UidSchema,
  message: z.string(),
  status: z.enum(["pending", "approved", "denied"]),
  createdAtIso: IsoDateTimeSchema,
});

export type UserRole = z.infer<typeof UserRoleSchema>;
export type ModerationRestrictionDTO = z.infer<typeof ModerationRestrictionSchema>;
export type AppealDTO = z.infer<typeof AppealDTOSchema>;
