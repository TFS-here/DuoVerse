import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { AvatarConfigDTO } from "@duoverse/contracts";
import { isScopeRestricted } from "../auth/auth.guards";
import { PrismaService } from "../database/prisma.service";
import { lockUidPair, txIsBlockedEitherWay } from "../social/prisma-social.repository";
import { clampPageLimit, isUserCurrentlySuspended, orderUidPair } from "../social/social.constants";
import { DEFAULT_PRIVACY_SETTINGS } from "../social/social.types";
import {
  buildMessageOutboxEventId,
  encodeInboxCursor,
  PERMANENT_MUTE_UTC,
  validateMessageBodyForPersistence,
  type InboxCursor,
} from "./messaging.constants";
import type {
  ConversationDetailForActor,
  ConversationInboxRow,
  ConversationParticipantRecord,
  ConversationRecord,
  ConversationViewForActor,
  MarkConversationReadResult,
  MessageOutboxRecord,
  MessageRecord,
  MessagesListForActor,
  MessagingRepository,
  OpenConversationResult,
  PersistMessageInput,
  PersistMessageResult,
  UpdateConversationPrefsResult,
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

interface RawInboxRow {
  conversation_id: string;
  user_low_uid: string;
  user_high_uid: string;
  last_delivered_seq: bigint;
  last_read_seq: bigint;
  unread_count: number;
  muted_until: Date | null;
  last_activity_at: Date;
  peer_uid: string;
  peer_nickname: string | null;
  peer_avatar_json: unknown;
  peer_level: number;
  peer_last_read_seq: bigint;
  actor_read_receipts: boolean | null;
  peer_read_receipts: boolean | null;
  is_friend: boolean;
  last_msg_id: string | null;
  last_msg_seq: bigint | null;
  last_msg_sender_uid: string | null;
  last_msg_kind: "text" | null;
  last_msg_body: string | null;
  last_msg_idem: string | null;
  last_msg_delivered_at: Date | null;
  last_msg_created_at: Date | null;
  last_msg_redacted_at: Date | null;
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
 * Milestone 13.1 / 13.2 PostgreSQL persistence layer for 1:1 conversations, participants,
 * monotonic sequence allocation, message idempotency, inbox pagination, preferences, and outbox.
 *
 * Strictly obeys authoritative M13 Section 4 global lock hierarchy:
 *   Non-locking pre-read -> L1 lockUidPair -> L2 conversations FOR UPDATE
 *   -> L3 conversation_participants (UID ASC) FOR UPDATE
 *   -> L4 messages (seq ASC) -> message_delivery_outbox (event_id ASC).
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

    if (blocked) return null;

    return {
      conversation: conv,
      participant,
      peerUid,
      lastMessage: conv.lastMessage ? mapMessage(conv.lastMessage) : null,
      readOnly: friendship === null,
    };
  }

  async getConversationDetailForActor(
    conversationId: string,
    actorUid: string,
  ): Promise<ConversationDetailForActor | null> {
    const conv = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: {
        lastMessage: true,
        participants: true,
      },
    });
    if (!conv) return null;
    if (conv.userLowUid !== actorUid && conv.userHighUid !== actorUid) return null;

    const actorParticipant = conv.participants.find((p) => p.userUid === actorUid);
    const peerParticipant = conv.participants.find((p) => p.userUid !== actorUid);
    if (!actorParticipant || !peerParticipant) return null;

    const peerUid = peerParticipant.userUid;
    const [blocked, friendship, peerUser, privacyRows] = await Promise.all([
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
      this.prisma.user.findUnique({
        where: { uid: peerUid },
        select: { uid: true, nickname: true, avatarJson: true, level: true },
      }),
      this.prisma.userPrivacySettings.findMany({
        where: { userUid: { in: [actorUid, peerUid] } },
        select: { userUid: true, readReceipts: true },
      }),
    ]);

    if (blocked || !peerUser) return null;

    const actorReadReceipts =
      privacyRows.find((r) => r.userUid === actorUid)?.readReceipts ??
      DEFAULT_PRIVACY_SETTINGS(actorUid).readReceipts;
    const peerReadReceipts =
      privacyRows.find((r) => r.userUid === peerUid)?.readReceipts ??
      DEFAULT_PRIVACY_SETTINGS(peerUid).readReceipts;

    return {
      conversation: conv,
      actorParticipant,
      peerParticipant,
      peer: {
        uid: peerUser.uid,
        nickname: peerUser.nickname,
        avatarJson: peerUser.avatarJson as AvatarConfigDTO | null,
        level: peerUser.level,
      },
      lastMessage: conv.lastMessage ? mapMessage(conv.lastMessage) : null,
      readOnly: friendship === null,
      actorReadReceipts,
      peerReadReceipts,
    };
  }

  async listConversationsForUser(
    actorUid: string,
    limit: number,
    cursor: InboxCursor | null,
  ): Promise<{ items: ConversationInboxRow[]; nextCursor: string | null; totalUnread: number }> {
    const safeLimit = clampPageLimit(limit);
    const takeLimit = safeLimit + 1;

    // Exclude hidden AND blocked conversations strictly in SQL BEFORE LIMIT.
    const [rows, totalUnread] = await Promise.all([
      cursor
        ? this.prisma.$queryRaw<RawInboxRow[]>`
            SELECT
              cp."conversation_id",
              c."user_low_uid",
              c."user_high_uid",
              cp."last_delivered_seq",
              cp."last_read_seq",
              cp."unread_count",
              cp."muted_until",
              cp."last_activity_at",
              u."uid" AS peer_uid,
              u."nickname" AS peer_nickname,
              u."avatar_json" AS peer_avatar_json,
              u."level" AS peer_level,
              peer_cp."last_read_seq" AS peer_last_read_seq,
              actor_ps."read_receipts" AS actor_read_receipts,
              peer_ps."read_receipts" AS peer_read_receipts,
              EXISTS (
                SELECT 1 FROM "friendships" f
                WHERE f."user_low_uid" = c."user_low_uid" AND f."user_high_uid" = c."user_high_uid"
              ) AS is_friend,
              lm."id" AS last_msg_id,
              lm."seq" AS last_msg_seq,
              lm."sender_uid" AS last_msg_sender_uid,
              lm."kind" AS last_msg_kind,
              lm."body" AS last_msg_body,
              lm."client_idempotency_key" AS last_msg_idem,
              lm."delivered_at" AS last_msg_delivered_at,
              lm."created_at" AS last_msg_created_at,
              lm."redacted_at" AS last_msg_redacted_at
            FROM "conversation_participants" cp
            INNER JOIN "conversations" c ON c."id" = cp."conversation_id"
            INNER JOIN "conversation_participants" peer_cp
              ON peer_cp."conversation_id" = c."id" AND peer_cp."user_uid" <> ${actorUid}
            INNER JOIN "users" u ON u."uid" = peer_cp."user_uid"
            LEFT JOIN "user_privacy_settings" actor_ps ON actor_ps."user_uid" = ${actorUid}
            LEFT JOIN "user_privacy_settings" peer_ps ON peer_ps."user_uid" = peer_cp."user_uid"
            LEFT JOIN "messages" lm ON lm."id" = c."last_message_id"
            WHERE cp."user_uid" = ${actorUid}
              AND cp."hidden_at" IS NULL
              AND NOT EXISTS (
                SELECT 1 FROM "block_relationships" b
                WHERE (b."blocker_uid" = c."user_low_uid" AND b."blocked_uid" = c."user_high_uid")
                   OR (b."blocker_uid" = c."user_high_uid" AND b."blocked_uid" = c."user_low_uid")
              )
              AND (
                cp."last_activity_at" < ${cursor.lastActivityAt}
                OR (
                  cp."last_activity_at" = ${cursor.lastActivityAt}
                  AND cp."conversation_id" < ${cursor.conversationId}::uuid
                )
              )
            ORDER BY cp."last_activity_at" DESC, cp."conversation_id" DESC
            LIMIT ${takeLimit}
          `
        : this.prisma.$queryRaw<RawInboxRow[]>`
            SELECT
              cp."conversation_id",
              c."user_low_uid",
              c."user_high_uid",
              cp."last_delivered_seq",
              cp."last_read_seq",
              cp."unread_count",
              cp."muted_until",
              cp."last_activity_at",
              u."uid" AS peer_uid,
              u."nickname" AS peer_nickname,
              u."avatar_json" AS peer_avatar_json,
              u."level" AS peer_level,
              peer_cp."last_read_seq" AS peer_last_read_seq,
              actor_ps."read_receipts" AS actor_read_receipts,
              peer_ps."read_receipts" AS peer_read_receipts,
              EXISTS (
                SELECT 1 FROM "friendships" f
                WHERE f."user_low_uid" = c."user_low_uid" AND f."user_high_uid" = c."user_high_uid"
              ) AS is_friend,
              lm."id" AS last_msg_id,
              lm."seq" AS last_msg_seq,
              lm."sender_uid" AS last_msg_sender_uid,
              lm."kind" AS last_msg_kind,
              lm."body" AS last_msg_body,
              lm."client_idempotency_key" AS last_msg_idem,
              lm."delivered_at" AS last_msg_delivered_at,
              lm."created_at" AS last_msg_created_at,
              lm."redacted_at" AS last_msg_redacted_at
            FROM "conversation_participants" cp
            INNER JOIN "conversations" c ON c."id" = cp."conversation_id"
            INNER JOIN "conversation_participants" peer_cp
              ON peer_cp."conversation_id" = c."id" AND peer_cp."user_uid" <> ${actorUid}
            INNER JOIN "users" u ON u."uid" = peer_cp."user_uid"
            LEFT JOIN "user_privacy_settings" actor_ps ON actor_ps."user_uid" = ${actorUid}
            LEFT JOIN "user_privacy_settings" peer_ps ON peer_ps."user_uid" = peer_cp."user_uid"
            LEFT JOIN "messages" lm ON lm."id" = c."last_message_id"
            WHERE cp."user_uid" = ${actorUid}
              AND cp."hidden_at" IS NULL
              AND NOT EXISTS (
                SELECT 1 FROM "block_relationships" b
                WHERE (b."blocker_uid" = c."user_low_uid" AND b."blocked_uid" = c."user_high_uid")
                   OR (b."blocker_uid" = c."user_high_uid" AND b."blocked_uid" = c."user_low_uid")
              )
            ORDER BY cp."last_activity_at" DESC, cp."conversation_id" DESC
            LIMIT ${takeLimit}
          `,
      this.countVisibleUnreadMessages(actorUid),
    ]);

    const hasMore = rows.length > safeLimit;
    const page = hasMore ? rows.slice(0, safeLimit) : rows;
    const last = page[page.length - 1];

    const items: ConversationInboxRow[] = page.map((r) => ({
      conversationId: r.conversation_id,
      peer: {
        uid: r.peer_uid,
        nickname: r.peer_nickname,
        avatarJson: r.peer_avatar_json as AvatarConfigDTO | null,
        level: r.peer_level,
      },
      lastMessage:
        r.last_msg_id &&
        r.last_msg_seq !== null &&
        r.last_msg_sender_uid &&
        r.last_msg_kind &&
        r.last_msg_body !== null &&
        r.last_msg_idem &&
        r.last_msg_created_at
          ? {
              id: r.last_msg_id,
              conversationId: r.conversation_id,
              seq: r.last_msg_seq,
              senderUid: r.last_msg_sender_uid,
              kind: r.last_msg_kind,
              body: r.last_msg_body,
              clientIdempotencyKey: r.last_msg_idem,
              deliveredAt: r.last_msg_delivered_at,
              createdAt: r.last_msg_created_at,
              redactedAt: r.last_msg_redacted_at,
            }
          : null,
      unreadCount: Number(r.unread_count),
      lastDeliveredSeq: r.last_delivered_seq,
      lastReadSeq: r.last_read_seq,
      mutedUntil: r.muted_until,
      lastActivityAt: r.last_activity_at,
      readOnly: !r.is_friend,
      actorReadReceipts: r.actor_read_receipts ?? DEFAULT_PRIVACY_SETTINGS(actorUid).readReceipts,
      peerReadReceipts: r.peer_read_receipts ?? DEFAULT_PRIVACY_SETTINGS(r.peer_uid).readReceipts,
      peerLastReadSeq: r.peer_last_read_seq,
    }));

    return {
      items,
      nextCursor:
        hasMore && last ? encodeInboxCursor(last.last_activity_at, last.conversation_id) : null,
      totalUnread,
    };
  }

  async countVisibleUnreadMessages(actorUid: string): Promise<number> {
    const res = await this.prisma.$queryRaw<Array<{ total: number }>>`
      SELECT COALESCE(SUM(cp."unread_count"), 0)::int AS total
      FROM "conversation_participants" cp
      INNER JOIN "conversations" c ON c."id" = cp."conversation_id"
      WHERE cp."user_uid" = ${actorUid}
        AND cp."hidden_at" IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM "block_relationships" b
          WHERE (b."blocker_uid" = c."user_low_uid" AND b."blocked_uid" = c."user_high_uid")
             OR (b."blocker_uid" = c."user_high_uid" AND b."blocked_uid" = c."user_low_uid")
        )
    `;
    return Number(res[0]?.total ?? 0);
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

  async listMessagesForActor(
    conversationId: string,
    actorUid: string,
    opts: { limit: number; beforeSeq?: bigint; afterSeq?: bigint },
  ): Promise<MessagesListForActor | null> {
    const detail = await this.getConversationDetailForActor(conversationId, actorUid);
    if (!detail) return null;

    const safeLimit = clampPageLimit(opts.limit);
    const isCatchUp = opts.afterSeq !== undefined;

    const rows = await this.prisma.message.findMany({
      where: {
        conversationId,
        ...(isCatchUp
          ? { seq: { gt: opts.afterSeq } }
          : opts.beforeSeq !== undefined
            ? { seq: { lt: opts.beforeSeq } }
            : {}),
      },
      orderBy: { seq: isCatchUp ? "asc" : "desc" },
      take: safeLimit + 1,
    });

    const hasMore = rows.length > safeLimit;
    const page = hasMore ? rows.slice(0, safeLimit) : rows;
    const last = page[page.length - 1];

    return {
      items: page.map(mapMessage),
      nextCursorSeq: hasMore && last ? last.seq : null,
      actorLastReadSeq: detail.actorParticipant.lastReadSeq,
      peerLastReadSeq: detail.peerParticipant.lastReadSeq,
      actorReadReceipts: detail.actorReadReceipts,
      peerReadReceipts: detail.peerReadReceipts,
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
      if (!targetMsg) return { ok: false, reason: "message_not_found" };

      const advancing = targetMsg.seq > currentPart.last_read_seq;
      const newLastReadSeq = advancing ? targetMsg.seq : currentPart.last_read_seq;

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
          ...(advancing ? { lastReadAt: now } : {}),
          unreadCount,
        },
      });

      return { ok: true, lastReadSeq: newLastReadSeq, unreadCount };
    });
  }

  async updateConversationPreferences(
    conversationId: string,
    actorUid: string,
    patch: { hidden?: boolean; muted?: boolean },
    now: Date,
  ): Promise<UpdateConversationPrefsResult | null> {
    const routing = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { id: true, userLowUid: true, userHighUid: true },
    });
    if (!routing) return null;
    if (routing.userLowUid !== actorUid && routing.userHighUid !== actorUid) {
      return null;
    }

    return this.prisma.$transaction(async (tx) => {
      await lockUidPair(tx, routing.userLowUid, routing.userHighUid);
      if (await txIsBlockedEitherWay(tx, routing.userLowUid, routing.userHighUid)) {
        return null;
      }

      await tx.$executeRaw`
        SELECT "id" FROM "conversations" WHERE "id" = ${conversationId}::uuid FOR UPDATE
      `;

      const existing = await tx.conversationParticipant.findUnique({
        where: { conversationId_userUid: { conversationId, userUid: actorUid } },
      });
      if (!existing) return null;

      const updated = await tx.conversationParticipant.update({
        where: { conversationId_userUid: { conversationId, userUid: actorUid } },
        data: {
          ...(patch.hidden === true
            ? { hiddenAt: now }
            : patch.hidden === false
              ? { hiddenAt: null }
              : {}),
          ...(patch.muted === true
            ? { mutedUntil: PERMANENT_MUTE_UTC }
            : patch.muted === false
              ? { mutedUntil: null }
              : {}),
        },
        select: { hiddenAt: true, mutedUntil: true },
      });

      return {
        ok: true,
        hidden: updated.hiddenAt !== null,
        mutedUntil: updated.mutedUntil,
      };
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
