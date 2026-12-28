import { z } from "zod";
import { IsoDateTimeSchema, NonEmptyIdSchema, RoomCodeSchema } from "../common/index.ts";
import { PlayerCardSchema } from "../profiles/index.ts";

export const NotificationTypeSchema = z.enum([
  "friend_request",
  "friend_accepted",
  "room_invite",
  "message",
  "announcement",
  "report_update",
  "moderation",
]);

export const NotificationItemSchema = z.object({
  id: NonEmptyIdSchema,
  type: NotificationTypeSchema,
  title: z.string().min(1),
  subtitle: z.string(),
  createdAtIso: IsoDateTimeSchema,
  read: z.boolean(),
  actor: PlayerCardSchema.optional(),
  roomCode: RoomCodeSchema.optional(),
  roomClosed: z.boolean().optional(),
  requestId: NonEmptyIdSchema.optional(),
});

export const NotificationsQuerySchema = z
  .object({
    filter: z.enum(["all", "unread"]).default("all"),
    cursor: z.string().optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export const NotificationsResponseSchema = z.object({
  items: z.array(NotificationItemSchema),
  nextCursor: z.string().nullable(),
  unreadCount: z.number().int().nonnegative(),
});

export type NotificationType = z.infer<typeof NotificationTypeSchema>;
export type NotificationItemDTO = z.infer<typeof NotificationItemSchema>;
export type NotificationsResponseDTO = z.infer<typeof NotificationsResponseSchema>;
