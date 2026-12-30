import type {
  AvatarConfigDTO,
  NotificationType,
  ReportReason,
  ReportStatus,
  SettingsDTO,
} from "@duoverse/contracts";
import type { KeysetCursor } from "./social.constants";

export type SocialRequestState = "pending" | "accepted" | "declined" | "cancelled";

export interface SocialUserRecord {
  id: string;
  uid: string;
  nickname: string | null;
  bio: string;
  coverId: string;
  avatarJson: AvatarConfigDTO | null;
  level: number;
  /** Server-internal UTC birth date used solely for minor privacy caps; NEVER projected to DTOs. */
  birthDate?: Date;
  suspendedAt: Date | null;
  suspendedUntil: Date | null;
}

export interface PrivacySettingsRecord {
  userUid: string;
  findableByNickname: boolean;
  friendRequestPolicy: SettingsDTO["friendRequestPolicy"];
  showOnlineStatus: boolean;
  readReceipts: boolean;
  notifyRequests: boolean;
  notifyInvites: boolean;
  notifyMessages: boolean;
  notifyAnnouncements: boolean;
}

export const DEFAULT_PRIVACY_SETTINGS = (userUid: string): PrivacySettingsRecord => ({
  userUid,
  findableByNickname: true,
  friendRequestPolicy: "everyone",
  showOnlineStatus: true,
  readReceipts: true,
  notifyRequests: true,
  notifyInvites: true,
  notifyMessages: true,
  notifyAnnouncements: true,
});

export interface FriendRequestRecord {
  id: string;
  senderUid: string;
  recipientUid: string;
  status: SocialRequestState;
  createdAt: Date;
  resolvedAt: Date | null;
}

export interface DuoRecord {
  id: string;
  userLowUid: string;
  userHighUid: string;
  active: boolean;
  streakDays: number;
  startedAt: Date;
  endedAt: Date | null;
  endedByUid: string | null;
}

export interface DuoRequestRecord {
  id: string;
  senderUid: string;
  recipientUid: string;
  status: SocialRequestState;
  createdAt: Date;
  resolvedAt: Date | null;
}

export interface ReportRecord {
  id: string;
  reporterUid: string;
  targetUid: string;
  reason: ReportReason;
  note: string;
  moderatorNote: string | null;
  assignedToUid: string | null;
  status: ReportStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface NotificationRecord {
  id: string;
  recipientUid: string;
  type: NotificationType;
  title: string;
  subtitle: string;
  actorUid: string | null;
  roomCode: string | null;
  roomClosed: boolean;
  requestId: string | null;
  dedupeKey: string | null;
  readAt: Date | null;
  createdAt: Date;
}

export type CreateFriendRequestResult =
  | { ok: true; record: FriendRequestRecord }
  | {
      ok: false;
      reason:
        | "blocked"
        | "already_friends"
        | "requests_disabled"
        | "duplicate_pending";
      existing?: FriendRequestRecord;
    };

export type CreateDuoRequestResult =
  | { ok: true; record: DuoRequestRecord }
  | {
      ok: false;
      reason:
        | "blocked"
        | "not_friends"
        | "self_has_duo"
        | "target_has_duo"
        | "cooldown_active"
        | "duplicate_pending";
    };

export type AcceptFriendResult =
  | { ok: true; request: FriendRequestRecord }
  | { ok: false; reason: "not_found" | "blocked" };

export type AcceptDuoResult =
  | { ok: true; duo: DuoRecord }
  | {
      ok: false;
      reason: "not_found" | "blocked" | "not_friends" | "cooldown_active" | "slot_taken";
    };

export type SubmitReportAtomicResult =
  | { ok: true; report: ReportRecord }
  | { ok: false; reason: "duplicate_recent" | "message_not_found" };

export type MarkReadResult = "updated" | "already_read" | "not_found";

export interface SocialAuditInput {
  actorUid: string;
  targetUid: string | null;
  eventType: string;
  requestId: string;
  metadata?: Record<string, string | number | boolean | null>;
  now: Date;
}

export interface SocialRepository {
  findUserByUid(uid: string): Promise<SocialUserRecord | null>;
  findUsersByUids(uids: string[]): Promise<SocialUserRecord[]>;
  /**
   * Filters excluded (blocked, non-findable, actively suspended) users BEFORE applying `limit`
   * so eligible matches beyond row `limit` are never hidden or starved.
   */
  searchEligibleUsers(input: {
    actorUid: string;
    query: string;
    limit: number;
    now: Date;
  }): Promise<SocialUserRecord[]>;

