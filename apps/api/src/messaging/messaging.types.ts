import type {
  AvatarConfigDTO,
  MessageKind,
  MessageNewDeliveryEnvelopeDTO,
} from "@duoverse/contracts";
import type { InboxCursor } from "./messaging.constants";

export interface ConversationRecord {
  id: string;
  userLowUid: string;
  userHighUid: string;
  lastSeq: bigint;
  lastMessageId: string | null;
  lastMessageAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ConversationParticipantRecord {
  conversationId: string;
  userUid: string;
  lastDeliveredSeq: bigint;
  lastDeliveredAt: Date | null;
  lastReadSeq: bigint;
  lastReadAt: Date | null;
  unreadCount: number;
  mutedUntil: Date | null;
  hiddenAt: Date | null;
  lastActivityAt: Date;
  joinedAt: Date;
}

export interface MessagingPeerProfile {
  uid: string;
  nickname: string | null;
  avatarJson: AvatarConfigDTO | null;
  level: number;
}

export interface MessageRecord {
  id: string;
  conversationId: string;
  seq: bigint;
  senderUid: string;
  kind: MessageKind;
  body: string;
  clientIdempotencyKey: string;
  deliveredAt: Date | null;
  createdAt: Date;
  redactedAt: Date | null;
}

export interface MessageOutboxRecord {
  id: string;
  eventId: string;
  conversationId: string;
  messageId: string;
  messageSeq: bigint;
  recipientUid: string;
  status: "pending" | "processing" | "delivered" | "failed";
  attempts: number;
  nextAttemptAt: Date;
  lockedUntil: Date | null;
  leaseToken: string | null;
  deliveryAttemptId: string | null;
  lastError: string | null;
  createdAt: Date;
  deliveredAt: Date | null;
}

export type OpenConversationResult =
  | {
      ok: true;
      conversation: ConversationRecord;
      participants: [ConversationParticipantRecord, ConversationParticipantRecord];
      readOnly: false;
    }
  | {
      ok: false;
      reason:
        | "self_target"
        | "not_found"
        | "sender_suspended"
        | "blocked"
        | "not_friends"
        | "chat_restricted";
    };

export interface PersistMessageInput {
  conversationId: string;
  senderUid: string;
  body: string;
  kind?: MessageKind;
  clientIdempotencyKey: string;
  now: Date;
}

export type PersistMessageResult =
  | {
      ok: true;
      message: MessageRecord;
      outboxEvent: MessageOutboxRecord | null;
      idempotentReplay: boolean;
      recipientUnreadCount: number;
    }
  | {
      ok: false;
      reason:
        | "not_found"
        | "sender_suspended"
        | "blocked"
        | "not_friends"
        | "chat_restricted"
        | "idempotency_conflict"
        | "validation_error";
    };

export type MarkConversationReadResult =
  | { ok: true; lastReadSeq: bigint; unreadCount: number }
  | { ok: false; reason: "not_found" | "message_not_found" };

export interface UpdateConversationPrefsResult {
  ok: true;
  hidden: boolean;
  mutedUntil: Date | null;
}

export interface ConversationViewForActor {
  conversation: ConversationRecord;
  participant: ConversationParticipantRecord;
  peerUid: string;
  lastMessage: MessageRecord | null;
  readOnly: boolean;
}

export interface ConversationDetailForActor {
  conversation: ConversationRecord;
  actorParticipant: ConversationParticipantRecord;
  peerParticipant: ConversationParticipantRecord;
  peer: MessagingPeerProfile;
  lastMessage: MessageRecord | null;
  readOnly: boolean;
  actorReadReceipts: boolean;
  peerReadReceipts: boolean;
}

export interface ConversationInboxRow {
  conversationId: string;
  peer: MessagingPeerProfile;
  lastMessage: MessageRecord | null;
  unreadCount: number;
  lastDeliveredSeq: bigint;
  lastReadSeq: bigint;
  mutedUntil: Date | null;
  lastActivityAt: Date;
  readOnly: boolean;
  actorReadReceipts: boolean;
  peerReadReceipts: boolean;
  peerLastReadSeq: bigint;
}

export interface MessagesListForActor {
  items: MessageRecord[];
  nextCursorSeq: bigint | null;
  actorLastReadSeq: bigint;
  peerLastReadSeq: bigint;
  actorReadReceipts: boolean;
  peerReadReceipts: boolean;
}

export interface AuthorizeAndEmitMessageOutboxInput {
  item: MessageOutboxRecord;
  now: Date;
  maxAttempts: number;
  /** Purely synchronous, non-blocking enqueue (e.g. `server.to(...).emit(...)`). */
  emitSync: (envelope: MessageNewDeliveryEnvelopeDTO) => void;
  onPgLockEvent?: (metric: "pg_deadlock_total" | "pg_serialization_conflict_total" | "pg_lock_timeout_total") => void;
}

export type AuthorizeAndEmitMessageOutboxResult =
  | { outcome: "emitted" }
  | { outcome: "suppressed_by_block" }
  | { outcome: "deferred_suspended" }
  | { outcome: "skipped_stale_lease" }
  | { outcome: "emit_error_retried"; terminal: boolean; errorName: string }
  | { outcome: "lock_timeout_deferred" };

export type MessageClientAckResult =
  | {
      ok: true;
      status: "delivered" | "already_delivered";
      conversationId: string;
      messageId: string;
      messageSeq: bigint;
      senderUid: string;
      lastDeliveredSeq: bigint;
      deliveredAt: Date;
    }
  | {
      ok: false;
      status: "not_found" | "conversation_not_found" | "stale_attempt";
    };

export type MessageBatchAckResult =
  | {
      ok: true;
      conversationId: string;
      ackedSeqs: number[];
      alreadyDeliveredSeqs: number[];
      lastDeliveredSeq: bigint;
      deliveredMessages: Array<{ messageId: string; messageSeq: number }>;
      senderUid: string | null;
      deliveredAt: Date;
    }
  | {
      ok: false;
      status: "not_found" | "conversation_not_found" | "integrity_error";
      message?: string;
    };

export interface MessagingRepository {
  openConversation(actorUid: string, peerUid: string, now: Date): Promise<OpenConversationResult>;
  getConversationForActor(
    conversationId: string,
    actorUid: string,
  ): Promise<ConversationViewForActor | null>;
  getConversationDetailForActor(
    conversationId: string,
    actorUid: string,
  ): Promise<ConversationDetailForActor | null>;
  listConversationsForUser(
    actorUid: string,
    limit: number,
    cursor: InboxCursor | null,
  ): Promise<{ items: ConversationInboxRow[]; nextCursor: string | null; totalUnread: number }>;
  countVisibleUnreadMessages(actorUid: string): Promise<number>;
  persistMessage(input: PersistMessageInput): Promise<PersistMessageResult>;
  listMessagesBySeqCursor(
    conversationId: string,
    actorUid: string,
    limit: number,
    beforeSeq?: bigint,
  ): Promise<{ items: MessageRecord[]; nextBeforeSeq: bigint | null } | null>;
  listMessagesForActor(
    conversationId: string,
    actorUid: string,
    opts: { limit: number; beforeSeq?: bigint; afterSeq?: bigint },
  ): Promise<MessagesListForActor | null>;
  markConversationRead(
    conversationId: string,
    actorUid: string,
    lastReadMessageId: string,
    now: Date,
  ): Promise<MarkConversationReadResult>;
  updateConversationPreferences(
    conversationId: string,
    actorUid: string,
    patch: { hidden?: boolean; muted?: boolean },
    now: Date,
  ): Promise<UpdateConversationPrefsResult | null>;
  suppressPendingOutboxForPair(
    uidA: string,
    uidB: string,
    now: Date,
  ): Promise<{ suppressedCount: number }>;

