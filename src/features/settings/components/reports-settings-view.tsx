"use client";

import Link from "next/link";
import { Flag } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { MockNotice } from "@/components/shared/mock-notice";
import { SectionHeader } from "@/components/shared/section-header";
import { Button } from "@/components/ui/button";
import { useAuthSession } from "@/features/auth/hooks/use-auth-session";
import { SettingsShell } from "@/features/settings/components/settings-shell";
import { useMyReportsQuery } from "@/features/social/hooks/use-social-queries";
import { formatShortRelativeTime } from "@/features/social/social-mappers";
import { ROUTES } from "@/lib/constants/routes";
import { isMockMode } from "@/lib/env";
import { useSocialStore } from "@/stores/use-social-store";
import { cn } from "@/lib/utils/cn";

type ReportStatus = "received" | "under_review" | "closed";

interface SampleReportRow {
  id: string;
  targetLabel: string;
  reasonLabel: string;
  whenLabel: string;
  status: ReportStatus;
  summary: string;
}

const REASON_LABELS: Record<string, string> = {
  harassment: "Harassment",
  offensive_name: "Offensive name",
  cheating: "Cheating",
  spam: "Spam",
  other: "Other",
};

const STATUS_META: Record<ReportStatus, { label: string; className: string }> = {
  received: {
    label: "Received",
    className: "border-info text-info",
  },
  under_review: {
    label: "Under review",
    className: "border-warning text-warning",
  },
  closed: {
    label: "Closed",
    className: "border-border-strong text-text-secondary",
  },
};

const SAMPLE_PREVIEW_REPORTS: SampleReportRow[] = [
  {
    id: "sample-rep-0",
    targetLabel: "Sample player C",
    reasonLabel: "Harassment",
    whenLabel: "Today",
    status: "received",
    summary: "Example queued report waiting to be picked up by a moderator.",
  },
  {
    id: "sample-rep-1",
    targetLabel: "Sample player A",
    reasonLabel: "Spam",
    whenLabel: "2 days ago",
    status: "under_review",
    summary: "Example status showing a report being checked by a moderator.",
  },
  {
    id: "sample-rep-2",
    targetLabel: "Sample player B",
    reasonLabel: "Offensive name",
    whenLabel: "1 week ago",
    status: "closed",
    summary: "Example closed report — no reporter-facing verdict exposes another player's details.",
  },
];

export function ReportsSettingsView() {
  const authQuery = useAuthSession();
  const isAuthedLive = !isMockMode && Boolean(authQuery.data?.user);
  const liveReportsQuery = useMyReportsQuery(isAuthedLive);

  const mockReports = useSocialStore((s) => s.reports);
  const directory = useSocialStore((s) => s.directory);

  const displayReports = isMockMode
    ? mockReports.map((r) => ({
        id: r.id,
        targetUid: r.targetUid,
        targetLabel: directory[r.targetUid]?.nickname ?? r.targetUid,
        reason: r.reason,
        note: r.note,
        status: r.status as ReportStatus,
        whenLabel: r.createdAtLabel,
      }))
    : (liveReportsQuery.data?.items ?? []).map((r) => ({
        id: r.id,
        targetUid: r.targetUid,
        targetLabel: r.targetUid,
        reason: r.reason,
        note: "",
        status: r.status as ReportStatus,
        whenLabel: formatShortRelativeTime(r.createdAtIso),
      }));

  return (
    <SettingsShell>
      {isMockMode && (
        <MockNotice message="Mock reports view — real moderation queues and review decisions arrive later. Reported players are never told who filed a report." />
      )}

      <section
        aria-labelledby="my-reports-heading"
        className="rounded-[var(--radius-lg)] bg-bg-surface p-5 sm:p-6"
      >
        <SectionHeader
          id="my-reports-heading"
          title={
            isMockMode
              ? `Submitted this session (${displayReports.length})`
              : `My reports (${displayReports.length})`
          }
        />

        {!isMockMode && !authQuery.isLoading && !authQuery.data?.user ? (
          <EmptyState
            message="Sign in to view reports you have submitted."
            action={
              <Button asChild>
                <Link href={ROUTES.login}>Log in</Link>
              </Button>
            }
          />
        ) : !isMockMode && liveReportsQuery.isLoading ? (
          <div className="dv-skeleton h-20 rounded-[var(--radius-md)]" aria-busy="true" />
        ) : displayReports.length === 0 ? (
          <div className="flex items-start gap-3 rounded-[var(--radius-md)] bg-bg-raised p-4 text-sm text-text-secondary">
            <Flag className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
            <p>
              You haven&apos;t submitted any reports yet. Reports sent from a player&apos;s profile
              or the Friends list appear here.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-border-subtle">
            {displayReports.map((report) => {
              const badge = STATUS_META[report.status] ?? STATUS_META.received;
              return (
                <div
                  key={report.id}
                  className="flex flex-wrap items-start justify-between gap-3 py-3.5 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <b className="block text-sm font-bold text-text-primary">
                      {report.targetLabel} · {REASON_LABELS[report.reason] ?? report.reason}
                    </b>
                    {report.note && (
                      <p className="text-xs leading-5 text-text-secondary">{report.note}</p>
                    )}
                    <span className="block text-xs text-text-muted">
                      {report.whenLabel} · <span className="dv-mono">{report.targetUid}</span>
                    </span>
                  </div>
                  <span
                    className={cn(
                      "rounded-full border px-2.5 py-0.5 text-xs font-semibold leading-5",
                      badge.className,
                    )}
                  >
                    {badge.label}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {isMockMode && (
        <section
          aria-labelledby="sample-reports-heading"
          className="rounded-[var(--radius-lg)] bg-bg-surface p-5 sm:p-6"
        >
          <SectionHeader id="sample-reports-heading" title="Sample preview statuses" />
          <p className="mb-3 text-xs text-text-muted">
            Illustrative examples demonstrating the three report lifecycle states (not real reports).
          </p>
          <div className="divide-y divide-border-subtle">
            {SAMPLE_PREVIEW_REPORTS.map((row) => {
              const badge = STATUS_META[row.status];
              return (
                <div
                  key={row.id}
                  className="flex flex-wrap items-start justify-between gap-3 py-3.5 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <b className="block text-sm font-bold text-text-primary">
                      {row.targetLabel} · {row.reasonLabel}
                    </b>
                    <p className="text-xs leading-5 text-text-secondary">{row.summary}</p>
                    <span className="block text-xs text-text-muted">{row.whenLabel}</span>
                  </div>
                  <span
                    className={cn(
                      "rounded-full border px-2.5 py-0.5 text-xs font-semibold leading-5",
                      badge.className,
                    )}
                  >
                    {badge.label}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </SettingsShell>
  );
}
