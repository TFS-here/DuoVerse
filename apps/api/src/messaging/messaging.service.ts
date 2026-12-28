import { HttpStatus, Inject, Injectable, Optional } from "@nestjs/common";
import type {
  ConversationDetailDTO,
  ConversationResyncResponseDTO,
  ConversationsInboxResponseDTO,
  ConversationSummaryDTO,
  MarkConversationReadResponseDTO,
  MessageDeliveryStatus,
  MessageDTO,
  MessageKind,
  PlayerCardDTO,
  UnreadMessagesSummaryDTO,
  UpdateConversationPrefsResponseDTO,
} from "@duoverse/contracts";
import { DEFAULT_AVATAR_CONFIG, RATE_LIMITER } from "../auth/auth.constants";
import type { RateLimiter } from "../auth/auth.types";
import { ApiException } from "../common/api-exception";
import { MessagingRealtimeBridgeService } from "../common/messaging-realtime-bridge.service";
import { StructuredLoggerService } from "../observability/structured-logger.service";
import {
  decodeInboxCursor,
  decodeMessagesCursor,
  encodeMessagesCursor,
  MESSAGING_RATE_LIMITS,
  MESSAGING_REPOSITORY,
  REDACTED_BODY_PLACEHOLDER,
} from "./messaging.constants";
import type {
  ConversationDetailForActor,
  MessageRecord,
  MessagingPeerProfile,
  MessagingRepository,
} from "./messaging.types";

function toPeerCard(peer: MessagingPeerProfile): PlayerCardDTO {
  // Neutral PlayerCard: never exposes birthDate/age/minor status and never fabricates presence.
  return {
    uid: peer.uid,
    nickname: peer.nickname ?? "Player",
    avatar: peer.avatarJson ?? DEFAULT_AVATAR_CONFIG,
    level: peer.level,
  };
}

function computeDeliveryStatus(
  msg: MessageRecord,
  actorUid: string,
  peerLastReadSeq: bigint,
  actorLastReadSeq: bigint,
  mutualReadReceipts: boolean,
): MessageDeliveryStatus {
  if (msg.senderUid === actorUid) {
    if (mutualReadReceipts && msg.seq <= peerLastReadSeq) return "read";
    if (msg.deliveredAt !== null) return "delivered";
    return "sent";
  }
  if (msg.seq <= actorLastReadSeq) return "read";
  if (msg.deliveredAt !== null) return "delivered";
  return "sent";
}

function toMessageDto(
  msg: MessageRecord,
  actorUid: string,
  peerLastReadSeq: bigint,
  actorLastReadSeq: bigint,
  mutualReadReceipts: boolean,
): MessageDTO {
  const redacted = msg.redactedAt !== null;
  return {
    id: msg.id,
    conversationId: msg.conversationId,
    seq: Number(msg.seq),
    senderUid: msg.senderUid,
    kind: msg.kind,
    body: redacted ? REDACTED_BODY_PLACEHOLDER : msg.body,
    deliveredAtIso: msg.deliveredAt ? msg.deliveredAt.toISOString() : null,
    deliveryStatus: computeDeliveryStatus(
      msg,
      actorUid,
      peerLastReadSeq,
      actorLastReadSeq,
      mutualReadReceipts,
    ),
    ...(redacted ? { redacted: true } : {}),
    createdAtIso: msg.createdAt.toISOString(),
  };
}

function toConversationDetailDto(
  d: ConversationDetailForActor,
  actorUid: string,
): ConversationDetailDTO {
  const mutualReadReceipts = d.actorReadReceipts && d.peerReadReceipts;
  return {
    id: d.conversation.id,
    peer: toPeerCard(d.peer),
    lastMessage: d.lastMessage
      ? toMessageDto(
          d.lastMessage,
          actorUid,
          d.peerParticipant.lastReadSeq,
          d.actorParticipant.lastReadSeq,
          mutualReadReceipts,
        )
      : null,
    unreadCount: d.actorParticipant.unreadCount,
    lastDeliveredSeq: Number(d.actorParticipant.lastDeliveredSeq),
    lastReadSeq: Number(d.actorParticipant.lastReadSeq),
    peerLastDeliveredSeq: Number(d.peerParticipant.lastDeliveredSeq),
    ...(mutualReadReceipts ? { peerLastReadSeq: Number(d.peerParticipant.lastReadSeq) } : {}),
    mutedUntilIso: d.actorParticipant.mutedUntil
      ? d.actorParticipant.mutedUntil.toISOString()
      : null,
    readOnly: d.readOnly,
  };
}

