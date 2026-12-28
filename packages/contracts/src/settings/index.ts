import { z } from "zod";
import { IsoDateTimeSchema, NonEmptyIdSchema } from "../common/index.ts";

export const FriendRequestPolicySchema = z.enum(["everyone", "no_one"]);
export const ReduceMotionPreferenceSchema = z.enum(["system", "on", "off"]);
export const ExportLifecycleStatusSchema = z.enum(["idle", "preparing", "ready"]);
export const AccountDeletionStatusSchema = z.enum(["active", "scheduled_deletion"]);

export const SettingsSchema = z.object({
  findableByNickname: z.boolean(),
  friendRequestPolicy: FriendRequestPolicySchema,
  showOnlineStatus: z.boolean(),
  readReceipts: z.boolean(),
  notifyRequests: z.boolean(),
  notifyInvites: z.boolean(),
  notifyMessages: z.boolean(),
  notifyAnnouncements: z.boolean(),
  /** Moderation/safety notices are server-locked ON and cannot be disabled. */
  notifyModerationLockedOn: z.literal(true),
});

export const UpdateSettingsRequestSchema = z
  .object({
    findableByNickname: z.boolean().optional(),
    friendRequestPolicy: FriendRequestPolicySchema.optional(),
    showOnlineStatus: z.boolean().optional(),
    readReceipts: z.boolean().optional(),
    notifyRequests: z.boolean().optional(),
    notifyInvites: z.boolean().optional(),
    notifyMessages: z.boolean().optional(),
    notifyAnnouncements: z.boolean().optional(),
  })
  .strict();

export const ChangeEmailRequestSchema = z
  .object({
    newEmail: z.string().trim().min(1).email().max(254),
  })
  .strict();

export const ChangePasswordRequestSchema = z
  .object({
    newPassword: z.string().min(8).max(256),
  })
  .strict();

export const ExportJobSchema = z.object({
  id: NonEmptyIdSchema.nullable(),
  status: ExportLifecycleStatusSchema,
  requestedAtIso: IsoDateTimeSchema.nullable(),
  expiresAtIso: IsoDateTimeSchema.nullable(),
  disclaimer: z.string().min(1).optional(),
});

export const AccountDeletionSchema = z.object({
  status: AccountDeletionStatusSchema,
  requestedAtIso: IsoDateTimeSchema.nullable(),
  scheduledForIso: IsoDateTimeSchema.nullable(),
});

export type SettingsDTO = z.infer<typeof SettingsSchema>;
export type ExportJobDTO = z.infer<typeof ExportJobSchema>;
export type AccountDeletionDTO = z.infer<typeof AccountDeletionSchema>;
