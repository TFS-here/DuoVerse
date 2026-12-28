import { z } from "zod";

/**
 * Shared contract primitives (v1).
 * Pure Zod + TypeScript — zero React, Next.js, NestJS, or Prisma imports.
 */

export const CONTRACT_VERSION = "v1" as const;
export const API_CONTRACT_VERSION = "1.0.0" as const;

/** Excludes ambiguous characters: 0, O, 1, I (matches Stage 4 room & UID rules). */
export const UidSchema = z
  .string()
  .regex(
    /^DV-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/,
    "Invalid player ID format.",
  );

export const RoomCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/, "Invalid 6-character room code.");

export const IsoDateTimeSchema = z.string().datetime({ offset: true });
export const UtcDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD.");
export const HexColorSchema = z.string().regex(/^#[0-9A-Fa-f]{6}$/, "Expected #RRGGBB hex color.");
export const IdempotencyKeySchema = z.string().uuid("Expected UUID idempotency key.");
export const NonEmptyIdSchema = z.string().min(1).max(128);

export const CursorPaginationQuerySchema = z
  .object({
    cursor: z.string().min(1).max(256).optional(),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export function createCursorPageSchema<T extends z.ZodTypeAny>(itemSchema: T) {
  return z.object({
    items: z.array(itemSchema),
    nextCursor: z.string().nullable(),
  });
}

export const ApiErrorCodeSchema = z.enum([
  "VALIDATION_ERROR",
  "AGE_NOT_ELIGIBLE",
  "TOKEN_INVALID_OR_EXPIRED",
  "UNAUTHENTICATED",
  "INVALID_CREDENTIALS",
  "CSRF_INVALID",
  "ORIGIN_DENIED",
  "EMAIL_UNVERIFIED",
  "ACCOUNT_SUSPENDED",
  "CHAT_RESTRICTED",
  "VOICE_RESTRICTED",
  "PRIVACY_POLICY_RESTRICTED",
  "REVOCATION_IN_PROGRESS",
  "REAUTH_REQUIRED",
  "FORBIDDEN_ROLE",
  "MFA_REQUIRED",
  "FRIEND_REQUESTS_DISABLED",
  "PLAYER_NOT_FOUND",
  "ROOM_NOT_FOUND",
  "CONVERSATION_NOT_FOUND",
  "MATCH_NOT_FOUND",
  "QUEST_NOT_FOUND",
  "NOTIFICATION_NOT_FOUND",
  "REQUEST_NOT_FOUND",
  "BLOCK_NOT_FOUND",
  "NOT_FOUND",
  "REQUEST_ALREADY_PENDING",
  "ALREADY_FRIENDS",
  "NOT_FRIENDS",
  "CANNOT_SELF_TARGET",
  "CANNOT_REPORT_SELF",
  "ALREADY_BLOCKED",
  "SELF_HAS_DUO",
  "TARGET_HAS_DUO",
  "NO_ACTIVE_DUO",
  "DUO_COOLDOWN_ACTIVE",
  "ALREADY_ONBOARDED",
  "ALREADY_VERIFIED",
  "EMAIL_ALREADY_USED",
  "NICKNAME_TAKEN",
  "NICKNAME_BLOCKED",
  "ROOM_FULL",
  "ALREADY_IN_ROOM",
  "ALREADY_IN_MATCH",
  "PARTY_FULL",
  "VOICE_FORBIDDEN",
  "HOST_ONLY",
  "GAME_NOT_SUPPORTED",
  "VERSION_CONFLICT",
  "NOT_YOUR_TURN",
  "INVALID_MOVE",
  "MATCH_ALREADY_ENDED",
  "RESOLVING_MISMATCH",
  "MESSAGE_TOO_LONG",
  "EXPORT_IN_PROGRESS",
  "EXPORT_EXPIRED",
  "ALREADY_SCHEDULED",
  "NOT_SCHEDULED",
  "APPEAL_ALREADY_PENDING",
  "INVALID_STATE_TRANSITION",
  "DUPLICATE_REPORT_RECENT",
  "INVITE_NOT_FOUND",
  "INVITE_EXPIRED",
  "QUEUE_TIMEOUT",
  "NOT_IN_QUEUE",
  "GAME_DISABLED",
  "RATE_LIMITED",
  "INTERNAL_ERROR",
]);

export const ApiErrorEnvelopeSchema = z.object({
  error: z.object({
    code: ApiErrorCodeSchema,
    message: z.string().min(1),
    requestId: z.string().min(1),
    retryAfterSeconds: z.number().int().nonnegative().optional(),
    fieldErrors: z.record(z.string(), z.string()).optional(),
  }),
});

export type UidDTO = z.infer<typeof UidSchema>;
export type RoomCodeDTO = z.infer<typeof RoomCodeSchema>;
export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;
export type ApiErrorEnvelopeDTO = z.infer<typeof ApiErrorEnvelopeSchema>;
export type CursorPaginationQueryDTO = z.infer<typeof CursorPaginationQuerySchema>;
