import {
  ConversationDetailSchema,
  ConversationsInboxResponseSchema,
  MarkConversationReadResponseSchema,
  MessageSchema,
  MessagesPageSchema,
  UnreadMessagesSummarySchema,
  UpdateConversationPrefsResponseSchema,
  validateMessageBody,
  type ConversationDetailDTO,
  type ConversationsInboxResponseDTO,
  type MarkConversationReadResponseDTO,
  type MessageDTO,
  type UnreadMessagesSummaryDTO,
  type UpdateConversationPrefsResponseDTO,
} from "@duoverse/contracts";
import { sortConversationsByActivity } from "@/features/messaging/messaging-logic";
import { DuoVerseApiError } from "@/lib/api/client";
import { buildInitialMockMessagingSeed, type MockConversationSeed } from "@/mocks/fixtures/messaging";
import { useDevMockStore } from "@/stores/use-dev-mock-store";
import { useMessagingUiStore } from "@/stores/use-messaging-ui-store";
import { useMockAccountStore } from "@/stores/use-mock-account-store";
import { useSettingsStore } from "@/stores/use-settings-store";
import { useSocialStore } from "@/stores/use-social-store";

/**
 * In-memory mock adapter matching M13.2 REST semantics for `NEXT_PUBLIC_API_MODE=mock`.
 * Strictly enforces:
 * - Friend-only conversation creation / sending (unfriended -> readOnly: true)
 * - Block -> non-enumerating 404 CONVERSATION_NOT_FOUND & hidden from inbox
 * - Mutual `readReceipts` projection (omits `peerLastReadSeq` when either side disables it)
 * - Idempotency replay & conflict detection
 * - Decision 4 Unicode validation via `@duoverse/contracts`
 * - Zero localStorage persistence
 */

const PERMANENT_MUTE_UTC = "2099-12-31T23:59:59.999Z";
const MOCK_PAGE_DEFAULT = 25;

let seededForUid: string | null = null;
let mockDb: Record<string, MockConversationSeed> = {};
const idempotencyMap = new Map<string, { body: string; message: MessageDTO }>();

function ensureDb(): Record<string, MockConversationSeed> {
  const selfUid = useMockAccountStore.getState().uid;
  if (seededForUid !== selfUid) {
    seededForUid = selfUid;
    mockDb = buildInitialMockMessagingSeed(selfUid);
    idempotencyMap.clear();
  }
  return mockDb;
}

export function resetMockMessagingDb(): void {
  seededForUid = null;
  mockDb = {};
  idempotencyMap.clear();
}

function isAcceptedFriend(uid: string): boolean {
  const rel = useSocialStore.getState().relationships[uid];
  return rel === "friend" || rel === "duo" || rel === "duo_sent" || rel === "duo_received";
}

function isBlockedWith(uid: string): boolean {
  const social = useSocialStore.getState();
  const profile = social.directory[uid];
  return social.relationships[uid] === "blocked" || Boolean(profile?.blockedMe);
}

function projectDetail(seed: MockConversationSeed): ConversationDetailDTO {
  const selfReadReceipts = useSettingsStore.getState().readReceipts;
  const mutual = selfReadReceipts && seed.peerReadReceipts;
  const readOnly = !isAcceptedFriend(seed.detail.peer.uid);
  const { peerLastReadSeq, ...rest } = seed.detail;
  const projectedLast = seed.detail.lastMessage
    ? projectMessage(seed.detail.lastMessage, seed, mutual)
    : null;
  return ConversationDetailSchema.parse({
    ...rest,
    lastMessage: projectedLast,
    readOnly,
    ...(mutual && peerLastReadSeq !== undefined ? { peerLastReadSeq } : {}),
  });
}

function projectMessage(
  msg: MessageDTO,
  seed: MockConversationSeed,
  mutual: boolean,
): MessageDTO {
  const selfUid = useMockAccountStore.getState().uid;
  const peerRead = seed.detail.peerLastReadSeq ?? 0;
  let deliveryStatus = msg.deliveryStatus;
  if (msg.senderUid === selfUid) {
    if (mutual && msg.seq <= peerRead) deliveryStatus = "read";
    else if (msg.deliveredAtIso) deliveryStatus = "delivered";
    else deliveryStatus = "sent";
  } else {
    if (msg.seq <= seed.detail.lastReadSeq) deliveryStatus = "read";
    else if (msg.deliveredAtIso) deliveryStatus = "delivered";
    else deliveryStatus = "sent";
  }
  return MessageSchema.parse({ ...msg, deliveryStatus });
}

