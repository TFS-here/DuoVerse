"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Mail } from "lucide-react";
import { MockNotice } from "@/components/shared/mock-notice";
import { TextField } from "@/components/shared/text-field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AUTH_SESSION_QUERY_KEY } from "@/features/auth/hooks/use-auth-session";
import { confirmVerificationWithApi, resendVerificationWithApi } from "@/lib/api/auth";
import { DuoVerseApiError } from "@/lib/api/client";
import { ROUTES } from "@/lib/constants/routes";
import { isMockMode } from "@/lib/env";
import { mockResendVerification } from "@/mocks/api/auth";
import { changeEmailSchema } from "@/schemas/auth.schema";
import { useMockAccountStore } from "@/stores/use-mock-account-store";
import { useToastStore } from "@/stores/use-toast-store";

interface VerifyEmailPanelProps {
  token?: string;
}

const RESEND_COOLDOWN_SECONDS = 60;

export function VerifyEmailPanel({ token }: VerifyEmailPanelProps) {
  const queryClient = useQueryClient();
  const email = useMockAccountStore((s) => s.email);
  const emailDeliveryFailed = useMockAccountStore((s) => s.emailDeliveryFailed);
  const setPendingVerificationEmail = useMockAccountStore((s) => s.setPendingVerificationEmail);
  const markEmailVerified = useMockAccountStore((s) => s.markEmailVerified);
  const pushToast = useToastStore((s) => s.push);

  const [cooldown, setCooldown] = useState(0);
  const [resending, setResending] = useState(false);
  const [changeOpen, setChangeOpen] = useState(false);
  const [draftEmail, setDraftEmail] = useState(email);
  const [draftError, setDraftError] = useState<string | null>(null);

  const [apiVerifyStatus, setApiVerifyStatus] = useState<"idle" | "verified" | "expired">("idle");

  const isExpiredToken = isMockMode
    ? token?.toLowerCase() === "expired"
    : apiVerifyStatus === "expired";
  const isVerifiedToken = isMockMode
    ? Boolean(token) && token?.toLowerCase() !== "expired"
    : apiVerifyStatus === "verified";

  useEffect(() => {
    if (!token) return;
    if (isMockMode) {
      if (token.toLowerCase() !== "expired") markEmailVerified();
      return;
    }
    let cancelled = false;
    void confirmVerificationWithApi(token)
      .then(() => {
        if (cancelled) return;
        setApiVerifyStatus("verified");
        void queryClient.invalidateQueries({ queryKey: AUTH_SESSION_QUERY_KEY });
      })
      .catch(() => {
        if (!cancelled) setApiVerifyStatus("expired");
      });
    return () => {
      cancelled = true;
    };
  }, [token, markEmailVerified, queryClient]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const handleResend = async () => {
    if (resending || cooldown > 0) return;
    setResending(true);
    try {
      if (!isMockMode) {
        await resendVerificationWithApi();
        setCooldown(RESEND_COOLDOWN_SECONDS);
        pushToast("Verification link resent to your email", "success");
        return;
      }
      await mockResendVerification(email);
      setCooldown(RESEND_COOLDOWN_SECONDS);
      pushToast(`Verification link resent to ${email} (mock preview)`, "success");
    } catch (err) {
      pushToast(
        err instanceof DuoVerseApiError ? err.details.message : "Couldn’t resend email.",
        "error",
      );
    } finally {
      setResending(false);
    }
  };

  const handleChangeEmail = (event: FormEvent) => {
    event.preventDefault();
    const parsed = changeEmailSchema.safeParse({ email: draftEmail });
    if (!parsed.success) {
      setDraftError(parsed.error.issues[0]?.message ?? "Enter a valid email address.");
      return;
    }
    setPendingVerificationEmail(parsed.data.email, false);
    setDraftError(null);
    setChangeOpen(false);
    setCooldown(RESEND_COOLDOWN_SECONDS);
    pushToast(`Updated verification email to ${parsed.data.email} (mock preview)`, "success");
  };

  if (isVerifiedToken) {
    return (
      <section className="mx-auto max-w-[640px] rounded-[var(--radius-xl)] bg-bg-surface p-6 sm:p-8">
        <span className="inline-grid h-12 w-12 place-items-center rounded-[var(--radius-md)] bg-success text-text-on-accent">
          <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
        </span>
        <h1 className="mt-4 text-[24px] font-bold leading-8 text-text-primary sm:text-[28px] sm:leading-9">
          {isMockMode ? "Email verified (mock preview)" : "Email verified"}
        </h1>
        <p className="mt-2 text-sm leading-5 text-text-secondary">
          <span className="font-semibold text-text-primary">{email}</span>{" "}
          {isMockMode
            ? "is confirmed in this local preview session."
            : "is confirmed."}{" "}
          Next, pick a nickname for your player profile.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button asChild size="lg">
            <Link href={ROUTES.welcomeNickname}>Continue to onboarding</Link>
          </Button>
          <Button asChild size="lg" variant="secondary">
            <Link href={ROUTES.home}>Go to Home</Link>
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-[640px] rounded-[var(--radius-xl)] bg-bg-surface p-6 sm:p-8">
      <span className="inline-grid h-12 w-12 place-items-center rounded-[var(--radius-md)] bg-bg-raised text-primary">
        <Mail className="h-6 w-6" aria-hidden="true" />
      </span>
      <h1 className="mt-4 text-[24px] font-bold leading-8 text-text-primary sm:text-[28px] sm:leading-9">
        {emailDeliveryFailed && !isMockMode ? "Account created" : "Check your inbox"}
      </h1>
      <p className="mt-2 text-sm leading-5 text-text-secondary">
        {emailDeliveryFailed && !isMockMode ? (
          <>
            Your account is ready for{" "}
            <span className="font-semibold text-text-primary">{email}</span>, but the verification
            email could not be sent right now. You can play right away and resend the link later to
            unlock messaging, voice, and friend requests.
          </>
        ) : (
          <>
            We sent a verification link to{" "}
            <span className="font-semibold text-text-primary">{email}</span>. You can play while you
            wait, though messaging, voice, and friend requests unlock after verifying.
          </>
        )}
      </p>

      {emailDeliveryFailed && !isMockMode && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-[var(--radius-md)] border border-warning/50 bg-bg-raised px-4 py-3 text-sm leading-5 text-warning"
        >
          <AlertTriangle className="mt-[2px] h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Email delivery is currently unavailable. Tap Resend email later once email is configured.</span>
        </div>
      )}

      {isMockMode && (
        <MockNotice
          className="mt-4"
          message="Mock preview only — no real email delivery is connected. Use the preview links below to inspect verified or expired states."
        />
      )}

      {isExpiredToken && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-[var(--radius-md)] border border-danger/50 bg-bg-raised px-4 py-3 text-sm leading-5 text-danger"
        >
          <AlertTriangle className="mt-[2px] h-4 w-4 shrink-0" aria-hidden="true" />
          <span>This verification link has expired. Send a new link below.</span>
        </div>
      )}

      <div className="mt-6 flex flex-wrap gap-3">
        <Button loading={resending} disabled={cooldown > 0} onClick={handleResend}>
          {cooldown > 0 ? (
            <span className="dv-mono">Resend in {cooldown}s</span>
          ) : (
            "Resend email"
          )}
        </Button>

        <Button
          variant="secondary"
          onClick={() => {
            setDraftEmail(email);
            setDraftError(null);
            setChangeOpen(true);
          }}
        >
          Change email
        </Button>

        <Button asChild variant="ghost">
          <Link href={ROUTES.home}>Play while you wait</Link>
        </Button>
      </div>

      {isMockMode && (
        <div className="mt-6 flex flex-wrap gap-4 border-t border-border-subtle pt-4 text-xs font-semibold">
          <Link href={ROUTES.verifyEmailToken("demo-verified")} className="text-primary hover:underline">
            Preview verified link
          </Link>
          <Link href={ROUTES.verifyEmailToken("expired")} className="text-text-muted hover:text-text-primary">
            Preview expired link
          </Link>
          <Link href={ROUTES.welcomeNickname} className="text-text-muted hover:text-text-primary">
            Skip to nickname onboarding
          </Link>
        </div>
      )}

      <Dialog open={changeOpen} onOpenChange={setChangeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Change email</DialogTitle>
            <DialogDescription>
              Update the address used for this verification preview.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleChangeEmail} noValidate className="mt-4">
            <TextField
              autoFocus
              label="New email"
              type="email"
              value={draftEmail}
              onChange={(e) => {
                setDraftEmail(e.target.value);
                if (draftError) setDraftError(null);
              }}
              error={draftError}
            />
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setChangeOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">Update email</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
