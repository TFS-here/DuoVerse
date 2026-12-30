import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { AuthContext, SessionRevocationEvent, SessionRevocationPublisher } from "../auth/auth.types";
import { ApiException } from "../common/api-exception";
import type {
  AdminReportItemDTO,
  AdminReportStatus,
  AdminRepository,
  AdminUserTarget,
  AdminVoiceRevocationItemDTO,
} from "./admin.service";
import { AdminService } from "./admin.service";

class FakeAdminRepo implements AdminRepository {
  users = new Map<string, AdminUserTarget>();
  reports = new Map<string, AdminReportItemDTO>();
  revocations: AdminVoiceRevocationItemDTO[] = [];
  voiceRevocationTriggers = 0;
  lastSuspendedRevokedSessions = 0;

  async getOverview() {
    return {
      openReports: [...this.reports.values()].filter((r) => r.status !== "closed").length,
      suspendedUsers: [...this.users.values()].filter((u) => u.suspendedAt !== null).length,
      restrictedUsers: [...this.users.values()].filter((u) => u.restrictedScope !== null).length,
      pendingVoiceRevocations: this.revocations.filter((v) => v.status !== "completed").length,
      totalUsers: this.users.size,
    };
  }

  async listReports(status?: AdminReportStatus) {
    return [...this.reports.values()].filter((r) => !status || r.status === status);
  }

  async updateReport(input: {
    reportId: string;
    status: AdminReportStatus;
    moderatorNote?: string | null;
    assignedToUid?: string | null;
    now: Date;
  }) {
    const existing = this.reports.get(input.reportId);
    if (!existing) return null;
    const next: AdminReportItemDTO = {
      ...existing,
      status: input.status,
      ...(input.moderatorNote !== undefined ? { moderatorNote: input.moderatorNote } : {}),
      ...(input.assignedToUid !== undefined ? { assignedToUid: input.assignedToUid } : {}),
      updatedAtIso: input.now.toISOString(),
    };
    this.reports.set(input.reportId, next);
    return next;
  }

  async findUserByUid(uid: string) {
    return this.users.get(uid) ?? null;
  }

  async applyUserRestriction(input: {
    targetUid: string;
    scope: AdminUserTarget["restrictedScope"];
    until: Date | null;
    revokeVoice: boolean;
  }) {
    const user = this.users.get(input.targetUid)!;
    user.restrictedScope = input.scope;
    user.restrictedUntil = input.until;
    if (input.revokeVoice) this.voiceRevocationTriggers += 1;
  }

  async applyUserSuspension(input: {
    targetUid: string;
    suspended: boolean;
    until: Date | null;
  }) {
    const user = this.users.get(input.targetUid)!;
    user.suspendedAt = input.suspended ? new Date() : null;
    user.suspendedUntil = input.until;
    if (input.suspended) {
      this.voiceRevocationTriggers += 1;
      this.lastSuspendedRevokedSessions = 2;
      return { revokedSessions: 2 };
    }
    return { revokedSessions: 0 };
  }

  async listVoiceRevocations(status?: string) {
    return this.revocations.filter((r) => !status || r.status === status);
  }
}

