import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import type {
  Prisma,
  VoiceRevocationEventType,
  VoiceRevocationRoomType,
  VoiceRevocationStatus,
} from "@prisma/client";
import { lockUidList, txIsBlockedEitherWay } from "../common/pair-locks";
import {
  checkAdmissionEligibilityUnderLocks,
  txCreateAllActiveParent,
  txCreateBlockVoiceRevocations,
  txCreateDuoRevocationEvent,
  type AdmissionEligibilityResult,
} from "../common/voice-revocation-tx";
import { PrismaService } from "../database/prisma.service";
import { VOICE_REVOCATION_RETENTION_DAYS } from "./voice.constants";
import type {
  VoiceAuditEventInput,
  VoiceDuoEpochInfo,
  VoiceRevocationOutboxRecord,
} from "./voice.types";

function mapOutboxRow(row: {
  id: string;
  parentEventId: string | null;
  expansionComplete: boolean;
  eventId: string;
  eventType: VoiceRevocationEventType;
  roomType: VoiceRevocationRoomType;
  roomRef: string;
  oldEpoch: number;
  targetEpoch: number;
  targetUids: string[];
  removedUids: string[];
  status: VoiceRevocationStatus;
  attempts: number;
  nextAttemptAt: Date;
  lockedUntil: Date | null;
  leaseToken: string | null;
  lastError: string | null;
  createdAt: Date;
  completedAt: Date | null;
}): VoiceRevocationOutboxRecord {
  return { ...row };
}

export interface VoiceUserEligibilitySnapshot {
  uid: string;
  nickname: string | null;
  emailVerifiedAt: Date | null;
  suspendedAt: Date | null;
  suspendedUntil: Date | null;
  restrictedScope: string | null;
  restrictedUntil: Date | null;
}

@Injectable()
export class PrismaVoiceRepository {
  constructor(private readonly prisma: PrismaService) {}