function computeTotalUnread(db: Record<string, MockConversationSeed>): number {
  const removed = useMessagingUiStore.getState().removedConversationIds;
  let total = 0;
  for (const seed of Object.values(db)) {
    if (seed.hidden || seed.detail.id in removed) continue;
    if (isBlockedWith(seed.detail.peer.uid)) continue;
    total += seed.detail.unreadCount;
  }
  return total;
}

function assertNotOffline(): void {
  if (useDevMockStore.getState().simulateOffline) {
    throw new DuoVerseApiError({
      code: "OFFLINE",
      message: "You’re offline. Retry when reconnected.",
    });
  }
}

export async function fetchMockConversations(params?: {
  cursor?: string;
  limit?: number;
}): Promise<ConversationsInboxResponseDTO> {
  const mode = useDevMockStore.getState().previewMode;
  if (mode === "loading") {
    await new Promise(() => {});
  }
  if (mode === "error") {
    throw new DuoVerseApiError({
      code: "INTERNAL_ERROR",
      message: "Could not load conversations (simulated preview error).",
      status: 500,
    });
  }
  if (mode === "new") {
    return ConversationsInboxResponseSchema.parse({
      items: [],
      nextCursor: null,
      totalUnread: 0,
    });
  }

  const db = ensureDb();
  const removed = useMessagingUiStore.getState().removedConversationIds;
  const selfReadReceipts = useSettingsStore.getState().readReceipts;
  const limit = Math.max(1, Math.min(50, params?.limit ?? 20));
  const offset = params?.cursor ? Math.max(0, Number(params.cursor) || 0) : 0;

  const visible = sortConversationsByActivity(
    Object.values(db)
      .filter((s) => !s.hidden && !(s.detail.id in removed) && !isBlockedWith(s.detail.peer.uid))
      .map((seed) => {
        const mutual = selfReadReceipts && seed.peerReadReceipts;
        return {
          id: seed.detail.id,
          peer: seed.detail.peer,
          lastMessage: seed.detail.lastMessage
            ? projectMessage(seed.detail.lastMessage, seed, mutual)
            : null,
          unreadCount: seed.detail.unreadCount,
          lastDeliveredSeq: seed.detail.lastDeliveredSeq,
          lastReadSeq: seed.detail.lastReadSeq,
          mutedUntilIso: seed.detail.mutedUntilIso ?? null,
          readOnly: !isAcceptedFriend(seed.detail.peer.uid),
        };
      }),
  );

  const slice = visible.slice(offset, offset + limit);
  const nextCursor = offset + limit < visible.length ? String(offset + limit) : null;
  return ConversationsInboxResponseSchema.parse({
    items: slice,
    nextCursor,
    totalUnread: computeTotalUnread(db),
  });
}

export async function fetchMockUnreadMessagesCount(): Promise<UnreadMessagesSummaryDTO> {
  const mode = useDevMockStore.getState().previewMode;
  if (mode === "new") return { totalUnread: 0 };
  const db = ensureDb();
  return UnreadMessagesSummarySchema.parse({ totalUnread: computeTotalUnread(db) });
}

export async function openMockConversation(peerUid: string): Promise<ConversationDetailDTO> {
  assertNotOffline();
  const selfUid = useMockAccountStore.getState().uid;
  if (peerUid === selfUid) {
    throw new DuoVerseApiError({
      code: "CANNOT_SELF_TARGET",
      message: "You cannot start a conversation with yourself.",
      status: 400,
    });
  }
  if (useMessagingUiStore.getState().mockChatRestricted) {
    throw new DuoVerseApiError({
      code: "CHAT_RESTRICTED",
      message: "Messaging is temporarily restricted on your account.",
      status: 403,
    });
  }
  if (isBlockedWith(peerUid)) {
    throw new DuoVerseApiError({
      code: "PLAYER_NOT_FOUND",
      message: "Player not found.",
      status: 404,
    });
  }
  if (!isAcceptedFriend(peerUid)) {
    throw new DuoVerseApiError({
      code: "NOT_FRIENDS",
      message: "You can only message accepted friends.",
      status: 403,
    });
  }
  const db = ensureDb();
  const existing = Object.values(db).find((s) => s.detail.peer.uid === peerUid);
  if (existing) {
    existing.hidden = false;
    return projectDetail(existing);
  }
  const profile = useSocialStore.getState().directory[peerUid];
  if (!profile) {
    throw new DuoVerseApiError({
      code: "PLAYER_NOT_FOUND",
      message: "Player not found.",
      status: 404,
    });
  }
  const id = crypto.randomUUID();
  const seed: MockConversationSeed = {
    detail: {
      id,
      peer: {
        uid: profile.uid,
        nickname: profile.nickname,
        avatar: profile.avatar,
        level: profile.level,
      },
      lastMessage: null,
      unreadCount: 0,
      lastDeliveredSeq: 0,
      lastReadSeq: 0,
      peerLastDeliveredSeq: 0,
      peerLastReadSeq: 0,
      mutedUntilIso: null,
      readOnly: false,
    },
    messages: [],
    hidden: false,
    peerReadReceipts: true,
  };
  db[id] = seed;
  return projectDetail(seed);
}

