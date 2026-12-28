import {
  MESSAGE_ACK_BATCH_MAX,
  validateMessageBody,
  type ConversationSummaryDTO,
  type MessageDeliveryStatus,
  type MessageDTO,
} from "@duoverse/contracts";

/**
 * Pure deterministic helpers for DuoVerse Messaging (M13.4).
 * Zero React/DOM/Zustand dependencies so every edge case runs directly in Node tests.
 */

export type OutgoingAttemptState = "sending" | "retrying" | "failed";

export interface OutgoingMessageAttempt {
  /** Stable client-generated idempotency key preserved across every retry of this logical message. */
  idempotencyKey: string;
  conversationId: string;
  senderUid: string;
  body: string;
  createdAtIso: string;
  state: OutgoingAttemptState;
  attempts: number;
  errorCode?: string;
  errorMessage?: string;
  retryable: boolean;
  retryAfterSeconds?: number;
}

export interface MappedMessagingError {
  code: string;
  message: string;
  retryable: boolean;
  locksComposer: boolean;
  marksRemoved: boolean;
  requiresAuth: boolean;
  retryAfterSeconds?: number;
}

const DELIVERY_STATUS_RANK: Record<MessageDeliveryStatus, number> = {
  sent: 1,
  delivered: 2,
  read: 3,
};

function mergeDeliveryStatus(
  a?: MessageDeliveryStatus,
  b?: MessageDeliveryStatus,
): MessageDeliveryStatus | undefined {
  if (!a) return b;
  if (!b) return a;
  return DELIVERY_STATUS_RANK[b] > DELIVERY_STATUS_RANK[a] ? b : a;
}

function mergeSingleMessage(existing: MessageDTO, incoming: MessageDTO): MessageDTO {
  const deliveredAtIso = existing.deliveredAtIso ?? incoming.deliveredAtIso ?? null;
  const deliveryStatus = mergeDeliveryStatus(existing.deliveryStatus, incoming.deliveryStatus);
  const redacted = Boolean(existing.redacted || incoming.redacted);
  return {
    ...existing,
    ...incoming,
    body: redacted ? (incoming.redacted ? incoming.body : existing.body) : incoming.body,
    ...(redacted ? { redacted: true } : {}),
    ...(deliveredAtIso !== undefined ? { deliveredAtIso } : {}),
    ...(deliveryStatus !== undefined ? { deliveryStatus } : {}),
  };
}

/**
 * Merges REST and Socket.IO messages in ANY arrival order:
 * - Deduplicates by stable server `id` and `seq`.
 * - Never downgrades `deliveryStatus` (`sent` -> `delivered` -> `read`).
 * - Returns strictly ascending `seq` order.
 */
export function mergeMessagesBySeq(
  existing: readonly MessageDTO[],
  incoming: readonly MessageDTO[],
): MessageDTO[] {
  if (incoming.length === 0) return [...existing].sort((a, b) => a.seq - b.seq);
  const byId = new Map<string, MessageDTO>();
  const idBySeq = new Map<number, string>();

  const upsert = (msg: MessageDTO) => {
    const existingById = byId.get(msg.id);
    if (existingById) {
      byId.set(msg.id, mergeSingleMessage(existingById, msg));
      idBySeq.set(msg.seq, msg.id);
      return;
    }
    const existingSeqId = idBySeq.get(msg.seq);
    if (existingSeqId) {
      const prev = byId.get(existingSeqId)!;
      byId.delete(existingSeqId);
      const merged = mergeSingleMessage(prev, msg);
      byId.set(merged.id, merged);
      idBySeq.set(merged.seq, merged.id);
      return;
    }
    byId.set(msg.id, msg);
    idBySeq.set(msg.seq, msg.id);
  };

  for (const m of existing) upsert(m);
  for (const m of incoming) upsert(m);

  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

/**
 * Finds the highest contiguous sequence prefix starting from `baselineSeq`
 * (or the earliest loaded sequence when `baselineSeq` is omitted).
 * Used to pass a safe `afterSeq` cursor to `conversation:resync`.
 */
export function computeContiguousLoadedSeq(
  messages: readonly MessageDTO[],
  baselineSeq = 0,
): number {
  if (messages.length === 0) return baselineSeq;
  const sorted = [...messages].sort((a, b) => a.seq - b.seq);
  let cursor = baselineSeq;

  if (cursor <= 0) {
    // If history starts mid-thread (older page not yet loaded), anchor at first loaded message.
    cursor = sorted[0]!.seq;
  }

  for (const m of sorted) {
    if (m.seq <= cursor) continue;
    if (m.seq === cursor + 1) {
      cursor = m.seq;
    } else if (m.seq > cursor + 1) {
      break;
    }
  }
  return cursor;
}

/**
 * Detects sequence gaps inside currently loaded messages (e.g., REST/Socket delivered seq 1 & 3
 * while seq 2 is still missing). Returns `{ hasGap, afterSeq }` for targeted `conversation:resync`.
 */
export function detectSeqGap(messages: readonly MessageDTO[]): { hasGap: boolean; afterSeq: number } {
  if (messages.length < 2) return { hasGap: false, afterSeq: messages[0]?.seq ?? 0 };
  const sorted = [...messages].sort((a, b) => a.seq - b.seq);
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1]!;
    const curr = sorted[i]!;
    if (curr.seq > prev.seq + 1) {
      return { hasGap: true, afterSeq: prev.seq };
    }
  }
  return { hasGap: false, afterSeq: sorted[sorted.length - 1]!.seq };
}

