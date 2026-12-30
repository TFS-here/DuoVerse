import { Injectable } from "@nestjs/common";
import type { RestrictedScope } from "../auth/auth.types";
import { lockUidList } from "../common/pair-locks";
import { txCreateAllActiveParent } from "../common/voice-revocation-tx";
import { PrismaService } from "../database/prisma.service";
import type {
  AdminOverviewDTO,
  AdminReportItemDTO,
  AdminReportStatus,
  AdminRepository,
  AdminRequestMeta,
  AdminUserTarget,
  AdminVoiceRevocationItemDTO,
} from "./admin.service";

function parseScope(raw: string | null): RestrictedScope | null {
  if (raw === "chat" || raw === "voice" || raw === "chat_and_voice") return raw;
  return null;
}

@Injectable()
export class PrismaAdminRepository implements AdminRepository {
  constructor(private readonly prisma: PrismaService) {}

  async getOverview(now: Date): Promise<AdminOverviewDTO> {
    const [openReports, suspendedUsers, restrictedUsers, pendingVoiceRevocations, totalUsers] =
      await Promise.all([
        this.prisma.report.count({
          where: { status: { in: ["received", "under_review"] } },
        }),
        this.prisma.user.count({
          where: {
            suspendedAt: { not: null },
            OR: [{ suspendedUntil: null }, { suspendedUntil: { gt: now } }],
          },
        }),
        this.prisma.user.count({
          where: {
            restrictedScope: { not: null },
            OR: [{ restrictedUntil: null }, { restrictedUntil: { gt: now } }],
          },
        }),
        this.prisma.voiceRevocationOutbox.count({
          where: { status: { in: ["pending", "processing", "failed"] } },
        }),
        this.prisma.user.count(),
      ]);

    return {
      openReports,
      suspendedUsers,
      restrictedUsers,
      pendingVoiceRevocations,
      totalUsers,
    };
  }

  async listReports(status?: AdminReportStatus): Promise<AdminReportItemDTO[]> {
    const rows = await this.prisma.report.findMany({
      where: status ? { status } : undefined,
      select: {
        id: true,
        reporterUid: true,
        targetUid: true,
        reason: true,
        note: true,
        moderatorNote: true,
        assignedToUid: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { messageRefs: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    return rows.map((r) => ({
      id: r.id,
      reporterUid: r.reporterUid,
      targetUid: r.targetUid,
      reason: r.reason,
      note: r.note,
      moderatorNote: r.moderatorNote,
      assignedToUid: r.assignedToUid,
      status: r.status,
      messageRefsCount: r._count.messageRefs,
      createdAtIso: r.createdAt.toISOString(),
      updatedAtIso: r.updatedAt.toISOString(),
    }));
  }

  async updateReport(input: {
    reportId: string;
    actorUid: string;
    status: AdminReportStatus;
    moderatorNote?: string | null;
    assignedToUid?: string | null;
    requestId: string;
    now: Date;
  }): Promise<AdminReportItemDTO | null> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.report.findUnique({
        where: { id: input.reportId },
        select: { id: true, targetUid: true },
      });
      if (!existing) return null;

      const updated = await tx.report.update({
        where: { id: input.reportId },
        data: {
          status: input.status,
          ...(input.moderatorNote !== undefined ? { moderatorNote: input.moderatorNote } : {}),
          ...(input.assignedToUid !== undefined ? { assignedToUid: input.assignedToUid } : {}),
        },
        select: {
          id: true,
          reporterUid: true,
          targetUid: true,
          reason: true,
          note: true,
          moderatorNote: true,
          assignedToUid: true,
          status: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { messageRefs: true } },
        },
      });

      await tx.socialAuditEvent.create({
        data: {
          actorUid: input.actorUid,
          targetUid: existing.targetUid,
          eventType: "report_triaged",
          requestId: input.requestId,
          metadata: {
            reportId: input.reportId,
            status: input.status,
          },
          createdAt: input.now,
        },
      });

      return {
        id: updated.id,
        reporterUid: updated.reporterUid,
        targetUid: updated.targetUid,
        reason: updated.reason,
        note: updated.note,
        moderatorNote: updated.moderatorNote,
        assignedToUid: updated.assignedToUid,
        status: updated.status,
        messageRefsCount: updated._count.messageRefs,
        createdAtIso: updated.createdAt.toISOString(),
        updatedAtIso: updated.updatedAt.toISOString(),
      };
    });
  }

