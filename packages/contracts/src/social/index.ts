import { z } from "zod";
import {
  createCursorPageSchema,
  IsoDateTimeSchema,
  NonEmptyIdSchema,
  UidSchema,
} from "../common/index.ts";
import { PlayerCardSchema } from "../profiles/index.ts";

export const RelationshipSchema = z.enum([
  "none",
  "request_sent",
  "request_received",
  "friend",
  "duo_sent",
  "duo_received",
  "duo",
  "blocked",
]);

export const FriendSummarySchema = PlayerCardSchema.extend({
  note: z.string(),
  isDuo: z.boolean().optional(),
  duoStreakDays: z.number().int().nonnegative().optional(),
  relationship: RelationshipSchema,
});

export const FriendRequestSchema = z.object({
  id: NonEmptyIdSchema,
  from: PlayerCardSchema,
  toUid: UidSchema,
  direction: z.enum(["incoming", "outgoing"]),
  createdAtIso: IsoDateTimeSchema,
});

export const CreateFriendRequestSchema = z
  .object({
    targetUid: UidSchema,
  })
  .strict();

export const CreateBlockRequestSchema = z
  .object({
    targetUid: UidSchema,
  })
  .strict();

export const SearchPlayersQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(40),
    cursor: z.string().optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export const FriendListPageSchema = createCursorPageSchema(FriendSummarySchema);
export const FriendRequestPageSchema = createCursorPageSchema(FriendRequestSchema);
export const BlockedListPageSchema = createCursorPageSchema(PlayerCardSchema);

export type Relationship = z.infer<typeof RelationshipSchema>;
export type FriendSummaryDTO = z.infer<typeof FriendSummarySchema>;
export type FriendRequestDTO = z.infer<typeof FriendRequestSchema>;