/** Splits an arbitrary list of undelivered incoming seqs into backend-valid batch ACK chunks (<= 50). */
export function chunkSeqsForBatchAck(seqs: readonly number[]): number[][] {
  const uniqueSorted = [...new Set(seqs.filter((n) => Number.isInteger(n) && n > 0))].sort(
    (a, b) => a - b,
  );
  const chunks: number[][] = [];
  for (let i = 0; i < uniqueSorted.length; i += MESSAGE_ACK_BATCH_MAX) {
    chunks.push(uniqueSorted.slice(i, i + MESSAGE_ACK_BATCH_MAX));
  }
  return chunks;
}

/** Monotonically upgrades sender's own messages <= `lastDeliveredSeq` from `sent` -> `delivered`. */
export function applyDeliveredSeq(
  messages: readonly MessageDTO[],
  selfUid: string,
  lastDeliveredSeq: number,
  deliveredAtIso: string,
): MessageDTO[] {
  let changed = false;
  const next = messages.map((m) => {
    if (m.senderUid !== selfUid || m.seq > lastDeliveredSeq) return m;
    const status = mergeDeliveryStatus(m.deliveryStatus, "delivered");
    if (status === m.deliveryStatus && m.deliveredAtIso) return m;
    changed = true;
    return {
      ...m,
      deliveredAtIso: m.deliveredAtIso ?? deliveredAtIso,
      deliveryStatus: status,
    };
  });
  return changed ? next : [...messages];
}

/**
 * Monotonically upgrades sender's own messages <= `lastReadSeq` to `read`
 * strictly when `mutualReadReceipts` permits.
 */
export function applyReadReceiptSeq(
  messages: readonly MessageDTO[],
  selfUid: string,
  lastReadSeq: number,
  mutualReadReceipts: boolean,
): MessageDTO[] {
  if (!mutualReadReceipts) return [...messages];
  let changed = false;
  const next = messages.map((m) => {
    if (m.senderUid !== selfUid || m.seq > lastReadSeq) return m;
    if (m.deliveryStatus === "read") return m;
    changed = true;
    return {
      ...m,
      deliveryStatus: "read" as const,
    };
  });
  return changed ? next : [...messages];
}

/**
 * Returns the index of the first incoming message strictly after `lastReadSeq`,
 * or `-1` when no unread incoming messages are visible.
 */
export function computeUnreadSeparatorIndex(
  messages: readonly MessageDTO[],
  selfUid: string,
  lastReadSeq: number,
): number {
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i]!;
    if (m.senderUid !== selfUid && m.seq > lastReadSeq) {
      return i;
    }
  }
  return -1;
}

export interface GroupedMessageEntry {
  message: MessageDTO;
  isMine: boolean;
  showDayHeader: boolean;
  dayLabel: string;
  showHeader: boolean;
  isGroupStart: boolean;
  isGroupEnd: boolean;
}

const GROUP_WINDOW_MS = 5 * 60 * 1_000;

export function getUtcDayKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