  getPrivacySettings(userUid: string): Promise<PrivacySettingsRecord>;
  upsertPrivacySettings(
    userUid: string,
    patch: Partial<Omit<PrivacySettingsRecord, "userUid">>,
  ): Promise<PrivacySettingsRecord>;

  isBlockedEitherWay(uidA: string, uidB: string): Promise<boolean>;
  listBlockedUids(blockerUid: string): Promise<string[]>;
  createBlockAndCleanup(
    blockerUid: string,
    blockedUid: string,
    now: Date,
    cooldownUntil: Date,
  ): Promise<boolean>;
  findConversationIdForPair?(uidA: string, uidB: string): Promise<string | null>;
  deleteBlock(blockerUid: string, blockedUid: string): Promise<boolean>;

  areFriends(uidA: string, uidB: string): Promise<boolean>;
  listFriendUids(userUid: string): Promise<string[]>;
  removeFriendshipAndDuo(
    uidA: string,
    uidB: string,
    actorUid: string,
    now: Date,
    cooldownUntil: Date,
  ): Promise<boolean>;

  findPendingFriendRequestBetween(uidA: string, uidB: string): Promise<FriendRequestRecord | null>;
  findFriendRequestById(id: string): Promise<FriendRequestRecord | null>;
  listFriendRequests(
    userUid: string,
    direction: "incoming" | "outgoing",
  ): Promise<FriendRequestRecord[]>;
  createFriendRequest(
    senderUid: string,
    recipientUid: string,
    now: Date,
  ): Promise<CreateFriendRequestResult>;
  acceptFriendRequestAtomic(
    requestId: string,
    recipientUid: string,
    now: Date,
  ): Promise<AcceptFriendResult>;
  acceptMutualFriendRequestAtomic(
    requestId: string,
    senderUid: string,
    recipientUid: string,
    now: Date,
  ): Promise<"accepted" | "not_found" | "blocked">;
  resolveFriendRequest(
    requestId: string,
    expectedActorField: "senderUid" | "recipientUid",
    actorUid: string,
    nextStatus: "declined" | "cancelled",
    now: Date,
  ): Promise<boolean>;

  findActiveDuoForUser(userUid: string): Promise<DuoRecord | null>;
  getDuoCooldownUntil(userUid: string): Promise<Date | null>;
  findPendingDuoRequestBetween(uidA: string, uidB: string): Promise<DuoRequestRecord | null>;
  findDuoRequestById(id: string): Promise<DuoRequestRecord | null>;
  listPendingDuoRequests(userUid: string): Promise<DuoRequestRecord[]>;
  createDuoRequest(
    senderUid: string,
    recipientUid: string,
    now: Date,
  ): Promise<CreateDuoRequestResult>;
  acceptDuoRequestAtomic(
    requestId: string,
    recipientUid: string,
    now: Date,
  ): Promise<AcceptDuoResult>;
  resolveDuoRequest(
    requestId: string,
    expectedActorField: "senderUid" | "recipientUid",
    actorUid: string,
    nextStatus: "declined" | "cancelled",
    now: Date,
  ): Promise<boolean>;
  endActiveDuo(actorUid: string, now: Date, cooldownUntil: Date): Promise<boolean>;

  submitReportAtomic(input: {
    reporterUid: string;
    targetUid: string;
    reason: ReportReason;
    note: string;
    alsoBlock: boolean;
    messageIds?: string[];
    dedupeSince: Date;
    now: Date;
    cooldownUntil: Date;
    requestId: string;
  }): Promise<SubmitReportAtomicResult>;
  listReportsByReporter(
    reporterUid: string,
    limit: number,
    cursor: KeysetCursor | null,
  ): Promise<{ items: ReportRecord[]; nextCursor: string | null }>;

  createNotification(input: {
    recipientUid: string;
    type: NotificationType;
    title: string;
    subtitle: string;
    actorUid?: string | null;
    roomCode?: string | null;
    requestId?: string | null;
    dedupeKey?: string | null;
    now: Date;
  }): Promise<NotificationRecord>;
  listNotifications(
    recipientUid: string,
    filter: "all" | "unread",
    limit: number,
    cursor: KeysetCursor | null,
  ): Promise<{ items: NotificationRecord[]; unreadCount: number; nextCursor: string | null }>;
  markNotificationRead(id: string, recipientUid: string, now: Date): Promise<MarkReadResult>;
  markAllNotificationsRead(recipientUid: string, now: Date): Promise<void>;
  countUnreadNotifications(recipientUid: string): Promise<number>;

  recordSocialAudit(input: SocialAuditInput): Promise<void>;
}
