/**
 * Pure, framework-free state transitions for mock account export and deletion lifecycles.
 *
 * NOTE: These helpers govern Milestone 6 UI preview state ONLY.
 * No real archive export is generated and no real account deletion occurs here.
 * Production lifecycles must be persisted and enforced by the backend service
 * with verified re-authentication, server clocks, audit logs, and atomic jobs.
 */

export const ACCOUNT_DELETION_GRACE_DAYS = 14;
export const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const MOCK_EXPORT_DISCLAIMER =
  "Mock preview only — no real export file is generated, stored, or emailed.";

export type AccountDeletionStatus = "active" | "scheduled_deletion";

export interface AccountDeletionState {
  readonly status: AccountDeletionStatus;
  readonly requestedAtMs: number | null;
  readonly scheduledForMs: number | null;
  readonly scheduledDateLabel: string | null;
}

export type DeletionTransitionReason =
  | "ALREADY_SCHEDULED"
  | "INVALID_TIMESTAMP"
  | "NOT_SCHEDULED";

export type DeletionTransitionResult =
  | { ok: true; state: AccountDeletionState }
  | { ok: false; reason: DeletionTransitionReason; message: string; state: AccountDeletionState };

export const INITIAL_ACCOUNT_DELETION_STATE: AccountDeletionState = {
  status: "active",
  requestedAtMs: null,
  scheduledForMs: null,
  scheduledDateLabel: null,
};

export function formatUtcDateLabel(timestampMs: number): string {
  return (
    new Date(timestampMs).toLocaleDateString("en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    }) + " (UTC)"
  );
}

/**
 * Transitions `active -> scheduled_deletion` with an exact 14-day cancellation window.
 * Repeated scheduling is safely rejected without altering the original scheduled date.
 */
export function requestAccountDeletion(
  current: AccountDeletionState,
  nowMs: number = Date.now(),
): DeletionTransitionResult {
  if (current.status === "scheduled_deletion") {
    return {
      ok: false,
      reason: "ALREADY_SCHEDULED",
      message: "Account deletion is already scheduled.",
      state: current,
    };
  }
  if (!Number.isFinite(nowMs) || nowMs < 0) {
    return {
      ok: false,
      reason: "INVALID_TIMESTAMP",
      message: "Unable to schedule deletion with an invalid timestamp.",
      state: current,
    };
  }

  const scheduledForMs = nowMs + ACCOUNT_DELETION_GRACE_DAYS * MS_PER_DAY;
  return {
    ok: true,
    state: {
      status: "scheduled_deletion",
      requestedAtMs: nowMs,
      scheduledForMs,
      scheduledDateLabel: formatUtcDateLabel(scheduledForMs),
    },
  };
}

/** Transitions `scheduled_deletion -> active`, restoring the mock account state. */
export function cancelAccountDeletion(
  current: AccountDeletionState,
): DeletionTransitionResult {
  if (current.status !== "scheduled_deletion") {
    return {
      ok: false,
      reason: "NOT_SCHEDULED",
      message: "No scheduled deletion to cancel.",
      state: current,
    };
  }
  return {
    ok: true,
    state: { ...INITIAL_ACCOUNT_DELETION_STATE },
  };
}

export type ExportLifecycleStatus = "idle" | "preparing" | "ready";

export interface AccountExportState {
  readonly status: ExportLifecycleStatus;
  readonly requestedAtLabel: string | null;
  readonly isMockPreview: true;
  readonly disclaimer: string;
}

export type ExportTransitionReason =
  | "ALREADY_PREPARING"
  | "ALREADY_READY"
  | "NOT_PREPARING"
  | "EXPORT_IN_PROGRESS";

export type ExportTransitionResult =
  | { ok: true; state: AccountExportState }
  | { ok: false; reason: ExportTransitionReason; message: string; state: AccountExportState };

export const INITIAL_ACCOUNT_EXPORT_STATE: AccountExportState = {
  status: "idle",
  requestedAtLabel: null,
  isMockPreview: true,
  disclaimer: MOCK_EXPORT_DISCLAIMER,
};

/** Transitions `idle -> preparing`. Repeated clicks while preparing/ready are rejected safely. */
export function startDataExport(
  current: AccountExportState,
  requestedAtLabel: string,
): ExportTransitionResult {
  if (current.status === "preparing") {
    return {
      ok: false,
      reason: "ALREADY_PREPARING",
      message: "A mock export preview is already being prepared.",
      state: current,
    };
  }
  if (current.status === "ready") {
    return {
      ok: false,
      reason: "ALREADY_READY",
      message: "Reset the current export preview before requesting another.",
      state: current,
    };
  }
  return {
    ok: true,
    state: {
      status: "preparing",
      requestedAtLabel: requestedAtLabel.trim() || "Just now",
      isMockPreview: true,
      disclaimer: MOCK_EXPORT_DISCLAIMER,
    },
  };
}

/** Transitions `preparing -> ready`. Rejects invalid jumps from `idle` or repeated completion. */
export function completeDataExport(current: AccountExportState): ExportTransitionResult {
  if (current.status !== "preparing") {
    return {
      ok: false,
      reason: "NOT_PREPARING",
      message: "No export preview is currently preparing.",
      state: current,
    };
  }
  return {
    ok: true,
    state: {
      ...current,
      status: "ready",
      isMockPreview: true,
      disclaimer: MOCK_EXPORT_DISCLAIMER,
    },
  };
}

/** Transitions `ready -> idle` (and allows no-op idempotent reset from `idle`). */
export function resetDataExport(current: AccountExportState): ExportTransitionResult {
  if (current.status === "preparing") {
    return {
      ok: false,
      reason: "EXPORT_IN_PROGRESS",
      message: "Wait for the current export preview to finish preparing.",
      state: current,
    };
  }
  return {
    ok: true,
    state: { ...INITIAL_ACCOUNT_EXPORT_STATE },
  };
}
