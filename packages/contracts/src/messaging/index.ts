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

export const MESSAGE_RAW_MAX_UTF16_LENGTH = 8192 as const;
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

/**
 * Canonical normalization & sanitization shared by `@duoverse/contracts` and `apps/api`.
 * Preserves Bangla ZWNJ (U+200C), emoji ZWJ (U+200D), and legitimate combining marks.
 * Strips C0/C1 control characters (except `\n`, normalizing `\t` to space) and unsafe
 * bidi directional override/isolate/mark characters.
 */
export function normalizeAndSanitizeMessageBody(raw: string): string {
  return raw
    .normalize("NFKC")
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, " ")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, "")
    .replace(/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "")
    .trim();
}

export type MessageBodyValidationErrorReason =
  | "too_large_raw"
  | "empty"
  | "too_many_graphemes"
  | "too_many_code_points"
  | "too_many_bytes";

export type MessageBodyValidationResult =
  | { ok: true; value: string }
  | { ok: false; reason: MessageBodyValidationErrorReason; message: string };

/**
 * Single canonical Decision 4 validation pipeline shared by Zod contracts and persistence.
 * Enforces an O(1) raw UTF-16 cap BEFORE calling `.normalize("NFKC")`, then sanitizes
 * and validates all three final bounds on the resulting string.
 */
export function validateMessageBody(raw: string): MessageBodyValidationResult {
  if (raw.length > MESSAGE_RAW_MAX_UTF16_LENGTH) {
    return {
      ok: false,
      reason: "too_large_raw",
      message: "Message payload exceeds maximum raw length.",
    };
  }
  const value = normalizeAndSanitizeMessageBody(raw);
  const graphemes = countGraphemeClusters(value);
  if (graphemes < 1) {
    return { ok: false, reason: "empty", message: "Message cannot be empty." };
  }
  if (graphemes > MESSAGE_MAX_GRAPHEMES) {
    return {
      ok: false,
      reason: "too_many_graphemes",
      message: `Keep messages to ${MESSAGE_MAX_GRAPHEMES} characters or fewer.`,
    };
  }
  if (countUnicodeCodePoints(value) > MESSAGE_MAX_CODE_POINTS) {
    return {
      ok: false,
      reason: "too_many_code_points",
      message: "Message contains too many Unicode code points.",
    };
  }
  if (countUtf8Bytes(value) > MESSAGE_MAX_UTF8_BYTES) {
    return {
      ok: false,
      reason: "too_many_bytes",
      message: "Message exceeds maximum encoded byte length.",
    };
  }
  return { ok: true, value };
}

export const MessageKindSchema = z.enum(["text"]);
export type MessageKind = z.infer<typeof MessageKindSchema>;

export const MessageDeliveryStatusSchema = z.enum(["sent", "delivered", "read"]);
export type MessageDeliveryStatus = z.infer<typeof MessageDeliveryStatusSchema>;

export const MessageBodySchema = z.string().transform((raw, ctx) => {
  const result = validateMessageBody(raw);
  if (!result.ok) {
    ctx.addIssue({ code: "custom", message: result.message });
    return z.NEVER;
  }
  return result.value;
});