export function formatDayLabel(iso: string, now = new Date()): string {
  const targetKey = getUtcDayKey(iso);
  const todayKey = getUtcDayKey(now.toISOString());
  if (targetKey === todayKey) return "Today";
  const yesterday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1));
  if (targetKey === getUtcDayKey(yesterday.toISOString())) return "Yesterday";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return targetKey;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: d.getUTCFullYear() !== now.getUTCFullYear() ? "numeric" : undefined,
    timeZone: "UTC",
  }).format(d);
}

export function formatMessageClock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export function formatConversationRelativeTime(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const diffMs = Math.max(0, now.getTime() - ts);
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return "Just now";
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays === 1) return "1d";
  if (diffDays < 7) return `${diffDays}d`;
  return formatDayLabel(iso, now);
}

/**
 * Groups consecutive messages from the same sender within 5 minutes and marks UTC day boundaries.
 */
export function groupMessagesForDisplay(
  messages: readonly MessageDTO[],
  selfUid: string,
  now = new Date(),
): GroupedMessageEntry[] {
  return messages.map((message, idx) => {
    const prev = idx > 0 ? messages[idx - 1]! : null;
    const next = idx < messages.length - 1 ? messages[idx + 1]! : null;
    const dayKey = getUtcDayKey(message.createdAtIso);
    const prevDayKey = prev ? getUtcDayKey(prev.createdAtIso) : null;
    const nextDayKey = next ? getUtcDayKey(next.createdAtIso) : null;

    const showDayHeader = dayKey !== prevDayKey;
    const msgTime = Date.parse(message.createdAtIso);
    const prevTime = prev ? Date.parse(prev.createdAtIso) : Number.NaN;
    const nextTime = next ? Date.parse(next.createdAtIso) : Number.NaN;

    const samePrevGroup =
      Boolean(prev) &&
      !showDayHeader &&
      prev!.senderUid === message.senderUid &&
      !Number.isNaN(msgTime) &&
      !Number.isNaN(prevTime) &&
      Math.abs(msgTime - prevTime) <= GROUP_WINDOW_MS;

    const sameNextGroup =
      Boolean(next) &&
      nextDayKey === dayKey &&
      next!.senderUid === message.senderUid &&
      !Number.isNaN(msgTime) &&
      !Number.isNaN(nextTime) &&
      Math.abs(nextTime - msgTime) <= GROUP_WINDOW_MS;

    const isMine = message.senderUid === selfUid;
    return {
      message,
      isMine,
      showDayHeader,
      dayLabel: formatDayLabel(message.createdAtIso, now),
      showHeader: !samePrevGroup,
      isGroupStart: !samePrevGroup,
      isGroupEnd: !sameNextGroup,
    };
  });
}

/** Guards against delayed REST or Socket.IO events resurrecting a tombstoned/removed conversation. */
export function shouldAcceptConversationEvent(
  removedConversationIds: Record<string, string>,
  conversationId: string,
): boolean {
  return !(conversationId in removedConversationIds);
}

/** Removes a tombstoned conversation from an inbox array without mutating inputs. */
export function applyConversationTombstoneToInbox(
  items: readonly ConversationSummaryDTO[],
  conversationId: string,
): ConversationSummaryDTO[] {
  return items.filter((item) => item.id !== conversationId);
}

/** Sorts conversations newest-activity-first with deterministic ID tie-breaker. */
export function sortConversationsByActivity(
  items: readonly ConversationSummaryDTO[],
): ConversationSummaryDTO[] {
  return [...items].sort((a, b) => {
    const aTime = a.lastMessage?.createdAtIso ?? "";
    const bTime = b.lastMessage?.createdAtIso ?? "";
    if (aTime !== bTime) return bTime.localeCompare(aTime);
    return a.id.localeCompare(b.id);
  });
}

export function isMutedActive(mutedUntilIso: string | null | undefined, nowMs = Date.now()): boolean {
  if (!mutedUntilIso) return false;
  const ts = Date.parse(mutedUntilIso);
  return !Number.isNaN(ts) && ts > nowMs;
}

export function formatPresenceLabel(
  presence: "online" | "offline" | "in_match" | "in_voice",
): string {
  if (presence === "in_match") return "in a match";
  if (presence === "in_voice") return "in voice";
  return presence;
}

/**
 * Validates raw message input through the canonical `@duoverse/contracts` pipeline
 * and builds (or reuses) an outgoing attempt preserving its exact original `idempotencyKey`.
 */
