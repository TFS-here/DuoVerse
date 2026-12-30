"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { RefreshCw, RotateCcw, ShieldAlert } from "lucide-react";
import { StatusView } from "@/components/shared/status-view";
import { TextField } from "@/components/shared/text-field";
import { Button } from "@/components/ui/button";
import {
  fetchAdminOverview,
  fetchAdminReports,
  fetchAdminVoiceRevocations,
  replayAdminVoiceRevocation,
  setAdminUserRestriction,
  setAdminUserSuspension,
  updateAdminReport,
  type AdminOverviewDTO,
  type AdminReportItemDTO,
  type AdminReportStatus,
  type AdminRestrictedScope,
  type AdminVoiceRevocationItemDTO,
} from "@/lib/api/admin";
import { DuoVerseApiError } from "@/lib/api/client";
import { ROUTES } from "@/lib/constants/routes";
import { isMockMode } from "@/lib/env";
import { useToastStore } from "@/stores/use-toast-store";

type GateState =
  | { kind: "loading" }
  | { kind: "ready" }
  | { kind: "edge_blocked" }
  | { kind: "unauthenticated" }
  | { kind: "forbidden"; message: string };

/**
 * Plain-surface Admin & Moderation console (no brand gradients or glow).
 * Strictly backed by MFA-enforced `/api/v1/admin/*` endpoints (blocked at Caddy edge in Closed Beta).
 */
