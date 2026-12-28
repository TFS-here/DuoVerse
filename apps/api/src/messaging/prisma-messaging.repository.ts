import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { AvatarConfigDTO, MessageDTO, MessageNewDeliveryEnvelopeDTO } from "@duoverse/contracts";
import { isScopeRestricted } from "../auth/auth.guards";
import { computeOutboxBackoffMs } from "../common/outbox-helpers";
import {
  lockUidPair,
  txIsBlockedEitherWay,
  txSuppressPendingOutboxForPair,
} from "../common/pair-locks";
import { PrismaService } from "../database/prisma.service";
import { clampPageLimit, isUserCurrentlySuspended, orderUidPair } from "../social/social.constants";
import { DEFAULT_PRIVACY_SETTINGS } from "../social/social.types";
import {
  buildMessageOutboxEventId,
  encodeInboxCursor,
  MESSAGE_OUTBOX_EXHAUSTED_ERROR,
  MESSAGE_OUTBOX_LONG_OFFLINE_ERROR,
  MESSAGE_OUTBOX_OFFLINE_RETRY_MS,
  MESSAGE_OUTBOX_SUPPRESSED_ERROR,
  MESSAGE_OUTBOX_SUSPENDED_ERROR,
  PERMANENT_MUTE_UTC,
  REDACTED_BODY_PLACEHOLDER,
  validateMessageBodyForPersistence,
  type InboxCursor,
} from "./messaging.constants";
import type {
  AuthorizeAndEmitMessageOutboxInput,
  AuthorizeAndEmitMessageOutboxResult,
  ConversationDetailForActor,
  ConversationInboxRow,
  ConversationParticipantRecord,
  ConversationRecord,
  ConversationViewForActor,
  MarkConversationReadResult,
  MessageBatchAckResult,
  MessageClientAckResult,
  MessageOutboxRecord,
  MessageRecord,
  MessagesListForActor,
  MessagingRepository,
  OpenConversationResult,
  PersistMessageInput,
  PersistMessageResult,
  UpdateConversationPrefsResult,
} from "./messaging.types";

/** Sentinel thrown inside `$transaction` so Prisma rolls back the entire batch on outbox corruption. */
export class MessageOutboxIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MessageOutboxIntegrityError";
  }
}

function getPgSqlState(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null;
  const e = error as { code?: unknown; meta?: { code?: unknown } };
  if (typeof e.meta?.code === "string") return e.meta.code;
  if (typeof e.code === "string") return e.code;
  return null;
}

function mapRawOutboxRow(r: {
  id: string;
  event_id: string;
  conversation_id: string;
  message_id: string;
  message_seq: bigint;
  recipient_uid: string;
  status: "pending" | "processing" | "delivered" | "failed";
  attempts: number;
  next_attempt_at: Date;
  locked_until: Date | null;
  lease_token: string | null;
  delivery_attempt_id: string | null;
  last_error: string | null;
  created_at: Date;
  delivered_at: Date | null;
}): MessageOutboxRecord {
  return {
    id: r.id,
    eventId: r.event_id,
    conversationId: r.conversation_id,
    messageId: r.message_id,
    messageSeq: r.message_seq,
    recipientUid: r.recipient_uid,
    status: r.status,
    attempts: r.attempts,
    nextAttemptAt: r.next_attempt_at,
    lockedUntil: r.locked_until,
    leaseToken: r.lease_token,
    deliveryAttemptId: r.delivery_attempt_id,
    lastError: r.last_error,
    createdAt: r.created_at,
    deliveredAt: r.delivered_at,
  };
}

