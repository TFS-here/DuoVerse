import type { MessageKind } from "@duoverse/contracts";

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
  | { ok: false; reason: "not_found" };

export interface ConversationViewForActor {
  conversation: ConversationRecord;
  participant: ConversationParticipantRecord;
  peerUid: string;
  lastMessage: MessageRecord | null;
  readOnly: boolean;
}

export interface MessagingRepository {
  openConversation(actorUid: string, peerUid: string, now: Date): Promise<OpenConversationResult>;
  getConversationForActor(
    conversationId: string,
    actorUid: string,
  ): Promise<ConversationViewForActor | null>;
  persistMessage(input: PersistMessageInput): Promise<PersistMessageResult>;
  listMessagesBySeqCursor(
    conversationId: string,
    actorUid: string,
    limit: number,
    beforeSeq?: bigint,
  ): Promise<{ items: MessageRecord[]; nextBeforeSeq: bigint | null } | null>;
  markConversationRead(
    conversationId: string,
    actorUid: string,
    lastReadMessageId: string,
    now: Date,
  ): Promise<MarkConversationReadResult>;
  suppressPendingOutboxForPair(
    uidA: string,
    uidB: string,
    now: Date,
  ): Promise<{ suppressedCount: number }>;
}
