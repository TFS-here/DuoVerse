"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Download, Loader2, LogOut, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { MockNotice } from "@/components/shared/mock-notice";
import { SectionHeader } from "@/components/shared/section-header";
import { PasswordField, TextField } from "@/components/shared/text-field";
import { Button } from "@/components/ui/button";
import { useQueryClient } from "@tanstack/react-query";
import {
  cancelAccountDeletionWithApi,
  changePasswordWithApi,
  exportMyDataWithApi,
  scheduleAccountDeletionWithApi,
} from "@/lib/api/auth";
import { DuoVerseApiError } from "@/lib/api/client";
import { AUTH_SESSION_QUERY_KEY, useAuthSession } from "@/features/auth/hooks/use-auth-session";
import { useLogout } from "@/features/auth/hooks/use-logout";
import { SettingsShell } from "@/features/settings/components/settings-shell";
import { isMockMode } from "@/lib/env";
import { useMockAccountStore } from "@/stores/use-mock-account-store";
import { useSettingsStore } from "@/stores/use-settings-store";
import { useToastStore } from "@/stores/use-toast-store";

export function AccountSettingsView() {
  const email = useMockAccountStore((s) => s.email);
  const emailVerified = useMockAccountStore((s) => s.emailVerified);
  const setPendingVerificationEmail = useMockAccountStore((s) => s.setPendingVerificationEmail);

  const exportState = useSettingsStore((s) => s.exportState);
  const startMockExport = useSettingsStore((s) => s.startMockExport);
  const completeMockExport = useSettingsStore((s) => s.completeMockExport);
  const resetMockExport = useSettingsStore((s) => s.resetMockExport);

  const deletionState = useSettingsStore((s) => s.deletionState);
  const scheduleMockDeletion = useSettingsStore((s) => s.scheduleMockDeletion);
  const cancelMockDeletion = useSettingsStore((s) => s.cancelMockDeletion);

  const pushToast = useToastStore((s) => s.push);
  const queryClient = useQueryClient();
  const authQuery = useAuthSession();
  const { logout, logoutAll, isLoggingOut } = useLogout();
  const [changingPassword, setChangingPassword] = useState(false);
  const [exportingData, setExportingData] = useState(false);
  const [deletingBusy, setDeletingBusy] = useState(false);

  // Change email mock state
  const [newEmail, setNewEmail] = useState(email);
  const [emailPassword, setEmailPassword] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailSaved, setEmailSaved] = useState<string | null>(null);

  // Change password mock state (never persisted anywhere)
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSaved, setPwSaved] = useState<string | null>(null);

  // Account deletion lifecycle mock state
  const [deletePassword, setDeletePassword] = useState("");
  const [deletePwError, setDeletePwError] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const exportTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (exportTimerRef.current) clearTimeout(exportTimerRef.current);
    };
  }, []);

  const handleChangeEmail = (e: React.FormEvent) => {
    e.preventDefault();
    setEmailSaved(null);
    const trimmed = newEmail.trim();
    if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setEmailError("Enter a valid email address.");
      return;
    }
    if (!emailPassword) {
      setEmailError("Enter your current password to change email.");
      return;
    }
    setEmailError(null);
    setPendingVerificationEmail(trimmed, false);
    setEmailPassword("");
    setEmailSaved(`Verification link simulated for ${trimmed} (mock only — no email sent).`);
    pushToast("Email update preview saved (no real email sent)", "success");
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (changingPassword) return;
    setPwSaved(null);
    if (!currentPassword) {
      setPwError("Enter your current password.");
      return;
    }
    if (newPassword.length < 8) {
      setPwError("New password must be at least 8 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError("New passwords do not match.");
      return;
    }
    setPwError(null);

    if (isMockMode) {
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPwSaved("Password change UI preview completed — nothing was stored or changed.");
      pushToast("Password change simulated (mock only)", "success");
      return;
    }

    setChangingPassword(true);
    try {
      const res = await changePasswordWithApi({ currentPassword, newPassword });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      const suffix =
        res.revokedOtherSessions > 0
          ? ` Signed out ${res.revokedOtherSessions} other ${res.revokedOtherSessions === 1 ? "session" : "sessions"}.`
          : "";
      setPwSaved(`Password updated.${suffix}`);
      pushToast("Password updated", "success");
    } catch (err) {
      setPwError(
        err instanceof DuoVerseApiError
          ? err.message
          : "Couldn't change your password. Please try again.",
      );
    } finally {
      setChangingPassword(false);
    }
  };

  const handleLiveExport = async () => {
    if (exportingData) return;
    setExportingData(true);
    try {
      const payload = await exportMyDataWithApi();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const uid = authQuery.data?.user?.uid ?? "account";
      a.href = url;
      a.download = `duoverse-data-${uid.toLowerCase()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      pushToast("Downloaded your account data snapshot (JSON)", "success");
    } catch (err) {
      pushToast(
        err instanceof DuoVerseApiError
          ? err.message
          : "Couldn't export your data right now. Try again later.",
        "error",
      );
    } finally {
      setExportingData(false);
    }
  };

  const handleRequestExport = () => {
    const nowLabel = new Date().toLocaleTimeString("en-US", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "UTC",
    });
    const started = startMockExport(`${nowLabel} UTC`);
    if (!started.ok) {
      pushToast(started.message, "info");
      return;
    }
    if (exportTimerRef.current) clearTimeout(exportTimerRef.current);
    pushToast("Preparing mock data export preview…", "info");

    exportTimerRef.current = setTimeout(() => {
      const finished = completeMockExport();
      if (finished.ok) {
        pushToast("Mock export preview ready (no real file generated)", "success");
      }
    }, 1200);
  };

  const handleOpenDeleteConfirm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!deletePassword) {
      setDeletePwError("Enter your current password to continue.");
      return;
    }
    setDeletePwError(null);
    setConfirmDeleteOpen(true);
  };

  return (
    <SettingsShell>
      {!isMockMode && (
        <section
          aria-labelledby="account-session-heading"
          className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--radius-lg)] bg-bg-surface p-5 sm:p-6"
        >
          <div>
            <SectionHeader id="account-session-heading" title="Session" />
            <p className="text-sm text-text-secondary">
              Sign out from this browser or revoke all active sessions across your devices.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" loading={isLoggingOut} onClick={() => void logout()}>
              <LogOut className="h-4 w-4" aria-hidden="true" />
              Log out
            </Button>
            <Button
              variant="ghost"
              className="text-danger hover:bg-bg-raised"
              loading={isLoggingOut}
              onClick={() => void logoutAll()}
            >
              Log out all devices
            </Button>
          </div>
        </section>
      )}

      {isMockMode && (
        <MockNotice message="Mock account lifecycle only — real email verification, password hashing, data archive exports, and account deletion require the backend service and are NOT active in Milestone 6." />
      )}

      {/* Email section (mock preview only until self-service email change ships) */}
      {isMockMode && (
      <section
        aria-labelledby="account-email-heading"
        className="rounded-[var(--radius-lg)] bg-bg-surface p-5 sm:p-6"
      >
        <SectionHeader id="account-email-heading" title="Email address" />
        <p className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm text-text-secondary">
          <span>
            Current: <span className="dv-mono font-semibold text-text-primary">{email}</span>
          </span>
          <span className="whitespace-nowrap rounded-full border border-border-strong bg-bg-raised px-2 py-0.5 text-xs font-medium text-text-secondary">
            {emailVerified ? "Verified (mock)" : "Unverified (mock)"}
          </span>
        </p>

        <form onSubmit={handleChangeEmail} className="max-w-[440px] space-y-4" noValidate>
          <TextField
            label="New email address"
            type="email"
            autoComplete="email"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            error={emailError && emailError.includes("email") ? emailError : null}
          />
          <PasswordField
            label="Current password"
            autoComplete="current-password"
            value={emailPassword}
            onChange={(e) => setEmailPassword(e.target.value)}
            helperText="Mock preview — password is never stored or transmitted."
            error={emailError && emailError.includes("password") ? emailError : null}
          />
          <Button type="submit" variant="secondary">
            Update email (preview)
          </Button>

          {emailSaved && (
            <p className="flex items-start gap-2 text-sm text-success" role="status">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{emailSaved}</span>
            </p>
          )}
        </form>
      </section>
      )}

      {/* Password section */}
      <section
        aria-labelledby="account-password-heading"
        className="rounded-[var(--radius-lg)] bg-bg-surface p-5 sm:p-6"
      >
        <SectionHeader id="account-password-heading" title="Password" />
        <form onSubmit={handleChangePassword} className="max-w-[440px] space-y-4" noValidate>
          <PasswordField
            label="Current password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
          />
          <PasswordField
            label="New password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            helperText="Use at least 8 characters."
          />
          <PasswordField
            label="Confirm new password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            error={pwError}
          />
          <Button type="submit" variant={isMockMode ? "secondary" : "primary"} loading={changingPassword}>
            {isMockMode ? "Change password (preview)" : "Change password"}
          </Button>

          {pwSaved && (
            <p className="flex items-start gap-2 text-sm text-success" role="status">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{pwSaved}</span>
            </p>
          )}
        </form>
      </section>

      {/* Data export & deletion (mock preview only until post-beta lifecycle APIs ship) */}
      {isMockMode ? (
      <>
      <section
        aria-labelledby="account-export-heading"
        className="rounded-[var(--radius-lg)] bg-bg-surface p-5 sm:p-6"
      >
        <SectionHeader id="account-export-heading" title="Download my data" />
        <p className="max-w-[60ch] text-sm leading-6 text-text-secondary">
          In production, DuoVerse packages your profile, match history, friendships, and chat
          records into a downloadable export. This screen previews the request lifecycle only — no
          real archive is generated or emailed.
        </p>

        <div className="mt-4">
          {exportState.status === "idle" && (
            <Button variant="secondary" onClick={handleRequestExport}>
              <Download className="h-4 w-4" aria-hidden="true" />
              Request data export (preview)
            </Button>
          )}

          {exportState.status === "preparing" && (
            <div
              role="status"
              aria-live="polite"
              className="flex flex-wrap items-center gap-3 rounded-[var(--radius-md)] border border-border-strong bg-bg-raised p-4"
            >
              <Loader2 className="h-5 w-5 animate-spin text-info motion-reduce:animate-none" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold text-text-primary">
                  Preparing mock export preview…
                </p>
                <p className="text-xs text-text-muted">
                  Requested at {exportState.requestedAtLabel}. {exportState.disclaimer}
                </p>
              </div>
            </div>
          )}

          {exportState.status === "ready" && (
            <div
              role="status"
              className="space-y-3 rounded-[var(--radius-md)] border border-success bg-bg-raised p-4"
            >
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden="true" />
                <div>
                  <p className="text-sm font-semibold text-text-primary">
                    Mock export ready (UI preview only)
                  </p>
                  <p className="mt-0.5 text-xs leading-5 text-text-secondary">
                    Prepared at {exportState.requestedAtLabel}. Production exports will include{" "}
                    <span className="dv-mono">profile.json</span>,{" "}
                    <span className="dv-mono">matches.json</span>,{" "}
                    <span className="dv-mono">friends.json</span>, and{" "}
                    <span className="dv-mono">messages.json</span>. {exportState.disclaimer}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  onClick={() =>
                    pushToast(exportState.disclaimer, "info")
                  }
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  Download preview notice
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    const res = resetMockExport();
                    if (!res.ok) pushToast(res.message, "info");
                  }}
                >
                  Reset export state
                </Button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Account deletion lifecycle UI (14-day grace period mock) */}
      <section
        aria-labelledby="account-delete-heading"
        className="rounded-[var(--radius-lg)] border border-danger/50 bg-bg-surface p-5 sm:p-6"
      >
        <SectionHeader id="account-delete-heading" title="Delete account" />

        {deletionState.status === "scheduled_deletion" ? (
          <div
            role="status"
            className="space-y-4 rounded-[var(--radius-md)] border border-danger bg-bg-raised p-4"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-danger" aria-hidden="true" />
              <div>
                <p className="text-sm font-bold text-text-primary">
                  Deletion scheduled (mock preview only)
                </p>
                <p className="mt-1 text-sm leading-5 text-text-secondary">
                  In production, your account would remain recoverable for 14 days until{" "}
                  <span className="dv-mono font-semibold text-text-primary">
                    {deletionState.scheduledDateLabel}
                  </span>
                  . No real account deletion has been queued.
                </p>
              </div>
            </div>
            <Button
              variant="secondary"
              onClick={() => {
                const res = cancelMockDeletion();
                if (res.ok) pushToast("Mock account deletion cancelled", "success");
                else pushToast(res.message, "info");
              }}
            >
              Cancel deletion
            </Button>
          </div>
        ) : (
          <form onSubmit={handleOpenDeleteConfirm} className="max-w-[440px] space-y-4" noValidate>
            <p className="text-sm leading-6 text-text-secondary">
              Deleting your account permanently removes your profile, avatar, and friends after a{" "}
              <strong className="font-semibold text-text-primary">14-day cancellation window</strong>.
              This UI simulates the request and cancel lifecycle locally only.
            </p>
            <PasswordField
              label="Confirm with current password"
              autoComplete="current-password"
              value={deletePassword}
              onChange={(e) => setDeletePassword(e.target.value)}
              error={deletePwError}
            />
            <Button type="submit" variant="danger">
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Request account deletion
            </Button>
          </form>
        )}
      </section>

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Schedule account deletion?"
        description="Your account enters a 14-day grace period before permanent deletion, and you can cancel anytime during those 14 days. This is a mock UI lifecycle preview only — no real account is deleted."
        confirmLabel="Delete my account"
        cancelLabel="Keep my account"
        variant="danger"
        onConfirm={() => {
          const res = scheduleMockDeletion();
          setDeletePassword("");
          setConfirmDeleteOpen(false);
          pushToast(
            res.ok ? "Mock deletion scheduled (14-day cancel preview)" : res.message,
            "info",
          );
        }}
        onCancel={() => setConfirmDeleteOpen(false)}
      />
      </>
      ) : (
        <>
          <section
            aria-labelledby="account-export-live-heading"
            className="flex flex-wrap items-center justify-between gap-4 rounded-[var(--radius-lg)] bg-bg-surface p-5 sm:p-6"
          >
            <div className="max-w-[54ch]">
              <SectionHeader id="account-export-live-heading" title="Download my data" />
              <p className="text-sm leading-6 text-text-secondary">
                Download a JSON snapshot of your profile, privacy settings, friends, blocks, recent
                matches, and reports you submitted. Passwords and internal moderation notes are
                never included.
              </p>
            </div>
            <Button
              variant="secondary"
              loading={exportingData}
              onClick={() => void handleLiveExport()}
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Download JSON
            </Button>
          </section>

          <section
            aria-labelledby="account-delete-live-heading"
            className="rounded-[var(--radius-lg)] bg-bg-surface p-5 sm:p-6"
          >
            <SectionHeader id="account-delete-live-heading" title="Delete account" />
            {authQuery.data?.deletion?.status === "scheduled_deletion" ? (
              <div
                role="status"
                className="mt-3 space-y-4 rounded-[var(--radius-md)] border border-danger bg-bg-raised p-4"
              >
                <div className="flex items-start gap-3">
                  <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-danger" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-bold text-text-primary">
                      Account deletion scheduled
                    </p>
                    <p className="mt-1 text-sm leading-5 text-text-secondary">
                      Your account is scheduled for operator-reviewed removal after{" "}
                      <span className="dv-mono font-semibold text-text-primary">
                        {authQuery.data.deletion.scheduledForIso?.slice(0, 10) ?? "14 days"} UTC
                      </span>
                      . You can cancel anytime before then.
                    </p>
                  </div>
                </div>
                <Button
                  variant="secondary"
                  loading={deletingBusy}
                  onClick={async () => {
                    setDeletingBusy(true);
                    try {
                      const next = await cancelAccountDeletionWithApi();
                      queryClient.setQueryData(AUTH_SESSION_QUERY_KEY, next);
                      pushToast("Account deletion cancelled", "success");
                    } catch (err) {
                      pushToast(
                        err instanceof DuoVerseApiError ? err.message : "Couldn't cancel deletion.",
                        "error",
                      );
                    } finally {
                      setDeletingBusy(false);
                    }
                  }}
                >
                  Cancel deletion
                </Button>
              </div>
            ) : (
              <form
                onSubmit={handleOpenDeleteConfirm}
                className="mt-3 max-w-[440px] space-y-4"
                noValidate
              >
                <p className="text-sm leading-6 text-text-secondary">
                  Requesting deletion starts a{" "}
                  <strong className="font-semibold text-text-primary">
                    14-day cancellation grace window
                  </strong>{" "}
                  before operator-reviewed removal. Confirm with your current password.
                </p>
                <PasswordField
                  label="Confirm with current password"
                  autoComplete="current-password"
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                  error={deletePwError}
                />
                <Button type="submit" variant="danger" loading={deletingBusy}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  Request account deletion
                </Button>
              </form>
            )}
          </section>

          <ConfirmDialog
            open={confirmDeleteOpen}
            title="Schedule account deletion?"
            description="Your account will enter a 14-day cancellation window. You can cancel anytime in Account Settings."
            confirmLabel="Schedule deletion"
            cancelLabel="Keep my account"
            variant="danger"
            onConfirm={async () => {
              setConfirmDeleteOpen(false);
              setDeletingBusy(true);
              try {
                const next = await scheduleAccountDeletionWithApi(deletePassword);
                queryClient.setQueryData(AUTH_SESSION_QUERY_KEY, next);
                setDeletePassword("");
                setDeletePwError(null);
                pushToast("Account deletion scheduled (14-day window)", "info");
              } catch (err) {
                setDeletePwError(
                  err instanceof DuoVerseApiError ? err.message : "Couldn't schedule deletion.",
                );
              } finally {
                setDeletingBusy(false);
              }
            }}
            onCancel={() => setConfirmDeleteOpen(false)}
          />

          <section className="rounded-[var(--radius-lg)] border border-border-subtle bg-bg-surface p-5 text-sm text-text-muted sm:p-6">
            Self-service email address changes require a verified outbound email domain and will be
            enabled after Closed Beta.
          </section>
        </>
      )}
    </SettingsShell>
  );
}
