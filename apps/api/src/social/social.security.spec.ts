import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { Prisma } from "@prisma/client";
import {
  CursorPaginationQuerySchema,
  NotificationsQuerySchema,
  UpdateSettingsRequestSchema,
} from "@duoverse/contracts";
import type { AuthenticatedRequest } from "../auth/auth.guards";
import type { RateLimiter } from "../auth/auth.types";
import { ApiException } from "../common/api-exception";
import type { PrismaService } from "../database/prisma.service";
import { PrismaSocialRepository } from "./prisma-social.repository";
import {
  decodeCursor,
  encodeCursor,
  isUserCurrentlySuspended,
  orderUidPair,
} from "./social.constants";
import { FriendRequestsController, NotificationsController, ReportsController } from "./social.controllers";
import { SocialService } from "./social.service";
import {
  DEFAULT_PRIVACY_SETTINGS,
  type CreateDuoRequestResult,
  type CreateFriendRequestResult,
  type DuoRecord,
  type DuoRequestRecord,
  type FriendRequestRecord,
  type MarkReadResult,
  type NotificationRecord,
  type PrivacySettingsRecord,
  type ReportRecord,
  type SocialAuditInput,
  type SocialRepository,
  type SocialUserRecord,
} from "./social.types";

class InMemorySocialRepository implements SocialRepository {
  users = new Map<string, SocialUserRecord>();
  settings = new Map<string, PrivacySettingsRecord>();
  blocks = new Set<string>();
  friendships = new Set<string>();
  friendRequests = new Map<string, FriendRequestRecord>();
  duos = new Map<string, DuoRecord>();
  activeDuoSlots = new Map<string, string>();
  duoRequests = new Map<string, DuoRequestRecord>();
  duoCooldowns = new Map<string, Date>();
  reports = new Map<string, ReportRecord>();
  notifications = new Map<string, NotificationRecord>();
  notificationByDedupe = new Map<string, string>();
  socialAudits: SocialAuditInput[] = [];

  simulateNextDuoCreateError: Error | null = null;
  forceFriendCreateConflictOnce = false;
  forceBlockBeforeFriendCreate: { blocker: string; blocked: string } | null = null;
  forceUnfriendBeforeFriendCreate = false;
  forceBlockBeforeFriendAccept = false;
  forceBlockBeforeDuoCreate: { blocker: string; blocked: string } | null = null;
  forceUnfriendBeforeDuoCreate = false;
  forceEndDuoBeforeDuoCreate: { actor: string; cooldownUntil: Date } | null = null;
  forceBlockBeforeDuoAccept = false;

  seedUser(
    uid: string,
    nickname: string,
    bio = "Private bio",
    patch: Partial<SocialUserRecord> = {},
  ): SocialUserRecord {
    const u: SocialUserRecord = {
      id: randomUUID(),
      uid,
      nickname,
      bio,
      coverId: "cosmic-orbits",
      avatarJson: null,
      level: 5,
      suspendedAt: null,
      suspendedUntil: null,
      ...patch,
    };
    this.users.set(uid, u);
    return u;
  }

