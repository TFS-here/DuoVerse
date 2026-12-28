import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { isScopeRestricted } from "../auth/auth.guards";
import { PrismaService } from "../database/prisma.service";
import { lockUidPair, txIsBlockedEitherWay } from "../social/prisma-social.repository";
import { clampPageLimit, isUserCurrentlySuspended, orderUidPair } from "../social/social.constants";
import {
  buildMessageOutboxEventId,
  validateMessageBodyForPersistence,
} from "./messaging.constants";
import type {
  ConversationParticipantRecord,
  ConversationRecord,
  ConversationViewForActor,
  MarkConversationReadResult,
  MessageOutboxRecord,
  MessageRecord,
  MessagingRepository,
  OpenConversationResult,
  PersistMessageInput,
  PersistMessageResult,
} from "./messaging.types";

type TxClient = Prisma.TransactionClient;

function mapMessage(row: {
  id: string;
  conversationId: string;
  seq: bigint;
  senderUid: string;
  kind: "text";
  body: string;
  clientIdempotencyKey: string;
  deliveredAt: Date | null;
  createdAt: Date;
  redactedAt: Date | null;
}): MessageRecord {
  return { ...row };
}

function mapOutbox(row: {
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
}): MessageOutboxRecord {
  return { ...row };
}

/**
 * Pure SQL helper computing the highest CONTIGUOUS delivered sequence for a recipient
 * inside an active transaction (Decision 3 — never skips over unacked earlier gaps).
 */
export async function computeNextContiguousDeliveredSeq(
  tx: TxClient,
  conversationId: string,
  recipientUid: string,
  currentLastDeliveredSeq: bigint,
): Promise<bigint> {
  const gapRows = await tx.$queryRaw<Array<{ first_gap: bigint | null }>>`
    SELECT MIN("seq") AS first_gap
    FROM "messages"
    WHERE "conversation_id" = ${conversationId}::uuid
      AND "sender_uid" <> ${recipientUid}
      AND "seq" > ${currentLastDeliveredSeq}
      AND "delivered_at" IS NULL
  `;
  const firstGap = gapRows[0]?.first_gap ?? null;

  const contiguousRows =
    firstGap === null
      ? await tx.$queryRaw<Array<{ next_contiguous: bigint }>>`
          SELECT COALESCE(MAX("seq"), ${currentLastDeliveredSeq}) AS next_contiguous
          FROM "messages"
          WHERE "conversation_id" = ${conversationId}::uuid
            AND "sender_uid" <> ${recipientUid}
            AND "delivered_at" IS NOT NULL
        `
      : await tx.$queryRaw<Array<{ next_contiguous: bigint }>>`
          SELECT COALESCE(MAX("seq"), ${currentLastDeliveredSeq}) AS next_contiguous
          FROM "messages"
          WHERE "conversation_id" = ${conversationId}::uuid
            AND "sender_uid" <> ${recipientUid}
            AND "delivered_at" IS NOT NULL
            AND "seq" < ${firstGap}
        `;
  const nextContiguous = contiguousRows[0]?.next_contiguous ?? currentLastDeliveredSeq;
  return nextContiguous > currentLastDeliveredSeq ? nextContiguous : currentLastDeliveredSeq;
}

/**
 * Milestone 13.1 PostgreSQL persistence layer for 1:1 conversations, participants,
 * monotonic sequence allocation, message idempotency, and outbox rows.
 *
 * Strictly obeys authoritative M13 Section 4 global lock hierarchy:
 *   Non-locking pre-read -> L1 lockUidPair -> L2 conversations FOR UPDATE
 *   -> L3 conversation_participants (UID ASC) FOR UPDATE
 *   -> L4 messages (seq ASC) -> message_delivery_outbox (event_id ASC).
 *
 * Does NOT expose REST controllers or Socket.IO delivery relay (M13.2 / M13.3).
 */
@Injectable()
export class PrismaMessagingRepository implements MessagingRepository {
  constructor(private readonly prisma: PrismaService) {}