/**
 * M13.2 / M13.3 Messaging Service.
 * Enforces fail-closed Redis rate limits, mutual `readReceipts` privacy projection,
 * non-enumerating errors, and delegates all state transitions to `PrismaMessagingRepository`.
 * Post-commit notifications flow through `MessagingRealtimeBridgeService` (no circular DI).
 */
@Injectable()
export class MessagingService {
  constructor(
    @Inject(MESSAGING_REPOSITORY) private readonly repo: MessagingRepository,
    @Inject(RATE_LIMITER) private readonly rateLimiter: RateLimiter,
    @Optional() private readonly realtimeBridge?: MessagingRealtimeBridgeService,
    @Optional() private readonly logger?: StructuredLoggerService,
  ) {}

  private async enforceLimit(
    bucket: string,
    actorUid: string,
    limit: number,
    windowSeconds: number,
  ): Promise<void> {
    const res = await this.rateLimiter.consume(`msg:${bucket}:${actorUid}`, limit, windowSeconds);
    if (!res.allowed) {
      throw new ApiException({
        status: HttpStatus.TOO_MANY_REQUESTS,
        code: "RATE_LIMITED",
        message: `Too many requests. Try again in ${res.retryAfterSeconds} seconds.`,
        retryAfterSeconds: res.retryAfterSeconds,
      });
    }
  }

  private notFoundConversation(): never {
    throw new ApiException({
      status: HttpStatus.NOT_FOUND,
      code: "CONVERSATION_NOT_FOUND",
      message: "Conversation not found.",
    });
  }

  async listConversations(
    actorUid: string,
    limit: number,
    rawCursor?: string,
  ): Promise<ConversationsInboxResponseDTO> {
    await this.enforceLimit(
      "list",
      actorUid,
      MESSAGING_RATE_LIMITS.list.limit,
      MESSAGING_RATE_LIMITS.list.windowSeconds,
    );
    const cursor = rawCursor ? decodeInboxCursor(rawCursor) : null;
    if (rawCursor && !cursor) {
      throw new ApiException({
        status: HttpStatus.BAD_REQUEST,
        code: "VALIDATION_ERROR",
        message: "Invalid pagination cursor.",
      });
    }

    const page = await this.repo.listConversationsForUser(actorUid, limit, cursor);
    const items: ConversationSummaryDTO[] = page.items.map((row) => {
      const mutualReadReceipts = row.actorReadReceipts && row.peerReadReceipts;
      return {
        id: row.conversationId,
        peer: toPeerCard(row.peer),
        lastMessage: row.lastMessage
          ? toMessageDto(
              row.lastMessage,
              actorUid,
              row.peerLastReadSeq,
              row.lastReadSeq,
              mutualReadReceipts,
            )
          : null,
        unreadCount: row.unreadCount,
        lastDeliveredSeq: Number(row.lastDeliveredSeq),
        lastReadSeq: Number(row.lastReadSeq),
        mutedUntilIso: row.mutedUntil ? row.mutedUntil.toISOString() : null,
        readOnly: row.readOnly,
      };
    });

    return {
      items,
      nextCursor: page.nextCursor,
      totalUnread: page.totalUnread,
    };
  }

  async getUnreadCount(actorUid: string): Promise<UnreadMessagesSummaryDTO> {
    await this.enforceLimit(
      "unread",
      actorUid,
      MESSAGING_RATE_LIMITS.unread.limit,
      MESSAGING_RATE_LIMITS.unread.windowSeconds,
    );
    const totalUnread = await this.repo.countVisibleUnreadMessages(actorUid);
    return { totalUnread };
  }