export function prepareOutgoingAttempt(input: {
  conversationId: string;
  senderUid: string;
  rawBody: string;
  existingAttempt?: OutgoingMessageAttempt;
  nowIso?: string;
  generateKey?: () => string;
}): { ok: true; attempt: OutgoingMessageAttempt } | { ok: false; message: string } {
  const validated = validateMessageBody(input.rawBody);
  if (!validated.ok) {
    return { ok: false, message: validated.message };
  }
  if (input.existingAttempt) {
    return {
      ok: true,
      attempt: {
        ...input.existingAttempt,
        body: validated.value,
        state: "retrying",
        attempts: input.existingAttempt.attempts + 1,
        errorCode: undefined,
        errorMessage: undefined,
        retryAfterSeconds: undefined,
      },
    };
  }
  const key = input.generateKey ? input.generateKey() : crypto.randomUUID();
  return {
    ok: true,
    attempt: {
      idempotencyKey: key,
      conversationId: input.conversationId,
      senderUid: input.senderUid,
      body: validated.value,
      createdAtIso: input.nowIso ?? new Date().toISOString(),
      state: "sending",
      attempts: 1,
      retryable: true,
    },
  };
}

/** Maps API / Socket.IO error codes to safe, non-enumerating recovery instructions. */
export function mapMessagingError(details: {
  code?: string;
  message?: string;
  status?: number;
  retryAfterSeconds?: number;
}): MappedMessagingError {
  const code = details.code ?? "INTERNAL_ERROR";
  if (code === "UNAUTHENTICATED" || details.status === 401) {
    return {
      code: "UNAUTHENTICATED",
      message: "Your session expired. Sign in again to keep messaging.",
      retryable: false,
      locksComposer: true,
      marksRemoved: false,
      requiresAuth: true,
    };
  }
  if (code === "ACCOUNT_SUSPENDED") {
    return {
      code,
      message: "Your account is currently suspended.",
      retryable: false,
      locksComposer: true,
      marksRemoved: false,
      requiresAuth: false,
    };
  }
  if (code === "CONVERSATION_NOT_FOUND" || code === "PLAYER_NOT_FOUND") {
    return {
      code: "CONVERSATION_NOT_FOUND",
      message: "This conversation isn’t available.",
      retryable: false,
      locksComposer: true,
      marksRemoved: true,
      requiresAuth: false,
    };
  }
  if (code === "CHAT_RESTRICTED") {
    return {
      code,
      message: "Messaging is temporarily restricted on your account.",
      retryable: false,
      locksComposer: true,
      marksRemoved: false,
      requiresAuth: false,
    };
  }
  if (code === "NOT_FRIENDS") {
    return {
      code,
      message: "You can only send messages to accepted friends. History stays read-only.",
      retryable: false,
      locksComposer: true,
      marksRemoved: false,
      requiresAuth: false,
    };
  }
  if (code === "RATE_LIMITED" || details.status === 429) {
    const secs = details.retryAfterSeconds;
    return {
      code: "RATE_LIMITED",
      message:
        secs && secs > 0
          ? `Sending too fast. Wait ${secs}s and retry.`
          : "Sending too fast. Please wait a moment and retry.",
      retryable: true,
      locksComposer: false,
      marksRemoved: false,
      requiresAuth: false,
      retryAfterSeconds: secs,
    };
  }
  if (code === "VERSION_CONFLICT") {
    return {
      code,
      message: "This message key conflicted with another request. Please compose a new message.",
      retryable: false,
      locksComposer: false,
      marksRemoved: false,
      requiresAuth: false,
    };
  }
  if (code === "MESSAGE_TOO_LONG" || code === "VALIDATION_ERROR") {
    return {
      code,
      message: details.message ?? "Please check your message and try again.",
      retryable: false,
      locksComposer: false,
      marksRemoved: false,
      requiresAuth: false,
    };
  }
  if (code === "OFFLINE") {
    return {
      code,
      message: "You’re offline. Retry when reconnected.",
      retryable: true,
      locksComposer: false,
      marksRemoved: false,
      requiresAuth: false,
    };
  }
  return {
    code,
    message: details.message ?? "Message couldn’t be sent. Tap Retry to try again.",
    retryable: true,
    locksComposer: false,
    marksRemoved: false,
    requiresAuth: false,
  };
}