  async runInSerializedTransaction<T>(
    uids: readonly string[],
    fn: (tx: Prisma.TransactionClient, lockedUids: string[]) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      const lockedUids = await lockUidList(tx, uids);
      return fn(tx, lockedUids);
    });
  }

  async checkAdmissionEligibilityUnderLocks(
    tx: Prisma.TransactionClient,
    input: { resultingSeatUids: readonly string[]; sessionId?: string; now: Date },
  ): Promise<AdmissionEligibilityResult> {
    return checkAdmissionEligibilityUnderLocks(tx, input);
  }

  async getDuoWithEpoch(duoId: string): Promise<VoiceDuoEpochInfo | null> {
    const row = await this.prisma.duoRelationship.findUnique({
      where: { id: duoId },
      select: {
        id: true,
        userLowUid: true,
        userHighUid: true,
        voiceEpoch: true,
        active: true,
      },
    });
    if (!row) return null;
    return {
      duoId: row.id,
      userLowUid: row.userLowUid,
      userHighUid: row.userHighUid,
      voiceEpoch: row.voiceEpoch,
      active: row.active,
    };
  }

  async txGetDuoWithEpochForUpdate(
    tx: Prisma.TransactionClient,
    duoId: string,
  ): Promise<VoiceDuoEpochInfo | null> {
    const rows = await tx.$queryRaw<
      Array<{
        id: string;
        user_low_uid: string;
        user_high_uid: string;
        voice_epoch: number;
        active: boolean;
      }>
    >`
      SELECT "id", "user_low_uid", "user_high_uid", "voice_epoch", "active"
      FROM "duo_relationships"
      WHERE "id" = ${duoId}::uuid
      FOR UPDATE
    `;
    const row = rows[0];
    if (!row) return null;
    return {
      duoId: row.id,
      userLowUid: row.user_low_uid,
      userHighUid: row.user_high_uid,
      voiceEpoch: row.voice_epoch,
      active: row.active,
    };
  }

  async txGetUsersForVoice(
    tx: Prisma.TransactionClient,
    uids: readonly string[],
  ): Promise<VoiceUserEligibilitySnapshot[]> {
    return tx.user.findMany({
      where: { uid: { in: [...uids] } },
      select: {
        uid: true,
        nickname: true,
        emailVerifiedAt: true,
        suspendedAt: true,
        suspendedUntil: true,
        restrictedScope: true,
        restrictedUntil: true,
      },
    });
  }

  async txIsBlockedPair(
    tx: Prisma.TransactionClient,
    uidA: string,
    uidB: string,
  ): Promise<boolean> {
    return txIsBlockedEitherWay(tx, uidA, uidB);
  }

  async isBlockedPairNonLocking(uidA: string, uidB: string): Promise<boolean> {
    return txIsBlockedEitherWay(this.prisma, uidA, uidB);
  }

  async txHasActiveDuoSlot(
    tx: Prisma.TransactionClient,
    duoId: string,
    uidLow: string,
    uidHigh: string,
  ): Promise<boolean> {
    const count = await tx.duoActiveSlot.count({
      where: { duoId, userUid: { in: [uidLow, uidHigh] } },
    });
    return count === 2;
  }

  /**
   * Fails closed if ANY unresolved revocation exists for:
   *  - the specific `(roomType, roomRef)`
   *  - any `all_active` parent matching a participant (exact containment for pair `player_blocked`)
   *  - any unresolved child intersecting any participant UID
   */
  async txHasUnresolvedRevocation(
    tx: Prisma.TransactionClient,
    input: {
      roomType: "duo" | "room";
      roomRef: string;
      participantUids: readonly string[];
    },
  ): Promise<boolean> {
    const seats = [...new Set(input.participantUids.filter(Boolean))];
    if (seats.length === 0) return false;
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id"
      FROM "voice_revocation_outbox"
      WHERE ("status" IN ('pending', 'processing', 'failed') OR "expansion_complete" = false)
        AND (
          ("room_type" = ${input.roomType}::"VoiceRevocationRoomType" AND "room_ref" = ${input.roomRef})
          OR (
            "room_type" = 'all_active'::"VoiceRevocationRoomType"
            AND "target_uids" && ${seats}::varchar(12)[]
            AND "target_uids" <@ ${seats}::varchar(12)[]
          )
          OR (
            "room_type" IN ('duo'::"VoiceRevocationRoomType", 'room'::"VoiceRevocationRoomType")
            AND "target_uids" && ${seats}::varchar(12)[]
          )
        )
      LIMIT 1
    `;
    return rows.length > 0;
  }

  async hasUnresolvedRevocationNonLocking(input: {
    roomType: "duo" | "room";
    roomRef: string;
    participantUids: readonly string[];
  }): Promise<boolean> {
    return this.txHasUnresolvedRevocation(this.prisma, input);
  }

  async findUsersForVoice(uids: readonly string[]): Promise<VoiceUserEligibilitySnapshot[]> {
    return this.txGetUsersForVoice(this.prisma, uids);
  }

  async createBlockVoiceRevocations(input: {
    uidA: string;
    uidB: string;
    activeDuoId: string | null;
    now: Date;
  }) {
    return this.prisma.$transaction(async (tx) => {
      await lockUidList(tx, [input.uidA, input.uidB]);
      return txCreateBlockVoiceRevocations(tx, input);
    });
  }

  async createAllActiveParent(input: {
    eventType: "account_suspended" | "voice_restricted" | "session_revoked";
    targetUid: string;
    now: Date;
  }): Promise<{ id: string; eventId: string }> {
    return this.prisma.$transaction(async (tx) => {
      await lockUidList(tx, [input.targetUid]);
      return txCreateAllActiveParent(tx, input);
    });
  }

  async suspendUserAccountAndRevokeVoice(input: {
    targetUid: string;
    reason: string;
    until: Date | null;
    now: Date;
  }): Promise<{ parentId: string; eventId: string }> {
    return this.prisma.$transaction(async (tx) => {
      await lockUidList(tx, [input.targetUid]);
      const user = await tx.user.update({
        where: { uid: input.targetUid },
        data: {
          suspendedAt: input.now,
          suspendedUntil: input.until,
          suspensionReason: input.reason,
        },
        select: { id: true },
      });
      await tx.session.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: input.now },
      });
      const parent = await txCreateAllActiveParent(tx, {
        eventType: "account_suspended",
        targetUid: input.targetUid,
        now: input.now,
      });
      return { parentId: parent.id, eventId: parent.eventId };
    });
  }

  async restrictUserVoiceAndRevoke(input: {
    targetUid: string;
    scope: "voice" | "chat_and_voice";
    reason: string;
    until: Date | null;
    now: Date;
  }): Promise<{ parentId: string; eventId: string }> {
    return this.prisma.$transaction(async (tx) => {
      await lockUidList(tx, [input.targetUid]);
      await tx.user.update({
        where: { uid: input.targetUid },
        data: {
          restrictedScope: input.scope,
          restrictedUntil: input.until,
          restrictionReason: input.reason,
        },
      });
      const parent = await txCreateAllActiveParent(tx, {
        eventType: "voice_restricted",
        targetUid: input.targetUid,
        now: input.now,
      });
      return { parentId: parent.id, eventId: parent.eventId };
    });
  }

  /**
   * Idempotently persists a Redis-embedded room revocation intent into PostgreSQL.
   * Uses `ON CONFLICT DO NOTHING` so worker retries / restarts never duplicate rows
   * or overwrite an existing `parent_event_id`.
   */
  async upsertRoomIntentToOutbox(input: {
    parentEventId?: string | null;
    eventId: string;
    eventType: VoiceRevocationEventType;
    roomRef: string;
    oldEpoch: number;
    targetEpoch: number;
    targetUids: readonly string[];
    now: Date;
  }): Promise<VoiceRevocationOutboxRecord> {
    const sortedTargets = [...new Set(input.targetUids)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    if (input.parentEventId) {
      const existingByParent = await this.prisma.voiceRevocationOutbox.findFirst({
        where: {
          parentEventId: input.parentEventId,
          roomType: "room",
          roomRef: input.roomRef,
        },
      });
      if (existingByParent) return mapOutboxRow(existingByParent);
    }

    await this.prisma.voiceRevocationOutbox.createMany({
      data: [
        {
          parentEventId: input.parentEventId ?? null,
          expansionComplete: true,
          eventId: input.eventId,
          eventType: input.eventType,
          roomType: "room",
          roomRef: input.roomRef,
          oldEpoch: input.oldEpoch,
          targetEpoch: input.targetEpoch,
          targetUids: sortedTargets,
          removedUids: [],
          status: "pending",
          attempts: 0,
          nextAttemptAt: input.now,
        },
      ],
      skipDuplicates: true,
    });

    const row = input.parentEventId
      ? await this.prisma.voiceRevocationOutbox.findFirstOrThrow({
          where: {
            OR: [
              { eventId: input.eventId },
              {
                parentEventId: input.parentEventId,
                roomType: "room",
                roomRef: input.roomRef,
              },
            ],
          },
        })
      : await this.prisma.voiceRevocationOutbox.findUniqueOrThrow({
          where: { eventId: input.eventId },
        });
    return mapOutboxRow(row);
  }

  async lookupExistingChild(
    parentEventId: string,
    roomType: "duo" | "room",
    roomRef: string,
  ): Promise<VoiceRevocationOutboxRecord | null> {
    const row = await this.prisma.voiceRevocationOutbox.findFirst({
      where: { parentEventId, roomType, roomRef },
    });
    return row ? mapOutboxRow(row) : null;
  }

  async findActiveDuoIdsForUser(uid: string): Promise<string[]> {
    const rows = await this.prisma.duoActiveSlot.findMany({
      where: { userUid: uid },
      select: { duoId: true },
    });
    return rows.map((r) => r.duoId);
  }

  /**
   * Lookup-before-mutate idempotent Duo child creation for an `all_active` parent.
   * Re-checks `UNIQUE(parent_event_id, 'duo', duoId)` under L1 pair lock BEFORE bumping `voice_epoch`.
   */
  async createDuoChildForParentAtomic(input: {
    parentEventId: string;
    eventType: "duo_ended" | "player_blocked" | "account_suspended" | "voice_restricted";
    duoId: string;
    now: Date;
  }): Promise<{ created: boolean; record: VoiceRevocationOutboxRecord | null }> {
    const duoMeta = await this.prisma.duoRelationship.findUnique({
      where: { id: input.duoId },
      select: { userLowUid: true, userHighUid: true },
    });
    if (!duoMeta) return { created: false, record: null };

    return this.prisma.$transaction(async (tx) => {
      await lockUidList(tx, [duoMeta.userLowUid, duoMeta.userHighUid]);
      const existing = await tx.voiceRevocationOutbox.findFirst({
        where: {
          parentEventId: input.parentEventId,
          roomType: "duo",
          roomRef: input.duoId,
        },
      });
      if (existing) {
        return { created: false, record: mapOutboxRow(existing) };
      }
      const created = await txCreateDuoRevocationEvent(tx, {
        duoId: input.duoId,
        eventType: input.eventType,
        targetUids: [duoMeta.userLowUid, duoMeta.userHighUid],
        parentEventId: input.parentEventId,
        now: input.now,
      });
      if (!created) return { created: false, record: null };
      const row = await tx.voiceRevocationOutbox.findUniqueOrThrow({
        where: { id: created.outboxId },
      });
      return { created: true, record: mapOutboxRow(row) };
    });
  }

  /** Atomically claims due `voice_revocation_outbox` rows using `FOR UPDATE SKIP LOCKED`. */
  async claimDueRevocationEvents(input: {
    limit: number;
    leaseMs: number;
    now: Date;
    roomTypeFilter?: "all_active" | "child";
  }): Promise<VoiceRevocationOutboxRecord[]> {
    const lockedUntil = new Date(input.now.getTime() + input.leaseMs);
    const leaseToken = randomUUID();

    return this.prisma.$transaction(async (tx) => {
      const candidates =
        input.roomTypeFilter === "all_active"
          ? await tx.$queryRaw<Array<{ id: string }>>`
              SELECT "id"
              FROM "voice_revocation_outbox"
              WHERE "room_type" = 'all_active'::"VoiceRevocationRoomType"
                AND (
                  ("status" = 'pending'::"VoiceRevocationStatus" AND "next_attempt_at" <= ${input.now})
                  OR ("status" = 'processing'::"VoiceRevocationStatus" AND "locked_until" <= ${input.now})
                )
              ORDER BY "next_attempt_at" ASC, "created_at" ASC
              LIMIT ${input.limit}
              FOR UPDATE SKIP LOCKED
            `
          : input.roomTypeFilter === "child"
            ? await tx.$queryRaw<Array<{ id: string }>>`
                SELECT "id"
                FROM "voice_revocation_outbox"
                WHERE "room_type" IN ('duo'::"VoiceRevocationRoomType", 'room'::"VoiceRevocationRoomType")
                  AND (
                    ("status" = 'pending'::"VoiceRevocationStatus" AND "next_attempt_at" <= ${input.now})
                    OR ("status" = 'processing'::"VoiceRevocationStatus" AND "locked_until" <= ${input.now})
                  )
                ORDER BY "next_attempt_at" ASC, "created_at" ASC
                LIMIT ${input.limit}
                FOR UPDATE SKIP LOCKED
              `
            : await tx.$queryRaw<Array<{ id: string }>>`
                SELECT "id"
                FROM "voice_revocation_outbox"
                WHERE (
                  ("status" = 'pending'::"VoiceRevocationStatus" AND "next_attempt_at" <= ${input.now})
                  OR ("status" = 'processing'::"VoiceRevocationStatus" AND "locked_until" <= ${input.now})
                )
                ORDER BY "next_attempt_at" ASC, "created_at" ASC
                LIMIT ${input.limit}
                FOR UPDATE SKIP LOCKED
              `;

      if (candidates.length === 0) return [];
      const ids = candidates.map((c) => c.id);

      const claimed = await tx.$queryRaw<Array<{
        id: string;
        parent_event_id: string | null;
        expansion_complete: boolean;
        event_id: string;
        event_type: VoiceRevocationEventType;
        room_type: VoiceRevocationRoomType;
        room_ref: string;
        old_epoch: number;
        target_epoch: number;
        target_uids: string[];
        removed_uids: string[];
        status: VoiceRevocationStatus;
        attempts: number;
        next_attempt_at: Date;
        locked_until: Date | null;
        lease_token: string | null;
        last_error: string | null;
        created_at: Date;
        completed_at: Date | null;
      }>>`
        UPDATE "voice_revocation_outbox"
        SET "status" = 'processing'::"VoiceRevocationStatus",
            "locked_until" = ${lockedUntil},
            "lease_token" = ${leaseToken}::uuid
        WHERE "id" = ANY(${ids}::uuid[])
        RETURNING *
      `;

      return claimed.map((r) => ({
        id: r.id,
        parentEventId: r.parent_event_id,
        expansionComplete: r.expansion_complete,
        eventId: r.event_id,
        eventType: r.event_type,
        roomType: r.room_type,
        roomRef: r.room_ref,
        oldEpoch: r.old_epoch,
        targetEpoch: r.target_epoch,
        targetUids: r.target_uids,
        removedUids: r.removed_uids,
        status: r.status,
        attempts: r.attempts,
        nextAttemptAt: r.next_attempt_at,
        lockedUntil: r.locked_until,
        leaseToken: r.lease_token,
        lastError: r.last_error,
        createdAt: r.created_at,
        completedAt: r.completed_at,
      }));
    });
  }

  async markParticipantRemoved(
    id: string,
    leaseToken: string,
    uid: string,
  ): Promise<boolean> {
    const res = await this.prisma.$executeRaw`
      UPDATE "voice_revocation_outbox"
      SET "removed_uids" = CASE
        WHEN ${uid}::varchar(12) = ANY("removed_uids") THEN "removed_uids"
        ELSE array_append("removed_uids", ${uid}::varchar(12))
      END
      WHERE "id" = ${id}::uuid
        AND "status" = 'processing'::"VoiceRevocationStatus"
        AND "lease_token" = ${leaseToken}::uuid
    `;
    return res === 1;
  }

  async markRevocationCompleted(
    id: string,
    leaseToken: string,
    now: Date,
  ): Promise<boolean> {
    const res = await this.prisma.voiceRevocationOutbox.updateMany({
      where: { id, status: "processing", leaseToken },
      data: {
        status: "completed",
        completedAt: now,
        lockedUntil: null,
        leaseToken: null,
        lastError: null,
      },
    });
    return res.count === 1;
  }

  async markRevocationRetry(input: {
    id: string;
    leaseToken: string;
    incrementAttempts: boolean;
    nextAttemptAt: Date;
    errorMessage: string;
    maxAttempts: number;
  }): Promise<"pending" | "failed" | "stale_lease"> {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.voiceRevocationOutbox.findFirst({
        where: { id: input.id, status: "processing", leaseToken: input.leaseToken },
        select: { id: true, attempts: true },
      });
      if (!row) return "stale_lease";
      const nextAttempts = input.incrementAttempts ? row.attempts + 1 : row.attempts;
      const exhausted = input.incrementAttempts && nextAttempts >= input.maxAttempts;
      await tx.voiceRevocationOutbox.update({
        where: { id: row.id },
        data: {
          attempts: nextAttempts,
          status: exhausted ? "failed" : "pending",
          nextAttemptAt: input.nextAttemptAt,
          lockedUntil: null,
          leaseToken: null,
          lastError: input.errorMessage.slice(0, 240),
        },
      });
      return exhausted ? "failed" : "pending";
    });
  }

  async markParentExpansionComplete(
    parentId: string,
    leaseToken: string,
    now: Date,
  ): Promise<"completed" | "waiting_children" | "stale_lease"> {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string; lease_token: string | null }>>`
        SELECT "id", "lease_token"
        FROM "voice_revocation_outbox"
        WHERE "id" = ${parentId}::uuid
        FOR UPDATE
      `;
      const row = locked[0];
      if (!row || row.lease_token !== leaseToken) return "stale_lease";

      const unresolvedChildren = await tx.voiceRevocationOutbox.count({
        where: {
          parentEventId: parentId,
          status: { in: ["pending", "processing", "failed"] },
        },
      });

      if (unresolvedChildren === 0) {
        await tx.voiceRevocationOutbox.update({
          where: { id: parentId },
          data: {
            expansionComplete: true,
            status: "completed",
            completedAt: now,
            lockedUntil: null,
            leaseToken: null,
            lastError: null,
          },
        });
        return "completed";
      }

      await tx.voiceRevocationOutbox.update({
        where: { id: parentId },
        data: {
          expansionComplete: true,
          status: "pending",
          nextAttemptAt: new Date(now.getTime() + 1_000),
          lockedUntil: null,
          leaseToken: null,
        },
      });
      return "waiting_children";
    });
  }

  async tryCompleteParent(parentId: string, now: Date): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{ id: string; expansion_complete: boolean; status: VoiceRevocationStatus }>
      >`
        SELECT "id", "expansion_complete", "status"
        FROM "voice_revocation_outbox"
        WHERE "id" = ${parentId}::uuid
        FOR UPDATE
      `;
      const row = locked[0];
      if (!row || !row.expansion_complete || row.status === "completed") return false;
      const unresolved = await tx.voiceRevocationOutbox.count({
        where: {
          parentEventId: parentId,
          status: { in: ["pending", "processing", "failed"] },
        },
      });
      if (unresolved > 0) return false;
      await tx.voiceRevocationOutbox.update({
        where: { id: parentId },
        data: {
          status: "completed",
          completedAt: now,
          lockedUntil: null,
          leaseToken: null,
          lastError: null,
        },
      });
      return true;
    });
  }

  /**
   * Admin manual replay for `failed` (or stale `pending`/`processing`) revocations.
   * Strictly refuses `completed` rows so already-completed epochs are never re-mutated.
   * Preserves immutable `old_epoch`, `target_epoch`, `target_uids`, and `removed_uids`.
   */
  async replayFailedRevocation(
    eventId: string,
    now: Date,
  ): Promise<
    | { ok: true; record: VoiceRevocationOutboxRecord }
    | { ok: false; reason: "not_found" | "already_completed" }
  > {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.voiceRevocationOutbox.findUnique({ where: { eventId } });
      if (!existing) return { ok: false, reason: "not_found" };
      if (existing.status === "completed") return { ok: false, reason: "already_completed" };

      const updated = await tx.voiceRevocationOutbox.update({
        where: { id: existing.id },
        data: {
          status: "pending",
          attempts: 0,
          nextAttemptAt: now,
          lockedUntil: null,
          leaseToken: null,
          lastError: null,
        },
      });
      return { ok: true, record: mapOutboxRow(updated) };
    });
  }

  async findOutboxByEventId(eventId: string): Promise<VoiceRevocationOutboxRecord | null> {
    const row = await this.prisma.voiceRevocationOutbox.findUnique({ where: { eventId } });
    return row ? mapOutboxRow(row) : null;
  }

  async recordVoiceAuditEvent(
    input: VoiceAuditEventInput,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const client = tx ?? this.prisma;
    await client.voiceAuditEvent.create({
      data: {
        actorUid: input.actorUid,
        roomType: input.roomType,
        roomRef: input.roomRef,
        roomEpoch: input.roomEpoch,
        eventType: input.eventType,
        requestId: input.requestId,
        metadata: input.metadata as Prisma.InputJsonValue | undefined,
        createdAt: input.createdAt ?? new Date(),
      },
    });
  }

  /**
   * 30-day retention pruner:
   *  - NEVER deletes a completed child while its parent has `expansion_complete = false`,
   *    is unresolved (`pending`/`processing`/`failed`), OR `completed_at > cutoff`.
   *  - Deletes eligible children BEFORE deleting eligible parents (`ON DELETE RESTRICT`).
   */
  async pruneCompletedRevocations(now = new Date()): Promise<{
    deletedChildren: number;
    deletedParents: number;
  }> {
    const cutoff = new Date(now.getTime() - VOICE_REVOCATION_RETENTION_DAYS * 24 * 60 * 60 * 1_000);

    const deletedChildren = await this.prisma.$executeRaw`
      DELETE FROM "voice_revocation_outbox" c
      WHERE c."status" = 'completed'::"VoiceRevocationStatus"
        AND c."room_type" IN ('duo'::"VoiceRevocationRoomType", 'room'::"VoiceRevocationRoomType")
        AND c."completed_at" < ${cutoff}
        AND (
          c."parent_event_id" IS NULL
          OR EXISTS (
            SELECT 1 FROM "voice_revocation_outbox" p
            WHERE p."id" = c."parent_event_id"
              AND p."expansion_complete" = true
              AND p."status" = 'completed'::"VoiceRevocationStatus"
              AND p."completed_at" < ${cutoff}
          )
        )
    `;

    const deletedParents = await this.prisma.$executeRaw`
      DELETE FROM "voice_revocation_outbox" p
      WHERE p."status" = 'completed'::"VoiceRevocationStatus"
        AND p."room_type" = 'all_active'::"VoiceRevocationRoomType"
        AND p."expansion_complete" = true
        AND p."completed_at" < ${cutoff}
        AND NOT EXISTS (
          SELECT 1 FROM "voice_revocation_outbox" c
          WHERE c."parent_event_id" = p."id"
        )
    `;

    return {
      deletedChildren: Number(deletedChildren),
      deletedParents: Number(deletedParents),
    };
  }
}
