import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { orderUidPair } from "../social/social.constants";
import { txIsBlockedEitherWay, type PairTxClient } from "./pair-locks";

export function buildCanonicalVoiceRevocationEventId(
  eventType: string,
  roomType: string,
  roomRef: string,
  oldEpoch: number,
): string {
  return `voice-revoke:${eventType}:${roomType}:${roomRef}:e${oldEpoch}`;
}

export interface DuoRevocationEventResult {
  eventId: string;
  outboxId: string;
  oldEpoch: number;
  targetEpoch: number;
}

/**
 * Atomically locks `duo_relationships FOR UPDATE`, increments `voice_epoch` by exactly 1,
 * and inserts a durable `voice_revocation_outbox` row inside the caller's transaction.
 * Caller MUST already hold L1 `lockUidPair(tx, low, high)`.
 */
export async function txCreateDuoRevocationEvent(
  tx: PairTxClient,
  input: {
    duoId: string;
    eventType: "duo_ended" | "player_blocked" | "account_suspended" | "voice_restricted";
    targetUids: readonly string[];
    parentEventId?: string | null;
    now: Date;
  },
): Promise<DuoRevocationEventResult | null> {
  const locked = await tx.$queryRaw<Array<{ id: string; voice_epoch: number }>>`
    SELECT "id", "voice_epoch"
    FROM "duo_relationships"
    WHERE "id" = ${input.duoId}::uuid
    FOR UPDATE
  `;
  const row = locked[0];
  if (!row) return null;

  const oldEpoch = row.voice_epoch;
  const targetEpoch = oldEpoch + 1;

  await tx.duoRelationship.update({
    where: { id: input.duoId },
    data: { voiceEpoch: targetEpoch },
  });

  const sortedTargets = [...new Set(input.targetUids)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const eventId = buildCanonicalVoiceRevocationEventId(input.eventType, "duo", input.duoId, oldEpoch);

  const created = await tx.voiceRevocationOutbox.create({
    data: {
      parentEventId: input.parentEventId ?? null,
      expansionComplete: true,
      eventId,
      eventType: input.eventType,
      roomType: "duo",
      roomRef: input.duoId,
      oldEpoch,
      targetEpoch,
      targetUids: sortedTargets,
      removedUids: [],
      status: "pending",
      attempts: 0,
      nextAttemptAt: input.now,
    },
    select: { id: true },
  });

  return { eventId, outboxId: created.id, oldEpoch, targetEpoch };
}

/**
 * Creates a pair-scoped `all_active` parent FIRST (`expansion_complete = false`),
 * and when an active Duo exists between the pair, locks `duo_relationships FOR UPDATE`,
 * bumps `voice_epoch` once, and creates the parent-linked Duo child in the same transaction.
 * Authoritative M13 Section 4 Op #6.
 * Caller MUST already hold L1 `lockUidPair(tx, low, high)`.
 */
export async function txCreateBlockVoiceRevocations(
  tx: PairTxClient,
  input: {
    uidA: string;
    uidB: string;
    activeDuoId: string | null;
    now: Date;
  },
): Promise<{ parentId: string; duoChild: DuoRevocationEventResult | null }> {
  const [low, high] = orderUidPair(input.uidA, input.uidB);
  const parentEventIdStr = `voice-revoke:player_blocked:all_active:${low}:${high}:${randomUUID()}`;

  const parent = await tx.voiceRevocationOutbox.create({
    data: {
      parentEventId: null,
      expansionComplete: false,
      eventId: parentEventIdStr,
      eventType: "player_blocked",
      roomType: "all_active",
      roomRef: `pair:${low}:${high}`,
      oldEpoch: 0,
      targetEpoch: 0,
      targetUids: [low, high],
      removedUids: [],
      status: "pending",
      attempts: 0,
      nextAttemptAt: input.now,
    },
    select: { id: true },
  });

  let duoChild: DuoRevocationEventResult | null = null;
  if (input.activeDuoId) {
    duoChild = await txCreateDuoRevocationEvent(tx, {
      duoId: input.activeDuoId,
      eventType: "player_blocked",
      targetUids: [low, high],
      parentEventId: parent.id,
      now: input.now,
    });
  }

  return { parentId: parent.id, duoChild };
}

/**
 * Creates a single-user `all_active` parent (`expansion_complete = false`) inside a transaction
 * that ALREADY holds L1 `lockUidList(tx, [targetUid])`.
 */
export async function txCreateAllActiveParent(
  tx: PairTxClient,
  input: {
    eventType: "account_suspended" | "voice_restricted" | "session_revoked";
    targetUid: string;
    now: Date;
  },
): Promise<{ id: string; eventId: string }> {
  const eventId = `voice-revoke:${input.eventType}:all_active:${input.targetUid}:${randomUUID()}`;
  const row = await tx.voiceRevocationOutbox.create({
    data: {
      parentEventId: null,
      expansionComplete: false,
      eventId,
      eventType: input.eventType,
      roomType: "all_active",
      roomRef: `user:${input.targetUid}`,
      oldEpoch: 0,
      targetEpoch: 0,
      targetUids: [input.targetUid],
      removedUids: [],
      status: "pending",
      attempts: 0,
      nextAttemptAt: input.now,
    },
    select: { id: true, eventId: true },
  });
  return row;
}

export type AdmissionEligibilityResult =
  | { allowed: true; initialVoiceStatus: "open" | "revoked" }
  | {
      allowed: false;
      code: "ACCOUNT_SUSPENDED" | "ROOM_NOT_FOUND" | "REVOCATION_IN_PROGRESS";
      message: string;
    };

/**
 * Checks authoritative PostgreSQL suspension, block, voice-restriction, and unresolved
 * `all_active` revocation parents WHILE holding `lockUidList(tx, resultingSeatUids)`.
 * Uses exact pair containment (`target_uids <@ $resultingSeatUids`) so `player_blocked`
 * parents for `[A, B]` NEVER block unrelated rooms containing only `A` or `[A, C]`.
 */
export async function checkAdmissionEligibilityUnderLocks(
  tx: Prisma.TransactionClient,
  input: {
    resultingSeatUids: readonly string[];
    sessionId?: string;
    now: Date;
  },
): Promise<AdmissionEligibilityResult> {
  const seats = [...new Set(input.resultingSeatUids.filter(Boolean))].sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  if (seats.length === 0) {
    return { allowed: true, initialVoiceStatus: "open" };
  }

  const users = await tx.user.findMany({
    where: { uid: { in: seats } },
    select: {
      uid: true,
      suspendedAt: true,
      suspendedUntil: true,
      restrictedScope: true,
      restrictedUntil: true,
    },
  });

  const nowMs = input.now.getTime();
  let voiceRestricted = false;
  for (const user of users) {
    const isSuspended =
      user.suspendedAt !== null &&
      (user.suspendedUntil === null || user.suspendedUntil.getTime() > nowMs);
    if (isSuspended) {
      return {
        allowed: false,
        code: "ACCOUNT_SUSPENDED",
        message: "A participant account is currently suspended.",
      };
    }
    const restrictionActive =
      user.restrictedScope !== null &&
      (user.restrictedUntil === null || user.restrictedUntil.getTime() > nowMs);
    if (
      restrictionActive &&
      (user.restrictedScope === "voice" || user.restrictedScope === "chat_and_voice")
    ) {
      voiceRestricted = true;
    }
  }

  if (seats.length >= 2) {
    for (let i = 0; i < seats.length; i += 1) {
      for (let j = i + 1; j < seats.length; j += 1) {
        if (await txIsBlockedEitherWay(tx, seats[i]!, seats[j]!)) {
          return {
            allowed: false,
            code: "ROOM_NOT_FOUND",
            message: "Room not found or has closed.",
          };
        }
      }
    }
  }

  if (input.sessionId) {
    const sess = await tx.session.findUnique({
      where: { id: input.sessionId },
      select: { revokedAt: true, expiresAt: true },
    });
    if (!sess || sess.revokedAt !== null || sess.expiresAt.getTime() <= nowMs) {
      return {
        allowed: false,
        code: "REVOCATION_IN_PROGRESS",
        message: "Session is no longer active.",
      };
    }
  }

  // Exact containment (`<@`): single-user parents match when uid in seats;
  // pair `player_blocked` parents match ONLY when BOTH blocked UIDs are in seats.
  const unresolvedParents = await tx.$queryRaw<Array<{ event_type: string }>>`
    SELECT "event_type"::text AS "event_type"
    FROM "voice_revocation_outbox"
    WHERE "room_type" = 'all_active'::"VoiceRevocationRoomType"
      AND ("status" IN ('pending', 'processing', 'failed') OR "expansion_complete" = false)
      AND "target_uids" && ${seats}::varchar(12)[]
      AND "target_uids" <@ ${seats}::varchar(12)[]
  `;

  for (const row of unresolvedParents) {
    if (row.event_type === "player_blocked") {
      return {
        allowed: false,
        code: "ROOM_NOT_FOUND",
        message: "Room not found or has closed.",
      };
    }
    if (row.event_type === "account_suspended" || row.event_type === "session_revoked") {
      return {
        allowed: false,
        code: "REVOCATION_IN_PROGRESS",
        message: "Room voice security update is in progress. Please retry shortly.",
      };
    }
    if (row.event_type === "voice_restricted") {
      voiceRestricted = true;
    }
  }

  return {
    allowed: true,
    initialVoiceStatus: voiceRestricted ? "revoked" : "open",
  };
}