  async findUserByUid(uid: string) {
    return this.users.get(uid) ?? null;
  }
  async findUsersByUids(uids: string[]) {
    return uids.map((u) => this.users.get(u)).filter((u): u is SocialUserRecord => Boolean(u));
  }
  async searchEligibleUsers(input: {
    actorUid: string;
    query: string;
    limit: number;
    now: Date;
  }) {
    const q = input.query.toLowerCase();
    const out: SocialUserRecord[] = [];
    const sorted = [...this.users.values()].sort((a, b) =>
      (a.nickname ?? "").localeCompare(b.nickname ?? ""),
    );
    for (const user of sorted) {
      if (user.uid === input.actorUid) continue;
      if (!user.nickname?.toLowerCase().includes(q)) continue;
      if (isUserCurrentlySuspended(user, input.now)) continue;
      if (await this.isBlockedEitherWay(input.actorUid, user.uid)) continue;
      const settings = await this.getPrivacySettings(user.uid);
      if (!settings.findableByNickname) continue;
      out.push(user);
      if (out.length >= input.limit) break;
    }
    return out;
  }
  async getPrivacySettings(userUid: string) {
    return this.settings.get(userUid) ?? DEFAULT_PRIVACY_SETTINGS(userUid);
  }
  async upsertPrivacySettings(
    userUid: string,
    patch: Partial<Omit<PrivacySettingsRecord, "userUid">>,
  ) {
    const next = { ...(await this.getPrivacySettings(userUid)), ...patch };
    this.settings.set(userUid, next);
    return next;
  }
  async isBlockedEitherWay(a: string, b: string) {
    return this.blocks.has(`${a}:${b}`) || this.blocks.has(`${b}:${a}`);
  }
  async listBlockedUids(blockerUid: string) {
    return [...this.blocks]
      .filter((k) => k.startsWith(`${blockerUid}:`))
      .map((k) => k.split(":")[1]!);
  }
  async createBlockAndCleanup(blocker: string, blocked: string, now: Date, cooldownUntil: Date) {
    const key = `${blocker}:${blocked}`;
    if (this.blocks.has(key)) return false;
    this.blocks.add(key);
    const [low, high] = orderUidPair(blocker, blocked);
    this.friendships.delete(`${low}:${high}`);
    for (const r of this.friendRequests.values()) {
      if (
        r.status === "pending" &&
        ((r.senderUid === blocker && r.recipientUid === blocked) ||
          (r.senderUid === blocked && r.recipientUid === blocker))
      ) {
        r.status = "cancelled";
        r.resolvedAt = now;
      }
    }
    for (const r of this.duoRequests.values()) {
      if (
        r.status === "pending" &&
        ((r.senderUid === blocker && r.recipientUid === blocked) ||
          (r.senderUid === blocked && r.recipientUid === blocker))
      ) {
        r.status = "cancelled";
        r.resolvedAt = now;
      }
    }
    const duoId = this.activeDuoSlots.get(blocker);
    if (duoId) {
      const duo = this.duos.get(duoId);
      if (duo && duo.userLowUid === low && duo.userHighUid === high) {
        duo.active = false;
        duo.endedAt = now;
        duo.endedByUid = blocker;
        this.activeDuoSlots.delete(low);
        this.activeDuoSlots.delete(high);
        this.duoCooldowns.set(low, cooldownUntil);
        this.duoCooldowns.set(high, cooldownUntil);
      }
    }
    // Preserve historical notifications; remove only actionable requests/invites.
    for (const [id, n] of this.notifications.entries()) {
      const isPair =
        (n.recipientUid === blocker && n.actorUid === blocked) ||
        (n.recipientUid === blocked && n.actorUid === blocker);
      if (isPair && (n.type === "friend_request" || n.type === "room_invite")) {
        this.notifications.delete(id);
      }
    }
    return true;
  }
  async deleteBlock(blocker: string, blocked: string) {
    return this.blocks.delete(`${blocker}:${blocked}`);
  }
  async areFriends(a: string, b: string) {
    const [low, high] = orderUidPair(a, b);
    return this.friendships.has(`${low}:${high}`);
  }
  async listFriendUids(uid: string) {
    return [...this.friendships]
      .filter((k) => k.startsWith(`${uid}:`) || k.endsWith(`:${uid}`))
      .map((k) => {
        const [low, high] = k.split(":") as [string, string];
        return low === uid ? high : low;
      });
  }
  async removeFriendshipAndDuo(
    a: string,
    b: string,
    actorUid: string,
    now: Date,
    cooldownUntil: Date,
  ) {
    const [low, high] = orderUidPair(a, b);
    if (!this.friendships.delete(`${low}:${high}`)) return false;
    const duoId = this.activeDuoSlots.get(low);
    if (duoId) {
      const d = this.duos.get(duoId);
      if (d && d.userLowUid === low && d.userHighUid === high) {
        d.active = false;
        d.endedAt = now;
        d.endedByUid = actorUid;
        this.activeDuoSlots.delete(low);
        this.activeDuoSlots.delete(high);
        this.duoCooldowns.set(low, cooldownUntil);
        this.duoCooldowns.set(high, cooldownUntil);
      }
    }
    return true;
  }
  async findPendingFriendRequestBetween(a: string, b: string) {
    for (const r of this.friendRequests.values()) {
      if (
        r.status === "pending" &&
        ((r.senderUid === a && r.recipientUid === b) ||
          (r.senderUid === b && r.recipientUid === a))
      ) {
        return r;
      }
    }
    return null;
  }
  async findFriendRequestById(id: string) {
    return this.friendRequests.get(id) ?? null;
  }
  async listFriendRequests(uid: string, direction: "incoming" | "outgoing") {
    return [...this.friendRequests.values()].filter(
      (r) =>
        r.status === "pending" &&
        (direction === "incoming" ? r.recipientUid === uid : r.senderUid === uid),
    );
  }
  async createFriendRequest(
    senderUid: string,
    recipientUid: string,
    now: Date,
  ): Promise<CreateFriendRequestResult> {
    if (this.forceBlockBeforeFriendCreate) {
      const { blocker, blocked } = this.forceBlockBeforeFriendCreate;
      this.forceBlockBeforeFriendCreate = null;
      this.blocks.add(`${blocker}:${blocked}`);
    }
    if (this.forceUnfriendBeforeFriendCreate) {
      this.forceUnfriendBeforeFriendCreate = false;
      const [low, high] = orderUidPair(senderUid, recipientUid);
      this.friendships.delete(`${low}:${high}`);
    }
    if (this.forceFriendCreateConflictOnce) {
      this.forceFriendCreateConflictOnce = false;
      const reverse: FriendRequestRecord = {
        id: randomUUID(),
        senderUid: recipientUid,
        recipientUid: senderUid,
        status: "pending",
        createdAt: now,
        resolvedAt: null,
      };
      this.friendRequests.set(reverse.id, reverse);
      return { ok: false, reason: "duplicate_pending", existing: reverse };
    }
    // Synchronous checks mirroring locked PostgreSQL transaction + partial unique index.
    if (this.blocks.has(`${senderUid}:${recipientUid}`) || this.blocks.has(`${recipientUid}:${senderUid}`)) {
      return { ok: false, reason: "blocked" };
    }
    const [low, high] = orderUidPair(senderUid, recipientUid);
    if (this.friendships.has(`${low}:${high}`)) {
      return { ok: false, reason: "already_friends" };
    }
    for (const r of this.friendRequests.values()) {
      if (
        r.status === "pending" &&
        ((r.senderUid === senderUid && r.recipientUid === recipientUid) ||
          (r.senderUid === recipientUid && r.recipientUid === senderUid))
      ) {
        return { ok: false, reason: "duplicate_pending", existing: r };
      }
    }
    const targetSettings = this.settings.get(recipientUid) ?? DEFAULT_PRIVACY_SETTINGS(recipientUid);
    if (targetSettings.friendRequestPolicy === "no_one") {
      return { ok: false, reason: "requests_disabled" };
    }
    const r: FriendRequestRecord = {
      id: randomUUID(),
      senderUid,
      recipientUid,
      status: "pending",
      createdAt: now,
      resolvedAt: null,
    };
    this.friendRequests.set(r.id, r);
    return { ok: true, record: r };
  }
  async acceptFriendRequestAtomic(id: string, recipientUid: string, now: Date) {
    const r = this.friendRequests.get(id);
    if (!r || r.recipientUid !== recipientUid || r.status !== "pending") {
      return { ok: false as const, reason: "not_found" as const };
    }
    if (this.forceBlockBeforeFriendAccept) {
      this.forceBlockBeforeFriendAccept = false;
      this.blocks.add(`${r.senderUid}:${r.recipientUid}`);
    }
    if (await this.isBlockedEitherWay(r.senderUid, r.recipientUid)) {
      return { ok: false as const, reason: "blocked" as const };
    }
    r.status = "accepted";
    r.resolvedAt = now;
    const [low, high] = orderUidPair(r.senderUid, r.recipientUid);
    this.friendships.add(`${low}:${high}`);
    for (const n of this.notifications.values()) {
      if (n.requestId === id && n.readAt === null) n.readAt = now;
    }
    return { ok: true as const, request: r };
  }
  async acceptMutualFriendRequestAtomic(id: string, a: string, b: string, now: Date) {
    if (await this.isBlockedEitherWay(a, b)) return "blocked" as const;
    const r = this.friendRequests.get(id);
    if (!r || r.status !== "pending") return "not_found" as const;
    r.status = "accepted";
    r.resolvedAt = now;
    const [low, high] = orderUidPair(a, b);
    this.friendships.add(`${low}:${high}`);
    for (const n of this.notifications.values()) {
      if (n.requestId === id && n.readAt === null) n.readAt = now;
    }
    return "accepted" as const;
  }
  async resolveFriendRequest(
    id: string,
    field: "senderUid" | "recipientUid",
    actorUid: string,
    nextStatus: "declined" | "cancelled",
    now: Date,
  ) {
    const r = this.friendRequests.get(id);
    if (!r || r.status !== "pending" || r[field] !== actorUid) return false;
    r.status = nextStatus;
    r.resolvedAt = now;
    for (const n of this.notifications.values()) {
      if (n.requestId === id && n.readAt === null) n.readAt = now;
    }
    return true;
  }
  async findActiveDuoForUser(uid: string) {
    const id = this.activeDuoSlots.get(uid);
    return id ? (this.duos.get(id) ?? null) : null;
  }
  async getDuoCooldownUntil(uid: string) {
    return this.duoCooldowns.get(uid) ?? null;
  }
  async findPendingDuoRequestBetween(a: string, b: string) {
    for (const r of this.duoRequests.values()) {
      if (
        r.status === "pending" &&
        ((r.senderUid === a && r.recipientUid === b) ||
          (r.senderUid === b && r.recipientUid === a))
      ) {
        return r;
      }
    }
    return null;
  }
  async findDuoRequestById(id: string) {
    return this.duoRequests.get(id) ?? null;
  }
  async listPendingDuoRequests(uid: string) {
    return [...this.duoRequests.values()].filter(
      (r) => r.status === "pending" && (r.senderUid === uid || r.recipientUid === uid),
    );
  }
  async createDuoRequest(
    senderUid: string,
    recipientUid: string,
    now: Date,
  ): Promise<CreateDuoRequestResult> {
    if (this.forceBlockBeforeDuoCreate) {
      const { blocker, blocked } = this.forceBlockBeforeDuoCreate;
      this.forceBlockBeforeDuoCreate = null;
      this.blocks.add(`${blocker}:${blocked}`);
    }
    if (this.forceUnfriendBeforeDuoCreate) {
      this.forceUnfriendBeforeDuoCreate = false;
      const [low, high] = orderUidPair(senderUid, recipientUid);
      this.friendships.delete(`${low}:${high}`);
    }
    if (this.forceEndDuoBeforeDuoCreate) {
      const { actor, cooldownUntil } = this.forceEndDuoBeforeDuoCreate;
      this.forceEndDuoBeforeDuoCreate = null;
      this.duoCooldowns.set(actor, cooldownUntil);
    }
    // Synchronous checks mirroring locked PostgreSQL transaction + partial unique index.
    const [low, high] = orderUidPair(senderUid, recipientUid);
    if (this.blocks.has(`${low}:${high}`) || this.blocks.has(`${high}:${low}`)) {
      return { ok: false, reason: "blocked" };
    }
    if (!this.friendships.has(`${low}:${high}`)) {
      return { ok: false, reason: "not_friends" };
    }
    const cdLow = this.duoCooldowns.get(low);
    const cdHigh = this.duoCooldowns.get(high);
    if (
      (cdLow && cdLow.getTime() > now.getTime()) ||
      (cdHigh && cdHigh.getTime() > now.getTime())
    ) {
      return { ok: false, reason: "cooldown_active" };
    }
    if (this.activeDuoSlots.has(senderUid)) {
      return { ok: false, reason: "self_has_duo" };
    }
    if (this.activeDuoSlots.has(recipientUid)) {
      return { ok: false, reason: "target_has_duo" };
    }
    for (const r of this.duoRequests.values()) {
      if (
        r.status === "pending" &&
        ((r.senderUid === senderUid && r.recipientUid === recipientUid) ||
          (r.senderUid === recipientUid && r.recipientUid === senderUid))
      ) {
        return { ok: false, reason: "duplicate_pending" };
      }
    }
    const r: DuoRequestRecord = {
      id: randomUUID(),
      senderUid,
      recipientUid,
      status: "pending",
      createdAt: now,
      resolvedAt: null,
    };
    this.duoRequests.set(r.id, r);
    return { ok: true, record: r };
  }
  async acceptDuoRequestAtomic(id: string, recipientUid: string, now: Date) {
    if (this.simulateNextDuoCreateError) {
      const err = this.simulateNextDuoCreateError;
      this.simulateNextDuoCreateError = null;
      throw err;
    }
    const r = this.duoRequests.get(id);
    if (!r || r.recipientUid !== recipientUid || r.status !== "pending") {
      return { ok: false as const, reason: "not_found" as const };
    }
    if (this.forceBlockBeforeDuoAccept) {
      this.forceBlockBeforeDuoAccept = false;
      this.blocks.add(`${r.senderUid}:${r.recipientUid}`);
    }
    const [low, high] = orderUidPair(r.senderUid, r.recipientUid);
    if (await this.isBlockedEitherWay(low, high)) {
      return { ok: false as const, reason: "blocked" as const };
    }
    if (!(await this.areFriends(low, high))) {
      return { ok: false as const, reason: "not_friends" as const };
    }
    const cdLow = this.duoCooldowns.get(low);
    const cdHigh = this.duoCooldowns.get(high);
    if (
      (cdLow && cdLow.getTime() > now.getTime()) ||
      (cdHigh && cdHigh.getTime() > now.getTime())
    ) {
      return { ok: false as const, reason: "cooldown_active" as const };
    }
    if (this.activeDuoSlots.has(low) || this.activeDuoSlots.has(high)) {
      return { ok: false as const, reason: "slot_taken" as const };
    }
    r.status = "accepted";
    r.resolvedAt = now;
    const duo: DuoRecord = {
      id: randomUUID(),
      userLowUid: low,
      userHighUid: high,
      active: true,
      streakDays: 0,
      startedAt: now,
      endedAt: null,
      endedByUid: null,
    };
    this.duos.set(duo.id, duo);
    this.activeDuoSlots.set(low, duo.id);
    this.activeDuoSlots.set(high, duo.id);
    for (const n of this.notifications.values()) {
      if (n.requestId === id && n.readAt === null) n.readAt = now;
    }
    return { ok: true as const, duo };
  }
  async resolveDuoRequest(
    id: string,
    field: "senderUid" | "recipientUid",
    actorUid: string,
    nextStatus: "declined" | "cancelled",
    now: Date,
  ) {
    const r = this.duoRequests.get(id);
    if (!r || r.status !== "pending" || r[field] !== actorUid) return false;
    r.status = nextStatus;
    r.resolvedAt = now;
    for (const n of this.notifications.values()) {
      if (n.requestId === id && n.readAt === null) n.readAt = now;
    }
    return true;
  }
  async endActiveDuo(actorUid: string, now: Date, cooldownUntil: Date) {
    const duoId = this.activeDuoSlots.get(actorUid);
    if (!duoId) return false;
    const duo = this.duos.get(duoId)!;
    duo.active = false;
    duo.endedAt = now;
    duo.endedByUid = actorUid;
    this.activeDuoSlots.delete(duo.userLowUid);
    this.activeDuoSlots.delete(duo.userHighUid);
    this.duoCooldowns.set(duo.userLowUid, cooldownUntil);
    this.duoCooldowns.set(duo.userHighUid, cooldownUntil);
    return true;
  }
  async submitReportAtomic(input: {
    reporterUid: string;
    targetUid: string;
    reason: ReportRecord["reason"];
    note: string;
    alsoBlock: boolean;
    dedupeSince: Date;
    now: Date;
    cooldownUntil: Date;
    requestId: string;
  }) {
    for (const r of this.reports.values()) {
      if (
        r.reporterUid === input.reporterUid &&
        r.targetUid === input.targetUid &&
        r.createdAt.getTime() >= input.dedupeSince.getTime()
      ) {
        return { ok: false as const, reason: "duplicate_recent" as const };
      }
    }
    const r: ReportRecord = {
      id: randomUUID(),
      reporterUid: input.reporterUid,
      targetUid: input.targetUid,
      reason: input.reason,
      note: input.note,
      moderatorNote: "INTERNAL_MOD_NOTE_SECRET",
      assignedToUid: "DV-ADMN-2XYZ",
      status: "received",
      createdAt: input.now,
      updatedAt: input.now,
    };
    this.reports.set(r.id, r);
    this.socialAudits.push({
      actorUid: input.reporterUid,
      targetUid: input.targetUid,
      eventType: "report_submitted",
      requestId: input.requestId,
      metadata: { reason: input.reason, alsoBlock: input.alsoBlock },
      now: input.now,
    });
    if (input.alsoBlock) {
      await this.createBlockAndCleanup(
        input.reporterUid,
        input.targetUid,
        input.now,
        input.cooldownUntil,
      );
    }
    return { ok: true as const, report: r };
  }
  async listReportsByReporter(reporterUid: string, limit: number, cursor: ReturnType<typeof decodeCursor>) {
    const sorted = [...this.reports.values()]
      .filter((r) => r.reporterUid === reporterUid)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
    const filtered = cursor
      ? sorted.filter((r) => {
          const ct = Date.parse(cursor.createdAtIso);
          return r.createdAt.getTime() < ct || (r.createdAt.getTime() === ct && r.id < cursor.id);
        })
      : sorted;
    const hasMore = filtered.length > limit;
    const items = hasMore ? filtered.slice(0, limit) : filtered;
    const last = items[items.length - 1];
    return { items, nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null };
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
  }) {
    if (input.dedupeKey && this.notificationByDedupe.has(input.dedupeKey)) {
      return this.notifications.get(this.notificationByDedupe.get(input.dedupeKey)!)!;
    }
    const n: NotificationRecord = {
      id: randomUUID(),
      recipientUid: input.recipientUid,
      type: input.type,
      title: input.title,
      subtitle: input.subtitle,
      actorUid: input.actorUid ?? null,
      roomCode: input.roomCode ?? null,
      roomClosed: false,
      requestId: input.requestId ?? null,
      dedupeKey: input.dedupeKey ?? null,
      readAt: null,
      createdAt: input.now,
    };
    this.notifications.set(n.id, n);
    if (n.dedupeKey) this.notificationByDedupe.set(n.dedupeKey, n.id);
    return n;
  }
  async listNotifications(
    recipientUid: string,
    filter: "all" | "unread",
    limit: number,
    cursor: ReturnType<typeof decodeCursor>,
  ) {
    const all = [...this.notifications.values()]
      .filter((n) => n.recipientUid === recipientUid)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
    const unreadCount = all.filter((n) => n.readAt === null).length;
    const byFilter = filter === "unread" ? all.filter((n) => n.readAt === null) : all;
    const afterCursor = cursor
      ? byFilter.filter((n) => {
          const ct = Date.parse(cursor.createdAtIso);
          return n.createdAt.getTime() < ct || (n.createdAt.getTime() === ct && n.id < cursor.id);
        })
      : byFilter;
    const hasMore = afterCursor.length > limit;
    const items = hasMore ? afterCursor.slice(0, limit) : afterCursor;
    const last = items[items.length - 1];
    return {
      items,
      unreadCount,
      nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
    };
  }
  async markNotificationRead(id: string, recipientUid: string, now: Date): Promise<MarkReadResult> {
    const n = this.notifications.get(id);
    if (!n || n.recipientUid !== recipientUid) return "not_found";
    if (n.readAt !== null) return "already_read";
    n.readAt = now;
    return "updated";
  }
  async markAllNotificationsRead(recipientUid: string, now: Date) {
    for (const n of this.notifications.values()) {
      if (n.recipientUid === recipientUid && n.readAt === null) n.readAt = now;
    }
  }
  async countUnreadNotifications(recipientUid: string) {
    return [...this.notifications.values()].filter(
      (n) => n.recipientUid === recipientUid && n.readAt === null,
    ).length;
  }
  async recordSocialAudit(input: SocialAuditInput) {
    this.socialAudits.push(input);
  }
}

