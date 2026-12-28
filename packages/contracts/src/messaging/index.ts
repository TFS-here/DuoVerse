import { z } from "zod";
import {
  createCursorPageSchema,
  IdempotencyKeySchema,
  IsoDateTimeSchema,
  NonEmptyIdSchema,
  UidSchema,
} from "../common/index.ts";
import { countGraphemeClusters, PlayerCardSchema } from "../profiles/index.ts";

export const MessageBodySchema = z
  .string()
  .trim()
  .refine((v) => countGraphemeClusters(v) >= 1, "Message cannot be empty.")
  .refine((v) => countGraphemeClusters(v) <= 500, "Keep messages to 500 characters or fewer.");

export const MessageSchema = z.object({
  id: NonEmptyIdSchema,
  conversationId: NonEmptyIdSchema,
  senderUid: UidSchema,
  body: z.string(),
  createdAtIso: IsoDateTimeSchema,
});

export const ConversationSummarySchema = z.object({
  id: NonEmptyIdSchema,
  peer: PlayerCardSchema,
  lastMessage: MessageSchema.nullable(),
  unreadCount: z.number().int().nonnegative(),
  readOnly: z.boolean(),
});

export const OpenConversationRequestSchema = z
  .object({
    peerUid: UidSchema,
  })
  .strict();

export const SendMessageRequestSchema = z
  .object({
    body: MessageBodySchema,
    idempotencyKey: IdempotencyKeySchema,
  })
  .strict();

export const MarkConversationReadRequestSchema = z
  .object({
    lastReadMessageId: NonEmptyIdSchema,
  })
  .strict();

export const ConversationsPageSchema = createCursorPageSchema(ConversationSummarySchema);
export const MessagesPageSchema = createCursorPageSchema(MessageSchema);

export type MessageDTO = z.infer<typeof MessageSchema>;
export type ConversationSummaryDTO = z.infer<typeof ConversationSummarySchema>;