function makeAdminAuth(): AuthContext {
  return {
    user: {
      id: randomUUID(),
      uid: "DV-ADMN-2345",
      email: "admin@example.test",
      role: "admin",
      nickname: "AdminOp",
      avatarJson: null,
      level: 1,
      xp: 0,
      birthDate: new Date("1995-01-01T00:00:00.000Z"),
      emailVerifiedAt: new Date(),
      onboardingCompletedAt: new Date(),
      suspendedAt: null,
      suspendedUntil: null,
      suspensionReason: null,
      restrictedScope: null,
      restrictedUntil: null,
      restrictionReason: null,
      mfaEnabled: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    session: {
      id: randomUUID(),
      userId: randomUUID(),
      tokenHash: "hash",
      reauthValidUntil: null,
      mfaVerifiedAt: new Date(),
      ipAddress: "127.0.0.1",
      userAgent: "test",
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      createdAt: new Date(),
      lastSeenAt: new Date(),
    },
  };
}

test("AdminService triages reports, protects admin/self, triggers voice revocation, and publishes suspension disconnect", async () => {
  const repo = new FakeAdminRepo();
  const events: SessionRevocationEvent[] = [];
  const publisher: SessionRevocationPublisher = {
    async publish(ev) {
      events.push(ev);
    },
  };
  let bridgeCalls = 0;
  const fakeBridge = {
    notifyRevocationCommitted() {
      bridgeCalls += 1;
    },
  } as never;

  const service = new AdminService(repo, publisher, fakeBridge);
  const auth = makeAdminAuth();
  const meta = { requestId: "req-adm", ipAddress: "127.0.0.1", userAgent: "test" };

  repo.users.set(auth.user.uid, {
    id: auth.user.id,
    uid: auth.user.uid,
    role: "admin",
    suspendedAt: null,
    suspendedUntil: null,
    restrictedScope: null,
    restrictedUntil: null,
  });
  repo.users.set("DV-PLYR-6789", {
    id: randomUUID(),
    uid: "DV-PLYR-6789",
    role: "player",
    suspendedAt: null,
    suspendedUntil: null,
    restrictedScope: null,
    restrictedUntil: null,
  });
  const reportId = randomUUID();
  repo.reports.set(reportId, {
    id: reportId,
    reporterUid: "DV-RPTR-2345",
    targetUid: "DV-PLYR-6789",
    reason: "harassment",
    note: "Please review",
    moderatorNote: null,
    assignedToUid: null,
    status: "received",
    messageRefsCount: 1,
    createdAtIso: new Date().toISOString(),
    updatedAtIso: new Date().toISOString(),
  });

  // Self-suspension and restricting admin accounts are forbidden.
  await assert.rejects(
    () => service.setUserSuspension(auth, auth.user.uid, { suspended: true }, meta),
    (err: unknown) => err instanceof ApiException && err.getStatus() === 403 && err.code === "FORBIDDEN_ROLE",
  );
  await assert.rejects(
    () => service.setUserRestriction(auth, auth.user.uid, { scope: "voice" }, meta),
    (err: unknown) => err instanceof ApiException && err.getStatus() === 403 && err.code === "FORBIDDEN_ROLE",
  );

  // Report triage works cleanly.
  const triaged = await service.updateReport(
    auth,
    reportId,
    { status: "under_review", moderatorNote: "Investigating", assignedToUid: auth.user.uid },
    meta,
  );
  assert.equal(triaged.status, "under_review");
  assert.equal(triaged.moderatorNote, "Investigating");

  // Voice restriction notifies voice bridge.
  const restrictRes = await service.setUserRestriction(
    auth,
    "DV-PLYR-6789",
    { scope: "voice", durationMinutes: 60, reason: "Voice abuse" },
    meta,
  );
  assert.equal(restrictRes.scope, "voice");
  assert.equal(repo.voiceRevocationTriggers, 1);
  assert.equal(bridgeCalls, 1);

  // Suspension revokes sessions, publishes disconnect, and notifies voice bridge.
  const suspRes = await service.setUserSuspension(
    auth,
    "DV-PLYR-6789",
    { suspended: true, durationHours: 24, reason: "Severe harassment" },
    meta,
  );
  assert.equal(suspRes.revokedSessions, 2);
  assert.equal(events.length, 1);
  assert.equal(events[0]?.uid, "DV-PLYR-6789");
  assert.equal(events[0]?.reason, "suspended");
  assert.equal(bridgeCalls, 2);

  const overview = await service.getOverview();
  assert.equal(overview.openReports, 1);
  assert.equal(overview.suspendedUsers, 1);
  assert.equal(overview.restrictedUsers, 1);
});