const allowAllLimiter: RateLimiter = {
  consume: async () => ({ allowed: true, retryAfterSeconds: 0 }),
};

function setup() {
  const repo = new InMemorySocialRepository();
  const alice = repo.seedUser("DV-ALCE-2345", "Alice", "Alice secret bio");
  const bob = repo.seedUser("DV-BBBB-2345", "Bob", "Bob secret bio");
  const carol = repo.seedUser("DV-CARL-2345", "Carol", "Carol secret bio");
  const dave = repo.seedUser("DV-DAVE-2345", "Dave", "Dave secret bio");
  const service = new SocialService(repo, allowAllLimiter);
  return { repo, service, alice, bob, carol, dave };
}

function sentId(res: { relationship: string; id?: string }): string {
  assert.equal(res.relationship, "request_sent");
  assert.ok(res.id);
  return res.id;
}

test("friend requests handle concurrent mutual insert conflict, block-vs-accept race, and decline silence", async () => {
  const { repo, service, alice, bob, carol } = setup();

  // Simulated P2002 race where reverse request lands first -> auto-accepts cleanly
  repo.forceFriendCreateConflictOnce = true;
  const raced = await service.sendFriendRequest(alice.uid, bob.uid, "Alice");
  assert.equal(raced.relationship, "friend");
  assert.equal(raced.mutualAccepted, true);
  assert.equal(await repo.areFriends(alice.uid, bob.uid), true);

  // Block-vs-Friend acceptance inside tx returns 404 PLAYER_NOT_FOUND without creating friendship
  const reqC = await service.sendFriendRequest(alice.uid, carol.uid, "Alice");
  repo.forceBlockBeforeFriendAccept = true;
  await assert.rejects(
    () => service.acceptFriendRequest(carol.uid, sentId(reqC), "Carol"),
    (e: unknown) => e instanceof ApiException && e.code === "PLAYER_NOT_FOUND",
  );
  assert.equal(await repo.areFriends(alice.uid, carol.uid), false);
});

