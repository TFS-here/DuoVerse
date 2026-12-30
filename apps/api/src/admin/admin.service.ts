import { HttpStatus, Inject, Injectable, Optional } from "@nestjs/common";
import type { UserRole } from "@duoverse/contracts";
import { SESSION_REVOCATION_PUBLISHER } from "../auth/auth.constants";
import type {
  AuthContext,
  RestrictedScope,
  SessionRevocationPublisher,
} from "../auth/auth.types";
import { ApiException } from "../common/api-exception";
import { VoiceRealtimeBridgeService } from "../common/voice-realtime-bridge.service";

export const ADMIN_REPOSITORY = Symbol("ADMIN_REPOSITORY");

export type AdminReportStatus = "received" | "under_review" | "closed";

export interface AdminOverviewDTO {
  openReports: number;
  suspendedUsers: number;
  restrictedUsers: number;
  pendingVoiceRevocations: number;
  totalUsers: number;
}

export interface AdminReportItemDTO {
  id: string;
  reporterUid: string;
  targetUid: string;
  reason: string;
  note: string;
  moderatorNote: string | null;
  assignedToUid: string | null;
  status: AdminReportStatus;
  messageRefsCount: number;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface AdminVoiceRevocationItemDTO {
  id: string;
  eventId: string;
  eventType: string;
  roomType: string;
  roomRef: string;
  oldEpoch: number;
  targetEpoch: number;
  status: string;
  attempts: number;
  lastError: string | null;
  createdAtIso: string;
  completedAtIso: string | null;
}

export interface AdminUserTarget {
  id: string;
  uid: string;
  role: UserRole;
  suspendedAt: Date | null;
  suspendedUntil: Date | null;
  restrictedScope: RestrictedScope | null;
  restrictedUntil: Date | null;
}

export interface AdminRequestMeta {
  requestId: string;
  ipAddress: string | null;
  userAgent: string | null;
}

export interface AdminRepository {
  getOverview(now: Date): Promise<AdminOverviewDTO>;
  listReports(status?: AdminReportStatus): Promise<AdminReportItemDTO[]>;
  updateReport(input: {
    reportId: string;
    actorUid: string;
    status: AdminReportStatus;
    moderatorNote?: string | null;
    assignedToUid?: string | null;
    requestId: string;
    now: Date;
  }): Promise<AdminReportItemDTO | null>;
  findUserByUid(uid: string): Promise<AdminUserTarget | null>;
  applyUserRestriction(input: {
    targetUserId: string;
    targetUid: string;
    actorUserId: string;
    scope: RestrictedScope | null;
    until: Date | null;
    reason: string | null;
    revokeVoice: boolean;
    meta: AdminRequestMeta;
    now: Date;
  }): Promise<void>;
  applyUserSuspension(input: {
    targetUserId: string;
    targetUid: string;
    actorUserId: string;
    suspended: boolean;
    until: Date | null;
    reason: string | null;
    meta: AdminRequestMeta;
    now: Date;
  }): Promise<{ revokedSessions: number }>;
  listVoiceRevocations(status?: string): Promise<AdminVoiceRevocationItemDTO[]>;
}

@Injectable()
export class AdminService {
  constructor(
    @Inject(ADMIN_REPOSITORY) private readonly repo: AdminRepository,
    @Inject(SESSION_REVOCATION_PUBLISHER)
    private readonly revocationPublisher: SessionRevocationPublisher,
    @Optional() private readonly voiceBridge?: VoiceRealtimeBridgeService,
  ) {}

  getOverview(now = new Date()): Promise<AdminOverviewDTO> {
    return this.repo.getOverview(now);
  }

  listReports(status?: AdminReportStatus): Promise<AdminReportItemDTO[]> {
    return this.repo.listReports(status);
  }