  async openConversation(actorUid: string, peerUid: string): Promise<ConversationDetailDTO> {
    await this.enforceLimit(
      "open",
      actorUid,
      MESSAGING_RATE_LIMITS.open.limit,
      MESSAGING_RATE_LIMITS.open.windowSeconds,
    );
    const res = await this.repo.openConversation(actorUid, peerUid, new Date());
    if (!res.ok) {
      if (res.reason === "self_target") {
        throw new ApiException({
          status: HttpStatus.BAD_REQUEST,
          code: "CANNOT_SELF_TARGET",
          message: "You cannot start a conversation with yourself.",
        });
      }
      if (res.reason === "sender_suspended") {
        throw new ApiException({
          status: HttpStatus.FORBIDDEN,
          code: "ACCOUNT_SUSPENDED",
          message: "Your account is currently suspended.",
        });
      }
      if (res.reason === "chat_restricted") {
        throw new ApiException({
          status: HttpStatus.FORBIDDEN,
          code: "CHAT_RESTRICTED",
          message: "Messaging is temporarily restricted on your account.",
        });
      }
      if (res.reason === "not_friends") {
        throw new ApiException({
          status: HttpStatus.FORBIDDEN,
          code: "NOT_FRIENDS",
          message: "You can only message accepted friends.",
        });
      }
      // Uniform non-enumerating 404 for missing, suspended, or blocked target.
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "PLAYER_NOT_FOUND",
        message: "Player not found.",
      });
    }

    const detail = await this.repo.getConversationDetailForActor(res.conversation.id, actorUid);
    if (!detail) this.notFoundConversation();
    return toConversationDetailDto(detail, actorUid);
  }

  async getConversation(actorUid: string, conversationId: string): Promise<ConversationDetailDTO> {
    await this.enforceLimit(
      "get",
      actorUid,
      MESSAGING_RATE_LIMITS.get.limit,
      MESSAGING_RATE_LIMITS.get.windowSeconds,
    );
    const detail = await this.repo.getConversationDetailForActor(conversationId, actorUid);
    if (!detail) this.notFoundConversation();
    return toConversationDetailDto(detail, actorUid);
  }

  async listMessages(
    actorUid: string,
    conversationId: string,
    query: { cursor?: string; afterSeq?: number; limit: number },
  ): Promise<{ items: MessageDTO[]; nextCursor: string | null }> {
    await this.enforceLimit(
      "messages",
      actorUid,
      MESSAGING_RATE_LIMITS.messages.limit,
      MESSAGING_RATE_LIMITS.messages.windowSeconds,
    );
    if (query.cursor && query.afterSeq !== undefined) {
      throw new ApiException({
        status: HttpStatus.BAD_REQUEST,
        code: "VALIDATION_ERROR",
        message: "Provide either cursor or afterSeq, not both.",
      });
    }

    let beforeSeq: bigint | undefined;
    if (query.cursor) {
      const parsed = decodeMessagesCursor(query.cursor, conversationId);
      if (!parsed) {
        throw new ApiException({
          status: HttpStatus.BAD_REQUEST,
          code: "VALIDATION_ERROR",
          message: "Invalid pagination cursor.",
        });
      }
      beforeSeq = parsed.seq;
    }

    const res = await this.repo.listMessagesForActor(conversationId, actorUid, {
      limit: query.limit,
      beforeSeq,
      afterSeq: query.afterSeq !== undefined ? BigInt(query.afterSeq) : undefined,
    });
    if (!res) this.notFoundConversation();

    const mutualReadReceipts = res.actorReadReceipts && res.peerReadReceipts;
    return {
      items: res.items.map((m) =>
        toMessageDto(m, actorUid, res.peerLastReadSeq, res.actorLastReadSeq, mutualReadReceipts),
      ),
      nextCursor:
        res.nextCursorSeq !== null
          ? encodeMessagesCursor(res.nextCursorSeq, conversationId)
          : null,
    };
  }

  async sendMessage(
    actorUid: string,
    conversationId: string,
    input: { kind: MessageKind; body: string; idempotencyKey: string },
  ): Promise<{ message: MessageDTO; idempotentReplay: boolean }> {
    await this.enforceLimit(
      "send_burst",
      actorUid,
      MESSAGING_RATE_LIMITS.sendBurst.limit,
      MESSAGING_RATE_LIMITS.sendBurst.windowSeconds,
    );
    await this.enforceLimit(
      "send_min",
      actorUid,
      MESSAGING_RATE_LIMITS.sendPerMinute.limit,
      MESSAGING_RATE_LIMITS.sendPerMinute.windowSeconds,
    );

    const res = await this.repo.persistMessage({
      conversationId,
      senderUid: actorUid,
      kind: input.kind,
      body: input.body,
      clientIdempotencyKey: input.idempotencyKey,
      now: new Date(),
    });
    if (!res.ok) {
      if (res.reason === "sender_suspended") {
        throw new ApiException({
          status: HttpStatus.FORBIDDEN,
          code: "ACCOUNT_SUSPENDED",
          message: "Your account is currently suspended.",
        });
      }
      if (res.reason === "chat_restricted") {
        throw new ApiException({
          status: HttpStatus.FORBIDDEN,
          code: "CHAT_RESTRICTED",
          message: "Messaging is temporarily restricted on your account.",
        });
      }
      if (res.reason === "not_friends") {
        throw new ApiException({
          status: HttpStatus.FORBIDDEN,
          code: "NOT_FRIENDS",
          message: "You can only message accepted friends.",
        });
      }
      if (res.reason === "idempotency_conflict") {
        throw new ApiException({
          status: HttpStatus.CONFLICT,
          code: "VERSION_CONFLICT",
          message: "This idempotency key was already used with a different message.",
        });
      }
      if (res.reason === "validation_error") {
        throw new ApiException({
          status: HttpStatus.BAD_REQUEST,
          code: "VALIDATION_ERROR",
          message: "Please check your message content.",
        });
      }
      // Uniform non-enumerating 404 for missing conversation, non-participant, blocked, or suspended peer.
      this.notFoundConversation();
    }

    const detail = await this.repo.getConversationDetailForActor(conversationId, actorUid);
    const mutualReadReceipts = detail
      ? detail.actorReadReceipts && detail.peerReadReceipts
      : false;
    const peerLastReadSeq = detail ? detail.peerParticipant.lastReadSeq : 0n;
    const actorLastReadSeq = detail ? detail.actorParticipant.lastReadSeq : 0n;

    const messageDto = toMessageDto(
      res.message,
      actorUid,
      peerLastReadSeq,
      actorLastReadSeq,
      mutualReadReceipts,
    );
    if (this.realtimeBridge && detail) {
      this.realtimeBridge.notifyMessageCommitted({
        conversationId,
        senderUid: actorUid,
        recipientUid: detail.peer.uid,
        message: messageDto,
        idempotentReplay: res.idempotentReplay,
      });
    }

    return {
      message: messageDto,
      idempotentReplay: res.idempotentReplay,
    };
  }

  async markRead(
    actorUid: string,
    conversationId: string,
    lastReadMessageId: string,
  ): Promise<MarkConversationReadResponseDTO> {
    await this.enforceLimit(
      "read",
      actorUid,
      MESSAGING_RATE_LIMITS.read.limit,
      MESSAGING_RATE_LIMITS.read.windowSeconds,
    );
    const readAt = new Date();
    const res = await this.repo.markConversationRead(
      conversationId,
      actorUid,
      lastReadMessageId,
      readAt,
    );
    if (!res.ok) {
      if (res.reason === "message_not_found") {
        throw new ApiException({
          status: HttpStatus.NOT_FOUND,
          code: "NOT_FOUND",
          message: "Message not found.",
        });
      }
      this.notFoundConversation();
    }
    const totalUnread = await this.repo.countVisibleUnreadMessages(actorUid);
    if (this.realtimeBridge) {
      const detail = await this.repo.getConversationDetailForActor(conversationId, actorUid);
      if (detail) {
        this.realtimeBridge.notifyConversationRead({
          conversationId,
          readerUid: actorUid,
          peerUid: detail.peer.uid,
          lastReadSeq: Number(res.lastReadSeq),
          unreadCount: res.unreadCount,
          totalUnread,
          readAtIso: readAt.toISOString(),
          mutualReadReceipts: detail.actorReadReceipts && detail.peerReadReceipts,
        });
      }
    }
    return {
      conversationId,
      lastReadMessageId,
      lastReadSeq: Number(res.lastReadSeq),
      unreadCount: res.unreadCount,
      totalUnread,
    };
  }

  async resyncConversation(
    actorUid: string,
    conversationId: string,
    afterSeq: number,
    limit = 50,
  ): Promise<ConversationResyncResponseDTO> {
    const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
    const [detail, list] = await Promise.all([
      this.repo.getConversationDetailForActor(conversationId, actorUid),
      this.repo.listMessagesForActor(conversationId, actorUid, {
        afterSeq: BigInt(Math.max(0, Math.floor(afterSeq))),
        limit: safeLimit,
      }),
    ]);
    if (!detail || !list) {
      this.notFoundConversation();
    }
    const mutualReadReceipts = detail.actorReadReceipts && detail.peerReadReceipts;
    return {
      conversationId,
      messages: list.items.map((m) =>
        toMessageDto(m, actorUid, list.peerLastReadSeq, list.actorLastReadSeq, mutualReadReceipts),
      ),
      hasMore: list.nextCursorSeq !== null,
      lastReadSeq: Number(detail.actorParticipant.lastReadSeq),
      lastDeliveredSeq: Number(detail.actorParticipant.lastDeliveredSeq),
      peerLastDeliveredSeq: Number(detail.peerParticipant.lastDeliveredSeq),
      ...(mutualReadReceipts ? { peerLastReadSeq: Number(detail.peerParticipant.lastReadSeq) } : {}),
      readOnly: detail.readOnly,
    };
  }

  async acknowledgeDeliveryByClient(
    recipientUid: string,
    eventId: string,
    deliveryAttemptId: string,
    ackedAt = new Date(),
  ) {
    if (!this.repo.acknowledgeMessageDeliveryByClient) {
      throw new ApiException({
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        code: "INTERNAL_ERROR",
        message: "Delivery acknowledgement unavailable.",
      });
    }
    const res = await this.repo.acknowledgeMessageDeliveryByClient({
      eventId,
      recipientUid,
      deliveryAttemptId,
      ackedAt,
    });
    if (!res.ok) {
      if (res.status === "conversation_not_found") {
        this.notFoundConversation();
      }
      if (res.status === "not_found") {
        throw new ApiException({
          status: HttpStatus.NOT_FOUND,
          code: "NOT_FOUND",
          message: "Event not found.",
        });
      }
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "VERSION_CONFLICT",
        message: "Delivery attempt is stale or expired.",
      });
    }
    return res;
  }

  async acknowledgeDeliveryBatch(
    recipientUid: string,
    conversationId: string,
    messageSeqs: number[],
    ackedAt = new Date(),
  ) {
    if (!this.repo.acknowledgeMessageDeliveryBatch) {
      throw new ApiException({
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        code: "INTERNAL_ERROR",
        message: "Batch delivery acknowledgement unavailable.",
      });
    }
    const res = await this.repo.acknowledgeMessageDeliveryBatch({
      conversationId,
      recipientUid,
      messageSeqs,
      ackedAt,
    });
    if (!res.ok) {
      if (res.status === "conversation_not_found") {
        this.notFoundConversation();
      }
      if (res.status === "not_found") {
        throw new ApiException({
          status: HttpStatus.NOT_FOUND,
          code: "NOT_FOUND",
          message: "One or more messages were not found.",
        });
      }
      this.logger?.error("message_outbox_integrity_violation", {
        conversationId,
        recipientUid,
        detail: res.message ?? "Missing or duplicate outbox row for undelivered message",
      });
      throw new ApiException({
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        code: "INTERNAL_ERROR",
        message: "Unable to process delivery acknowledgement.",
      });
    }
    return res;
  }

  async getConversationUpdatedSnapshot(conversationId: string, viewerUid: string) {
    const [detail, totalUnread] = await Promise.all([
      this.repo.getConversationDetailForActor(conversationId, viewerUid),
      this.repo.countVisibleUnreadMessages(viewerUid),
    ]);
    if (!detail) return null;
    const mutualReadReceipts = detail.actorReadReceipts && detail.peerReadReceipts;
    return {
      conversationId,
      lastMessage: detail.lastMessage
        ? toMessageDto(
            detail.lastMessage,
            viewerUid,
            detail.peerParticipant.lastReadSeq,
            detail.actorParticipant.lastReadSeq,
            mutualReadReceipts,
          )
        : null,
      lastSeq: Number(detail.conversation.lastSeq),
      unreadCount: detail.actorParticipant.unreadCount,
      totalUnread,
      readOnly: detail.readOnly,
      updatedAtIso: detail.conversation.updatedAt.toISOString(),
    };
  }

  async updatePreferences(
    actorUid: string,
    conversationId: string,
    patch: { hidden?: boolean; muted?: boolean },
  ): Promise<UpdateConversationPrefsResponseDTO> {
    await this.enforceLimit(
      "prefs",
      actorUid,
      MESSAGING_RATE_LIMITS.preferences.limit,
      MESSAGING_RATE_LIMITS.preferences.windowSeconds,
    );
    const res = await this.repo.updateConversationPreferences(
      conversationId,
      actorUid,
      patch,
      new Date(),
    );
    if (!res) this.notFoundConversation();
    return {
      conversationId,
      hidden: res.hidden,
      mutedUntilIso: res.mutedUntil ? res.mutedUntil.toISOString() : null,
    };
  }
}
