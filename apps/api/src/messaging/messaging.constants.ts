import {
  countGraphemeClusters,
  countUnicodeCodePoints,
  countUtf8Bytes,
  MESSAGE_MAX_CODE_POINTS,
  MESSAGE_MAX_GRAPHEMES,
  MESSAGE_MAX_UTF8_BYTES,
} from "@duoverse/contracts";

export const MESSAGING_REPOSITORY = Symbol("MESSAGING_REPOSITORY");
export const MESSAGE_OUTBOX_EVENT_PREFIX = "msg-new:" as const;

export function buildMessageOutboxEventId(messageId: string, recipientUid: string): string {
  return `${MESSAGE_OUTBOX_EVENT_PREFIX}${messageId}:${recipientUid}`;
}

/**
 * Normalizes and strips unsafe control & bidi override/isolate characters while preserving
 * legitimate Unicode scripts including Bangla combining marks/ZWNJ (U+200C) and emoji ZWJ (U+200D).
 */
export function sanitizeMessageBody(raw: string): string {
  return raw
    .normalize("NFKC")
    .replace(/\r\n?/g, "\n")
    // Strip ASCII C0/C1 control chars except \n (0x0A) and \t (0x09 -> space)
    .replace(/\t/g, " ")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, "")
    // Strip directional override/isolate/mark spoofing chars (keep U+200C ZWNJ & U+200D ZWJ)
    .replace(/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "")
    .trim();
}

export function isValidMessageBodyBounds(body: string): boolean {
  const graphemes = countGraphemeClusters(body);
  if (graphemes < 1 || graphemes > MESSAGE_MAX_GRAPHEMES) return false;
  if (countUnicodeCodePoints(body) > MESSAGE_MAX_CODE_POINTS) return false;
  if (countUtf8Bytes(body) > MESSAGE_MAX_UTF8_BYTES) return false;
  return true;
}