export const MessageSchema = z.object({
  id: NonEmptyIdSchema,
  conversationId: NonEmptyIdSchema,
  seq: z.number().int().positive(),
  senderUid: UidSchema,
  kind: MessageKindSchema,
  body: z.string(),
  deliveredAtIso: IsoDateTimeSchema.nullable().optional(),
  deliveryStatus: MessageDeliveryStatusSchema.optional(),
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

/**
 * Full conversation state returned by `POST /conversations` and `GET /conversations/:id`.
 * `peerLastReadSeq` is omitted whenever either participant disables `readReceipts`.
 */
export const ConversationDetailSchema = ConversationSummarySchema.extend({
  peerLastDeliveredSeq: z.number().int().nonnegative(),
  peerLastReadSeq: z.number().int().nonnegative().optional(),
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
    lastReadMessageId: z.string().uuid("Invalid message identifier."),
  })
  .strict();

export const MarkConversationReadResponseSchema = z.object({
  conversationId: z.string().uuid(),
  lastReadMessageId: z.string().uuid(),
  lastReadSeq: z.number().int().positive(),
  unreadCount: z.number().int().nonnegative(),
  totalUnread: z.number().int().nonnegative(),
});

export const UpdateConversationPrefsRequestSchema = z
  .object({
    hidden: z.boolean().optional(),
    muted: z.boolean().optional(),
  })
  .strict();

export const UpdateConversationPrefsResponseSchema = z.object({
  conversationId: z.string().uuid(),
  hidden: z.boolean(),
  mutedUntilIso: IsoDateTimeSchema.nullable(),
});

export const UnreadMessagesSummarySchema = z.object({
  totalUnread: z.number().int().nonnegative(),
});

export const MessagesQuerySchema = z
  .object({
    cursor: z.string().min(1).max(256).optional(),
    afterSeq: z.coerce.number().int().min(0).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(30),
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

// ---------- M13.3 Socket.IO Realtime Messaging Contracts ----------

/** C -> S `message:send` (senderUid derived strictly from authenticated socket session). */
export const MessageSendCommandSchema = z
  .object({
    conversationId: z.string().uuid(),
    kind: MessageKindSchema.default("text"),
    body: MessageBodySchema,
    idempotencyKey: IdempotencyKeySchema,
  })
  .strict();

/**
 * S -> C `message:new` delivery envelope sent strictly to `user:<recipientUid>`.
 * Never exposes internal DB `lease_token`.
 */
export const MessageNewDeliveryEnvelopeSchema = z
  .object({
    eventId: NonEmptyIdSchema,
    deliveryAttemptId: z.string().uuid(),
    conversationId: z.string().uuid(),
    message: MessageSchema,
    unreadCount: z.number().int().nonnegative(),
  })
  .strict();

/** S -> C `message:delivered` emitted to `user:<senderUid>` strictly after client ACK commits. */
export const MessageDeliveredEventSchema = z
  .object({
    conversationId: z.string().uuid(),
    messageId: z.string().uuid(),
    messageSeq: z.number().int().positive(),
    recipientUid: UidSchema,
    lastDeliveredSeq: z.number().int().nonnegative(),
    deliveredAtIso: IsoDateTimeSchema,
  })
  .strict();

/** C -> S `message:read` (readerUid derived strictly from authenticated socket session). */
export const MessageReadCommandSchema = z
  .object({
    conversationId: z.string().uuid(),
    lastReadMessageId: z.string().uuid(),
  })
  .strict();

/** S -> C `message:read_receipt` emitted only when BOTH participants allow `readReceipts`. */
export const MessageReadReceiptEventSchema = z
  .object({
    conversationId: z.string().uuid(),
    readerUid: UidSchema,
    lastReadSeq: z.number().int().positive(),
    readAtIso: IsoDateTimeSchema,
  })
  .strict();

/** S -> C `conversation:updated` sent to `user:<uid>` for multi-tab inbox & badge sync. */
export const ConversationUpdatedEventSchema = z
  .object({
    conversationId: z.string().uuid(),
    lastMessage: MessageSchema.nullable(),
    lastSeq: z.number().int().nonnegative(),
    unreadCount: z.number().int().nonnegative(),
    totalUnread: z.number().int().nonnegative(),
    readOnly: z.boolean().optional(),
    updatedAtIso: IsoDateTimeSchema,
  })
  .strict();

/** S -> C `conversation:removed` tombstone (never discloses block direction). */
export const ConversationRemovedEventSchema = z
  .object({
    conversationId: z.string().uuid(),
    removedAtIso: IsoDateTimeSchema,
  })
  .strict();

/** C -> S `conversation:resync` sequence catch-up command. */
export const ConversationResyncCommandSchema = z
  .object({
    conversationId: z.string().uuid(),
    afterSeq: z.number().int().min(0),
    limit: z.number().int().min(1).max(50).optional(),
  })
  .strict();

export const ConversationResyncResponseSchema = z
  .object({
    conversationId: z.string().uuid(),
    messages: z.array(MessageSchema),
    hasMore: z.boolean(),
    lastReadSeq: z.number().int().nonnegative(),
    lastDeliveredSeq: z.number().int().nonnegative(),
    peerLastDeliveredSeq: z.number().int().nonnegative(),
    peerLastReadSeq: z.number().int().nonnegative().optional(),
    readOnly: z.boolean(),
  })
  .strict();

export const ConversationsPageSchema = createCursorPageSchema(ConversationSummarySchema);
export const ConversationsInboxResponseSchema = ConversationsPageSchema.extend({
  totalUnread: z.number().int().nonnegative(),
});
export const MessagesPageSchema = createCursorPageSchema(MessageSchema);

export type MessageDTO = z.infer<typeof MessageSchema>;
export type ConversationSummaryDTO = z.infer<typeof ConversationSummarySchema>;
export type ConversationDetailDTO = z.infer<typeof ConversationDetailSchema>;
export type ConversationsInboxResponseDTO = z.infer<typeof ConversationsInboxResponseSchema>;
export type MarkConversationReadResponseDTO = z.infer<typeof MarkConversationReadResponseSchema>;
export type UpdateConversationPrefsResponseDTO = z.infer<
  typeof UpdateConversationPrefsResponseSchema
>;
export type UnreadMessagesSummaryDTO = z.infer<typeof UnreadMessagesSummarySchema>;
export type MessageDeliveredAckDTO = z.infer<typeof MessageDeliveredAckSchema>;
export type MessageDeliveredAckBatchDTO = z.infer<typeof MessageDeliveredAckBatchSchema>;
export type MessageDeliveredAckBatchResponseDTO = z.infer<
  typeof MessageDeliveredAckBatchResponseSchema
>;
export type MessageSendCommandDTO = z.infer<typeof MessageSendCommandSchema>;
export type MessageNewDeliveryEnvelopeDTO = z.infer<typeof MessageNewDeliveryEnvelopeSchema>;
export type MessageDeliveredEventDTO = z.infer<typeof MessageDeliveredEventSchema>;
export type MessageReadCommandDTO = z.infer<typeof MessageReadCommandSchema>;
export type MessageReadReceiptEventDTO = z.infer<typeof MessageReadReceiptEventSchema>;
export type ConversationUpdatedEventDTO = z.infer<typeof ConversationUpdatedEventSchema>;
export type ConversationRemovedEventDTO = z.infer<typeof ConversationRemovedEventSchema>;
export type ConversationResyncCommandDTO = z.infer<typeof ConversationResyncCommandSchema>;
export type ConversationResyncResponseDTO = z.infer<typeof ConversationResyncResponseSchema>;
