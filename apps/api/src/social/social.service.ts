import { HttpStatus, Inject, Injectable, Optional } from "@nestjs/common";
import type {
  DuoOverviewDTO,
  DuoRequestDTO,
  FriendRequestDTO,
  FriendSummaryDTO,
  MyReportDTO,
  NotificationItemDTO,
  PlayerCardDTO,
  PublicProfileDTO,
  Relationship,
  ReportReason,
  SettingsDTO,
} from "@duoverse/contracts";
import { DEFAULT_AVATAR_CONFIG, RATE_LIMITER } from "../auth/auth.constants";
import type { RateLimiter } from "../auth/auth.types";
import { ApiException } from "../common/api-exception";
import { MessagingRealtimeBridgeService } from "../common/messaging-realtime-bridge.service";
import { VoiceRealtimeBridgeService } from "../common/voice-realtime-bridge.service";
import {
  assertMinorPrivacyUpdateAllowed,
  resolveEffectivePrivacy,
} from "./privacy-policy";
import {
  clampPageLimit,
  decodeCursor,
  DUO_COOLDOWN_MS,
  isUserCurrentlySuspended,
  REPORT_DEDUPE_WINDOW_MS,
  SOCIAL_RATE_LIMITS,
  SOCIAL_REPOSITORY,
} from "./social.constants";
import type {
  NotificationRecord,
  PrivacySettingsRecord,
  ReportRecord,
  SocialRepository,
  SocialUserRecord,
} from "./social.types";

const UID_REGEX = /^DV-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/;

/**
 * Neutral PlayerCard projection prior to M12 live Redis/Socket.IO presence:
 * never fabricates `"online"` presence. `presence` remains omitted (`undefined`).
 */
function toPlayerCard(user: SocialUserRecord): PlayerCardDTO {
  return {
    uid: user.uid,
    nickname: user.nickname ?? "Player",
    avatar: user.avatarJson ?? DEFAULT_AVATAR_CONFIG,
    level: user.level,
  };
}

function toSettingsDto(record: PrivacySettingsRecord): SettingsDTO {
  return {
    findableByNickname: record.findableByNickname,
    friendRequestPolicy: record.friendRequestPolicy,
    showOnlineStatus: record.showOnlineStatus,
    readReceipts: record.readReceipts,
    notifyRequests: record.notifyRequests,
    notifyInvites: record.notifyInvites,
    notifyMessages: record.notifyMessages,
    notifyAnnouncements: record.notifyAnnouncements,
    notifyModerationLockedOn: true,
  };
}

/** Reporter-safe projection — strictly omits moderatorNote, assignedToUid, note, and reporterUid. */
function toMyReportDto(row: ReportRecord): MyReportDTO {
  return {
    id: row.id,
    targetUid: row.targetUid,
    reason: row.reason,
    status: row.status,
    createdAtIso: row.createdAt.toISOString(),
  };
}

@Injectable()
export class SocialService {
  constructor(
    @Inject(SOCIAL_REPOSITORY) private readonly repo: SocialRepository,
    @Inject(RATE_LIMITER) private readonly rateLimiter: RateLimiter,
    @Optional() private readonly realtimeBridge?: MessagingRealtimeBridgeService,
    @Optional() private readonly voiceBridge?: VoiceRealtimeBridgeService,
  ) {}

  private async enforceLimit(bucket: string, key: string, limit: number, windowSeconds: number) {
    const res = await this.rateLimiter.consume(`social:${bucket}:${key}`, limit, windowSeconds);
    if (!res.allowed) {
      throw new ApiException({
        status: HttpStatus.TOO_MANY_REQUESTS,
        code: "RATE_LIMITED",
        message: `Too many requests. Try again in ${res.retryAfterSeconds} seconds.`,
        retryAfterSeconds: res.retryAfterSeconds,
      });
    }
  }