function toEnvelopeMessageDto(msg: MessageRecord): MessageDTO {
  const redacted = msg.redactedAt !== null;
  return {
    id: msg.id,
    conversationId: msg.conversationId,
    seq: Number(msg.seq),
    senderUid: msg.senderUid,
    kind: msg.kind,
    body: redacted ? REDACTED_BODY_PLACEHOLDER : msg.body,
    deliveredAtIso: msg.deliveredAt ? msg.deliveredAt.toISOString() : null,
    deliveryStatus: msg.deliveredAt ? "delivered" : "sent",
    ...(redacted ? { redacted: true } : {}),
    createdAtIso: msg.createdAt.toISOString(),
  };
}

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
   * Obeys L1 -> L2 -> L3 -> L4 (`event_id ASC FOR UPDATE`). Delegates to shared `txSuppressPendingOutboxForPair`.
   */
  async suppressPendingOutboxForPair(
    uidA: string,
    uidB: string,
    now: Date,
  ): Promise<{ suppressedCount: number }> {
    const [low, high] = orderUidPair(uidA, uidB);
    return this.prisma.$transaction(async (tx) => {
      await lockUidPair(tx, low, high);
      const res = await txSuppressPendingOutboxForPair(tx, low, high, now);
      return { suppressedCount: res.suppressedCount };
    });
  }

  /**
   * Multi-instance safe PostgreSQL outbox claim (`FOR UPDATE SKIP LOCKED`).
   * Excludes `SUPPRESSED_BY_BLOCK` and `RECIPIENT_LONG_OFFLINE_PULL_ONLY`.
   * Rotates independent `lease_token` and client-facing `delivery_attempt_id`.
   */
  async claimDueMessageOutboxEvents(
    now: Date,
    limit: number,
    leaseMs: number,
    maxAttempts: number,
  ): Promise<MessageOutboxRecord[]> {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const leaseUntil = new Date(now.getTime() + leaseMs);
    await this.prisma.$executeRaw`
      UPDATE "message_delivery_outbox"
      SET
        "status" = 'failed',
        "locked_until" = NULL,
        "lease_token" = NULL,
        "delivery_attempt_id" = NULL,
        "last_error" = ${MESSAGE_OUTBOX_EXHAUSTED_ERROR}
      WHERE "status" = 'processing'
        AND "locked_until" <= ${now}
        AND "attempts" >= ${maxAttempts}
        AND "last_error" IS DISTINCT FROM ${MESSAGE_OUTBOX_SUPPRESSED_ERROR}
        AND "last_error" IS DISTINCT FROM ${MESSAGE_OUTBOX_LONG_OFFLINE_ERROR};
    `;

    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        event_id: string;
        conversation_id: string;
        message_id: string;
        message_seq: bigint;
        recipient_uid: string;
        status: "pending" | "processing" | "delivered" | "failed";
        attempts: number;
        next_attempt_at: Date;
        locked_until: Date | null;
        lease_token: string | null;
        delivery_attempt_id: string | null;
        last_error: string | null;
        created_at: Date;
        delivered_at: Date | null;
      }>
    >`
      WITH claimed AS (
        SELECT "id"
        FROM "message_delivery_outbox"
        WHERE (
          ("status" = 'pending' AND "next_attempt_at" <= ${now})
          OR ("status" = 'failed' AND "attempts" < ${maxAttempts} AND "next_attempt_at" <= ${now})
          OR ("status" = 'processing' AND "locked_until" <= ${now} AND "attempts" < ${maxAttempts})
        )
          AND "last_error" IS DISTINCT FROM ${MESSAGE_OUTBOX_SUPPRESSED_ERROR}
          AND "last_error" IS DISTINCT FROM ${MESSAGE_OUTBOX_LONG_OFFLINE_ERROR}
        ORDER BY "next_attempt_at" ASC, "created_at" ASC
        LIMIT ${safeLimit}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE "message_delivery_outbox" o
      SET
        "status" = 'processing',
        "locked_until" = ${leaseUntil},
        "lease_token" = gen_random_uuid(),
        "delivery_attempt_id" = gen_random_uuid(),
        "attempts" = o."attempts" + 1
      FROM claimed
      WHERE o."id" = claimed."id"
      RETURNING
        o."id",
        o."event_id",
        o."conversation_id",
        o."message_id",
        o."message_seq",
        o."recipient_uid",
        o."status",
        o."attempts",
        o."next_attempt_at",
        o."locked_until",
        o."lease_token",
        o."delivery_attempt_id",
        o."last_error",
        o."created_at",
        o."delivered_at";
    `;
    return rows.map(mapRawOutboxRow);
  }

  /**
   * Reconnect replay claim strictly scoped to `recipientUid` (ignores `next_attempt_at`
   * so users reconnecting after offline backoff receive queued messages immediately).
   */
  async claimPendingMessageOutboxForRecipient(
    recipientUid: string,
    now: Date,
    limit: number,
    leaseMs: number,
    maxAttempts: number,
  ): Promise<MessageOutboxRecord[]> {
    const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
    const leaseUntil = new Date(now.getTime() + leaseMs);
    await this.prisma.$executeRaw`
      UPDATE "message_delivery_outbox"
      SET
        "status" = 'failed',
        "locked_until" = NULL,
        "lease_token" = NULL,
        "delivery_attempt_id" = NULL,
        "last_error" = ${MESSAGE_OUTBOX_EXHAUSTED_ERROR}
      WHERE "recipient_uid" = ${recipientUid}
        AND "status" = 'processing'
        AND "locked_until" <= ${now}
        AND "attempts" >= ${maxAttempts}
        AND "last_error" IS DISTINCT FROM ${MESSAGE_OUTBOX_SUPPRESSED_ERROR}
        AND "last_error" IS DISTINCT FROM ${MESSAGE_OUTBOX_LONG_OFFLINE_ERROR};
    `;

    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        event_id: string;
        conversation_id: string;
        message_id: string;
        message_seq: bigint;
        recipient_uid: string;
        status: "pending" | "processing" | "delivered" | "failed";
        attempts: number;
        next_attempt_at: Date;
        locked_until: Date | null;
        lease_token: string | null;
        delivery_attempt_id: string | null;
        last_error: string | null;
        created_at: Date;
        delivered_at: Date | null;
      }>
    >`
      WITH claimed AS (
        SELECT "id"
        FROM "message_delivery_outbox"
        WHERE "recipient_uid" = ${recipientUid}
          AND (
            "status" = 'pending'
            OR ("status" = 'failed' AND "attempts" < ${maxAttempts})
            OR ("status" = 'processing' AND "locked_until" <= ${now} AND "attempts" < ${maxAttempts})
          )
          AND "last_error" IS DISTINCT FROM ${MESSAGE_OUTBOX_SUPPRESSED_ERROR}
          AND "last_error" IS DISTINCT FROM ${MESSAGE_OUTBOX_LONG_OFFLINE_ERROR}
        ORDER BY "conversation_id" ASC, "message_seq" ASC, "created_at" ASC
        LIMIT ${safeLimit}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE "message_delivery_outbox" o
      SET
        "status" = 'processing',
        "locked_until" = ${leaseUntil},
        "lease_token" = gen_random_uuid(),
        "delivery_attempt_id" = gen_random_uuid(),
        "attempts" = o."attempts" + 1
      FROM claimed
      WHERE o."id" = claimed."id"
      RETURNING
        o."id",
        o."event_id",
        o."conversation_id",
        o."message_id",
        o."message_seq",
        o."recipient_uid",
        o."status",
        o."attempts",
        o."next_attempt_at",
        o."locked_until",
        o."lease_token",
        o."delivery_attempt_id",
        o."last_error",
        o."created_at",
        o."delivered_at";
    `;
    return rows.map(mapRawOutboxRow);
  }

  /**
   * Conditional retry/failure update fenced by active `lease_token`.
   * When `refundAttempt === true` (offline recipient), atomically refunds the attempt so
   * offline duration never exhausts the 12-attempt connected-delivery ACK budget.
   */
  async markMessageOutboxRetry(
    eventId: string,
    errorCode: string,
    nextAttemptAt: Date,
    terminal: boolean,
    leaseToken: string,
    refundAttempt = false,
  ): Promise<boolean> {
    const safeError = errorCode.slice(0, 240);
    if (refundAttempt && !terminal) {
      const count = await this.prisma.$executeRaw`
        UPDATE "message_delivery_outbox"
        SET
          "status" = 'pending',
          "locked_until" = NULL,
          "lease_token" = NULL,
          "delivery_attempt_id" = NULL,
          "next_attempt_at" = ${nextAttemptAt},
          "last_error" = ${safeError},
          "attempts" = GREATEST(0, "attempts" - 1)
        WHERE "event_id" = ${eventId}
          AND "status" = 'processing'
          AND "lease_token" = ${leaseToken}::uuid;
      `;
      return count === 1;
    }

    const res = await this.prisma.messageDeliveryOutbox.updateMany({
      where: {
        eventId,
        status: "processing",
        leaseToken,
      },
      data: {
        status: terminal ? "failed" : "pending",
        lockedUntil: null,
        leaseToken: null,
        deliveryAttemptId: null,
        nextAttemptAt,
        lastError: safeError,
      },
    });
    return res.count === 1;
  }

  /**
   * Authoritative M13 Section 4 Op #11 & Section 5 serialized pre-emit gate.
   *
   * Holds L1 `lockUidPair` -> L2 `conversations` -> L3 `conversation_participants`
   * -> L4 `message_delivery_outbox` while invoking synchronous, non-blocking `emitSync(envelope)`.
   * ZERO `await`, ZERO `fetchSockets()`, ZERO network ACK wait while holding L1.
   * Uses `lock_timeout = 1000ms` and `statement_timeout = 1500ms`.
   * Retries ONLY on `40P01`/`40001` strictly BEFORE `emitSync` was ever invoked.
   */
  async authorizeAndEmitMessageOutbox(
    input: AuthorizeAndEmitMessageOutboxInput,
  ): Promise<AuthorizeAndEmitMessageOutboxResult> {
    const { item, now, maxAttempts, emitSync, onPgLockEvent } = input;
    if (!item.leaseToken || !item.deliveryAttemptId) {
      return { outcome: "skipped_stale_lease" };
    }

    // Non-locking pre-read: immutable routing keys & message payload only.
    const [conv, msg] = await Promise.all([
      this.prisma.conversation.findUnique({
        where: { id: item.conversationId },
        select: { id: true, userLowUid: true, userHighUid: true },
      }),
      this.prisma.message.findUnique({
        where: { id: item.messageId },
      }),
    ]);
    if (!conv || !msg) {
      await this.markMessageOutboxRetry(
        item.eventId,
        "MESSAGE_OR_CONVERSATION_MISSING",
        new Date(now.getTime() + MESSAGE_OUTBOX_OFFLINE_RETRY_MS),
        true,
        item.leaseToken,
      );
      return { outcome: "skipped_stale_lease" };
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
      let emitAttempted = false;
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            await tx.$executeRaw`SET LOCAL lock_timeout = '1000ms'`;
            await tx.$executeRaw`SET LOCAL statement_timeout = '1500ms'`;

            // L1: Canonical pair lock
            await lockUidPair(tx, conv.userLowUid, conv.userHighUid);

            // L2: Conversation row
            await tx.$executeRaw`
              SELECT "id" FROM "conversations" WHERE "id" = ${conv.id}::uuid FOR UPDATE
            `;

            // L3: Recipient participant row
            const partRows = await tx.$queryRaw<Array<{ unread_count: number }>>`
              SELECT "unread_count"
              FROM "conversation_participants"
              WHERE "conversation_id" = ${conv.id}::uuid
                AND "user_uid" = ${item.recipientUid}
              FOR UPDATE
            `;
            const recipientPart = partRows[0];

            // L4: Outbox row
            const outboxRows = await tx.$queryRaw<
              Array<{
                id: string;
                status: string;
                lease_token: string | null;
                delivery_attempt_id: string | null;
                locked_until: Date | null;
                attempts: number;
                last_error: string | null;
              }>
            >`
              SELECT "id", "status", "lease_token", "delivery_attempt_id", "locked_until", "attempts", "last_error"
              FROM "message_delivery_outbox"
              WHERE "event_id" = ${item.eventId}
              FOR UPDATE
            `;
            const lockedOutbox = outboxRows[0];
            if (
              !lockedOutbox ||
              !recipientPart ||
              lockedOutbox.status !== "processing" ||
              lockedOutbox.lease_token !== item.leaseToken ||
              lockedOutbox.delivery_attempt_id !== item.deliveryAttemptId ||
              !lockedOutbox.locked_until ||
              lockedOutbox.locked_until.getTime() <= now.getTime() ||
              lockedOutbox.last_error === MESSAGE_OUTBOX_SUPPRESSED_ERROR
            ) {
              return { outcome: "skipped_stale_lease" as const };
            }

            if (await txIsBlockedEitherWay(tx, conv.userLowUid, conv.userHighUid)) {
              await tx.messageDeliveryOutbox.update({
                where: { id: lockedOutbox.id },
                data: {
                  status: "failed",
                  lastError: MESSAGE_OUTBOX_SUPPRESSED_ERROR,
                  leaseToken: null,
                  deliveryAttemptId: null,
                  lockedUntil: null,
                  nextAttemptAt: now,
                },
              });
              return { outcome: "suppressed_by_block" as const };
            }

            const recipientUser = await tx.user.findUnique({
              where: { uid: item.recipientUid },
              select: { suspendedAt: true, suspendedUntil: true },
            });
            if (!recipientUser || isUserCurrentlySuspended(recipientUser, now)) {
              await tx.messageDeliveryOutbox.update({
                where: { id: lockedOutbox.id },
                data: {
                  status: "pending",
                  lastError: MESSAGE_OUTBOX_SUSPENDED_ERROR,
                  leaseToken: null,
                  deliveryAttemptId: null,
                  lockedUntil: null,
                  nextAttemptAt: new Date(now.getTime() + MESSAGE_OUTBOX_OFFLINE_RETRY_MS),
                  attempts: Math.max(0, lockedOutbox.attempts - 1),
                },
              });
              return { outcome: "deferred_suspended" as const };
            }

            const envelope: MessageNewDeliveryEnvelopeDTO = {
              eventId: item.eventId,
              deliveryAttemptId: item.deliveryAttemptId!,
              conversationId: conv.id,
              message: toEnvelopeMessageDto(mapMessage(msg)),
              unreadCount: Number(recipientPart.unread_count),
            };

            // Synchronous non-blocking emit strictly BEFORE releasing L1.
            emitAttempted = true;
            try {
              emitSync(envelope);
              return { outcome: "emitted" as const };
            } catch (syncError) {
              const terminal = lockedOutbox.attempts >= maxAttempts;
              const errorName = syncError instanceof Error ? syncError.name : "EmitError";
              const backoffMs = computeOutboxBackoffMs(lockedOutbox.attempts);
              await tx.messageDeliveryOutbox.update({
                where: { id: lockedOutbox.id },
                data: {
                  status: terminal ? "failed" : "pending",
                  lastError: errorName.slice(0, 240),
                  leaseToken: null,
                  deliveryAttemptId: null,
                  lockedUntil: null,
                  nextAttemptAt: new Date(now.getTime() + backoffMs),
                },
              });
              return { outcome: "emit_error_retried" as const, terminal, errorName };
            }
          },
          { maxWait: 2_000, timeout: 5_000 },
        );
      } catch (error) {
        const sqlState = getPgSqlState(error);
        if (sqlState === "40P01") onPgLockEvent?.("pg_deadlock_total");
        else if (sqlState === "40001") onPgLockEvent?.("pg_serialization_conflict_total");
        else if (sqlState === "55P03") onPgLockEvent?.("pg_lock_timeout_total");

        // NEVER retry if `emitSync` was already invoked (Section 4).
        if (!emitAttempted && (sqlState === "40P01" || sqlState === "40001") && attempt < 2) {
          const jitterMs = 10 + Math.floor(Math.random() * 40);
          await new Promise((r) => setTimeout(r, jitterMs));
          continue;
        }
        if (!emitAttempted && sqlState === "55P03") {
          return { outcome: "lock_timeout_deferred" };
        }
        throw error;
      }
    }
    return { outcome: "lock_timeout_deferred" };
  }

  /**
   * Authoritative M13 Section 4 Op #4 single-message client receipt ACK.
   * Non-enumerating 404 on missing, wrong recipient, blocked, or `SUPPRESSED_BY_BLOCK`.
   * Strictly advances `last_delivered_seq` to the highest CONTIGUOUS delivered prefix.
   */
  async acknowledgeMessageDeliveryByClient(input: {
    eventId: string;
    recipientUid: string;
    deliveryAttemptId: string;
    ackedAt: Date;
  }): Promise<MessageClientAckResult> {
    // Non-locking pre-read: immutable routing keys only.
    const pre = await this.prisma.messageDeliveryOutbox.findUnique({
      where: { eventId: input.eventId },
      select: {
        conversationId: true,
        messageId: true,
        recipientUid: true,
        conversation: { select: { userLowUid: true, userHighUid: true } },
        message: { select: { senderUid: true } },
      },
    });
    if (!pre || pre.recipientUid !== input.recipientUid) {
      return { ok: false, status: "not_found" };
    }

    return this.prisma.$transaction(async (tx) => {
      // L1 -> L2 -> L3 -> L4 (messages -> message_delivery_outbox)
      await lockUidPair(tx, pre.conversation.userLowUid, pre.conversation.userHighUid);
      if (await txIsBlockedEitherWay(tx, pre.conversation.userLowUid, pre.conversation.userHighUid)) {
        return { ok: false, status: "conversation_not_found" };
      }

      await tx.$executeRaw`
        SELECT "id" FROM "conversations" WHERE "id" = ${pre.conversationId}::uuid FOR UPDATE
      `;

      const partRows = await tx.$queryRaw<
        Array<{ last_delivered_seq: bigint; last_delivered_at: Date | null }>
      >`
        SELECT "last_delivered_seq", "last_delivered_at"
        FROM "conversation_participants"
        WHERE "conversation_id" = ${pre.conversationId}::uuid
          AND "user_uid" = ${input.recipientUid}
        FOR UPDATE
      `;
      const part = partRows[0];
      if (!part) return { ok: false, status: "conversation_not_found" };

      const msgRows = await tx.$queryRaw<
        Array<{ id: string; seq: bigint; sender_uid: string; delivered_at: Date | null }>
      >`
        SELECT "id", "seq", "sender_uid", "delivered_at"
        FROM "messages"
        WHERE "id" = ${pre.messageId}::uuid
        FOR UPDATE
      `;
      const msg = msgRows[0];
      if (!msg) return { ok: false, status: "not_found" };

      const outboxRows = await tx.$queryRaw<
        Array<{
          id: string;
          status: "pending" | "processing" | "delivered" | "failed";
          lease_token: string | null;
          delivery_attempt_id: string | null;
          locked_until: Date | null;
          last_error: string | null;
        }>
      >`
        SELECT "id", "status", "lease_token", "delivery_attempt_id", "locked_until", "last_error"
        FROM "message_delivery_outbox"
        WHERE "event_id" = ${input.eventId}
        FOR UPDATE
      `;
      const outbox = outboxRows[0];
      if (!outbox) return { ok: false, status: "not_found" };
      if (outbox.last_error === MESSAGE_OUTBOX_SUPPRESSED_ERROR) {
        return { ok: false, status: "conversation_not_found" };
      }

      if (outbox.status === "delivered") {
        return {
          ok: true,
          status: "already_delivered",
          conversationId: pre.conversationId,
          messageId: msg.id,
          messageSeq: msg.seq,
          senderUid: msg.sender_uid,
          lastDeliveredSeq: part.last_delivered_seq,
          deliveredAt: msg.delivered_at ?? input.ackedAt,
        };
      }

      if (
        outbox.status !== "processing" ||
        !outbox.lease_token ||
        outbox.delivery_attempt_id !== input.deliveryAttemptId ||
        !outbox.locked_until ||
        outbox.locked_until.getTime() <= input.ackedAt.getTime()
      ) {
        return { ok: false, status: "stale_attempt" };
      }

      const effectiveDeliveredAt = msg.delivered_at ?? input.ackedAt;
      if (msg.delivered_at === null) {
        await tx.message.update({
          where: { id: msg.id },
          data: { deliveredAt: effectiveDeliveredAt },
        });
      }

      await tx.messageDeliveryOutbox.update({
        where: { id: outbox.id },
        data: {
          status: "delivered",
          deliveredAt: input.ackedAt,
          lockedUntil: null,
          leaseToken: null,
          deliveryAttemptId: null,
          lastError: null,
        },
      });

      const nextContiguous = await computeNextContiguousDeliveredSeq(
        tx,
        pre.conversationId,
        input.recipientUid,
        part.last_delivered_seq,
      );
      if (nextContiguous > part.last_delivered_seq || part.last_delivered_at === null) {
        await tx.conversationParticipant.update({
          where: {
            conversationId_userUid: {
              conversationId: pre.conversationId,
              userUid: input.recipientUid,
            },
          },
          data: {
            lastDeliveredSeq: nextContiguous,
            lastDeliveredAt: input.ackedAt,
          },
        });
      }

      return {
        ok: true,
        status: "delivered",
        conversationId: pre.conversationId,
        messageId: msg.id,
        messageSeq: msg.seq,
        senderUid: msg.sender_uid,
        lastDeliveredSeq: nextContiguous,
        deliveredAt: effectiveDeliveredAt,
      };
    });
  }

  /**
   * Authoritative M13 Section 4 Op #5 & Section 6B atomic batch delivery ACK.
   * - Missing / cross-conversation / wrong-owner seq aborts entire tx with `404 NOT_FOUND`.
   * - Blocked pair or any `SUPPRESSED_BY_BLOCK` row aborts entire tx with `404 CONVERSATION_NOT_FOUND`.
   * - Undelivered message lacking exact 1 matching recipient-bound outbox row throws
   *   `MessageOutboxIntegrityError`, rolling back the entire batch and returning `integrity_error` (500).
   * - Already-delivered message with 0 outbox rows (pruned after 7d) is harmless.
   * - Advances `last_delivered_seq` strictly over the contiguous delivered prefix.
   */
  async acknowledgeMessageDeliveryBatch(input: {
    conversationId: string;
    recipientUid: string;
    messageSeqs: number[];
    ackedAt: Date;
  }): Promise<MessageBatchAckResult> {
    const seqBigInts = [...new Set(input.messageSeqs)]
      .sort((a, b) => a - b)
      .map((s) => BigInt(s));
    if (seqBigInts.length === 0) {
      return { ok: false, status: "not_found" };
    }

    // Non-locking pre-read: immutable routing keys only.
    const routing = await this.prisma.conversation.findUnique({
      where: { id: input.conversationId },
      select: { id: true, userLowUid: true, userHighUid: true },
    });
    if (
      !routing ||
      (routing.userLowUid !== input.recipientUid && routing.userHighUid !== input.recipientUid)
    ) {
      return { ok: false, status: "conversation_not_found" };
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        // L1 -> L2 -> L3 -> L4 (messages ORDER BY seq ASC -> message_delivery_outbox ORDER BY event_id ASC)
        await lockUidPair(tx, routing.userLowUid, routing.userHighUid);
        if (await txIsBlockedEitherWay(tx, routing.userLowUid, routing.userHighUid)) {
          return { ok: false, status: "conversation_not_found" };
        }

        await tx.$executeRaw`
          SELECT "id" FROM "conversations" WHERE "id" = ${input.conversationId}::uuid FOR UPDATE
        `;

        const partRows = await tx.$queryRaw<
          Array<{ last_delivered_seq: bigint; last_delivered_at: Date | null }>
        >`
          SELECT "last_delivered_seq", "last_delivered_at"
          FROM "conversation_participants"
          WHERE "conversation_id" = ${input.conversationId}::uuid
            AND "user_uid" = ${input.recipientUid}
          FOR UPDATE
        `;
        const part = partRows[0];
        if (!part) return { ok: false, status: "conversation_not_found" };

        const msgs = await tx.$queryRaw<
          Array<{ id: string; seq: bigint; sender_uid: string; delivered_at: Date | null }>
        >`
          SELECT "id", "seq", "sender_uid", "delivered_at"
          FROM "messages"
          WHERE "conversation_id" = ${input.conversationId}::uuid
            AND "seq" IN (${Prisma.join(seqBigInts)})
          ORDER BY "seq" ASC
          FOR UPDATE
        `;

        if (msgs.length !== seqBigInts.length) {
          return { ok: false, status: "not_found" };
        }
        // Wrong-owner (sender attempting to ACK their own sent message) -> uniform 404 NOT_FOUND.
        if (msgs.some((m) => m.sender_uid === input.recipientUid)) {
          return { ok: false, status: "not_found" };
        }

        const msgIdSql = Prisma.join(msgs.map((m) => Prisma.sql`${m.id}::uuid`));
        const outboxRows = await tx.$queryRaw<
          Array<{
            id: string;
            event_id: string;
            conversation_id: string;
            message_id: string;
            recipient_uid: string;
            status: string;
            last_error: string | null;
          }>
        >`
          SELECT "id", "event_id", "conversation_id", "message_id", "recipient_uid", "status", "last_error"
          FROM "message_delivery_outbox"
          WHERE "message_id" IN (${msgIdSql})
          ORDER BY "event_id" ASC
          FOR UPDATE
        `;

        if (outboxRows.some((o) => o.last_error === MESSAGE_OUTBOX_SUPPRESSED_ERROR)) {
          return { ok: false, status: "conversation_not_found" };
        }

        const msgIdsToDeliver: string[] = [];
        const outboxIdsToDeliver: string[] = [];
        const ackedSeqs: number[] = [];
        const alreadyDeliveredSeqs: number[] = [];
        const deliveredMessages: Array<{ messageId: string; messageSeq: number }> = [];

        for (const msg of msgs) {
          const anyForMsg = outboxRows.filter((o) => o.message_id === msg.id);
          const matching = anyForMsg.filter(
            (o) =>
              o.conversation_id === input.conversationId &&
              o.recipient_uid === input.recipientUid,
          );

          if (msg.delivered_at === null) {
            if (matching.length !== 1 || anyForMsg.length !== 1) {
              throw new MessageOutboxIntegrityError(
                `Expected exactly 1 recipient-bound outbox row for undelivered message seq=${msg.seq.toString()}`,
              );
            }
            msgIdsToDeliver.push(msg.id);
            outboxIdsToDeliver.push(matching[0]!.id);
            ackedSeqs.push(Number(msg.seq));
            deliveredMessages.push({ messageId: msg.id, messageSeq: Number(msg.seq) });
          } else {
            // Already-delivered messages may safely have 0 outbox rows (7d retention pruned).
            alreadyDeliveredSeqs.push(Number(msg.seq));
            if (matching.length === 1 && matching[0]!.status !== "delivered") {
              outboxIdsToDeliver.push(matching[0]!.id);
            }
          }
        }

        if (msgIdsToDeliver.length > 0) {
          await tx.message.updateMany({
            where: { id: { in: msgIdsToDeliver }, deliveredAt: null },
            data: { deliveredAt: input.ackedAt },
          });
        }
        if (outboxIdsToDeliver.length > 0) {
          await tx.messageDeliveryOutbox.updateMany({
            where: { id: { in: outboxIdsToDeliver } },
            data: {
              status: "delivered",
              deliveredAt: input.ackedAt,
              lockedUntil: null,
              leaseToken: null,
              deliveryAttemptId: null,
              lastError: null,
            },
          });
        }

        const nextContiguous = await computeNextContiguousDeliveredSeq(
          tx,
          input.conversationId,
          input.recipientUid,
          part.last_delivered_seq,
        );
        if (nextContiguous > part.last_delivered_seq || part.last_delivered_at === null) {
          await tx.conversationParticipant.update({
            where: {
              conversationId_userUid: {
                conversationId: input.conversationId,
                userUid: input.recipientUid,
              },
            },
            data: {
              lastDeliveredSeq: nextContiguous,
              lastDeliveredAt: input.ackedAt,
            },
          });
        }

        return {
          ok: true,
          conversationId: input.conversationId,
          ackedSeqs,
          alreadyDeliveredSeqs,
          lastDeliveredSeq: nextContiguous,
          deliveredMessages,
          senderUid: msgs[0]?.sender_uid ?? null,
          deliveredAt: input.ackedAt,
        };
      });
    } catch (error) {
      if (error instanceof MessageOutboxIntegrityError) {
        return { ok: false, status: "integrity_error", message: error.message };
      }
      throw error;
    }
  }

  /**
   * Transitions `pending` rows older than 30 days to `RECIPIENT_LONG_OFFLINE_PULL_ONLY`
   * (never deletes them — Section 6C / Section 8).
   */
  async transitionLongOfflinePendingOutbox(
    olderThan: Date,
    now: Date,
  ): Promise<{ transitionedCount: number }> {
    const count = await this.prisma.$executeRaw`
      UPDATE "message_delivery_outbox"
      SET
        "status" = 'failed',
        "locked_until" = NULL,
        "lease_token" = NULL,
        "delivery_attempt_id" = NULL,
        "last_error" = ${MESSAGE_OUTBOX_LONG_OFFLINE_ERROR},
        "next_attempt_at" = ${now}
      WHERE "status" = 'pending'
        AND "created_at" < ${olderThan}
        AND "last_error" IS DISTINCT FROM ${MESSAGE_OUTBOX_SUPPRESSED_ERROR};
    `;
    return { transitionedCount: count };
  }

  /**
   * Safe M13 outbox retention cleanup (Section 6C & Section 8):
   * - Deletes `delivered` rows older than `deliveredBefore` (7d).
   * - Transitions `pending` rows older than `longOfflineBefore` (30d) to `RECIPIENT_LONG_OFFLINE_PULL_ONLY`.
   * - NEVER deletes `processing` rows.
   * - NEVER deletes `failed` rows unless explicit `failedBefore` is supplied AND the row is
   *   `SUPPRESSED_BY_BLOCK` or its message is already delivered.
   */
  async pruneMessageOutboxEvents(input: {
    deliveredBefore: Date;
    longOfflineBefore: Date;
    now: Date;
    failedBefore?: Date;
  }): Promise<{
    deletedDelivered: number;
    transitionedLongOffline: number;
    deletedExpiredFailed: number;
  }> {
    return this.prisma.$transaction(async (tx) => {
      const del = await tx.messageDeliveryOutbox.deleteMany({
        where: { status: "delivered", deliveredAt: { lt: input.deliveredBefore } },
      });
      const transitioned = await tx.$executeRaw`
        UPDATE "message_delivery_outbox"
        SET
          "status" = 'failed',
          "locked_until" = NULL,
          "lease_token" = NULL,
          "delivery_attempt_id" = NULL,
          "last_error" = ${MESSAGE_OUTBOX_LONG_OFFLINE_ERROR},
          "next_attempt_at" = ${input.now}
        WHERE "status" = 'pending'
          AND "created_at" < ${input.longOfflineBefore}
          AND "last_error" IS DISTINCT FROM ${MESSAGE_OUTBOX_SUPPRESSED_ERROR};
      `;
      let deletedExpiredFailed = 0;
      if (input.failedBefore) {
        const failedDel = await tx.messageDeliveryOutbox.deleteMany({
          where: {
            status: "failed",
            createdAt: { lt: input.failedBefore },
            OR: [
              { lastError: MESSAGE_OUTBOX_SUPPRESSED_ERROR },
              { message: { deliveredAt: { not: null } } },
            ],
          },
        });
        deletedExpiredFailed = failedDel.count;
      }
      return {
        deletedDelivered: del.count,
        transitionedLongOffline: transitioned,
        deletedExpiredFailed,
      };
    });
  }
}

export type { ConversationParticipantRecord, ConversationRecord };