export async function fetchMockConversation(conversationId: string): Promise<ConversationDetailDTO> {
  const mode = useDevMockStore.getState().previewMode;
  if (mode === "loading") await new Promise(() => {});
  const db = ensureDb();
  const removed = useMessagingUiStore.getState().removedConversationIds;
  const seed = db[conversationId];
  if (!seed || conversationId in removed || isBlockedWith(seed.detail.peer.uid)) {
    throw new DuoVerseApiError({
      code: "CONVERSATION_NOT_FOUND",
      message: "Conversation not found.",
      status: 404,
    });
  }
  return projectDetail(seed);
}

export async function fetchMockMessages(
  conversationId: string,
  params?: { cursor?: string; afterSeq?: number; limit?: number },
): Promise<{ items: MessageDTO[]; nextCursor: string | null }> {
  const mode = useDevMockStore.getState().previewMode;
  if (mode === "loading") await new Promise(() => {});
  const db = ensureDb();
  const removed = useMessagingUiStore.getState().removedConversationIds;
  const seed = db[conversationId];
  if (!seed || conversationId in removed || isBlockedWith(seed.detail.peer.uid)) {
    throw new DuoVerseApiError({
      code: "CONVERSATION_NOT_FOUND",
      message: "Conversation not found.",
      status: 404,
    });
  }
  const limit = Math.max(1, Math.min(50, params?.limit ?? MOCK_PAGE_DEFAULT));
  const selfReadReceipts = useSettingsStore.getState().readReceipts;
  const mutual = selfReadReceipts && seed.peerReadReceipts;

  if (params?.afterSeq !== undefined) {
    const newer = seed.messages.filter((m) => m.seq > params.afterSeq!).slice(0, limit);
    return MessagesPageSchema.parse({
      items: newer.map((m) => projectMessage(m, seed, mutual)),
      nextCursor: newer.length === limit ? String(newer[newer.length - 1]!.seq) : null,
    });
  }

  const beforeSeq = params?.cursor ? Number(params.cursor) : Number.POSITIVE_INFINITY;
  const eligible = seed.messages.filter((m) => m.seq < beforeSeq);
  const startIdx = Math.max(0, eligible.length - limit);
  const slice = eligible.slice(startIdx);
  const hasOlder = startIdx > 0;
  return MessagesPageSchema.parse({
    items: slice.map((m) => projectMessage(m, seed, mutual)),
    nextCursor: hasOlder && slice.length > 0 ? String(slice[0]!.seq) : null,
  });
}

