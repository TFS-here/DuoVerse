import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import type { AvatarConfigDTO } from "@duoverse/contracts";
import { lockUidList } from "../common/pair-locks";
import { txCreateAllActiveParent } from "../common/voice-revocation-tx";
import { PrismaService } from "../database/prisma.service";
import type {
  AuditEventInput,
  AuthContext,
  AuthRepository,
  AuthUserRecord,
  RestrictedScope,
  SessionRecord,
  UserDataExport,
} from "./auth.types";
import { buildInitialPrivacySettings } from "../social/privacy-policy";

function parseRestrictedScope(raw: string | null): RestrictedScope | null {
  if (raw === "chat" || raw === "voice" || raw === "chat_and_voice") return raw;
  return null;
}

function mapUser(row: {
  id: string;
  uid: string;
  email: string;
  role: "player" | "moderator" | "admin";
  nickname: string | null;
  bio: string;
  coverId: string;
  avatarJson: Prisma.JsonValue;
  level: number;
  xp: number;
  birthDate: Date;
  emailVerifiedAt: Date | null;
  onboardingCompletedAt: Date | null;
  suspendedAt: Date | null;
  suspendedUntil: Date | null;
  suspensionReason: string | null;
  restrictedScope: string | null;
  restrictedUntil: Date | null;
  restrictionReason: string | null;
  mfaEnabled: boolean;
  deletionRequestedAt: Date | null;
  deletionScheduledFor: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): AuthUserRecord {
  return {
    ...row,
    avatarJson: row.avatarJson as AvatarConfigDTO | null,
    restrictedScope: parseRestrictedScope(row.restrictedScope),
  };
}

function mapSession(row: {
  id: string;
  userId: string;
  tokenHash: string;
  reauthValidUntil: Date | null;
  mfaVerifiedAt: Date | null;
  ipAddress: string | null;
  userAgent: string | null;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
  lastSeenAt: Date;
}): SessionRecord {
  return { ...row };
}

@Injectable()
export class PrismaAuthRepository implements AuthRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findUserByEmail(email: string) {
    const row = await this.prisma.user.findUnique({
      where: { email },
      include: { credential: true },
    });
    if (!row) return null;
    return { ...mapUser(row), passwordHash: row.credential?.passwordHash ?? null };
  }

  async findUserById(userId: string) {
    const row = await this.prisma.user.findUnique({ where: { id: userId } });
    return row ? mapUser(row) : null;
  }

  async findPasswordHashByUserId(userId: string) {
    const cred = await this.prisma.credential.findUnique({ where: { userId } });
    return cred?.passwordHash ?? null;
  }

  async createUserWithCredentialAndToken(input: {
    uid: string;
    email: string;
    birthDate: Date;
    avatarJson: AvatarConfigDTO;
    passwordHash: string;
    verificationTokenHash: string;
    verificationExpiresAt: Date;
  }): Promise<AuthUserRecord> {
    const initialPrivacy = buildInitialPrivacySettings(input.uid, input.birthDate);
    const created = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          uid: input.uid,
          email: input.email,
          birthDate: input.birthDate,
          avatarJson: input.avatarJson as unknown as Prisma.InputJsonValue,
          credential: { create: { passwordHash: input.passwordHash } },
          privacySettings: {
            create: {
              findableByNickname: initialPrivacy.findableByNickname,
              friendRequestPolicy: initialPrivacy.friendRequestPolicy,
              showOnlineStatus: initialPrivacy.showOnlineStatus,
              readReceipts: initialPrivacy.readReceipts,
              notifyRequests: initialPrivacy.notifyRequests,
              notifyInvites: initialPrivacy.notifyInvites,
              notifyMessages: initialPrivacy.notifyMessages,
              notifyAnnouncements: initialPrivacy.notifyAnnouncements,
            },
          },
          emailVerificationTokens: {
            create: {
              tokenHash: input.verificationTokenHash,
              expiresAt: input.verificationExpiresAt,
            },
          },
        },
      });
      return user;
    });
    return mapUser(created);
  }

  async createSession(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    ipAddress: string | null;
    userAgent: string | null;
    mfaVerifiedAt?: Date | null;
  }): Promise<SessionRecord> {
    const row = await this.prisma.session.create({
      data: {
        userId: input.userId,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
        mfaVerifiedAt: input.mfaVerifiedAt ?? null,
      },
    });
    return mapSession(row);
  }

  async findActiveSessionByTokenHash(tokenHash: string, now: Date): Promise<AuthContext | null> {
    const row = await this.prisma.session.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
    if (!row || row.revokedAt !== null || row.expiresAt.getTime() <= now.getTime()) {
      return null;
    }
    return {
      session: mapSession(row),
      user: mapUser(row.user),
    };
  }

  async revokeSessionById(sessionId: string, now: Date): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const session = await tx.session.findUnique({
        where: { id: sessionId },
        select: { id: true, revokedAt: true, user: { select: { uid: true } } },
      });
      if (!session || session.revokedAt !== null) return;
      await lockUidList(tx, [session.user.uid]);
      const claimed = await tx.session.updateMany({
        where: { id: sessionId, revokedAt: null },
        data: { revokedAt: now },
      });
      if (claimed.count === 1) {
        await txCreateAllActiveParent(tx, {
          eventType: "session_revoked",
          targetUid: session.user.uid,
          now,
        });
      }
    });
  }

  async revokeAllUserSessions(userId: string, now: Date): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { uid: true },
      });
      if (user) {
        await lockUidList(tx, [user.uid]);
      }
      const res = await tx.session.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });
      if (user && res.count > 0) {
        await txCreateAllActiveParent(tx, {
          eventType: "session_revoked",
          targetUid: user.uid,
          now,
        });
      }
      return res.count;
    });
  }

  async setSessionReauthUntil(sessionId: string, until: Date): Promise<void> {
    await this.prisma.session.update({
      where: { id: sessionId },
      data: { reauthValidUntil: until },
    });
  }

  async createEmailVerificationToken(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<void> {
    await this.prisma.emailVerificationToken.create({ data: input });
  }

  async consumeEmailVerificationToken(tokenHash: string, now: Date): Promise<string | null> {
    return this.prisma.$transaction(async (tx) => {
      const token = await tx.emailVerificationToken.findUnique({ where: { tokenHash } });
      if (!token || token.consumedAt !== null || token.expiresAt.getTime() <= now.getTime()) {
        return null;
      }
      // Atomic single-use claim prevents concurrent token replay.
      const claimed = await tx.emailVerificationToken.updateMany({
        where: { id: token.id, consumedAt: null },
        data: { consumedAt: now },
      });
      if (claimed.count !== 1) return null;

      await tx.user.update({
        where: { id: token.userId },
        data: { emailVerifiedAt: now },
      });
      return token.userId;
    });
  }

  async createPasswordResetToken(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<void> {
    await this.prisma.passwordResetToken.create({ data: input });
  }

  async consumePasswordResetTokenAndUpdatePassword(input: {
    tokenHash: string;
    newPasswordHash: string;
    now: Date;
  }): Promise<string | null> {
    return this.prisma.$transaction(async (tx) => {
      const token = await tx.passwordResetToken.findUnique({ where: { tokenHash: input.tokenHash } });
      if (!token || token.consumedAt !== null || token.expiresAt.getTime() <= input.now.getTime()) {
        return null;
      }
      const claimed = await tx.passwordResetToken.updateMany({
        where: { id: token.id, consumedAt: null },
        data: { consumedAt: input.now },
      });
      if (claimed.count !== 1) return null;

      const user = await tx.user.findUnique({
        where: { id: token.userId },
        select: { uid: true },
      });
      if (user) {
        await lockUidList(tx, [user.uid]);
      }
      await tx.credential.update({
        where: { userId: token.userId },
        data: {
          passwordHash: input.newPasswordHash,
          passwordUpdatedAt: input.now,
        },
      });
      // Revoke ALL active sessions for this account on password reset completion.
      await tx.session.updateMany({
        where: { userId: token.userId, revokedAt: null },
        data: { revokedAt: input.now },
      });
      if (user) {
        await txCreateAllActiveParent(tx, {
          eventType: "session_revoked",
          targetUid: user.uid,
          now: input.now,
        });
      }
      return token.userId;
    });
  }

  async updatePasswordAndRevokeOtherSessions(input: {
    userId: string;
    keepSessionId: string;
    newPasswordHash: string;
    now: Date;
  }): Promise<string[]> {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: input.userId },
        select: { uid: true },
      });
      if (user) {
        await lockUidList(tx, [user.uid]);
      }
      await tx.credential.update({
        where: { userId: input.userId },
        data: {
          passwordHash: input.newPasswordHash,
          passwordUpdatedAt: input.now,
        },
      });
      const others = await tx.session.findMany({
        where: {
          userId: input.userId,
          id: { not: input.keepSessionId },
          revokedAt: null,
        },
        select: { id: true },
      });
      const otherIds = others.map((s) => s.id);
      if (otherIds.length > 0) {
        await tx.session.updateMany({
          where: { id: { in: otherIds }, revokedAt: null },
          data: { revokedAt: input.now },
        });
        if (user) {
          await txCreateAllActiveParent(tx, {
            eventType: "session_revoked",
            targetUid: user.uid,
            now: input.now,
          });
        }
      }
      return otherIds;
    });
  }

  async updateProfile(input: {
    userId: string;
    nickname: string;
    bio?: string;
    coverId?: string;
    markOnboardingComplete?: boolean;
    now: Date;
  }): Promise<AuthUserRecord> {
    const existing = input.markOnboardingComplete
      ? await this.prisma.user.findUnique({
          where: { id: input.userId },
          select: { onboardingCompletedAt: true },
        })
      : null;
    const row = await this.prisma.user.update({
      where: { id: input.userId },
      data: {
        nickname: input.nickname,
        ...(input.bio !== undefined ? { bio: input.bio } : {}),
        ...(input.coverId !== undefined ? { coverId: input.coverId } : {}),
        ...(input.markOnboardingComplete && !existing?.onboardingCompletedAt
          ? { onboardingCompletedAt: input.now }
          : {}),
      },
    });
    return mapUser(row);
  }

  async updateAvatar(input: {
    userId: string;
    avatar: AvatarConfigDTO;
    now: Date;
  }): Promise<AuthUserRecord> {
    const row = await this.prisma.user.update({
      where: { id: input.userId },
      data: {
        avatarJson: input.avatar as unknown as Prisma.InputJsonValue,
      },
    });
    return mapUser(row);
  }

  async recordAuditEvent(event: AuditEventInput): Promise<void> {
    await this.prisma.authenticationAuditEvent.create({
      data: {
        userId: event.userId,
        eventType: event.eventType,
        outcome: event.outcome,
        requestId: event.requestId,
        ipAddress: event.ipAddress,
        userAgent: event.userAgent,
        metadata: event.metadata as Prisma.InputJsonValue | undefined,
      },
    });
  }

  async exportUserData(userId: string, now: Date): Promise<UserDataExport | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        uid: true,
        nickname: true,
        bio: true,
        coverId: true,
        avatarJson: true,
        level: true,
        xp: true,
        emailVerifiedAt: true,
        onboardingCompletedAt: true,
        createdAt: true,
      },
    });
    if (!user) return null;

    const [settings, friendships, blocks, matchRows, reportRows] = await Promise.all([
      this.prisma.userPrivacySettings.findUnique({
        where: { userUid: user.uid },
        select: {
          findableByNickname: true,
          friendRequestPolicy: true,
          showOnlineStatus: true,
          readReceipts: true,
          notifyRequests: true,
          notifyInvites: true,
          notifyMessages: true,
          notifyAnnouncements: true,
        },
      }),
      this.prisma.friendship.findMany({
        where: { OR: [{ userLowUid: user.uid }, { userHighUid: user.uid }] },
        select: { userLowUid: true, userHighUid: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        take: 200,
      }),
      this.prisma.blockRelationship.findMany({
        where: { blockerUid: user.uid },
        select: { blockedUid: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        take: 200,
      }),
      this.prisma.matchPlayer.findMany({
        where: { userUid: user.uid },
        select: {
          matchId: true,
          seat: true,
          score: true,
          xpAwarded: true,
          match: { select: { gameId: true, endedAt: true, createdAt: true } },
        },
        orderBy: { match: { createdAt: "desc" } },
        take: 100,
      }),
      this.prisma.report.findMany({
        where: { reporterUid: user.uid },
        select: {
          id: true,
          targetUid: true,
          reason: true,
          status: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
    ]);

    return {
      exportedAtIso: now.toISOString(),
      profile: {
        uid: user.uid,
        nickname: user.nickname,
        bio: user.bio,
        coverId: user.coverId,
        avatar: user.avatarJson as AvatarConfigDTO | null,
        level: user.level,
        xp: user.xp,
        emailVerified: user.emailVerifiedAt !== null,
        onboardingComplete: user.onboardingCompletedAt !== null,
        createdAtIso: user.createdAt.toISOString(),
      },
      privacySettings: settings,
      friends: friendships.map((f) => ({
        uid: f.userLowUid === user.uid ? f.userHighUid : f.userLowUid,
        sinceIso: f.createdAt.toISOString(),
      })),
      blocks: blocks.map((b) => ({
        blockedUid: b.blockedUid,
        createdAtIso: b.createdAt.toISOString(),
      })),
      matchHistory: matchRows.map((m) => ({
        matchId: m.matchId,
        gameId: m.match.gameId,
        seat: m.seat,
        score: m.score,
        xpAwarded: m.xpAwarded,
        playedAtIso: (m.match.endedAt ?? m.match.createdAt).toISOString(),
      })),
      reportsSubmitted: reportRows.map((r) => ({
        id: r.id,
        targetUid: r.targetUid,
        reason: r.reason,
        status: r.status,
        createdAtIso: r.createdAt.toISOString(),
      })),
    };
  }

  async setDeletionSchedule(input: {
    userId: string;
    requestedAt: Date | null;
    scheduledFor: Date | null;
    now: Date;
  }): Promise<AuthUserRecord> {
    const row = await this.prisma.user.update({
      where: { id: input.userId },
      data: {
        deletionRequestedAt: input.requestedAt,
        deletionScheduledFor: input.scheduledFor,
      },
    });
    return mapUser(row);
  }
}
