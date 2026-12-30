import { apiRequest } from "@/lib/api/client";

export type AdminReportStatus = "received" | "under_review" | "closed";
export type AdminRestrictedScope = "chat" | "voice" | "chat_and_voice";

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

export function fetchAdminOverview() {
  return apiRequest<AdminOverviewDTO>("/api/v1/admin/overview", { method: "GET" });
}

export function fetchAdminReports(status?: AdminReportStatus) {
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  return apiRequest<AdminReportItemDTO[]>(`/api/v1/admin/reports${qs}`, { method: "GET" });
}

export function updateAdminReport(
  reportId: string,
  body: { status: AdminReportStatus; moderatorNote?: string | null },
) {
  return apiRequest<AdminReportItemDTO>(`/api/v1/admin/reports/${encodeURIComponent(reportId)}`, {
    method: "PATCH",
    body,
  });
}

export function setAdminUserRestriction(
  uid: string,
  body: { scope: AdminRestrictedScope | null; durationMinutes?: number | null; reason?: string | null },
) {
  return apiRequest(`/api/v1/admin/users/${encodeURIComponent(uid)}/restriction`, {
    method: "POST",
    body,
  });
}

export function setAdminUserSuspension(
  uid: string,
  body: { suspended: boolean; durationHours?: number | null; reason?: string | null },
) {
  return apiRequest(`/api/v1/admin/users/${encodeURIComponent(uid)}/suspension`, {
    method: "POST",
    body,
  });
}

export function fetchAdminVoiceRevocations(status?: string) {
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  return apiRequest<AdminVoiceRevocationItemDTO[]>(`/api/v1/admin/voice-revocations${qs}`, {
    method: "GET",
  });
}

export function replayAdminVoiceRevocation(eventId: string) {
  return apiRequest(`/api/v1/admin/voice-revocations/${encodeURIComponent(eventId)}/replay`, {
    method: "POST",
    body: {},
  });
}
