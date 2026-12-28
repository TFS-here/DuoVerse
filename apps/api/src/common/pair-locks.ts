import type { Prisma } from "@prisma/client";
import { orderUidPair } from "../social/social.constants";

export type PairTxClient = Prisma.TransactionClient;

/**
 * Acquires deterministic PostgreSQL transaction-scoped advisory locks in canonical ascending
 * UID order so concurrent block/unfriend/accept/duo/messaging/relay calls between the same
 * pair serialize safely (global L1 lock shared across M11 & M13).
 */
export async function lockUidPair(tx: PairTxClient, uidA: string, uidB: string): Promise<void> {
  const [low, high] = orderUidPair(uidA, uidB);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`social:${low}`}, 0))`;
  if (high !== low) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`social:${high}`}, 0))`;
  }
}

export async function txIsBlockedEitherWay(
  tx: PairTxClient,
  uidA: string,
  uidB: string,
): Promise<boolean> {
  const hit = await tx.blockRelationship.findFirst({
    where: {
      OR: [
        { blockerUid: uidA, blockedUid: uidB },
        { blockerUid: uidB, blockedUid: uidA },
      ],
    },
    select: { id: true },
  });
  return hit !== null;
}

/**
 * Suppresses all unresolved `message_delivery_outbox` rows (`pending`, `processing`, `failed`)
 * for the pair inside an active transaction that ALREADY holds L1 `lockUidPair(tx, low, high)`.
 *
 * Strictly obeys global lock hierarchy:
 *   L1 (caller holds `lockUidPair`) -> L2 `conversations FOR UPDATE`
 *   -> L3 `conversation_participants (UID ASC) FOR UPDATE`
 *   -> L4 `message_delivery_outbox (event_id ASC) FOR UPDATE`.
 *
 * Atomically clears `lease_token`, `delivery_attempt_id`, and `locked_until` on processing rows.
 */
export async function txSuppressPendingOutboxForPair(
  tx: PairTxClient,
  uidA: string,
  uidB: string,
  now: Date,
): Promise<{ suppressedCount: number; conversationId: string | null }> {
  const [low, high] = orderUidPair(uidA, uidB);

  const convRows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
    FROM "conversations"
    WHERE "user_low_uid" = ${low} AND "user_high_uid" = ${high}
    FOR UPDATE
  `;
  const conversationId = convRows[0]?.id;
  if (!conversationId) return { suppressedCount: 0, conversationId: null };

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
      AND "last_error" IS DISTINCT FROM 'SUPPRESSED_BY_BLOCK'
    ORDER BY "event_id" ASC
    FOR UPDATE
  `;
  if (lockedRows.length === 0) return { suppressedCount: 0, conversationId };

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
  return { suppressedCount: res.count, conversationId };
}