export async function sendMockMessage(
  conversationId: string,
  input: { body: string; idempotencyKey: string },
): Promise<MessageDTO> {
  assertNotOffline();
  const ui = useMessagingUiStore.getState();
  if (ui.mockChatRestricted) {
    throw new DuoVerseApiError({
      code: "CHAT_RESTRICTED",
      message: "Messaging is temporarily restricted on your account.",
      status: 403,
    });
  }
  const db = ensureDb();
  const seed = db[conversationId];
  if (!seed || conversationId in ui.removedConversationIds || isBlockedWith(seed.detail.peer.uid)) {
    throw new DuoVerseApiError({
      code: "CONVERSATION_NOT_FOUND",
      message: "Conversation not found.",
      status: 404,
    });
  }
  if (!isAcceptedFriend(seed.detail.peer.uid)) {
    throw new DuoVerseApiError({
      code: "NOT_FRIENDS",
      message: "You can only message accepted friends.",
      status: 403,
    });
  }
  const validated = validateMessageBody(input.body);
  if (!validated.ok) {
    throw new DuoVerseApiError({
      code: validated.reason === "empty" ? "VALIDATION_ERROR" : "MESSAGE_TOO_LONG",
      message: validated.message,
      status: 400,
    });
  }
  if (ui.mockFailNextSend) {
    ui.setMockFailNextSend(false);
    throw new DuoVerseApiError({
      code: "INTERNAL_ERROR",
      message: "Simulated temporary network error — retry reuses the same idempotency key.",
      status: 503,
    });
  }

  const idemScopedKey = `${conversationId}:${input.idempotencyKey}`;
  const prev = idempotencyMap.get(idemScopedKey);
  if (prev) {
    if (prev.body !== validated.value) {
      throw new DuoVerseApiError({
        code: "VERSION_CONFLICT",
        message: "This idempotency key was already used with a different message.",
        status: 409,
      });
    }
    return prev.message;
  }

  const selfUid = useMockAccountStore.getState().uid;
  const nextSeq = seed.messages.length > 0 ? seed.messages[seed.messages.length - 1]!.seq + 1 : 1;
  const msg: MessageDTO = {
    id: crypto.randomUUID(),
    conversationId,
    seq: nextSeq,
    senderUid: selfUid,
    kind: "text",
    body: validated.value,
    deliveredAtIso: null,
    deliveryStatus: "sent",
    createdAtIso: new Date().toISOString(),
  };
  seed.hidden = false;
  seed.messages.push(msg);
  seed.detail.lastMessage = msg;
  idempotencyMap.set(idemScopedKey, { body: validated.value, message: msg });
  return MessageSchema.parse(msg);
}

export async function markMockConversationRead(
  conversationId: string,
  lastReadMessageId: string,
): Promise<MarkConversationReadResponseDTO> {
  const db = ensureDb();
  const removed = useMessagingUiStore.getState().removedConversationIds;
  const seed = db[conversationId];
  if (!seed || conversationId in removed || isBlockedWith(seed.detail.peer.uid)) {
    throw new DuoVerseApiError({
      code: "CONVERSATION_NOT_FOUND",
      message: "Conversation not found.",
      status: 404,
    });
  }
  const target = seed.messages.find((m) => m.id === lastReadMessageId);
  if (!target) {
    throw new DuoVerseApiError({
      code: "NOT_FOUND",
      message: "Message not found.",
      status: 404,
    });
  }
  const selfUid = useMockAccountStore.getState().uid;
  if (target.seq > seed.detail.lastReadSeq) {
    seed.detail.lastReadSeq = target.seq;
  }
  seed.detail.unreadCount = seed.messages.filter(
    (m) => m.senderUid !== selfUid && m.seq > seed.detail.lastReadSeq,
  ).length;

  return MarkConversationReadResponseSchema.parse({
    conversationId,
    lastReadMessageId,
    lastReadSeq: seed.detail.lastReadSeq,
    unreadCount: seed.detail.unreadCount,
    totalUnread: computeTotalUnread(db),
  });
}

export async function updateMockConversationPrefs(
  conversationId: string,
  patch: { hidden?: boolean; muted?: boolean },
): Promise<UpdateConversationPrefsResponseDTO> {
  const db = ensureDb();
  const removed = useMessagingUiStore.getState().removedConversationIds;
  const seed = db[conversationId];
  if (!seed || conversationId in removed || isBlockedWith(seed.detail.peer.uid)) {
    throw new DuoVerseApiError({
      code: "CONVERSATION_NOT_FOUND",
      message: "Conversation not found.",
      status: 404,
    });
  }
  if (patch.hidden !== undefined) {
    seed.hidden = patch.hidden;
  }
  if (patch.muted !== undefined) {
    seed.detail.mutedUntilIso = patch.muted ? PERMANENT_MUTE_UTC : null;
  }
  return UpdateConversationPrefsResponseSchema.parse({
    conversationId,
    hidden: seed.hidden,
    mutedUntilIso: seed.detail.mutedUntilIso ?? null,
  });
}

/** Finds any mock conversation for a peer UID (used by mock `block()` to tombstone immediately). */
export function findMockConversationIdByPeer(peerUid: string): string | null {
  const db = ensureDb();
  const match = Object.values(db).find((s) => s.detail.peer.uid === peerUid);
  return match?.detail.id ?? null;
}