  /**
   * Shared server-authoritative guard reused across profiles, search, requests, Duo,
   * and future game invites/room joining. Never reveals who blocked whom or active suspensions.
   */
  async assertInteractionAllowed(
    actorUid: string,
    targetUid: string,
    now = new Date(),
  ): Promise<SocialUserRecord> {
    const target = await this.repo.findUserByUid(targetUid);
    if (!target || (actorUid !== targetUid && isUserCurrentlySuspended(target, now))) {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "PLAYER_NOT_FOUND",
        message: "Player not found.",
      });
    }
    if (actorUid !== targetUid && (await this.repo.isBlockedEitherWay(actorUid, targetUid))) {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "PLAYER_NOT_FOUND",
        message: "Player not found.",
      });
    }
    return target;
  }

  private async resolveRelationship(actorUid: string, targetUid: string): Promise<Relationship> {
    if (actorUid === targetUid) return "none";
    if (await this.repo.areFriends(actorUid, targetUid)) {
      const activeDuo = await this.repo.findActiveDuoForUser(actorUid);
      if (
        activeDuo &&
        (activeDuo.userLowUid === targetUid || activeDuo.userHighUid === targetUid)
      ) {
        return "duo";
      }
      const pendingDuo = await this.repo.findPendingDuoRequestBetween(actorUid, targetUid);
      if (pendingDuo) {
        return pendingDuo.senderUid === actorUid ? "duo_sent" : "duo_received";
      }
      return "friend";
    }
    const pendingFriend = await this.repo.findPendingFriendRequestBetween(actorUid, targetUid);
    if (pendingFriend) {
      return pendingFriend.senderUid === actorUid ? "request_sent" : "request_received";
    }
    return "none";
  }

  // ---------- Profiles & Discovery ----------

  async searchPlayers(actorUid: string, rawQuery: string, rawLimit?: number) {
    await this.enforceLimit(
      "search",
      actorUid,
      SOCIAL_RATE_LIMITS.search.limit,
      SOCIAL_RATE_LIMITS.search.windowSeconds,
    );
    const limit = clampPageLimit(rawLimit);
    const query = rawQuery.trim();
    const upper = query.toUpperCase();
    const now = new Date();

    if (UID_REGEX.test(upper)) {
      if (upper === actorUid) return { items: [], nextCursor: null };
      const exact = await this.repo.findUserByUid(upper);
      if (!exact || isUserCurrentlySuspended(exact, now)) {
        return { items: [], nextCursor: null };
      }
      if (await this.repo.isBlockedEitherWay(actorUid, exact.uid)) {
        return { items: [], nextCursor: null };
      }
      return { items: [toPlayerCard(exact)], nextCursor: null };
    }

    // Privacy, bidirectional block, and active-suspension exclusions run BEFORE `take: limit`.
    const eligible = await this.repo.searchEligibleUsers({
      actorUid,
      query,
      limit,
      now,
    });
    return { items: eligible.map(toPlayerCard), nextCursor: null };
  }

  async getPublicProfile(actorUid: string, targetUid: string): Promise<PublicProfileDTO> {
    const target = await this.assertInteractionAllowed(actorUid, targetUid);
    const relationship = await this.resolveRelationship(actorUid, target.uid);
    const canSeePrivate =
      actorUid === target.uid ||
      relationship === "friend" ||
      relationship === "duo" ||
      relationship === "duo_sent" ||
      relationship === "duo_received";
    const targetDuo = canSeePrivate ? await this.repo.findActiveDuoForUser(target.uid) : null;

    return {
      ...toPlayerCard(target),
      coverId: target.coverId,
      relationship,
      // Strictly omit bio, stats, and hasOtherDuo for strangers (non-friends).
      ...(canSeePrivate
        ? {
            bio: target.bio,
            stats: [],
            hasOtherDuo: Boolean(
              targetDuo &&
                targetDuo.userLowUid !== actorUid &&
                targetDuo.userHighUid !== actorUid,
            ),
          }
        : {}),
    };
  }

  // ---------- Friends ----------

  async listFriends(actorUid: string) {
    const uids = await this.repo.listFriendUids(actorUid);
    const users = await this.repo.findUsersByUids(uids);
    const activeDuo = await this.repo.findActiveDuoForUser(actorUid);
    const items: FriendSummaryDTO[] = [];

    for (const user of users) {
      if (await this.repo.isBlockedEitherWay(actorUid, user.uid)) continue;
      const isDuo =
        activeDuo !== null &&
        (activeDuo.userLowUid === user.uid || activeDuo.userHighUid === user.uid);
      items.push({
        ...toPlayerCard(user),
        // Neutral status label until M12 live presence service exists.
        note: isDuo ? "Your Duo" : "Friend",
        isDuo,
        ...(isDuo && activeDuo ? { duoStreakDays: activeDuo.streakDays } : {}),
        relationship: isDuo ? "duo" : "friend",
      });
    }

    return { items, nextCursor: null };
  }

  async listFriendRequests(actorUid: string, direction: "incoming" | "outgoing") {
    const rows = await this.repo.listFriendRequests(actorUid, direction);
    const peerUids = rows.map((r) => (direction === "incoming" ? r.senderUid : r.recipientUid));
    const peers = await this.repo.findUsersByUids(peerUids);
    const peerMap = new Map(peers.map((p) => [p.uid, p]));

    const items: FriendRequestDTO[] = [];
    for (const row of rows) {
      const peerUid = direction === "incoming" ? row.senderUid : row.recipientUid;
      const peer = peerMap.get(peerUid);
      if (!peer) continue;
      if (await this.repo.isBlockedEitherWay(actorUid, peerUid)) continue;
      items.push({
        id: row.id,
        from: toPlayerCard(peer),
        toUid: row.recipientUid,
        direction,
        createdAtIso: row.createdAt.toISOString(),
      });
    }
    return { items, nextCursor: null };
  }

  private async handleMutualFriendAccept(
    requestId: string,
    targetUid: string,
    actorUid: string,
    actorNickname: string,
    now: Date,
  ) {
    const outcome = await this.repo.acceptMutualFriendRequestAtomic(
      requestId,
      targetUid,
      actorUid,
      now,
    );
    if (outcome === "blocked") {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "PLAYER_NOT_FOUND",
        message: "Player not found.",
      });
    }
    if (outcome === "not_found") {
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "REQUEST_ALREADY_PENDING",
        message: "This request was already updated.",
      });
    }
    await this.repo.createNotification({
      recipientUid: targetUid,
      type: "friend_accepted",
      title: `${actorNickname} accepted your friend request`,
      subtitle: "You are now friends.",
      actorUid,
      dedupeKey: `fr-acc:${requestId}`,
      now,
    });
    return { relationship: "friend" as const, mutualAccepted: true };
  }

  async sendFriendRequest(actorUid: string, targetUid: string, actorNickname: string) {
    await this.enforceLimit(
      "fr",
      actorUid,
      SOCIAL_RATE_LIMITS.friendRequest.limit,
      SOCIAL_RATE_LIMITS.friendRequest.windowSeconds,
    );
    if (actorUid === targetUid) {
      throw new ApiException({
        status: HttpStatus.BAD_REQUEST,
        code: "CANNOT_SELF_TARGET",
        message: "You cannot send a friend request to yourself.",
      });
    }

    const now = new Date();
    const target = await this.assertInteractionAllowed(actorUid, targetUid, now);
    if (await this.repo.areFriends(actorUid, targetUid)) {
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "ALREADY_FRIENDS",
        message: "You are already friends.",
      });
    }

    const existing = await this.repo.findPendingFriendRequestBetween(actorUid, targetUid);
    if (existing) {
      if (existing.senderUid === targetUid) {
        return this.handleMutualFriendAccept(existing.id, targetUid, actorUid, actorNickname, now);
      }
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "REQUEST_ALREADY_PENDING",
        message: "Friend request is already pending.",
      });
    }

    const rawTargetSettings = await this.repo.getPrivacySettings(target.uid);
    const targetSettings = target.birthDate
      ? resolveEffectivePrivacy(rawTargetSettings, target.birthDate, now)
      : rawTargetSettings;
    if (targetSettings.friendRequestPolicy === "no_one") {
      throw new ApiException({
        status: HttpStatus.FORBIDDEN,
        code: "FRIEND_REQUESTS_DISABLED",
        message: "This player is not accepting friend requests.",
      });
    }

    const createRes = await this.repo.createFriendRequest(actorUid, targetUid, now);
    if (!createRes.ok) {
      if (createRes.reason === "blocked") {
        throw new ApiException({
          status: HttpStatus.NOT_FOUND,
          code: "PLAYER_NOT_FOUND",
          message: "Player not found.",
        });
      }
      if (createRes.reason === "already_friends") {
        throw new ApiException({
          status: HttpStatus.CONFLICT,
          code: "ALREADY_FRIENDS",
          message: "You are already friends.",
        });
      }
      if (createRes.reason === "requests_disabled") {
        throw new ApiException({
          status: HttpStatus.FORBIDDEN,
          code: "FRIEND_REQUESTS_DISABLED",
          message: "This player is not accepting friend requests.",
        });
      }
      // Concurrent insert conflict (P2002) or existing reverse pending request:
      const raced =
        createRes.existing ??
        (await this.repo.findPendingFriendRequestBetween(actorUid, targetUid));
      if (raced && raced.senderUid === targetUid) {
        return this.handleMutualFriendAccept(raced.id, targetUid, actorUid, actorNickname, now);
      }
      if (await this.repo.areFriends(actorUid, targetUid)) {
        throw new ApiException({
          status: HttpStatus.CONFLICT,
          code: "ALREADY_FRIENDS",
          message: "You are already friends.",
        });
      }
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "REQUEST_ALREADY_PENDING",
        message: "Friend request is already pending.",
      });
    }

    if (targetSettings.notifyRequests) {
      await this.repo.createNotification({
        recipientUid: targetUid,
        type: "friend_request",
        title: `Friend request from ${actorNickname}`,
        subtitle: actorUid,
        actorUid,
        requestId: createRes.record.id,
        dedupeKey: `fr-req:${createRes.record.id}`,
        now,
      });
    }
    return { id: createRes.record.id, relationship: "request_sent" as const, mutualAccepted: false };
  }

  async acceptFriendRequest(actorUid: string, requestId: string, actorNickname: string) {
    const now = new Date();
    const res = await this.repo.acceptFriendRequestAtomic(requestId, actorUid, now);
    if (!res.ok) {
      if (res.reason === "blocked") {
        throw new ApiException({
          status: HttpStatus.NOT_FOUND,
          code: "PLAYER_NOT_FOUND",
          message: "Player not found.",
        });
      }
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "REQUEST_NOT_FOUND",
        message: "This friend request is no longer available.",
      });
    }
    await this.repo.createNotification({
      recipientUid: res.request.senderUid,
      type: "friend_accepted",
      title: `${actorNickname} accepted your friend request`,
      subtitle: "You are now friends.",
      actorUid,
      dedupeKey: `fr-acc:${requestId}`,
      now,
    });
    return { relationship: "friend" as const };
  }

  async declineFriendRequest(actorUid: string, requestId: string): Promise<void> {
    const ok = await this.repo.resolveFriendRequest(
      requestId,
      "recipientUid",
      actorUid,
      "declined",
      new Date(),
    );
    if (!ok) {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "REQUEST_NOT_FOUND",
        message: "This friend request is no longer available.",
      });
    }
  }

  async cancelFriendRequest(actorUid: string, requestId: string): Promise<void> {
    const ok = await this.repo.resolveFriendRequest(
      requestId,
      "senderUid",
      actorUid,
      "cancelled",
      new Date(),
    );
    if (!ok) {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "REQUEST_NOT_FOUND",
        message: "No outgoing friend request to cancel.",
      });
    }
  }

  async unfriend(actorUid: string, targetUid: string): Promise<void> {
    const now = new Date();
    const cooldownUntil = new Date(now.getTime() + DUO_COOLDOWN_MS);
    const removed = await this.repo.removeFriendshipAndDuo(
      actorUid,
      targetUid,
      actorUid,
      now,
      cooldownUntil,
    );
    if (!removed) {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "NOT_FRIENDS",
        message: "You are not friends with this player.",
      });
    }
    this.voiceBridge?.notifyRevocationCommitted();
  }

  // ---------- Duo ----------

  async getDuoOverview(actorUid: string): Promise<DuoOverviewDTO> {
    const [active, pendingRows, cooldownUntil] = await Promise.all([
      this.repo.findActiveDuoForUser(actorUid),
      this.repo.listPendingDuoRequests(actorUid),
      this.repo.getDuoCooldownUntil(actorUid),
    ]);

    let activeDto: DuoOverviewDTO["active"] = null;
    if (active) {
      const partnerUid = active.userLowUid === actorUid ? active.userHighUid : active.userLowUid;
      const partner = await this.repo.findUserByUid(partnerUid);
      if (partner) {
        activeDto = {
          duoId: active.id,
          partner: toPlayerCard(partner),
          streakDays: active.streakDays,
          matchesTogether: 0,
          headToHead: [],
          sinceIso: active.startedAt.toISOString(),
        };
      }
    }

    const peerUids = pendingRows.map((r) => (r.senderUid === actorUid ? r.recipientUid : r.senderUid));
    const peers = await this.repo.findUsersByUids(peerUids);
    const peerMap = new Map(peers.map((p) => [p.uid, p]));

    const pendingRequests: DuoRequestDTO[] = [];
    for (const row of pendingRows) {
      const peerUid = row.senderUid === actorUid ? row.recipientUid : row.senderUid;
      const peer = peerMap.get(peerUid);
      if (!peer) continue;
      if (await this.repo.isBlockedEitherWay(actorUid, peerUid)) continue;
      pendingRequests.push({
        id: row.id,
        // Never hardcode presence: "online" — respects showOnlineStatus & M12 presence boundary.
        from: toPlayerCard(peer),
        toUid: row.recipientUid,
        direction: row.senderUid === actorUid ? "outgoing" : "incoming",
        createdAtIso: row.createdAt.toISOString(),
      });
    }

    const now = Date.now();
    return {
      active: activeDto,
      pendingRequests,
      cooldownUntilIso:
        cooldownUntil && cooldownUntil.getTime() > now ? cooldownUntil.toISOString() : null,
    };
  }

  private async assertNeitherOnDuoCooldown(uidA: string, uidB: string, now: Date): Promise<void> {
    const [cooldownA, cooldownB] = await Promise.all([
      this.repo.getDuoCooldownUntil(uidA),
      this.repo.getDuoCooldownUntil(uidB),
    ]);
    if (
      (cooldownA && cooldownA.getTime() > now.getTime()) ||
      (cooldownB && cooldownB.getTime() > now.getTime())
    ) {
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "DUO_COOLDOWN_ACTIVE",
        message: "A 24-hour Duo cooldown is currently active.",
      });
    }
  }

  async sendDuoRequest(actorUid: string, partnerUid: string, actorNickname: string) {
    await this.enforceLimit(
      "duo",
      actorUid,
      SOCIAL_RATE_LIMITS.duoRequest.limit,
      SOCIAL_RATE_LIMITS.duoRequest.windowSeconds,
    );
    if (actorUid === partnerUid) {
      throw new ApiException({
        status: HttpStatus.BAD_REQUEST,
        code: "CANNOT_SELF_TARGET",
        message: "You cannot invite yourself as a Duo.",
      });
    }
    const now = new Date();
    await this.assertInteractionAllowed(actorUid, partnerUid, now);

    if (!(await this.repo.areFriends(actorUid, partnerUid))) {
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "NOT_FRIENDS",
        message: "Only accepted friends can become your Duo.",
      });
    }
    if (await this.repo.findActiveDuoForUser(actorUid)) {
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "SELF_HAS_DUO",
        message: "You already have an active Duo.",
      });
    }
    if (await this.repo.findActiveDuoForUser(partnerUid)) {
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "TARGET_HAS_DUO",
        message: "This player already has a Duo.",
      });
    }
    await this.assertNeitherOnDuoCooldown(actorUid, partnerUid, now);

    const existing = await this.repo.findPendingDuoRequestBetween(actorUid, partnerUid);
    if (existing) {
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "REQUEST_ALREADY_PENDING",
        message: "A Duo request is already pending between you two.",
      });
    }

    const created = await this.repo.createDuoRequest(actorUid, partnerUid, now);
    if (!created.ok) {
      if (created.reason === "blocked") {
        throw new ApiException({
          status: HttpStatus.NOT_FOUND,
          code: "PLAYER_NOT_FOUND",
          message: "Player not found.",
        });
      }
      if (created.reason === "not_friends") {
        throw new ApiException({
          status: HttpStatus.CONFLICT,
          code: "NOT_FRIENDS",
          message: "Only accepted friends can become your Duo.",
        });
      }
      if (created.reason === "cooldown_active") {
        throw new ApiException({
          status: HttpStatus.CONFLICT,
          code: "DUO_COOLDOWN_ACTIVE",
          message: "A 24-hour Duo cooldown is currently active.",
        });
      }
      if (created.reason === "self_has_duo") {
        throw new ApiException({
          status: HttpStatus.CONFLICT,
          code: "SELF_HAS_DUO",
          message: "You already have an active Duo.",
        });
      }
      if (created.reason === "target_has_duo") {
        throw new ApiException({
          status: HttpStatus.CONFLICT,
          code: "TARGET_HAS_DUO",
          message: "This player already has a Duo.",
        });
      }
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "REQUEST_ALREADY_PENDING",
        message: "A Duo request is already pending between you two.",
      });
    }

    await this.repo.createNotification({
      recipientUid: partnerUid,
      type: "friend_request",
      title: `${actorNickname} invited you to be their Duo`,
      subtitle: "Mutual Duo invitation",
      actorUid,
      requestId: created.record.id,
      dedupeKey: `duo-req:${created.record.id}`,
      now,
    });
    return { id: created.record.id, relationship: "duo_sent" as const };
  }

  async acceptDuoRequest(actorUid: string, requestId: string): Promise<DuoOverviewDTO> {
    const req = await this.repo.findDuoRequestById(requestId);
    if (!req || req.recipientUid !== actorUid || req.status !== "pending") {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "REQUEST_NOT_FOUND",
        message: "This Duo request is no longer available.",
      });
    }
    const now = new Date();
    await this.assertInteractionAllowed(actorUid, req.senderUid, now);
    await this.assertNeitherOnDuoCooldown(actorUid, req.senderUid, now);

    // Authoritative invariants are ALSO re-checked inside the locked DB transaction.
    const accepted = await this.repo.acceptDuoRequestAtomic(requestId, actorUid, now);
    if (!accepted.ok) {
      if (accepted.reason === "blocked") {
        throw new ApiException({
          status: HttpStatus.NOT_FOUND,
          code: "PLAYER_NOT_FOUND",
          message: "Player not found.",
        });
      }
      if (accepted.reason === "not_friends") {
        throw new ApiException({
          status: HttpStatus.CONFLICT,
          code: "NOT_FRIENDS",
          message: "Only accepted friends can become your Duo.",
        });
      }
      if (accepted.reason === "cooldown_active") {
        throw new ApiException({
          status: HttpStatus.CONFLICT,
          code: "DUO_COOLDOWN_ACTIVE",
          message: "A 24-hour Duo cooldown is currently active.",
        });
      }
      if (accepted.reason === "slot_taken") {
        throw new ApiException({
          status: HttpStatus.CONFLICT,
          code: "SELF_HAS_DUO",
          message: "One of you already has an active Duo.",
        });
      }
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "REQUEST_NOT_FOUND",
        message: "This Duo request is no longer available.",
      });
    }
    return this.getDuoOverview(actorUid);
  }

  async declineDuoRequest(actorUid: string, requestId: string): Promise<void> {
    const ok = await this.repo.resolveDuoRequest(
      requestId,
      "recipientUid",
      actorUid,
      "declined",
      new Date(),
    );
    if (!ok) {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "REQUEST_NOT_FOUND",
        message: "This Duo request is no longer available.",
      });
    }
  }

  async cancelDuoRequest(actorUid: string, requestId: string): Promise<void> {
    const ok = await this.repo.resolveDuoRequest(
      requestId,
      "senderUid",
      actorUid,
      "cancelled",
      new Date(),
    );
    if (!ok) {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "REQUEST_NOT_FOUND",
        message: "No outgoing Duo request to cancel.",
      });
    }
  }

  async endDuo(actorUid: string): Promise<{ cooldownUntil: string }> {
    const now = new Date();
    const cooldownUntil = new Date(now.getTime() + DUO_COOLDOWN_MS);
    const ended = await this.repo.endActiveDuo(actorUid, now, cooldownUntil);
    if (!ended) {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "NO_ACTIVE_DUO",
        message: "You do not have an active Duo.",
      });
    }
    this.voiceBridge?.notifyRevocationCommitted();
    return { cooldownUntil: cooldownUntil.toISOString() };
  }

  // ---------- Blocking ----------

  async listBlocked(actorUid: string) {
    const uids = await this.repo.listBlockedUids(actorUid);
    const users = await this.repo.findUsersByUids(uids);
    return { items: users.map(toPlayerCard), nextCursor: null };
  }

  async blockPlayer(actorUid: string, targetUid: string) {
    await this.enforceLimit(
      "block",
      actorUid,
      SOCIAL_RATE_LIMITS.block.limit,
      SOCIAL_RATE_LIMITS.block.windowSeconds,
    );
    if (actorUid === targetUid) {
      throw new ApiException({
        status: HttpStatus.BAD_REQUEST,
        code: "CANNOT_SELF_TARGET",
        message: "You cannot block yourself.",
      });
    }
    const target = await this.repo.findUserByUid(targetUid);
    if (!target) {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "PLAYER_NOT_FOUND",
        message: "Player not found.",
      });
    }
    const now = new Date();
    const created = await this.repo.createBlockAndCleanup(
      actorUid,
      targetUid,
      now,
      new Date(now.getTime() + DUO_COOLDOWN_MS),
    );
    if (!created) {
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "ALREADY_BLOCKED",
        message: "This player is already blocked.",
      });
    }
    if (this.realtimeBridge && this.repo.findConversationIdForPair) {
      const convId = await this.repo.findConversationIdForPair(actorUid, targetUid);
      if (convId) {
        this.realtimeBridge.notifyConversationRemoved({
          conversationId: convId,
          participantUids: [actorUid, targetUid],
          removedAtIso: now.toISOString(),
        });
      }
    }
    this.voiceBridge?.notifyRevocationCommitted();
    return { uid: targetUid, blocked: true as const };
  }

  async unblockPlayer(actorUid: string, targetUid: string): Promise<void> {
    const removed = await this.repo.deleteBlock(actorUid, targetUid);
    if (!removed) {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "BLOCK_NOT_FOUND",
        message: "This player is not blocked.",
      });
    }
  }

  // ---------- Reports (Confidential + Transactional Dedupe + Audit) ----------

  async submitReport(
    actorUid: string,
    input: {
      targetUid: string;
      reason: ReportReason;
      note: string;
      alsoBlock: boolean;
      messageIds?: string[];
    },
    requestId = "unknown",
  ): Promise<MyReportDTO> {
    await this.enforceLimit(
      "report",
      actorUid,
      SOCIAL_RATE_LIMITS.report.limit,
      SOCIAL_RATE_LIMITS.report.windowSeconds,
    );
    if (actorUid === input.targetUid) {
      throw new ApiException({
        status: HttpStatus.BAD_REQUEST,
        code: "CANNOT_REPORT_SELF",
        message: "You cannot report yourself.",
      });
    }
    const target = await this.repo.findUserByUid(input.targetUid);
    if (!target) {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "PLAYER_NOT_FOUND",
        message: "Player not found.",
      });
    }
    const now = new Date();
    const res = await this.repo.submitReportAtomic({
      reporterUid: actorUid,
      targetUid: input.targetUid,
      reason: input.reason,
      note: input.note.trim(),
      alsoBlock: input.alsoBlock,
      messageIds: input.messageIds,
      dedupeSince: new Date(now.getTime() - REPORT_DEDUPE_WINDOW_MS),
      now,
      cooldownUntil: new Date(now.getTime() + DUO_COOLDOWN_MS),
      requestId,
    });
    if (!res.ok) {
      if (res.reason === "message_not_found") {
        throw new ApiException({
          status: HttpStatus.NOT_FOUND,
          code: "NOT_FOUND",
          message: "One or more referenced messages were not found.",
        });
      }
      throw new ApiException({
        status: HttpStatus.TOO_MANY_REQUESTS,
        code: "DUPLICATE_REPORT_RECENT",
        message: "You already reported this player recently.",
        retryAfterSeconds: Math.ceil(REPORT_DEDUPE_WINDOW_MS / 1_000),
      });
    }
    if (input.alsoBlock) {
      this.voiceBridge?.notifyRevocationCommitted();
      if (this.realtimeBridge && this.repo.findConversationIdForPair) {
        const convId = await this.repo.findConversationIdForPair(actorUid, input.targetUid);
        if (convId) {
          this.realtimeBridge.notifyConversationRemoved({
            conversationId: convId,
            participantUids: [actorUid, input.targetUid],
            removedAtIso: now.toISOString(),
          });
        }
      }
    }
    return toMyReportDto(res.report);
  }

  async listMyReports(actorUid: string, rawLimit?: number, rawCursor?: string) {
    const limit = clampPageLimit(rawLimit);
    const cursor = decodeCursor(rawCursor);
    const page = await this.repo.listReportsByReporter(actorUid, limit, cursor);
    return { items: page.items.map(toMyReportDto), nextCursor: page.nextCursor };
  }

  // ---------- Notifications ----------

  async listNotifications(
    actorUid: string,
    filter: "all" | "unread",
    rawLimit?: number,
    rawCursor?: string,
  ) {
    const limit = clampPageLimit(rawLimit);
    const cursor = decodeCursor(rawCursor);
    const { items, unreadCount, nextCursor } = await this.repo.listNotifications(
      actorUid,
      filter,
      limit,
      cursor,
    );
    const actorUids = items.map((n) => n.actorUid).filter((v): v is string => Boolean(v));
    const actors = await this.repo.findUsersByUids(actorUids);
    const actorMap = new Map(actors.map((a) => [a.uid, a]));

    const mapped: NotificationItemDTO[] = items.map((n: NotificationRecord) => {
      const actor = n.actorUid ? actorMap.get(n.actorUid) : undefined;
      return {
        id: n.id,
        type: n.type,
        title: n.title,
        subtitle: n.subtitle,
        createdAtIso: n.createdAt.toISOString(),
        read: n.readAt !== null,
        ...(actor ? { actor: toPlayerCard(actor) } : {}),
        ...(n.roomCode ? { roomCode: n.roomCode } : {}),
        ...(n.roomClosed ? { roomClosed: true } : {}),
        ...(n.requestId ? { requestId: n.requestId } : {}),
      };
    });

    return { items: mapped, nextCursor, unreadCount };
  }

  async markNotificationRead(actorUid: string, id: string) {
    const outcome = await this.repo.markNotificationRead(id, actorUid, new Date());
    if (outcome === "not_found") {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "NOTIFICATION_NOT_FOUND",
        message: "Notification not found.",
      });
    }
    const unreadCount = await this.repo.countUnreadNotifications(actorUid);
    // Idempotent for already-read owned notifications.
    return { id, read: true as const, unreadCount };
  }

  async markAllNotificationsRead(actorUid: string) {
    await this.repo.markAllNotificationsRead(actorUid, new Date());
    return { unreadCount: 0 };
  }

  // ---------- Privacy & Notification Settings ----------

  async getSettings(actorUid: string, now = new Date()): Promise<SettingsDTO> {
    const [settings, user] = await Promise.all([
      this.repo.getPrivacySettings(actorUid),
      this.repo.findUserByUid(actorUid),
    ]);
    const effective = user?.birthDate
      ? resolveEffectivePrivacy(settings, user.birthDate, now)
      : settings;
    return toSettingsDto(effective);
  }

  async updateSettings(
    actorUid: string,
    patch: Partial<Omit<PrivacySettingsRecord, "userUid">>,
    now = new Date(),
  ): Promise<SettingsDTO> {
    const user = await this.repo.findUserByUid(actorUid);
    if (user?.birthDate) {
      assertMinorPrivacyUpdateAllowed(patch, user.birthDate, now);
    }
    const updated = await this.repo.upsertPrivacySettings(actorUid, patch);
    const effective = user?.birthDate
      ? resolveEffectivePrivacy(updated, user.birthDate, now)
      : updated;
    return toSettingsDto(effective);
  }
}