export function AdminConsoleView() {
  const pushToast = useToastStore((s) => s.push);

  const [gate, setGate] = useState<GateState>(
    isMockMode ? { kind: "edge_blocked" } : { kind: "loading" },
  );
  const [overview, setOverview] = useState<AdminOverviewDTO | null>(null);
  const [reports, setReports] = useState<AdminReportItemDTO[]>([]);
  const [revocations, setRevocations] = useState<AdminVoiceRevocationItemDTO[]>([]);
  const [reportFilter, setReportFilter] = useState<AdminReportStatus | "all">("all");
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Moderation form state
  const [targetUid, setTargetUid] = useState("");
  const [actionReason, setActionReason] = useState("");
  const [restrictScope, setRestrictScope] = useState<AdminRestrictedScope | "clear">("voice");
  const [restrictMinutes, setRestrictMinutes] = useState("60");
  const [suspendHours, setSuspendHours] = useState("24");

  const loadAll = useCallback(
    async (filter: AdminReportStatus | "all") => {
      if (isMockMode) return;
      try {
        const [ov, reps, revs] = await Promise.all([
          fetchAdminOverview(),
          fetchAdminReports(filter === "all" ? undefined : filter),
          fetchAdminVoiceRevocations(),
        ]);
        setOverview(ov);
        setReports(reps);
        setRevocations(revs);
        setGate({ kind: "ready" });
      } catch (err) {
        if (err instanceof DuoVerseApiError) {
          if (err.details.status === 404) {
            setGate({ kind: "edge_blocked" });
            return;
          }
          if (err.details.status === 401) {
            setGate({ kind: "unauthenticated" });
            return;
          }
          if (err.details.status === 403) {
            setGate({ kind: "forbidden", message: err.message });
            return;
          }
        }
        setGate({
          kind: "forbidden",
          message: "Unable to load admin console right now.",
        });
      }
    },
    [],
  );

  useEffect(() => {
    if (isMockMode) return;
    const id = window.setTimeout(() => {
      void loadAll(reportFilter);
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadAll, reportFilter]);

  if (gate.kind === "loading") {
    return (
      <div className="mx-auto max-w-[1040px] space-y-4">
        <div className="dv-skeleton h-28 rounded-[var(--radius-lg)]" aria-busy="true" />
        <div className="dv-skeleton h-64 rounded-[var(--radius-lg)]" aria-busy="true" />
      </div>
    );
  }

  if (gate.kind === "edge_blocked") {
    return (
      <StatusView
        code="CLOSED BETA"
        title="Admin & Moderation Console"
        description="Public access to /api/v1/admin/* is intentionally blocked at the Caddy edge during Closed Beta. Operators can access this console privately once MFA-verified admin sessions are enabled."
        milestoneNote="Moderation APIs (overview, report triage, restrictions, suspensions, voice revocation replay) are implemented and MFA-enforced."
      />
    );
  }

  if (gate.kind === "unauthenticated") {
    return (
      <StatusView
        code="401"
        title="Sign in required"
        description="Sign in with an authorized moderator or admin account to continue."
        actionHref={ROUTES.login}
        actionLabel="Log in"
      />
    );
  }

  if (gate.kind === "forbidden") {
    return (
      <StatusView
        code="403"
        title="Restricted operator access"
        description={gate.message}
        actionHref={ROUTES.home}
        actionLabel="Back to DuoVerse"
      />
    );
  }

  const handleTriage = async (report: AdminReportItemDTO, status: AdminReportStatus) => {
    setBusyKey(`rep:${report.id}`);
    try {
      await updateAdminReport(report.id, {
        status,
        moderatorNote: noteDrafts[report.id] ?? report.moderatorNote ?? null,
      });
      pushToast(`Report marked ${status}`, "success");
      await loadAll(reportFilter);
    } catch (err) {
      pushToast(err instanceof DuoVerseApiError ? err.message : "Update failed.", "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handleReplay = async (eventId: string) => {
    setBusyKey(`rev:${eventId}`);
    try {
      await replayAdminVoiceRevocation(eventId);
      pushToast("Revocation queued for replay", "success");
      await loadAll(reportFilter);
    } catch (err) {
      pushToast(err instanceof DuoVerseApiError ? err.message : "Replay failed.", "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handleRestriction = async (e: FormEvent) => {
    e.preventDefault();
    const uid = targetUid.trim().toUpperCase();
    if (!uid) return;
    setBusyKey("restrict");
    try {
      const mins = Number(restrictMinutes);
      await setAdminUserRestriction(uid, {
        scope: restrictScope === "clear" ? null : restrictScope,
        durationMinutes:
          restrictScope === "clear" ? null : Number.isFinite(mins) && mins >= 5 ? mins : null,
        reason: actionReason.trim() || null,
      });
      pushToast(
        restrictScope === "clear" ? `Cleared restriction for ${uid}` : `Restricted ${uid}`,
        "success",
      );
      await loadAll(reportFilter);
    } catch (err) {
      pushToast(err instanceof DuoVerseApiError ? err.message : "Action failed.", "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handleSuspension = async (suspended: boolean) => {
    const uid = targetUid.trim().toUpperCase();
    if (!uid) return;
    setBusyKey(suspended ? "suspend" : "unsuspend");
    try {
      const hrs = Number(suspendHours);
      await setAdminUserSuspension(uid, {
        suspended,
        durationHours: suspended && Number.isFinite(hrs) && hrs >= 1 ? hrs : null,
        reason: actionReason.trim() || null,
      });
      pushToast(suspended ? `Suspended ${uid}` : `Unsuspended ${uid}`, "success");
      await loadAll(reportFilter);
    } catch (err) {
      pushToast(err instanceof DuoVerseApiError ? err.message : "Action failed.", "error");
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="mx-auto max-w-[1080px] space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-text-primary">Admin &amp; Moderation</h1>
          <p className="text-xs text-text-muted">MFA-enforced operator console</p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => void loadAll(reportFilter)}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh
          </Button>
          <Button size="sm" variant="ghost" asChild>
            <Link href={ROUTES.home}>Exit</Link>
          </Button>
        </div>
      </div>

      {overview && (
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {[
            { label: "Total users", value: overview.totalUsers },
            { label: "Open reports", value: overview.openReports },
            { label: "Restricted", value: overview.restrictedUsers },
            { label: "Suspended", value: overview.suspendedUsers },
            { label: "Voice revokes", value: overview.pendingVoiceRevocations },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-[var(--radius-md)] border border-border-subtle bg-bg-surface p-3"
            >
              <span className="block text-xs text-text-muted">{stat.label}</span>
              <b className="dv-mono mt-1 block text-2xl font-bold text-text-primary">
                {stat.value}
              </b>
            </div>
          ))}
        </section>
      )}

      {/* Reports Queue */}
      <section className="space-y-3 rounded-[var(--radius-lg)] border border-border-subtle bg-bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-text-primary">Reports queue</h2>
          <div className="flex flex-wrap gap-1">
            {(["all", "received", "under_review", "closed"] as const).map((status) => (
              <Button
                key={status}
                size="sm"
                variant={reportFilter === status ? "primary" : "ghost"}
                onClick={() => setReportFilter(status)}
              >
                {status.replace("_", " ")}
              </Button>
            ))}
          </div>
        </div>

        {reports.length === 0 ? (
          <p className="text-sm text-text-muted">No reports match this filter.</p>
        ) : (
          <div className="divide-y divide-border-subtle">
            {reports.map((report) => (
              <article key={report.id} className="space-y-2 py-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="dv-mono text-xs text-text-primary">
                    <b>{report.targetUid}</b> ← {report.reporterUid} · {report.reason} (
                    {report.status})
                  </div>
                  <span className="text-xs text-text-muted">
                    {report.messageRefsCount} msg refs
                  </span>
                </div>
                {report.note && <p className="text-xs text-text-secondary">{report.note}</p>}
                <div className="flex flex-wrap items-end gap-2">
                  <input
                    type="text"
                    aria-label="Moderator note"
                    placeholder="Internal moderator note"
                    value={noteDrafts[report.id] ?? report.moderatorNote ?? ""}
                    onChange={(e) =>
                      setNoteDrafts((prev) => ({ ...prev, [report.id]: e.target.value }))
                    }
                    className="h-9 min-w-[220px] flex-1 rounded-[var(--radius-sm)] border border-border-strong bg-bg-raised px-2.5 text-xs text-text-primary"
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={busyKey === `rep:${report.id}`}
                    onClick={() => void handleTriage(report, "under_review")}
                  >
                    Review
                  </Button>
                  <Button
                    size="sm"
                    loading={busyKey === `rep:${report.id}`}
                    onClick={() => void handleTriage(report, "closed")}
                  >
                    Close
                  </Button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* User Moderation Actions */}
      <section className="space-y-4 rounded-[var(--radius-lg)] border border-border-subtle bg-bg-surface p-5">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-5 w-5 text-danger" aria-hidden="true" />
          <h2 className="text-base font-bold text-text-primary">User restriction &amp; suspension</h2>
        </div>

        <form onSubmit={handleRestriction} className="grid gap-3 sm:grid-cols-2">
          <TextField
            label="Target player UID"
            placeholder="DV-XXXX-XXXX"
            value={targetUid}
            onChange={(e) => setTargetUid(e.target.value)}
          />
          <TextField
            label="Reason (logged in audit trail)"
            placeholder="Short moderation reason"
            value={actionReason}
            onChange={(e) => setActionReason(e.target.value)}
          />
          <div className="flex flex-wrap items-end gap-2">
            <select
              aria-label="Restriction scope"
              value={restrictScope}
              onChange={(e) =>
                setRestrictScope(e.target.value as AdminRestrictedScope | "clear")
              }
              className="h-10 rounded-[var(--radius-md)] border border-border-strong bg-bg-raised px-3 text-sm text-text-primary"
            >
              <option value="voice">Restrict voice</option>
              <option value="chat">Restrict chat</option>
              <option value="chat_and_voice">Restrict chat + voice</option>
              <option value="clear">Clear restriction</option>
            </select>
            <input
              type="number"
              min={5}
              aria-label="Duration minutes"
              placeholder="Minutes"
              value={restrictMinutes}
              onChange={(e) => setRestrictMinutes(e.target.value)}
              className="h-10 w-24 rounded-[var(--radius-md)] border border-border-strong bg-bg-raised px-2.5 text-sm text-text-primary"
            />
            <Button type="submit" variant="secondary" loading={busyKey === "restrict"}>
              Apply restriction
            </Button>
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <input
              type="number"
              min={1}
              aria-label="Suspension hours"
              placeholder="Hours"
              value={suspendHours}
              onChange={(e) => setSuspendHours(e.target.value)}
              className="h-10 w-24 rounded-[var(--radius-md)] border border-border-strong bg-bg-raised px-2.5 text-sm text-text-primary"
            />
            <Button
              type="button"
              variant="danger"
              loading={busyKey === "suspend"}
              onClick={() => void handleSuspension(true)}
            >
              Suspend
            </Button>
            <Button
              type="button"
              variant="ghost"
              loading={busyKey === "unsuspend"}
              onClick={() => void handleSuspension(false)}
            >
              Unsuspend
            </Button>
          </div>
        </form>
      </section>

      {/* Voice Revocation Outbox */}
      <section className="space-y-3 rounded-[var(--radius-lg)] border border-border-subtle bg-bg-surface p-5">
        <h2 className="text-base font-bold text-text-primary">Voice revocation outbox</h2>
        {revocations.length === 0 ? (
          <p className="text-sm text-text-muted">No voice revocation entries.</p>
        ) : (
          <div className="divide-y divide-border-subtle text-xs">
            {revocations.map((row) => (
              <div
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5"
              >
                <div className="min-w-0">
                  <p className="dv-mono truncate text-text-primary">
                    {row.eventType} · {row.roomType}:{row.roomRef} (e{row.oldEpoch}→e{row.targetEpoch})
                  </p>
                  <p className="text-text-muted">
                    status: {row.status} · attempts: {row.attempts}
                    {row.lastError ? ` · ${row.lastError}` : ""}
                  </p>
                </div>
                {row.status !== "completed" && (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={busyKey === `rev:${row.eventId}`}
                    onClick={() => void handleReplay(row.eventId)}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Replay
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