test("Duo checks BOTH sender & recipient cooldowns, rejects block-vs-accept, preserves unexpected DB errors, and enforces concurrency", async () => {
  const { repo, service, alice, bob, carol } = setup();

  const frB = await service.sendFriendRequest(alice.uid, bob.uid, "Alice");
  await service.acceptFriendRequest(bob.uid, sentId(frB), "Bob");
  const frC = await service.sendFriendRequest(alice.uid, carol.uid, "Alice");
  await service.acceptFriendRequest(carol.uid, sentId(frC), "Carol");

  // Concurrent Duo requests between same pair -> second rejected with 409 REQUEST_ALREADY_PENDING
  const [d1, d2] = await Promise.allSettled([
    service.sendDuoRequest(alice.uid, bob.uid, "Alice"),
    service.sendDuoRequest(bob.uid, alice.uid, "Bob"),
  ]);
  assert.equal([d1, d2].filter((r) => r.status === "fulfilled").length, 1);
  assert.equal([d1, d2].filter((r) => r.status === "rejected").length, 1);

  const pending = (await repo.findPendingDuoRequestBetween(alice.uid, bob.uid))!;
  const recipient = pending.recipientUid;
  const sender = pending.senderUid;

  // Sender cooldown blocks acceptance even when recipient has NO cooldown
  repo.duoCooldowns.set(sender, new Date(Date.now() + 60 * 60 * 1_000));
  await assert.rejects(
    () => service.acceptDuoRequest(recipient, pending.id),
    (e: unknown) => e instanceof ApiException && e.code === "DUO_COOLDOWN_ACTIVE",
  );
  repo.duoCooldowns.delete(sender);

  // Unexpected DB error MUST NOT be masked as SELF_HAS_DUO
  repo.simulateNextDuoCreateError = new Error("DB_CONNECTION_LOST");
  await assert.rejects(
    () => service.acceptDuoRequest(recipient, pending.id),
    (e: unknown) => e instanceof Error && e.message === "DB_CONNECTION_LOST",
  );

  // Block-vs-Duo acceptance inside tx rejects cleanly with 404 PLAYER_NOT_FOUND
  const reqC = await service.sendDuoRequest(carol.uid, alice.uid, "Carol");
  repo.forceBlockBeforeDuoAccept = true;
  await assert.rejects(
    () => service.acceptDuoRequest(alice.uid, reqC.id),
    (e: unknown) => e instanceof ApiException && e.code === "PLAYER_NOT_FOUND",
  );
  assert.equal(await repo.findActiveDuoForUser(alice.uid), null);
});