  async findUserByUid(uid: string): Promise<AdminUserTarget | null> {
    const row = await this.prisma.user.findUnique({
      where: { uid },
      select: {
        id: true,
        uid: true,
        role: true,
        suspendedAt: true,
        suspendedUntil: true,
        restrictedScope: true,
        restrictedUntil: true,
      },
    });
    if (!row) return null;
    return {
      ...row,
      restrictedScope: parseScope(row.restrictedScope),
    };
  }

  async applyUserRestriction(input: {
    targetUserId: string;
    targetUid: string;
    actorUserId: string;
    scope: RestrictedScope | null;
    until: Date | null;
    reason: string | null;
    revokeVoice: boolean;
    meta: AdminRequestMeta;
    now: Date;
  }): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await lockUidList(tx, [input.targetUid]);
      await tx.user.update({
        where: { id: input.targetUserId },
        data: {
          restrictedScope: input.scope,
          restrictedUntil: input.scope ? input.until : null,
          restrictionReason: input.scope ? input.reason : null,
        },
      });
      if (input.revokeVoice) {
        await txCreateAllActiveParent(tx, {
          eventType: "voice_restricted",
          targetUid: input.targetUid,
          now: input.now,
        });
      }
      await tx.authenticationAuditEvent.create({
        data: {
          userId: input.actorUserId,
          eventType: input.scope ? "admin_user_restricted" : "admin_user_restriction_cleared",
          outcome: "success",
          requestId: input.meta.requestId,
          ipAddress: input.meta.ipAddress,
          userAgent: input.meta.userAgent,
          metadata: {
            targetUid: input.targetUid,
            scope: input.scope,
          },
        },
      });
    });
  }

  async applyUserSuspension(input: {
    targetUserId: string;
    targetUid: string;
    actorUserId: string;
    suspended: boolean;
    until: Date | null;
    reason: string | null;
    meta: AdminRequestMeta;
    now: Date;
  }): Promise<{ revokedSessions: number }> {
    return this.prisma.$transaction(async (tx) => {
      await lockUidList(tx, [input.targetUid]);
      await tx.user.update({
        where: { id: input.targetUserId },
        data: {
          suspendedAt: input.suspended ? input.now : null,
          suspendedUntil: input.suspended ? input.until : null,
          suspensionReason: input.suspended ? input.reason : null,
        },
      });

      let revokedSessions = 0;
      if (input.suspended) {
        const res = await tx.session.updateMany({
          where: { userId: input.targetUserId, revokedAt: null },
          data: { revokedAt: input.now },
        });
        revokedSessions = res.count;
        await txCreateAllActiveParent(tx, {
          eventType: "account_suspended",
          targetUid: input.targetUid,
          now: input.now,
        });
      }

      await tx.authenticationAuditEvent.create({
        data: {
          userId: input.actorUserId,
          eventType: input.suspended ? "admin_user_suspended" : "admin_user_unsuspended",
          outcome: "success",
          requestId: input.meta.requestId,
          ipAddress: input.meta.ipAddress,
          userAgent: input.meta.userAgent,
          metadata: {
            targetUid: input.targetUid,
            revokedSessions,
          },
        },
      });

      return { revokedSessions };
    });
  }

  async listVoiceRevocations(status?: string): Promise<AdminVoiceRevocationItemDTO[]> {
    const validStatuses = new Set(["pending", "processing", "completed", "failed"]);
    const rows = await this.prisma.voiceRevocationOutbox.findMany({
      where: status && validStatuses.has(status) ? { status: status as never } : undefined,
      select: {
        id: true,
        eventId: true,
        eventType: true,
        roomType: true,
        roomRef: true,
        oldEpoch: true,
        targetEpoch: true,
        status: true,
        attempts: true,
        lastError: true,
        createdAt: true,
        completedAt: true,
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    return rows.map((r) => ({
      id: r.id,
      eventId: r.eventId,
      eventType: r.eventType,
      roomType: r.roomType,
      roomRef: r.roomRef,
      oldEpoch: r.oldEpoch,
      targetEpoch: r.targetEpoch,
      status: r.status,
      attempts: r.attempts,
      lastError: r.lastError,
      createdAtIso: r.createdAt.toISOString(),
      completedAtIso: r.completedAt ? r.completedAt.toISOString() : null,
    }));
  }
}