  async openConversation(
    actorUid: string,
    peerUid: string,
    now: Date,
  ): Promise<OpenConversationResult> {
    if (actorUid === peerUid) {
      return { ok: false, reason: "self_target" };
    }
    const [low, high] = orderUidPair(actorUid, peerUid);

    return this.prisma.$transaction(async (tx) => {
      // L1: Canonical ordered pair lock
      await lockUidPair(tx, low, high);

      const [actorUser, peerUser] = await Promise.all([
        tx.user.findUnique({
          where: { uid: actorUid },
          select: {
            suspendedAt: true,
            suspendedUntil: true,
            restrictedScope: true,
            restrictedUntil: true,
          },
        }),
        tx.user.findUnique({
          where: { uid: peerUid },
          select: { suspendedAt: true, suspendedUntil: true },
        }),
      ]);

      if (!actorUser) {
        return { ok: false, reason: "not_found" };
      }
      if (isUserCurrentlySuspended(actorUser, now)) {
        return { ok: false, reason: "sender_suspended" };
      }
      if (await txIsBlockedEitherWay(tx, low, high)) {
        return { ok: false, reason: "blocked" };
      }
      if (!peerUser || isUserCurrentlySuspended(peerUser, now)) {
        return { ok: false, reason: "not_found" };
      }
      const friendship = await tx.friendship.findUnique({
        where: { userLowUid_userHighUid: { userLowUid: low, userHighUid: high } },
        select: { id: true },
      });
      if (!friendship) {
        return { ok: false, reason: "not_friends" };
      }
      if (isScopeRestricted(actorUser, "chat", now)) {
        return { ok: false, reason: "chat_restricted" };
      }

      // L2: Concurrency-safe insert + FOR UPDATE lock
      await tx.conversation.createMany({
        data: [
          {
            userLowUid: low,
            userHighUid: high,
            lastSeq: 0n,
            createdAt: now,
            updatedAt: now,
          },
        ],
        skipDuplicates: true,
      });
      const convRows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "conversations"
        WHERE "user_low_uid" = ${low} AND "user_high_uid" = ${high}
        FOR UPDATE
      `;
      const conversationId = convRows[0]?.id;
      if (!conversationId) {
        throw new Error("CONVERSATION_LOCK_FAILED");
      }

      // L3: Ensure both participant rows exist and lock strictly in UID ascending order
      await tx.conversationParticipant.createMany({
        data: [
          { conversationId, userUid: low, lastActivityAt: now, joinedAt: now },
          { conversationId, userUid: high, lastActivityAt: now, joinedAt: now },
        ],
        skipDuplicates: true,
      });
      await tx.$executeRaw`
        SELECT "user_uid"
        FROM "conversation_participants"
        WHERE "conversation_id" = ${conversationId}::uuid
        ORDER BY "user_uid" ASC
        FOR UPDATE
      `;

      const [conversation, participants] = await Promise.all([
        tx.conversation.findUniqueOrThrow({ where: { id: conversationId } }),
        tx.conversationParticipant.findMany({
          where: { conversationId },
          orderBy: { userUid: "asc" },
        }),
      ]);

      return {
        ok: true,
        conversation,
        participants: [participants[0]!, participants[1]!],
        readOnly: false,
      };
    });
  }

  async getConversationForActor(
    conversationId: string,
    actorUid: string,
  ): Promise<ConversationViewForActor | null> {
    const conv = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: {
        lastMessage: true,
        participants: { where: { userUid: actorUid } },
      },
    });
    if (!conv) return null;
    if (conv.userLowUid !== actorUid && conv.userHighUid !== actorUid) return null;
    const participant = conv.participants[0];
    if (!participant) return null;

    const peerUid = conv.userLowUid === actorUid ? conv.userHighUid : conv.userLowUid;
    const [blocked, friendship] = await Promise.all([
      this.prisma.blockRelationship.findFirst({
        where: {
          OR: [
            { blockerUid: conv.userLowUid, blockedUid: conv.userHighUid },
            { blockerUid: conv.userHighUid, blockedUid: conv.userLowUid },
          ],
        },
        select: { id: true },
      }),
      this.prisma.friendship.findUnique({
        where: {
          userLowUid_userHighUid: {
            userLowUid: conv.userLowUid,
            userHighUid: conv.userHighUid,
          },
        },
        select: { id: true },
      }),
    ]);

    // Decision 2: Block hides thread uniformly for both parties (caller returns 404).
    if (blocked) return null;

    return {
      conversation: conv,
      participant,
      peerUid,
      lastMessage: conv.lastMessage ? mapMessage(conv.lastMessage) : null,
      readOnly: friendship === null,
    };
  }

  async persistMessage(input: PersistMessageInput): Promise<PersistMessageResult> {
    if ((input.kind ?? "text") !== "text") {
      return { ok: false, reason: "validation_error" };
    }
    const bodyCheck = validateMessageBodyForPersistence(input.body);
    if (!bodyCheck.ok) {
      return { ok: false, reason: "validation_error" };
    }
    const sanitized = bodyCheck.value;

    // Non-locking pre-read: immutable routing keys only
    const routing = await this.prisma.conversation.findUnique({
      where: { id: input.conversationId },
      select: { id: true, userLowUid: true, userHighUid: true },
    });
    if (!routing) return { ok: false, reason: "not_found" };
    if (routing.userLowUid !== input.senderUid && routing.userHighUid !== input.senderUid) {
      return { ok: false, reason: "not_found" };
    }

    const recipientUid =
      routing.userLowUid === input.senderUid ? routing.userHighUid : routing.userLowUid;

    return this.prisma.$transaction(async (tx) => {
      // L1: Canonical ordered pair lock
      await lockUidPair(tx, routing.userLowUid, routing.userHighUid);

      const [sender, peer] = await Promise.all([
        tx.user.findUnique({
          where: { uid: input.senderUid },
          select: {
            suspendedAt: true,
            suspendedUntil: true,
            restrictedScope: true,
            restrictedUntil: true,
          },
        }),
        tx.user.findUnique({
          where: { uid: recipientUid },
          select: { suspendedAt: true, suspendedUntil: true },
        }),
      ]);
      if (!sender) return { ok: false, reason: "not_found" };
      if (isUserCurrentlySuspended(sender, input.now)) {
        return { ok: false, reason: "sender_suspended" };
      }

      // Check bidirectional block BEFORE peer availability/suspension so blocked senders
      // cannot infer peer suspension state. Both unavailable & suspended peers return uniform `not_found`.
      if (await txIsBlockedEitherWay(tx, routing.userLowUid, routing.userHighUid)) {
        return { ok: false, reason: "blocked" };
      }
      if (!peer || isUserCurrentlySuspended(peer, input.now)) {
        return { ok: false, reason: "not_found" };
      }
      const friendship = await tx.friendship.findUnique({
        where: {
          userLowUid_userHighUid: {
            userLowUid: routing.userLowUid,
            userHighUid: routing.userHighUid,
          },
        },
        select: { id: true },
      });
      if (!friendship) {
        return { ok: false, reason: "not_friends" };
      }
      if (isScopeRestricted(sender, "chat", input.now)) {
        return { ok: false, reason: "chat_restricted" };
      }

      // L2: Lock conversation row (serializes monotonic `last_seq` allocation)
      const lockedConvRows = await tx.$queryRaw<Array<{ id: string; last_seq: bigint }>>`
        SELECT "id", "last_seq"
        FROM "conversations"
        WHERE "id" = ${input.conversationId}::uuid
        FOR UPDATE
      `;
      const lockedConv = lockedConvRows[0];
      if (!lockedConv) return { ok: false, reason: "not_found" };

      // L3: Lock both participant rows in ascending UID order
      await tx.$executeRaw`
        SELECT "user_uid"
        FROM "conversation_participants"
        WHERE "conversation_id" = ${input.conversationId}::uuid
        ORDER BY "user_uid" ASC
        FOR UPDATE
      `;

      // L4: Idempotency check BEFORE sequence increment (never burns seq on retry!)
      const existing = await tx.message.findUnique({
        where: {
          conversationId_senderUid_clientIdempotencyKey: {
            conversationId: input.conversationId,
            senderUid: input.senderUid,
            clientIdempotencyKey: input.clientIdempotencyKey,
          },
        },
      });
      if (existing) {
        if (existing.body !== sanitized) {
          return { ok: false, reason: "idempotency_conflict" };
        }
        const recPart = await tx.conversationParticipant.findUniqueOrThrow({
          where: {
            conversationId_userUid: {
              conversationId: input.conversationId,
              userUid: recipientUid,
            },
          },
          select: { unreadCount: true },
        });
        return {
          ok: true,
          message: mapMessage(existing),
          outboxEvent: null,
          idempotentReplay: true,
          recipientUnreadCount: recPart.unreadCount,
        };
      }

      const nextSeq = lockedConv.last_seq + 1n;
      const inserted = await tx.message.create({
        data: {
          conversationId: input.conversationId,
          seq: nextSeq,
          senderUid: input.senderUid,
          kind: "text",
          body: sanitized,
          clientIdempotencyKey: input.clientIdempotencyKey,
          createdAt: input.now,
        },
      });

      const outboxRow = await tx.messageDeliveryOutbox.create({
        data: {
          eventId: buildMessageOutboxEventId(inserted.id, recipientUid),
          conversationId: input.conversationId,
          messageId: inserted.id,
          messageSeq: nextSeq,
          recipientUid,
          status: "pending",
          attempts: 0,
          nextAttemptAt: input.now,
          createdAt: input.now,
        },
      });

      // Update already-locked L2 conversation & L3 participants
      await tx.conversation.update({
        where: { id: input.conversationId },
        data: {
          lastSeq: nextSeq,
          lastMessageId: inserted.id,
          lastMessageAt: input.now,
          updatedAt: input.now,
        },
      });

      await tx.conversationParticipant.update({
        where: {
          conversationId_userUid: {
            conversationId: input.conversationId,
            userUid: input.senderUid,
          },
        },
        data: { lastActivityAt: input.now },
      });

      const updatedRecipient = await tx.conversationParticipant.update({
        where: {
          conversationId_userUid: {
            conversationId: input.conversationId,
            userUid: recipientUid,
          },
        },
        data: {
          unreadCount: { increment: 1 },
          hiddenAt: null,
          lastActivityAt: input.now,
        },
        select: { unreadCount: true },
      });

      return {
        ok: true,
        message: mapMessage(inserted),
        outboxEvent: mapOutbox(outboxRow),
        idempotentReplay: false,
        recipientUnreadCount: updatedRecipient.unreadCount,
      };
    });
  }

  async listMessagesBySeqCursor(
    conversationId: string,
    actorUid: string,
    limit: number,
    beforeSeq?: bigint,
  ): Promise<{ items: MessageRecord[]; nextBeforeSeq: bigint | null } | null> {
    const view = await this.getConversationForActor(conversationId, actorUid);
    if (!view) return null;

    const safeLimit = clampPageLimit(limit);
    const rows = await this.prisma.message.findMany({
      where: {
        conversationId,
        ...(beforeSeq !== undefined ? { seq: { lt: beforeSeq } } : {}),
      },
      orderBy: { seq: "desc" },
      take: safeLimit + 1,
    });

    const hasMore = rows.length > safeLimit;
    const page = hasMore ? rows.slice(0, safeLimit) : rows;
    const last = page[page.length - 1];
    return {
      items: page.map(mapMessage),
      nextBeforeSeq: hasMore && last ? last.seq : null,
    };
  }

  async markConversationRead(
    conversationId: string,
    actorUid: string,
    lastReadMessageId: string,
    now: Date,
  ): Promise<MarkConversationReadResult> {
    // Non-locking pre-read: immutable routing keys only
    const routing = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { id: true, userLowUid: true, userHighUid: true },
    });
    if (!routing) return { ok: false, reason: "not_found" };
    if (routing.userLowUid !== actorUid && routing.userHighUid !== actorUid) {
      return { ok: false, reason: "not_found" };
    }

    return this.prisma.$transaction(async (tx) => {
      // L1 -> L2 -> L3 -> L4
      await lockUidPair(tx, routing.userLowUid, routing.userHighUid);
      if (await txIsBlockedEitherWay(tx, routing.userLowUid, routing.userHighUid)) {
        return { ok: false, reason: "not_found" };
      }

      await tx.$executeRaw`
        SELECT "id" FROM "conversations" WHERE "id" = ${conversationId}::uuid FOR UPDATE
      `;

      const partRows = await tx.$queryRaw<Array<{ last_read_seq: bigint }>>`
        SELECT "last_read_seq"
        FROM "conversation_participants"
        WHERE "conversation_id" = ${conversationId}::uuid AND "user_uid" = ${actorUid}
        FOR UPDATE
      `;
      const currentPart = partRows[0];
      if (!currentPart) return { ok: false, reason: "not_found" };

      const targetMsg = await tx.message.findFirst({
        where: { id: lastReadMessageId, conversationId },
        select: { seq: true },
      });
      if (!targetMsg) return { ok: false, reason: "not_found" };

      const newLastReadSeq =
        targetMsg.seq > currentPart.last_read_seq ? targetMsg.seq : currentPart.last_read_seq;

      const unreadCount = await tx.message.count({
        where: {
          conversationId,
          senderUid: { not: actorUid },
          seq: { gt: newLastReadSeq },
        },
      });

      await tx.conversationParticipant.update({
        where: {
          conversationId_userUid: {
            conversationId,
            userUid: actorUid,
          },
        },
        data: {
          lastReadSeq: newLastReadSeq,
          lastReadAt: now,
          unreadCount,
        },
      });

      return { ok: true, lastReadSeq: newLastReadSeq, unreadCount };
    });
  }

  /**
   * Transactionally suppresses all unresolved delivery outbox rows between a blocked pair.
   * Obeys L1 -> L2 -> L3 -> L4 (`event_id ASC FOR UPDATE`). Wired into blockPlayer in M13.3.
   */
  async suppressPendingOutboxForPair(
    uidA: string,
    uidB: string,
    now: Date,
  ): Promise<{ suppressedCount: number }> {
    const [low, high] = orderUidPair(uidA, uidB);
    return this.prisma.$transaction(async (tx) => {
      await lockUidPair(tx, low, high);

      const convRows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "conversations"
        WHERE "user_low_uid" = ${low} AND "user_high_uid" = ${high}
        FOR UPDATE
      `;
      const conversationId = convRows[0]?.id;
      if (!conversationId) return { suppressedCount: 0 };

      await tx.$executeRaw`
        SELECT "user_uid"
        FROM "conversation_participants"
        WHERE "conversation_id" = ${conversationId}::uuid
        ORDER BY "user_uid" ASC
        FOR UPDATE
      `;

      const lockedRows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "message_delivery_outbox"
        WHERE "conversation_id" = ${conversationId}::uuid
          AND "status" IN ('pending', 'processing', 'failed')
          AND ("last_error" IS NULL OR "last_error" <> 'SUPPRESSED_BY_BLOCK')
        ORDER BY "event_id" ASC
        FOR UPDATE
      `;
      if (lockedRows.length === 0) return { suppressedCount: 0 };

      const res = await tx.messageDeliveryOutbox.updateMany({
        where: { id: { in: lockedRows.map((r) => r.id) } },
        data: {
          status: "failed",
          lastError: "SUPPRESSED_BY_BLOCK",
          leaseToken: null,
          deliveryAttemptId: null,
          lockedUntil: null,
          nextAttemptAt: now,
        },
      });
      return { suppressedCount: res.count };
    });
  }
}

export type { ConversationParticipantRecord, ConversationRecord };