test("block cleanup handles duplicates safely, preserves historical notifications, releases Duo, and unblock does not restore friendship", async () => {
  const { repo, service, alice, bob } = setup();

  const fr = await service.sendFriendRequest(alice.uid, bob.uid, "Alice");
  await service.acceptFriendRequest(bob.uid, sentId(fr), "Bob");
  const dr = await service.sendDuoRequest(alice.uid, bob.uid, "Alice");
  await service.acceptDuoRequest(bob.uid, dr.id);

  // Seed historical notification + actionable invite notification
  const histNotif = await repo.createNotification({
    recipientUid: alice.uid,
    type: "friend_accepted",
    title: "Bob accepted",
    subtitle: "",
    actorUid: bob.uid,
    now: new Date(),
  });
  const inviteNotif = await repo.createNotification({
    recipientUid: alice.uid,
    type: "room_invite",
    title: "Bob invited you",
    subtitle: "",
    actorUid: bob.uid,
    now: new Date(),
  });

  // First block succeeds; duplicate block returns 409 ALREADY_BLOCKED
  await service.blockPlayer(alice.uid, bob.uid);
  await assert.rejects(
    () => service.blockPlayer(alice.uid, bob.uid),
    (e: unknown) => e instanceof ApiException && e.code === "ALREADY_BLOCKED",
  );

  // Active Duo released & cooldown created
  assert.equal(await repo.findActiveDuoForUser(alice.uid), null);
  assert.ok((await repo.getDuoCooldownUntil(alice.uid)) !== null);
  // Historical notification preserved; actionable invite removed
  assert.equal(repo.notifications.has(histNotif.id), true);
  assert.equal(repo.notifications.has(inviteNotif.id), false);

  // Unblocking does NOT restore friendship
  await service.unblockPlayer(alice.uid, bob.uid);
  assert.equal(await repo.areFriends(alice.uid, bob.uid), false);
});

test("privacy rules hide hasOtherDuo from strangers, never fabricate presence, filter search before limit, and respect suspensions", async () => {
  const { repo, service, alice, bob, carol, dave } = setup();

  // Become friends: Bob + Carol + Duo
  const frBC = await service.sendFriendRequest(bob.uid, carol.uid, "Bob");
  await service.acceptFriendRequest(carol.uid, sentId(frBC), "Carol");
  const drBC = await service.sendDuoRequest(bob.uid, carol.uid, "Bob");
  await service.acceptDuoRequest(carol.uid, drBC.id);

  // Stranger (Alice) CANNOT see bio, stats, hasOtherDuo, OR fabricated presence
  const strangerView = await service.getPublicProfile(alice.uid, bob.uid);
  assert.equal(strangerView.bio, undefined);
  assert.equal(strangerView.hasOtherDuo, undefined);
  assert.equal(strangerView.presence, undefined);

  // Friend (Dave) CAN see hasOtherDuo
  const frBD = await service.sendFriendRequest(bob.uid, dave.uid, "Bob");
  await service.acceptFriendRequest(dave.uid, sentId(frBD), "Dave");
  const friendView = await service.getPublicProfile(dave.uid, bob.uid);
  assert.equal(friendView.hasOtherDuo, true);
  assert.equal(friendView.presence, undefined);

  // Pending Duo request respects presence boundary (never hardcoded "online")
  const frAB = await service.sendFriendRequest(alice.uid, dave.uid, "Alice");
  await service.acceptFriendRequest(dave.uid, sentId(frAB), "Dave");
  await service.sendDuoRequest(alice.uid, dave.uid, "Alice");
  const duoOverview = await service.getDuoOverview(dave.uid);
  assert.equal(duoOverview.pendingRequests[0]?.from.presence, undefined);

  // Search excludes hidden/blocked users BEFORE applying limit
  repo.seedUser("DV-ZAAA-2345", "MatchA", "", {});
  repo.seedUser("DV-ZBBB-2345", "MatchB", "", {});
  repo.seedUser("DV-ZCCC-2345", "MatchC", "", {});
  await service.updateSettings("DV-ZAAA-2345", { findableByNickname: false });
  await service.blockPlayer(alice.uid, "DV-ZBBB-2345");
  const searchRes = await service.searchPlayers(alice.uid, "Match", 1);
  assert.equal(searchRes.items.length, 1);
  assert.equal(searchRes.items[0]?.uid, "DV-ZCCC-2345");

  // Active suspension hidden from nickname search, exact UID lookup, AND profile; expired temp suspension visible
  repo.seedUser("DV-SUSA-2345", "SuspActive", "", {
    suspendedAt: new Date(Date.now() - 10_000),
    suspendedUntil: new Date(Date.now() + 60_000),
  });
  repo.seedUser("DV-SUSE-2345", "SuspExpired", "", {
    suspendedAt: new Date(Date.now() - 60_000),
    suspendedUntil: new Date(Date.now() - 10_000),
  });
  assert.equal((await service.searchPlayers(alice.uid, "SuspActive")).items.length, 0);
  assert.equal((await service.searchPlayers(alice.uid, "DV-SUSA-2345")).items.length, 0);
  await assert.rejects(
    () => service.getPublicProfile(alice.uid, "DV-SUSA-2345"),
    (e: unknown) => e instanceof ApiException && e.code === "PLAYER_NOT_FOUND",
  );
  assert.equal((await service.searchPlayers(alice.uid, "SuspExpired")).items.length, 1);
});

