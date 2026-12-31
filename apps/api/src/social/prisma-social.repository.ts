import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { AvatarConfigDTO } from "@duoverse/contracts";
import { getAdultBirthDateCutoffUtc, isMinorUtc } from "../auth/crypto.util";
import {
  lockUidPair,
  txIsBlockedEitherWay,
  txSuppressPendingOutboxForPair,
} from "../common/pair-locks";
import {
  txCreateBlockVoiceRevocations,
  txCreateDuoRevocationEvent,
} from "../common/voice-revocation-tx";
import { PrismaService } from "../database/prisma.service";
import { encodeCursor, type KeysetCursor, orderUidPair } from "./social.constants";
import type {
  AcceptDuoResult,
  AcceptFriendResult,
  CreateDuoRequestResult,
  CreateFriendRequestResult,
  DuoRecord,
  DuoRequestRecord,
  FriendRequestRecord,
  MarkReadResult,
  NotificationRecord,
  PrivacySettingsRecord,
  ReportRecord,
  SocialAuditInput,
  SocialRepository,
  SocialUserRecord,
  SubmitReportAtomicResult,
} from "./social.types";
import { DEFAULT_PRIVACY_SETTINGS } from "./social.types";

type TxClient = Prisma.TransactionClient;

/** Sentinel thrown inside `$transaction` to force full DB rollback on slot PK conflict. */
export class DuoSlotConflictError extends Error {
  constructor() {
    super("DUO_SLOT_CONFLICT");
    this.name = "DuoSlotConflictError";
  }
}

function isPrismaUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function mapUser(row: {
  id: string;
  uid: string;
  nickname: string | null;
  bio: string;
  coverId: string;
  avatarJson: unknown;
  level: number;
  birthDate?: Date;
  suspendedAt: Date | null;
  suspendedUntil: Date | null;
}): SocialUserRecord {
  return {
    ...row,
    avatarJson: row.avatarJson as AvatarConfigDTO | null,
  };
}

export { lockUidPair, txIsBlockedEitherWay };

