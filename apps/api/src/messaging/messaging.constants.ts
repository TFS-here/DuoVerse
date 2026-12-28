import {
  normalizeAndSanitizeMessageBody,
  validateMessageBody,
  type MessageBodyValidationResult,
} from "@duoverse/contracts";

export const MESSAGING_REPOSITORY = Symbol("MESSAGING_REPOSITORY");
export const MESSAGE_OUTBOX_EVENT_PREFIX = "msg-new:" as const;

export function buildMessageOutboxEventId(messageId: string, recipientUid: string): string {
  return `${MESSAGE_OUTBOX_EVENT_PREFIX}${messageId}:${recipientUid}`;
}

/**
 * Delegates directly to `@duoverse/contracts` so API contract parsing and persistence
 * share one identical pipeline (raw pre-NFKC cap -> NFKC -> bidi/control strip -> bounds).
 */
export function sanitizeMessageBody(raw: string): string {
  return normalizeAndSanitizeMessageBody(raw);
}

export function validateMessageBodyForPersistence(raw: string): MessageBodyValidationResult {
  return validateMessageBody(raw);
}

export function isValidMessageBodyBounds(body: string): boolean {
  return validateMessageBody(body).ok;
}