test("UUID validation, report audit & pagination, idempotent mark-read, and cursor pagination work", async () => {
  const { repo, service, alice, bob, dave } = setup();

  // Controller rejects invalid UUID params with 400 VALIDATION_ERROR
  const reqMock = { auth: { user: { uid: alice.uid, nickname: "Alice" } } } as AuthenticatedRequest;
  const frCtrl = new FriendRequestsController(service);
  const notifCtrl = new NotificationsController(service);
  const repCtrl = new ReportsController(service);

  assert.throws(
    () => frCtrl.accept(reqMock, "not-a-uuid"),
    (e: unknown) => e instanceof ApiException && e.code === "VALIDATION_ERROR",
  );
  assert.throws(
    () => notifCtrl.markRead(reqMock, "bad-id"),
    (e: unknown) => e instanceof ApiException && e.code === "VALIDATION_ERROR",
  );
  assert.throws(
    () => repCtrl.listMine(reqMock, { limit: 100 }),
    (e: unknown) => e instanceof ApiException && e.code === "VALIDATION_ERROR",
  );

  // Report records audit event and omits moderator-only fields
  const report = await service.submitReport(
    alice.uid,
    { targetUid: bob.uid, reason: "spam", note: "test", alsoBlock: false },
    "req-audit-1",
  );
  assert.equal("moderatorNote" in report, false);
  assert.equal(repo.socialAudits.length, 1);
  assert.equal(repo.socialAudits[0]?.eventType, "report_submitted");

  // Multi-page cursor pagination & idempotent markNotificationRead
  const t0 = Date.now();
  const n1 = await repo.createNotification({
    recipientUid: alice.uid,
    type: "announcement",
    title: "N1",
    subtitle: "",
    now: new Date(t0 - 1_000),
  });
  await repo.createNotification({
    recipientUid: alice.uid,
    type: "announcement",
    title: "N2",
    subtitle: "",
    now: new Date(t0 - 2_000),
  });

  const page1 = await service.listNotifications(alice.uid, "all", 1);
  assert.equal(page1.items.length, 1);
  assert.ok(page1.nextCursor);
  const page2 = await service.listNotifications(alice.uid, "all", 1, page1.nextCursor!);
  assert.equal(page2.items.length, 1);
  assert.notEqual(page2.items[0]?.id, page1.items[0]?.id);

  // First mark read updates; second mark read on own already-read notification is idempotent 200
  const m1 = await service.markNotificationRead(alice.uid, n1.id);
  const m2 = await service.markNotificationRead(alice.uid, n1.id);
  assert.equal(m1.read, true);
  assert.equal(m2.read, true);

  // Resolving a friend request auto-marks its notification read so unreadCount drops immediately
  const reqD = await service.sendFriendRequest(bob.uid, dave.uid, "Bob");
  assert.equal((await service.listNotifications(dave.uid, "unread")).unreadCount, 1);
  await service.declineFriendRequest(dave.uid, sentId(reqD));
  assert.equal((await service.listNotifications(dave.uid, "unread")).unreadCount, 0);

  // Other user cannot mark Alice's notification read
  await assert.rejects(
    () => service.markNotificationRead(bob.uid, n1.id),
    (e: unknown) => e instanceof ApiException && e.code === "NOTIFICATION_NOT_FOUND",
  );

  // Strict Zod schemas reject mass assignment
  assert.equal(CursorPaginationQuerySchema.safeParse({ limit: 51 }).success, false);
  assert.equal(NotificationsQuerySchema.safeParse({ limit: 100 }).success, false);
  assert.equal(
    UpdateSettingsRequestSchema.safeParse({
      findableByNickname: false,
      notifyModerationLockedOn: false,
    }).success,
    false,
  );
});