@Injectable()
export class PrismaSocialRepository implements SocialRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findUserByUid(uid: string) {
    const row = await this.prisma.user.findUnique({ where: { uid } });
    return row ? mapUser(row) : null;
  }

  async findUsersByUids(uids: string[]) {
    if (uids.length === 0) return [];
    const rows = await this.prisma.user.findMany({ where: { uid: { in: uids } } });
    return rows.map(mapUser);
  }

  async searchEligibleUsers(input: {
    actorUid: string;
    query: string;
    limit: number;
    now: Date;
  }) {
    const rows = await this.prisma.user.findMany({
      where: {
        uid: { not: input.actorUid },
        nickname: { contains: input.query, mode: "insensitive" },
        // Server-side minor cap: accounts aged < 18 are never discoverable by nickname.
        birthDate: { lte: getAdultBirthDateCutoffUtc(input.now) },
        // Consistent suspension check: exclude active/permanent suspensions, allow expired ones.
        OR: [{ suspendedAt: null }, { suspendedUntil: { lte: input.now } }],
        // Apply privacy & bidirectional block exclusions BEFORE `take: limit`.
        AND: [
          {
            OR: [
              { privacySettings: { is: null } },
              { privacySettings: { is: { findableByNickname: true } } },
            ],
          },
          { blocksInitiated: { none: { blockedUid: input.actorUid } } },
          { blocksReceived: { none: { blockerUid: input.actorUid } } },
        ],
      },
      orderBy: [{ nickname: "asc" }, { uid: "asc" }],
      take: input.limit,
    });
    return rows.map(mapUser);
  }

  async getPrivacySettings(userUid: string): Promise<PrivacySettingsRecord> {
    const row = await this.prisma.userPrivacySettings.findUnique({ where: { userUid } });
    return row ?? DEFAULT_PRIVACY_SETTINGS(userUid);
  }

  async upsertPrivacySettings(
    userUid: string,
    patch: Partial<Omit<PrivacySettingsRecord, "userUid">>,
  ): Promise<PrivacySettingsRecord> {
    const defaults = DEFAULT_PRIVACY_SETTINGS(userUid);
    return this.prisma.userPrivacySettings.upsert({
      where: { userUid },
      create: {
        userUid,
        findableByNickname: patch.findableByNickname ?? defaults.findableByNickname,
        friendRequestPolicy: patch.friendRequestPolicy ?? defaults.friendRequestPolicy,
        showOnlineStatus: patch.showOnlineStatus ?? defaults.showOnlineStatus,
        readReceipts: patch.readReceipts ?? defaults.readReceipts,
        notifyRequests: patch.notifyRequests ?? defaults.notifyRequests,
        notifyInvites: patch.notifyInvites ?? defaults.notifyInvites,
        notifyMessages: patch.notifyMessages ?? defaults.notifyMessages,
        notifyAnnouncements: patch.notifyAnnouncements ?? defaults.notifyAnnouncements,
      },
      update: patch,
    });
  }

  async isBlockedEitherWay(uidA: string, uidB: string): Promise<boolean> {
    const hit = await this.prisma.blockRelationship.findFirst({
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

  async listBlockedUids(blockerUid: string): Promise<string[]> {
    const rows = await this.prisma.blockRelationship.findMany({
      where: { blockerUid },
      select: { blockedUid: true },
    });
    return rows.map((r) => r.blockedUid);
  }

  private async txApplyBlockAndCleanup(
    tx: TxClient,
    blockerUid: string,
    blockedUid: string,
    now: Date,
    cooldownUntil: Date,
  ): Promise<boolean> {
    const [low, high] = orderUidPair(blockerUid, blockedUid);
    try {
      await tx.blockRelationship.create({ data: { blockerUid, blockedUid } });
    } catch (error) {
      if (isPrismaUniqueViolation(error)) return false;
      throw error;
    }

    await tx.friendship.deleteMany({ where: { userLowUid: low, userHighUid: high } });
    await tx.friendRequest.updateMany({
      where: {
        status: "pending",
        OR: [
          { senderUid: blockerUid, recipientUid: blockedUid },
          { senderUid: blockedUid, recipientUid: blockerUid },
        ],
      },
      data: { status: "cancelled", resolvedAt: now },
    });
    await tx.duoRequest.updateMany({
      where: {
        status: "pending",
        OR: [
          { senderUid: blockerUid, recipientUid: blockedUid },
          { senderUid: blockedUid, recipientUid: blockerUid },
        ],
      },
      data: { status: "cancelled", resolvedAt: now },
    });
    const activeDuo = await tx.duoRelationship.findFirst({
      where: { userLowUid: low, userHighUid: high, active: true },
    });
    // Authoritative M13 Section 4 Op #6:
    // Insert `all_active` parent FIRST (`expansion_complete = false`), and if an active Duo exists,
    // lock `duo_relationships FOR UPDATE`, bump `voice_epoch` once, and insert parent-linked Duo child.
    await txCreateBlockVoiceRevocations(tx, {
      uidA: blockerUid,
      uidB: blockedUid,
      activeDuoId: activeDuo?.id ?? null,
      now,
    });
    if (activeDuo) {
      await tx.duoRelationship.update({
        where: { id: activeDuo.id },
        data: { active: false, endedAt: now, endedByUid: blockerUid },
      });
      await tx.duoActiveSlot.deleteMany({ where: { duoId: activeDuo.id } });
      for (const uid of [low, high]) {
        await tx.duoCooldown.upsert({
          where: { userUid: uid },
          create: { userUid: uid, cooldownUntil },
          update: { cooldownUntil },
        });
      }
    }
    // Preserve historical notifications (e.g. friend_accepted, announcements, moderation).
    // Remove only actionable requests and invitations between the two players.
    await tx.notification.deleteMany({
      where: {
        type: { in: ["friend_request", "room_invite"] },
        OR: [
          { recipientUid: blockerUid, actorUid: blockedUid },
          { recipientUid: blockedUid, actorUid: blockerUid },
        ],
      },
    });
    // Authoritative M13 Section 4 Op #6 (L1 already held -> L2 -> L3 -> L4):
    // Transactionally suppress pending/processing/failed message delivery outbox rows
    // and clear lease_token, delivery_attempt_id, and locked_until atomically.
    await txSuppressPendingOutboxForPair(tx, low, high, now);
    return true;
  }

  async findConversationIdForPair(uidA: string, uidB: string): Promise<string | null> {
    const [low, high] = orderUidPair(uidA, uidB);
    const conv = await this.prisma.conversation.findUnique({
      where: { userLowUid_userHighUid: { userLowUid: low, userHighUid: high } },
      select: { id: true },
    });
    return conv?.id ?? null;
  }

  async createBlockAndCleanup(
    blockerUid: string,
    blockedUid: string,
    now: Date,
    cooldownUntil: Date,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await lockUidPair(tx, blockerUid, blockedUid);
      return this.txApplyBlockAndCleanup(tx, blockerUid, blockedUid, now, cooldownUntil);
    });
  }

  async deleteBlock(blockerUid: string, blockedUid: string): Promise<boolean> {
    // Locked inside transaction to linearize cleanly with concurrent block/friend-request ops.
    // Unblocking NEVER restores prior friendships or cancelled requests.
    return this.prisma.$transaction(async (tx) => {
      await lockUidPair(tx, blockerUid, blockedUid);
      const res = await tx.blockRelationship.deleteMany({
        where: { blockerUid, blockedUid },
      });
      return res.count > 0;
    });
  }

  async areFriends(uidA: string, uidB: string): Promise<boolean> {
    const [low, high] = orderUidPair(uidA, uidB);
    const hit = await this.prisma.friendship.findUnique({
      where: { userLowUid_userHighUid: { userLowUid: low, userHighUid: high } },
      select: { id: true },
    });
    return hit !== null;
  }

  async listFriendUids(userUid: string): Promise<string[]> {
    const rows = await this.prisma.friendship.findMany({
      where: { OR: [{ userLowUid: userUid }, { userHighUid: userUid }] },
    });
    return rows.map((r) => (r.userLowUid === userUid ? r.userHighUid : r.userLowUid));
  }

  async removeFriendshipAndDuo(
    uidA: string,
    uidB: string,
    actorUid: string,
    now: Date,
    cooldownUntil: Date,
  ): Promise<boolean> {
    const [low, high] = orderUidPair(uidA, uidB);
    return this.prisma.$transaction(async (tx) => {
      await lockUidPair(tx, uidA, uidB);
      const deleted = await tx.friendship.deleteMany({
        where: { userLowUid: low, userHighUid: high },
      });
      if (deleted.count === 0) return false;
      await tx.duoRequest.updateMany({
        where: {
          status: "pending",
          OR: [
            { senderUid: low, recipientUid: high },
            { senderUid: high, recipientUid: low },
          ],
        },
        data: { status: "cancelled", resolvedAt: now },
      });
      const activeDuo = await tx.duoRelationship.findFirst({
        where: { userLowUid: low, userHighUid: high, active: true },
      });
      if (activeDuo) {
        await txCreateDuoRevocationEvent(tx, {
          duoId: activeDuo.id,
          eventType: "duo_ended",
          targetUids: [low, high],
          now,
        });
        await tx.duoRelationship.update({
          where: { id: activeDuo.id },
          data: { active: false, endedAt: now, endedByUid: actorUid },
        });
        await tx.duoActiveSlot.deleteMany({ where: { duoId: activeDuo.id } });
        for (const uid of [low, high]) {
          await tx.duoCooldown.upsert({
            where: { userUid: uid },
            create: { userUid: uid, cooldownUntil },
            update: { cooldownUntil },
          });
        }
      }
      return true;
    });
  }

  async findPendingFriendRequestBetween(uidA: string, uidB: string): Promise<FriendRequestRecord | null> {
    return this.prisma.friendRequest.findFirst({
      where: {
        status: "pending",
        OR: [
          { senderUid: uidA, recipientUid: uidB },
          { senderUid: uidB, recipientUid: uidA },
        ],
      },
    });
  }

  async findFriendRequestById(id: string): Promise<FriendRequestRecord | null> {
    return this.prisma.friendRequest.findUnique({ where: { id } });
  }

  async listFriendRequests(userUid: string, direction: "incoming" | "outgoing"): Promise<FriendRequestRecord[]> {
    return this.prisma.friendRequest.findMany({
      where:
        direction === "incoming"
          ? { recipientUid: userUid, status: "pending" }
          : { senderUid: userUid, status: "pending" },
      orderBy: { createdAt: "desc" },
    });
  }

  async createFriendRequest(
    senderUid: string,
    recipientUid: string,
    now: Date,
  ): Promise<CreateFriendRequestResult> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Acquire canonical pair lock BEFORE reading mutable relationship state.
        await lockUidPair(tx, senderUid, recipientUid);

        if (await txIsBlockedEitherWay(tx, senderUid, recipientUid)) {
          return { ok: false, reason: "blocked" };
        }
        const [low, high] = orderUidPair(senderUid, recipientUid);
        const existingFriend = await tx.friendship.findUnique({
          where: { userLowUid_userHighUid: { userLowUid: low, userHighUid: high } },
          select: { id: true },
        });
        if (existingFriend) {
          return { ok: false, reason: "already_friends" };
        }
        const existingPending = await tx.friendRequest.findFirst({
          where: {
            status: "pending",
            OR: [
              { senderUid, recipientUid },
              { senderUid: recipientUid, recipientUid: senderUid },
            ],
          },
        });
        if (existingPending) {
          return { ok: false, reason: "duplicate_pending", existing: existingPending };
        }
        const [targetUser, targetSettings] = await Promise.all([
          tx.user.findUnique({
            where: { uid: recipientUid },
            select: { birthDate: true },
          }),
          tx.userPrivacySettings.findUnique({
            where: { userUid: recipientUid },
            select: { friendRequestPolicy: true },
          }),
        ]);
        if (
          targetSettings?.friendRequestPolicy === "no_one" ||
          (targetUser && isMinorUtc(targetUser.birthDate, now))
        ) {
          return { ok: false, reason: "requests_disabled" };
        }
        const record = await tx.friendRequest.create({
          data: { senderUid, recipientUid },
        });
        return { ok: true, record };
      });
    } catch (error) {
      if (isPrismaUniqueViolation(error)) {
        return { ok: false, reason: "duplicate_pending" };
      }
      throw error;
    }
  }

  async acceptFriendRequestAtomic(
    requestId: string,
    recipientUid: string,
    now: Date,
  ): Promise<AcceptFriendResult> {
    return this.prisma.$transaction(async (tx) => {
      const initial = await tx.friendRequest.findUnique({ where: { id: requestId } });
      if (!initial || initial.recipientUid !== recipientUid || initial.status !== "pending") {
        return { ok: false, reason: "not_found" };
      }
      await lockUidPair(tx, initial.senderUid, initial.recipientUid);

      if (await txIsBlockedEitherWay(tx, initial.senderUid, initial.recipientUid)) {
        return { ok: false, reason: "blocked" };
      }

      const claimed = await tx.friendRequest.updateMany({
        where: { id: requestId, status: "pending" },
        data: { status: "accepted", resolvedAt: now },
      });
      if (claimed.count !== 1) return { ok: false, reason: "not_found" };

      const [low, high] = orderUidPair(initial.senderUid, initial.recipientUid);
      await tx.friendship.upsert({
        where: { userLowUid_userHighUid: { userLowUid: low, userHighUid: high } },
        create: { userLowUid: low, userHighUid: high },
        update: {},
      });
      await tx.notification.updateMany({
        where: { requestId, readAt: null },
        data: { readAt: now },
      });
      return { ok: true, request: { ...initial, status: "accepted", resolvedAt: now } };
    });
  }

  async acceptMutualFriendRequestAtomic(
    requestId: string,
    senderUid: string,
    recipientUid: string,
    now: Date,
  ): Promise<"accepted" | "not_found" | "blocked"> {
    return this.prisma.$transaction(async (tx) => {
      await lockUidPair(tx, senderUid, recipientUid);
      if (await txIsBlockedEitherWay(tx, senderUid, recipientUid)) {
        return "blocked";
      }
      const claimed = await tx.friendRequest.updateMany({
        where: { id: requestId, status: "pending" },
        data: { status: "accepted", resolvedAt: now },
      });
      if (claimed.count !== 1) return "not_found";
      const [low, high] = orderUidPair(senderUid, recipientUid);
      await tx.friendship.upsert({
        where: { userLowUid_userHighUid: { userLowUid: low, userHighUid: high } },
        create: { userLowUid: low, userHighUid: high },
        update: {},
      });
      await tx.notification.updateMany({
        where: { requestId, readAt: null },
        data: { readAt: now },
      });
      return "accepted";
    });
  }

  async resolveFriendRequest(
    requestId: string,
    expectedActorField: "senderUid" | "recipientUid",
    actorUid: string,
    nextStatus: "declined" | "cancelled",
    now: Date,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const res = await tx.friendRequest.updateMany({
        where: {
          id: requestId,
          status: "pending",
          [expectedActorField]: actorUid,
        },
        data: { status: nextStatus, resolvedAt: now },
      });
      if (res.count !== 1) return false;
      await tx.notification.updateMany({
        where: { requestId, readAt: null },
        data: { readAt: now },
      });
      return true;
    });
  }

  async findActiveDuoForUser(userUid: string): Promise<DuoRecord | null> {
    const slot = await this.prisma.duoActiveSlot.findUnique({
      where: { userUid },
      include: { duo: true },
    });
    return slot?.duo ?? null;
  }

  async getDuoCooldownUntil(userUid: string): Promise<Date | null> {
    const row = await this.prisma.duoCooldown.findUnique({ where: { userUid } });
    return row?.cooldownUntil ?? null;
  }

  async findPendingDuoRequestBetween(uidA: string, uidB: string): Promise<DuoRequestRecord | null> {
    return this.prisma.duoRequest.findFirst({
      where: {
        status: "pending",
        OR: [
          { senderUid: uidA, recipientUid: uidB },
          { senderUid: uidB, recipientUid: uidA },
        ],
      },
    });
  }

  async findDuoRequestById(id: string): Promise<DuoRequestRecord | null> {
    return this.prisma.duoRequest.findUnique({ where: { id } });
  }

  async listPendingDuoRequests(userUid: string): Promise<DuoRequestRecord[]> {
    return this.prisma.duoRequest.findMany({
      where: {
        status: "pending",
        OR: [{ senderUid: userUid }, { recipientUid: userUid }],
      },
      orderBy: { createdAt: "desc" },
    });
  }

  async createDuoRequest(
    senderUid: string,
    recipientUid: string,
    now: Date,
  ): Promise<CreateDuoRequestResult> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Acquire canonical pair lock BEFORE reading mutable relationship state.
        await lockUidPair(tx, senderUid, recipientUid);

        const [low, high] = orderUidPair(senderUid, recipientUid);
        if (await txIsBlockedEitherWay(tx, low, high)) {
          return { ok: false, reason: "blocked" };
        }
        const friendship = await tx.friendship.findUnique({
          where: { userLowUid_userHighUid: { userLowUid: low, userHighUid: high } },
          select: { id: true },
        });
        if (!friendship) {
          return { ok: false, reason: "not_friends" };
        }
        const cooldowns = await tx.duoCooldown.findMany({
          where: { userUid: { in: [low, high] }, cooldownUntil: { gt: now } },
          select: { userUid: true },
        });
        if (cooldowns.length > 0) {
          return { ok: false, reason: "cooldown_active" };
        }
        const existingSlots = await tx.duoActiveSlot.findMany({
          where: { userUid: { in: [low, high] } },
          select: { userUid: true },
        });
        if (existingSlots.some((s) => s.userUid === senderUid)) {
          return { ok: false, reason: "self_has_duo" };
        }
        if (existingSlots.some((s) => s.userUid === recipientUid)) {
          return { ok: false, reason: "target_has_duo" };
        }
        const existingPending = await tx.duoRequest.findFirst({
          where: {
            status: "pending",
            OR: [
              { senderUid: low, recipientUid: high },
              { senderUid: high, recipientUid: low },
            ],
          },
          select: { id: true },
        });
        if (existingPending) {
          return { ok: false, reason: "duplicate_pending" };
        }
        const record = await tx.duoRequest.create({ data: { senderUid, recipientUid } });
        return { ok: true, record };
      });
    } catch (error) {
      if (isPrismaUniqueViolation(error)) {
        return { ok: false, reason: "duplicate_pending" };
      }
      throw error;
    }
  }

  async acceptDuoRequestAtomic(
    requestId: string,
    recipientUid: string,
    now: Date,
  ): Promise<AcceptDuoResult> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const initial = await tx.duoRequest.findUnique({ where: { id: requestId } });
        if (!initial || initial.recipientUid !== recipientUid || initial.status !== "pending") {
          return { ok: false, reason: "not_found" };
        }

        const [low, high] = orderUidPair(initial.senderUid, initial.recipientUid);
        await lockUidPair(tx, low, high);

        // Re-verify ALL invariants inside the locked transaction.
        if (await txIsBlockedEitherWay(tx, low, high)) {
          return { ok: false, reason: "blocked" };
        }
        const friendship = await tx.friendship.findUnique({
          where: { userLowUid_userHighUid: { userLowUid: low, userHighUid: high } },
          select: { id: true },
        });
        if (!friendship) {
          return { ok: false, reason: "not_friends" };
        }

        const cooldowns = await tx.duoCooldown.findMany({
          where: { userUid: { in: [low, high] }, cooldownUntil: { gt: now } },
          select: { userUid: true },
        });
        if (cooldowns.length > 0) {
          return { ok: false, reason: "cooldown_active" };
        }

        const existingSlots = await tx.duoActiveSlot.findMany({
          where: { userUid: { in: [low, high] } },
          select: { userUid: true },
        });
        if (existingSlots.length > 0) {
          return { ok: false, reason: "slot_taken" };
        }

        const claimed = await tx.duoRequest.updateMany({
          where: { id: requestId, status: "pending" },
          data: { status: "accepted", resolvedAt: now },
        });
        if (claimed.count !== 1) return { ok: false, reason: "not_found" };

        const duo = await tx.duoRelationship.create({
          data: { userLowUid: low, userHighUid: high, active: true, streakDays: 0, startedAt: now },
        });

        try {
          // PK constraint on duo_active_slots.user_uid guarantees <= 1 active Duo per player.
          await tx.duoActiveSlot.createMany({
            data: [
              { userUid: low, duoId: duo.id },
              { userUid: high, duoId: duo.id },
            ],
          });
        } catch (error) {
          // Throw sentinel so Prisma ROLLS BACK the entire transaction (never return normally!).
          if (isPrismaUniqueViolation(error)) {
            throw new DuoSlotConflictError();
          }
          throw error;
        }

        await tx.notification.updateMany({
          where: { requestId, readAt: null },
          data: { readAt: now },
        });
        return { ok: true, duo };
      });
    } catch (error) {
      // Catch ONLY the dedicated rollback sentinel outside `$transaction`.
      if (error instanceof DuoSlotConflictError) {
        return { ok: false, reason: "slot_taken" };
      }
      throw error;
    }
  }

  async resolveDuoRequest(
    requestId: string,
    expectedActorField: "senderUid" | "recipientUid",
    actorUid: string,
    nextStatus: "declined" | "cancelled",
    now: Date,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const res = await tx.duoRequest.updateMany({
        where: {
          id: requestId,
          status: "pending",
          [expectedActorField]: actorUid,
        },
        data: { status: nextStatus, resolvedAt: now },
      });
      if (res.count !== 1) return false;
      await tx.notification.updateMany({
        where: { requestId, readAt: null },
        data: { readAt: now },
      });
      return true;
    });
  }

  async endActiveDuo(actorUid: string, now: Date, cooldownUntil: Date): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const slot = await tx.duoActiveSlot.findUnique({
        where: { userUid: actorUid },
        include: { duo: true },
      });
      if (!slot) return false;

      await lockUidPair(tx, slot.duo.userLowUid, slot.duo.userHighUid);

      const currentSlot = await tx.duoActiveSlot.findUnique({
        where: { userUid: actorUid },
        include: { duo: true },
      });
      if (!currentSlot) return false;

      await txCreateDuoRevocationEvent(tx, {
        duoId: currentSlot.duo.id,
        eventType: "duo_ended",
        targetUids: [currentSlot.duo.userLowUid, currentSlot.duo.userHighUid],
        now,
      });
      await tx.duoRelationship.update({
        where: { id: currentSlot.duo.id },
        data: { active: false, endedAt: now, endedByUid: actorUid },
      });
      await tx.duoActiveSlot.deleteMany({ where: { duoId: currentSlot.duo.id } });
      for (const uid of [currentSlot.duo.userLowUid, currentSlot.duo.userHighUid]) {
        await tx.duoCooldown.upsert({
          where: { userUid: uid },
          create: { userUid: uid, cooldownUntil },
          update: { cooldownUntil },
        });
      }
      return true;
    });
  }

  async submitReportAtomic(input: {
    reporterUid: string;
    targetUid: string;
    reason: ReportRecord["reason"];
    note: string;
    alsoBlock: boolean;
    messageIds?: string[];
    dedupeSince: Date;
    now: Date;
    cooldownUntil: Date;
    requestId: string;
  }): Promise<SubmitReportAtomicResult> {
    const [low, high] = orderUidPair(input.reporterUid, input.targetUid);
    const uniqueMessageIds = input.messageIds ? [...new Set(input.messageIds)] : [];

    return this.prisma.$transaction(async (tx) => {
      await lockUidPair(tx, input.reporterUid, input.targetUid);
      const recent = await tx.report.findFirst({
        where: {
          reporterUid: input.reporterUid,
          targetUid: input.targetUid,
          createdAt: { gte: input.dedupeSince },
        },
        select: { id: true },
      });
      if (recent) return { ok: false, reason: "duplicate_recent" };

      let verifiedMessages: Array<{ id: string; conversationId: string; body: string }> = [];
      if (uniqueMessageIds.length > 0) {
        const rows = await tx.message.findMany({
          where: {
            id: { in: uniqueMessageIds },
            conversation: { userLowUid: low, userHighUid: high },
          },
          select: { id: true, conversationId: true, body: true },
        });
        if (rows.length !== uniqueMessageIds.length) {
          return { ok: false, reason: "message_not_found" };
        }
        verifiedMessages = rows;
      }

      const report = await tx.report.create({
        data: {
          reporterUid: input.reporterUid,
          targetUid: input.targetUid,
          reason: input.reason,
          note: input.note,
          createdAt: input.now,
        },
      });
      if (verifiedMessages.length > 0) {
        await tx.reportMessageRef.createMany({
          data: verifiedMessages.map((m) => ({
            reportId: report.id,
            messageId: m.id,
            conversationId: m.conversationId,
            bodySnapshot: m.body,
            createdAt: input.now,
          })),
          skipDuplicates: true,
        });
      }
      await tx.socialAuditEvent.create({
        data: {
          actorUid: input.reporterUid,
          targetUid: input.targetUid,
          eventType: "report_submitted",
          requestId: input.requestId,
          metadata: {
            reason: input.reason,
            alsoBlock: input.alsoBlock,
            messageRefCount: verifiedMessages.length,
          },
          createdAt: input.now,
        },
      });
      if (input.alsoBlock) {
        await this.txApplyBlockAndCleanup(
          tx,
          input.reporterUid,
          input.targetUid,
          input.now,
          input.cooldownUntil,
        );
      }
      return { ok: true, report };
    });
  }

  async listReportsByReporter(reporterUid: string, limit: number, cursor: KeysetCursor | null) {
    const cursorDate = cursor ? new Date(cursor.createdAtIso) : null;
    const rows = await this.prisma.report.findMany({
      where: {
        reporterUid,
        ...(cursor && cursorDate
          ? {
              OR: [
                { createdAt: { lt: cursorDate } },
                { createdAt: cursorDate, id: { lt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
    });
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];
    return {
      items: page,
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
    };
  }

  async createNotification(input: {
    recipientUid: string;
    type: NotificationRecord["type"];
    title: string;
    subtitle: string;
    actorUid?: string | null;
    roomCode?: string | null;
    requestId?: string | null;
    dedupeKey?: string | null;
    now: Date;
  }): Promise<NotificationRecord> {
    if (input.dedupeKey) {
      // Concurrency-safe INSERT ... ON CONFLICT DO NOTHING (avoids Prisma upsert P2002 race).
      await this.prisma.notification.createMany({
        data: [
          {
            recipientUid: input.recipientUid,
            type: input.type,
            title: input.title,
            subtitle: input.subtitle,
            actorUid: input.actorUid ?? null,
            roomCode: input.roomCode ?? null,
            requestId: input.requestId ?? null,
            dedupeKey: input.dedupeKey,
            createdAt: input.now,
          },
        ],
        skipDuplicates: true,
      });
      const existing = await this.prisma.notification.findUnique({
        where: { dedupeKey: input.dedupeKey },
      });
      if (existing) return existing;
    }
    return this.prisma.notification.create({
      data: {
        recipientUid: input.recipientUid,
        type: input.type,
        title: input.title,
        subtitle: input.subtitle,
        actorUid: input.actorUid ?? null,
        roomCode: input.roomCode ?? null,
        requestId: input.requestId ?? null,
        createdAt: input.now,
      },
    });
  }

  async listNotifications(
    recipientUid: string,
    filter: "all" | "unread",
    limit: number,
    cursor: KeysetCursor | null,
  ) {
    const cursorDate = cursor ? new Date(cursor.createdAtIso) : null;
    const [rows, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where: {
          recipientUid,
          ...(filter === "unread" ? { readAt: null } : {}),
          ...(cursor && cursorDate
            ? {
                OR: [
                  { createdAt: { lt: cursorDate } },
                  { createdAt: cursorDate, id: { lt: cursor.id } },
                ],
              }
            : {}),
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit + 1,
      }),
      this.prisma.notification.count({ where: { recipientUid, readAt: null } }),
    ]);
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];
    return {
      items: page,
      unreadCount,
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
    };
  }

  async markNotificationRead(id: string, recipientUid: string, now: Date): Promise<MarkReadResult> {
    const res = await this.prisma.notification.updateMany({
      where: { id, recipientUid, readAt: null },
      data: { readAt: now },
    });
    if (res.count > 0) return "updated";
    const owned = await this.prisma.notification.findFirst({
      where: { id, recipientUid },
      select: { id: true },
    });
    return owned ? "already_read" : "not_found";
  }

  async markAllNotificationsRead(recipientUid: string, now: Date): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { recipientUid, readAt: null },
      data: { readAt: now },
    });
  }

  async countUnreadNotifications(recipientUid: string): Promise<number> {
    return this.prisma.notification.count({ where: { recipientUid, readAt: null } });
  }

  async recordSocialAudit(input: SocialAuditInput): Promise<void> {
    await this.prisma.socialAuditEvent.create({
      data: {
        actorUid: input.actorUid,
        targetUid: input.targetUid,
        eventType: input.eventType,
        requestId: input.requestId,
        metadata: input.metadata as Prisma.InputJsonValue | undefined,
        createdAt: input.now,
      },
    });
  }
}