  // M13.3 durable outbox & ACK methods (optional on legacy mock implementations)
  claimDueMessageOutboxEvents?(
    now: Date,
    limit: number,
    leaseMs: number,
    maxAttempts: number,
  ): Promise<MessageOutboxRecord[]>;
  claimPendingMessageOutboxForRecipient?(
    recipientUid: string,
    now: Date,
    limit: number,
    leaseMs: number,
    maxAttempts: number,
  ): Promise<MessageOutboxRecord[]>;
  markMessageOutboxRetry?(
    eventId: string,
    errorCode: string,
    nextAttemptAt: Date,
    terminal: boolean,
    leaseToken: string,
    refundAttempt?: boolean,
  ): Promise<boolean>;
  authorizeAndEmitMessageOutbox?(
    input: AuthorizeAndEmitMessageOutboxInput,
  ): Promise<AuthorizeAndEmitMessageOutboxResult>;
  acknowledgeMessageDeliveryByClient?(input: {
    eventId: string;
    recipientUid: string;
    deliveryAttemptId: string;
    ackedAt: Date;
  }): Promise<MessageClientAckResult>;
  acknowledgeMessageDeliveryBatch?(input: {
    conversationId: string;
    recipientUid: string;
    messageSeqs: number[];
    ackedAt: Date;
  }): Promise<MessageBatchAckResult>;
  transitionLongOfflinePendingOutbox?(
    olderThan: Date,
    now: Date,
  ): Promise<{ transitionedCount: number }>;
  pruneMessageOutboxEvents?(input: {
    deliveredBefore: Date;
    longOfflineBefore: Date;
    now: Date;
    failedBefore?: Date;
  }): Promise<{
    deletedDelivered: number;
    transitionedLongOffline: number;
    deletedExpiredFailed: number;
  }>;
}