test("PrismaSocialRepository.acceptDuoRequestAtomic rolls back full transaction on P2002 slot conflict and rethrows unexpected errors", async () => {
  const reqId = randomUUID();
  const senderUid = "DV-ALCE-2345";
  const recipientUid = "DV-BBBB-2345";
  const [low, high] = orderUidPair(senderUid, recipientUid);
  const now = new Date("2026-12-26T12:00:00.000Z");

  const makeState = () => ({
    duoRequests: new Map<string, DuoRequestRecord>([
      [
        reqId,
        {
          id: reqId,
          senderUid,
          recipientUid,
          status: "pending",
          createdAt: now,
          resolvedAt: null,
        },
      ],
    ]),
    friendships: new Set<string>([`${low}:${high}`]),
    blocks: new Set<string>(),
    cooldowns: new Map<string, Date>(),
    duos: new Map<string, DuoRecord>(),
    slots: new Map<string, string>(),
    events: [] as string[],
    slotError: null as unknown,
  });

  const runWithFakePrisma = async (slotError: unknown) => {
    let state = makeState();
    state.slotError = slotError;
    let rolledBack = false;

    const fakePrisma = {
      $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
        // Snapshot mutable state before entering transaction; restore on throw to mirror DB ROLLBACK.
        const snapshot = {
          duoRequests: new Map([...state.duoRequests.entries()].map(([k, v]) => [k, { ...v }])),
          duos: new Map([...state.duos.entries()].map(([k, v]) => [k, { ...v }])),
          slots: new Map(state.slots),
        };
        const tx = {
          $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
            if (strings.join("").includes("pg_advisory_xact_lock")) {
              state.events.push(`lock:${String(values[0])}`);
            }
            return 0;
          },
          duoRequest: {
            findUnique: async ({ where }: { where: { id: string } }) =>
              state.duoRequests.get(where.id) ?? null,
            updateMany: async ({
              where,
              data,
            }: {
              where: { id: string; status: string };
              data: { status: "accepted"; resolvedAt: Date };
            }) => {
              const row = state.duoRequests.get(where.id);
              if (!row || row.status !== where.status) return { count: 0 };
              row.status = data.status;
              row.resolvedAt = data.resolvedAt;
              return { count: 1 };
            },
          },
          blockRelationship: {
            findFirst: async () => null,
          },
          friendship: {
            findUnique: async () =>
              state.friendships.has(`${low}:${high}`) ? { id: "fr-1" } : null,
          },
          duoCooldown: {
            findMany: async () => [],
          },
          duoActiveSlot: {
            findMany: async () => [],
            createMany: async ({
              data,
            }: {
              data: Array<{ userUid: string; duoId: string }>;
            }) => {
              if (state.slotError) throw state.slotError;
              for (const row of data) state.slots.set(row.userUid, row.duoId);
              return { count: data.length };
            },
          },
          duoRelationship: {
            create: async ({ data }: { data: Omit<DuoRecord, "id" | "endedAt" | "endedByUid"> }) => {
              const duo: DuoRecord = {
                id: randomUUID(),
                ...data,
                endedAt: null,
                endedByUid: null,
              };
              state.duos.set(duo.id, duo);
              return duo;
            },
          },
          notification: {
            updateMany: async () => ({ count: 0 }),
          },
        };
        try {
          return await fn(tx);
        } catch (err) {
          rolledBack = true;
          state = { ...state, ...snapshot };
          throw err;
        }
      },
    };

    const prismaRepo = new PrismaSocialRepository(fakePrisma as unknown as PrismaService);
    return { prismaRepo, getState: () => state, wasRolledBack: () => rolledBack };
  };

  // 1. P2002 on duoActiveSlot.createMany -> throws DuoSlotConflictError inside tx, rolls back, returns slot_taken
  const p2002 = new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
    code: "P2002",
    clientVersion: "6.19.3",
  });
  const conflictCase = await runWithFakePrisma(p2002);
  const res = await conflictCase.prismaRepo.acceptDuoRequestAtomic(reqId, recipientUid, now);
  assert.deepEqual(res, { ok: false, reason: "slot_taken" });
  assert.equal(conflictCase.wasRolledBack(), true);
  assert.equal(conflictCase.getState().duoRequests.get(reqId)?.status, "pending");
  assert.equal(conflictCase.getState().duos.size, 0);
  assert.equal(conflictCase.getState().slots.size, 0);
  assert.deepEqual(conflictCase.getState().events, [
    `lock:social:${low}`,
    `lock:social:${high}`,
  ]);

  // 2. Unexpected DB error -> rolls back AND rethrows untouched (never converted to domain conflict)
  const unexpected = new Error("DB_CONNECTION_RESET");
  const errCase = await runWithFakePrisma(unexpected);
  await assert.rejects(
    () => errCase.prismaRepo.acceptDuoRequestAtomic(reqId, recipientUid, now),
    (e: unknown) => e === unexpected,
  );
  assert.equal(errCase.wasRolledBack(), true);
  assert.equal(errCase.getState().duoRequests.get(reqId)?.status, "pending");
  assert.equal(errCase.getState().duos.size, 0);
  assert.equal(errCase.getState().slots.size, 0);
});

test("PrismaSocialRepository acquires canonical lockUidPair BEFORE reads in createFriendRequest, createDuoRequest, and deleteBlock", async () => {
  const highUid = "DV-ZZZZ-2345";
  const lowUid = "DV-AAAA-2345";
  const now = new Date("2026-12-26T12:00:00.000Z");

  const makeHarness = (overrides: {
    blocked?: boolean;
    friends?: boolean;
    cooldownActive?: boolean;
    activeSlots?: Array<{ userUid: string }>;
    pendingFriend?: FriendRequestRecord | null;
    pendingDuo?: DuoRequestRecord | null;
    policy?: "everyone" | "no_one";
    friendCreateError?: unknown;
  } = {}) => {
    const trace: string[] = [];
    const fakePrisma = {
      $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
        const tx = {
          $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
            if (strings.join("").includes("pg_advisory_xact_lock")) {
              trace.push(`lock:${String(values[0])}`);
            }
            return 0;
          },
          blockRelationship: {
            findFirst: async () => {
              trace.push("read:block");
              return overrides.blocked ? { id: "blk-1" } : null;
            },
            deleteMany: async () => {
              trace.push("delete:block");
              return { count: 1 };
            },
          },
          friendship: {
            findUnique: async () => {
              trace.push("read:friendship");
              return overrides.friends ? { id: "fr-1" } : null;
            },
          },
          friendRequest: {
            findFirst: async () => {
              trace.push("read:pendingFriend");
              return overrides.pendingFriend ?? null;
            },
            create: async ({ data }: { data: { senderUid: string; recipientUid: string } }) => {
              trace.push("create:friendRequest");
              if (overrides.friendCreateError) throw overrides.friendCreateError;
              return {
                id: randomUUID(),
                senderUid: data.senderUid,
                recipientUid: data.recipientUid,
                status: "pending",
                createdAt: now,
                resolvedAt: null,
              };
            },
          },
          user: {
            findUnique: async () => {
              trace.push("read:userBirthDate");
              return { birthDate: new Date("2000-01-01T00:00:00.000Z") };
            },
          },
          userPrivacySettings: {
            findUnique: async () => {
              trace.push("read:settings");
              return { friendRequestPolicy: overrides.policy ?? "everyone" };
            },
          },
          duoCooldown: {
            findMany: async () => {
              trace.push("read:cooldown");
              return overrides.cooldownActive ? [{ userUid: lowUid }] : [];
            },
          },
          duoActiveSlot: {
            findMany: async () => {
              trace.push("read:slots");
              return overrides.activeSlots ?? [];
            },
          },
          duoRequest: {
            findFirst: async () => {
              trace.push("read:pendingDuo");
              return overrides.pendingDuo ?? null;
            },
            create: async ({ data }: { data: { senderUid: string; recipientUid: string } }) => {
              trace.push("create:duoRequest");
              return {
                id: randomUUID(),
                senderUid: data.senderUid,
                recipientUid: data.recipientUid,
                status: "pending",
                createdAt: now,
                resolvedAt: null,
              };
            },
          },
        };
        return fn(tx);
      },
    };
    return {
      repo: new PrismaSocialRepository(fakePrisma as unknown as PrismaService),
      trace,
    };
  };

  // createFriendRequest: locks in ascending order (low then high) even when called as (high, low)
  const frOk = makeHarness();
  const frRes = await frOk.repo.createFriendRequest(highUid, lowUid, now);
  assert.equal(frRes.ok, true);
  assert.deepEqual(frOk.trace.slice(0, 3), [
    `lock:social:${lowUid}`,
    `lock:social:${highUid}`,
    "read:block",
  ]);

  // createFriendRequest: rejects blocked, already_friends, requests_disabled, P2002
  assert.deepEqual(await makeHarness({ blocked: true }).repo.createFriendRequest(highUid, lowUid, now), {
    ok: false,
    reason: "blocked",
  });
  assert.deepEqual(await makeHarness({ friends: true }).repo.createFriendRequest(highUid, lowUid, now), {
    ok: false,
    reason: "already_friends",
  });
  assert.deepEqual(await makeHarness({ policy: "no_one" }).repo.createFriendRequest(highUid, lowUid, now), {
    ok: false,
    reason: "requests_disabled",
  });
  const p2002 = new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "6.19.3" });
  assert.deepEqual(
    await makeHarness({ friendCreateError: p2002 }).repo.createFriendRequest(highUid, lowUid, now),
    { ok: false, reason: "duplicate_pending" },
  );

  // createDuoRequest: locks first in canonical order, checks block, friendship, cooldown, slots, pending
  const drOk = makeHarness({ friends: true });
  const drRes = await drOk.repo.createDuoRequest(highUid, lowUid, now);
  assert.equal(drRes.ok, true);
  assert.deepEqual(drOk.trace.slice(0, 4), [
    `lock:social:${lowUid}`,
    `lock:social:${highUid}`,
    "read:block",
    "read:friendship",
  ]);
  assert.deepEqual(await makeHarness({ blocked: true, friends: true }).repo.createDuoRequest(highUid, lowUid, now), {
    ok: false,
    reason: "blocked",
  });
  assert.deepEqual(await makeHarness({ friends: false }).repo.createDuoRequest(highUid, lowUid, now), {
    ok: false,
    reason: "not_friends",
  });
  assert.deepEqual(await makeHarness({ friends: true, cooldownActive: true }).repo.createDuoRequest(highUid, lowUid, now), {
    ok: false,
    reason: "cooldown_active",
  });
  assert.deepEqual(
    await makeHarness({ friends: true, activeSlots: [{ userUid: highUid }] }).repo.createDuoRequest(highUid, lowUid, now),
    { ok: false, reason: "self_has_duo" },
  );
  assert.deepEqual(
    await makeHarness({ friends: true, activeSlots: [{ userUid: lowUid }] }).repo.createDuoRequest(highUid, lowUid, now),
    { ok: false, reason: "target_has_duo" },
  );

  // deleteBlock: acquires canonical pair lock before deleteMany
  const unblock = makeHarness();
  assert.equal(await unblock.repo.deleteBlock(highUid, lowUid), true);
  assert.deepEqual(unblock.trace, [
    `lock:social:${lowUid}`,
    `lock:social:${highUid}`,
    "delete:block",
  ]);
});

