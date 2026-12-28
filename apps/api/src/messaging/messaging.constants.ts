import {
  normalizeAndSanitizeMessageBody,
  validateMessageBody,
  type MessageBodyValidationResult,
} from "@duoverse/contracts";

export const MESSAGING_REPOSITORY = Symbol("MESSAGING_REPOSITORY");
export const MESSAGE_OUTBOX_EVENT_PREFIX = "msg-new:" as const;

export const PERMANENT_MUTE_UTC = new Date("2099-12-31T23:59:59.999Z");
export const REDACTED_BODY_PLACEHOLDER = "[Removed by moderation]" as const;

export const MESSAGE_OUTBOX_POLL_INTERVAL_MS = 1_000;
export const MESSAGE_OUTBOX_LEASE_MS = 15_000;
export const MESSAGE_OUTBOX_MAX_ATTEMPTS = 12;
export const MESSAGE_OUTBOX_OFFLINE_RETRY_MS = 60_000;
export const MESSAGE_OUTBOX_DELIVERED_RETENTION_DAYS = 7;
export const MESSAGE_OUTBOX_LONG_OFFLINE_DAYS = 30;
export const MESSAGE_OUTBOX_SUPPRESSED_ERROR = "SUPPRESSED_BY_BLOCK" as const;
export const MESSAGE_OUTBOX_EXHAUSTED_ERROR = "ACK_TIMEOUT_EXHAUSTED" as const;
export const MESSAGE_OUTBOX_LONG_OFFLINE_ERROR = "RECIPIENT_LONG_OFFLINE_PULL_ONLY" as const;
export const MESSAGE_OUTBOX_OFFLINE_ERROR = "RECIPIENT_OFFLINE" as const;
export const MESSAGE_OUTBOX_SUSPENDED_ERROR = "RECIPIENT_SUSPENDED" as const;

/** Per `docs/m13-messaging-api-contracts.md` Section 3 (enforced via fail-closed Redis limiter). */
export const MESSAGING_RATE_LIMITS = {
  list: { limit: 60, windowSeconds: 60 },
  open: { limit: 30, windowSeconds: 60 },
  unread: { limit: 60, windowSeconds: 60 },
  get: { limit: 60, windowSeconds: 60 },
  messages: { limit: 60, windowSeconds: 60 },
  sendPerMinute: { limit: 30, windowSeconds: 60 },
  sendBurst: { limit: 5, windowSeconds: 3 },
  read: { limit: 60, windowSeconds: 60 },
  preferences: { limit: 30, windowSeconds: 60 },
} as const;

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

export interface InboxCursor {
  lastActivityAt: Date;
  conversationId: string;
}

export function encodeInboxCursor(lastActivityAt: Date, conversationId: string): string {
  return Buffer.from(
    JSON.stringify({ t: lastActivityAt.toISOString(), i: conversationId }),
    "utf8",
  ).toString("base64url");
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function decodeInboxCursor(raw: string): InboxCursor | null {
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as {
      t?: unknown;
      i?: unknown;
    };
    if (typeof parsed.t !== "string" || typeof parsed.i !== "string") return null;
    if (!UUID_REGEX.test(parsed.i)) return null;
    const ms = Date.parse(parsed.t);
    if (Number.isNaN(ms)) return null;
    return { lastActivityAt: new Date(ms), conversationId: parsed.i };
  } catch {
    return null;
  }
}

export interface MessagesCursor {
  seq: bigint;
  conversationId: string;
}

export function encodeMessagesCursor(seq: bigint, conversationId: string): string {
  return Buffer.from(
    JSON.stringify({ s: seq.toString(), c: conversationId }),
    "utf8",
  ).toString("base64url");
}

/** Strictly rejects malformed cursors and cursors minted for a different conversation. */
export function decodeMessagesCursor(
  raw: string,
  expectedConversationId: string,
): MessagesCursor | null {
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as {
      s?: unknown;
      c?: unknown;
    };
    if (typeof parsed.c !== "string" || parsed.c !== expectedConversationId) return null;
    if (typeof parsed.s !== "string" && typeof parsed.s !== "number") return null;
    const seqStr = String(parsed.s);
    if (!/^[1-9][0-9]*$/.test(seqStr)) return null;
    return { seq: BigInt(seqStr), conversationId: parsed.c };
  } catch {
    return null;
  }
}