  async updateReport(
    auth: AuthContext,
    reportId: string,
    input: {
      status: AdminReportStatus;
      moderatorNote?: string | null;
      assignedToUid?: string | null;
    },
    meta: AdminRequestMeta,
    now = new Date(),
  ): Promise<AdminReportItemDTO> {
    const updated = await this.repo.updateReport({
      reportId,
      actorUid: auth.user.uid,
      status: input.status,
      moderatorNote: input.moderatorNote,
      assignedToUid: input.assignedToUid,
      requestId: meta.requestId,
      now,
    });
    if (!updated) {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "NOT_FOUND",
        message: "Report not found.",
      });
    }
    return updated;
  }

  async setUserRestriction(
    auth: AuthContext,
    targetUid: string,
    input: {
      scope: RestrictedScope | null;
      durationMinutes?: number | null;
      reason?: string | null;
    },
    meta: AdminRequestMeta,
    now = new Date(),
  ): Promise<{ ok: true; targetUid: string; scope: RestrictedScope | null; untilIso: string | null }> {
    const target = await this.repo.findUserByUid(targetUid);
    if (!target) {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "PLAYER_NOT_FOUND",
        message: "Player not found.",
      });
    }
    if (target.uid === auth.user.uid || target.role === "admin") {
      throw new ApiException({
        status: HttpStatus.FORBIDDEN,
        code: "FORBIDDEN_ROLE",
        message: "Cannot apply moderation restrictions to this account.",
      });
    }

    const until =
      input.scope && input.durationMinutes
        ? new Date(now.getTime() + input.durationMinutes * 60_000)
        : null;
    const revokeVoice = input.scope === "voice" || input.scope === "chat_and_voice";

    await this.repo.applyUserRestriction({
      targetUserId: target.id,
      targetUid: target.uid,
      actorUserId: auth.user.id,
      scope: input.scope,
      until,
      reason: input.scope ? (input.reason?.trim() || "Moderation restriction") : null,
      revokeVoice,
      meta,
      now,
    });

    if (revokeVoice) {
      this.voiceBridge?.notifyRevocationCommitted();
    }

    return {
      ok: true,
      targetUid: target.uid,
      scope: input.scope,
      untilIso: until ? until.toISOString() : null,
    };
  }

  async setUserSuspension(
    auth: AuthContext,
    targetUid: string,
    input: {
      suspended: boolean;
      durationHours?: number | null;
      reason?: string | null;
    },
    meta: AdminRequestMeta,
    now = new Date(),
  ): Promise<{
    ok: true;
    targetUid: string;
    suspended: boolean;
    untilIso: string | null;
    revokedSessions: number;
  }> {
    const target = await this.repo.findUserByUid(targetUid);
    if (!target) {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "PLAYER_NOT_FOUND",
        message: "Player not found.",
      });
    }
    if (target.uid === auth.user.uid || target.role === "admin") {
      throw new ApiException({
        status: HttpStatus.FORBIDDEN,
        code: "FORBIDDEN_ROLE",
        message: "Cannot suspend or modify this admin account.",
      });
    }

    const until =
      input.suspended && input.durationHours
        ? new Date(now.getTime() + input.durationHours * 3_600_000)
        : null;

    const { revokedSessions } = await this.repo.applyUserSuspension({
      targetUserId: target.id,
      targetUid: target.uid,
      actorUserId: auth.user.id,
      suspended: input.suspended,
      until,
      reason: input.suspended ? (input.reason?.trim() || "Account suspended by admin") : null,
      meta,
      now,
    });

    if (input.suspended) {
      await this.revocationPublisher.publish({
        uid: target.uid,
        reason: "suspended",
      });
      this.voiceBridge?.notifyRevocationCommitted();
    }

    return {
      ok: true,
      targetUid: target.uid,
      suspended: input.suspended,
      untilIso: until ? until.toISOString() : null,
      revokedSessions,
    };
  }

  listVoiceRevocations(status?: string): Promise<AdminVoiceRevocationItemDTO[]> {
    return this.repo.listVoiceRevocations(status);
  }
}