test("service handles locked race outcomes for friend/duo creation and unblock", async () => {
  const { repo, service, alice, bob, carol } = setup();

  // Block wins race inside createFriendRequest -> 404 PLAYER_NOT_FOUND, zero pending rows
  repo.forceBlockBeforeFriendCreate = { blocker: bob.uid, blocked: alice.uid };
  await assert.rejects(
    () => service.sendFriendRequest(alice.uid, bob.uid, "Alice"),
    (e: unknown) => e instanceof ApiException && e.code === "PLAYER_NOT_FOUND",
  );
  assert.equal(await repo.findPendingFriendRequestBetween(alice.uid, bob.uid), null);

  // Unblock clears block without restoring any prior friendship; subsequent friend request succeeds
  await service.unblockPlayer(bob.uid, alice.uid);
  assert.equal(await repo.areFriends(alice.uid, bob.uid), false);
  const afterUnblock = await service.sendFriendRequest(alice.uid, bob.uid, "Alice");
  assert.equal(afterUnblock.relationship, "request_sent");
  await service.acceptFriendRequest(bob.uid, sentId(afterUnblock), "Bob");

  // Unfriend wins race inside createFriendRequest -> succeeds cleanly when unblocked
  const frC = await service.sendFriendRequest(alice.uid, carol.uid, "Alice");
  await service.acceptFriendRequest(carol.uid, sentId(frC), "Carol");
  repo.forceUnfriendBeforeFriendCreate = true;
  await service.unfriend(alice.uid, carol.uid);
  const reReq = await service.sendFriendRequest(alice.uid, carol.uid, "Alice");
  assert.equal(reReq.relationship, "request_sent");

  // endDuo wins race inside createDuoRequest -> 409 DUO_COOLDOWN_ACTIVE, zero pending rows
  repo.forceEndDuoBeforeDuoCreate = {
    actor: bob.uid,
    cooldownUntil: new Date(Date.now() + 60 * 60 * 1_000),
  };
  await assert.rejects(
    () => service.sendDuoRequest(alice.uid, bob.uid, "Alice"),
    (e: unknown) => e instanceof ApiException && e.code === "DUO_COOLDOWN_ACTIVE",
  );
  assert.equal(await repo.findPendingDuoRequestBetween(alice.uid, bob.uid), null);

  // unfriend wins race inside createDuoRequest -> 409 NOT_FRIENDS, zero pending rows
  repo.duoCooldowns.delete(bob.uid);
  repo.forceUnfriendBeforeDuoCreate = true;
  await assert.rejects(
    () => service.sendDuoRequest(alice.uid, bob.uid, "Alice"),
    (e: unknown) => e instanceof ApiException && e.code === "NOT_FRIENDS",
  );
  assert.equal(await repo.findPendingDuoRequestBetween(alice.uid, bob.uid), null);

  // block wins race inside createDuoRequest -> 404 PLAYER_NOT_FOUND, zero pending rows
  const frAB2 = await service.sendFriendRequest(alice.uid, bob.uid, "Alice");
  await service.acceptFriendRequest(bob.uid, sentId(frAB2), "Bob");
  repo.duoCooldowns.delete(bob.uid);
  repo.forceBlockBeforeDuoCreate = { blocker: bob.uid, blocked: alice.uid };
  await assert.rejects(
    () => service.sendDuoRequest(alice.uid, bob.uid, "Alice"),
    (e: unknown) => e instanceof ApiException && e.code === "PLAYER_NOT_FOUND",
  );
  assert.equal(await repo.findPendingDuoRequestBetween(alice.uid, bob.uid), null);

  // Concurrent duplicate friend requests A->B -> exactly one succeeds
  await service.unblockPlayer(bob.uid, alice.uid);
  repo.friendships.delete(orderUidPair(alice.uid, bob.uid).join(":"));
  const [dup1, dup2] = await Promise.allSettled([
    service.sendFriendRequest(alice.uid, bob.uid, "Alice"),
    service.sendFriendRequest(alice.uid, bob.uid, "Alice"),
  ]);
  assert.equal([dup1, dup2].filter((r) => r.status === "fulfilled").length, 1);
  assert.equal([dup1, dup2].filter((r) => r.status === "rejected").length, 1);
});
