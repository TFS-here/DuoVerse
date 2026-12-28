import { z } from "zod";
import {
  createCursorPageSchema,
  IdempotencyKeySchema,
  IsoDateTimeSchema,
  NonEmptyIdSchema,
  UidSchema,
} from "../common/index.ts";
import { countGraphemeClusters, PlayerCardSchema } from "../profiles/index.ts";

/**
 * M13.1 Messaging Contracts (Release 1: text-only 1:1 friends messaging).
 * Decision 1: `kind: "text"` only (stickers, images, voice notes, groups, edits deferred).
 * Decision 4: 1..500 graphemes, <= 2,000 Unicode code points, <= 8,000 UTF-8 bytes.
 */

export const MESSAGE_MAX_GRAPHEMES = 500 as const;
export const MESSAGE_MAX_CODE_POINTS = 2000 as const;
export const MESSAGE_MAX_UTF8_BYTES = 8000 as const;
export const MESSAGE_ACK_BATCH_MAX = 50 as const;

const utf8Encoder = new TextEncoder();

export function countUnicodeCodePoints(text: string): number {
  if (!text) return 0;
  return Array.from(text).length;
}

export function countUtf8Bytes(text: string): number {
  if (!text) return 0;
  return utf8Encoder.encode(text).byteLength;
}

export const MessageKindSchema = z.enum(["text"]);
export type MessageKind = z.infer<typeof MessageKindSchema>;

export const MessageBodySchema = z
  .string()
  .transform((v) => v.normalize("NFKC").trim())
  .superRefine((v, ctx) => {
    const graphemes = countGraphemeClusters(v);
    if (graphemes < 1) {
      ctx.addIssue({ code: "custom", message: "Message cannot be empty." });
      return;
    }
    if (graphemes > MESSAGE_MAX_GRAPHEMES) {
      ctx.addIssue({
        code: "custom",
        message: `Keep messages to ${MESSAGE_MAX_GRAPHEMES} characters or fewer.`,
      });
      return;
    }
    if (countUnicodeCodePoints(v) > MESSAGE_MAX_CODE_POINTS) {
      ctx.addIssue({
        code: "custom",
        message: "Message contains too many Unicode code points.",
      });
      return;
    }
    if (countUtf8Bytes(v) > MESSAGE_MAX_UTF8_BYTES) {
      ctx.addIssue({
        code: "custom",
        message: "Message exceeds maximum encoded byte length.",
      });
    }
  });

export const MessageSchema = z.object({
  id: NonEmptyIdSchema,
  conversationId: NonEmptyIdSchema,
  seq: z.number().int().positive(),
  senderUid: UidSchema,
  kind: MessageKindSchema,
  body: z.string(),
  deliveredAtIso: IsoDateTimeSchema.nullable().optional(),
  redacted: z.boolean().optional(),
  createdAtIso: IsoDateTimeSchema,
});

export const ConversationSummarySchema = z.object({
  id: NonEmptyIdSchema,
  peer: PlayerCardSchema,
  lastMessage: MessageSchema.nullable(),
  unreadCount: z.number().int().nonnegative(),
  lastDeliveredSeq: z.number().int().nonnegative(),
  lastReadSeq: z.number().int().nonnegative(),
  mutedUntilIso: IsoDateTimeSchema.nullable().optional(),
  readOnly: z.boolean(),
});

export const OpenConversationRequestSchema = z
  .object({
    peerUid: UidSchema,
  })
  .strict();

export const SendMessageRequestSchema = z
  .object({
    kind: MessageKindSchema.default("text"),
    body: MessageBodySchema,
    idempotencyKey: IdempotencyKeySchema,
  })
  .strict();

export const MarkConversationReadRequestSchema = z
  .object({
    lastReadMessageId: NonEmptyIdSchema,
  })
  .strict();

/** Strict single-message receipt ACK contract (`message:delivered_ack`, used in M13.3). */
export const MessageDeliveredAckSchema = z
  .object({
    eventId: NonEmptyIdSchema,
    deliveryAttemptId: z.string().uuid(),
  })
  .strict();

/**
 * Strict pull-recovery batch delivery ACK contract (`message:delivered_ack_batch`).
 * Never accepts client-supplied recipient UID or internal `lease_token`.
 */
export const MessageDeliveredAckBatchSchema = z
  .object({
    conversationId: z.string().uuid(),
    messageSeqs: z
      .array(z.number().int().positive())
      .min(1)
      .max(MESSAGE_ACK_BATCH_MAX)
      .transform((seqs) => [...new Set(seqs)].sort((a, b) => a - b)),
  })
  .strict();

export const MessageDeliveredAckBatchResponseSchema = z.object({
  conversationId: z.string().uuid(),
  ackedSeqs: z.array(z.number().int().positive()),
  alreadyDeliveredSeqs: z.array(z.number().int().positive()),
  lastDeliveredSeq: z.number().int().nonnegative(),
});

export const ConversationsPageSchema = createCursorPageSchema(ConversationSummarySchema);
export const MessagesPageSchema = createCursorPageSchema(MessageSchema);

export type MessageDTO = z.infer<typeof MessageSchema>;
export type ConversationSummaryDTO = z.infer<typeof ConversationSummarySchema>;
export type MessageDeliveredAckDTO = z.infer<typeof MessageDeliveredAckSchema>;
export type MessageDeliveredAckBatchDTO = z.infer<typeof MessageDeliveredAckBatchSchema>;
export type MessageDeliveredAckBatchResponseDTO = z.infer<
  typeof MessageDeliveredAckBatchResponseSchema
>;
