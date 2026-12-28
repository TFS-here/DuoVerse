"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { CheckCircle2 } from "lucide-react";
import { MockNotice } from "@/components/shared/mock-notice";
import { TextField } from "@/components/shared/text-field";
import { Button } from "@/components/ui/button";
import { requestPasswordResetWithApi } from "@/lib/api/auth";
import { DuoVerseApiError } from "@/lib/api/client";
import { ROUTES } from "@/lib/constants/routes";
import { isMockMode } from "@/lib/env";
import { mockRequestPasswordReset } from "@/mocks/api/auth";
import { forgotPasswordSchema } from "@/schemas/auth.schema";
import { useMockAccountStore } from "@/stores/use-mock-account-store";

export function ForgotPasswordForm() {
  const emailRef = useRef<HTMLInputElement>(null);
  const setResetRequestedFor = useMockAccountStore((s) => s.setResetRequestedFor);

  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;

    const parsed = forgotPasswordSchema.safeParse({ email });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Enter a valid email address.");
      emailRef.current?.focus();
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      if (!isMockMode) {
        await requestPasswordResetWithApi(parsed.data.email);
        setSubmitted(true);
        return;
      }
      await mockRequestPasswordReset(parsed.data.email);
      setResetRequestedFor(parsed.data.email);
      setSubmitted(true);
    } catch (err) {
      if (err instanceof DuoVerseApiError) {
        setError(err.details.message);
        return;
      }
      setError("We couldn’t process that request right now. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="mx-auto max-w-[640px] rounded-[var(--radius-xl)] bg-bg-surface p-6 sm:p-8">
      <h1 className="text-[24px] font-bold leading-8 text-text-primary sm:text-[28px] sm:leading-9">
        Reset password
      </h1>
      <p className="mt-1.5 text-sm leading-5 text-text-secondary">
        Enter the email linked to your account and we&apos;ll send a reset link.
      </p>

      {isMockMode && (
        <MockNotice
          className="mt-4"
          message="Mock preview only — no email is actually sent. Confirmation text stays identical whether or not an account exists."
        />
      )}

      {submitted ? (
        <div className="mt-6 space-y-4">
          <div
            role="status"
            className="flex items-start gap-3 rounded-[var(--radius-lg)] bg-bg-raised p-4"
          >
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden="true" />
            <div>
              <b className="block text-sm font-bold leading-5 text-text-primary">
                Check your inbox
              </b>
              <p className="mt-1 text-sm leading-5 text-text-secondary">
                If an account exists for that email, we&apos;ve sent a reset link.
              </p>
            </div>
          </div>

          {isMockMode && (
            <div className="flex flex-wrap gap-2">
              <Button asChild>
                <Link href={ROUTES.resetPassword("demo-valid")}>Preview valid reset link</Link>
              </Button>
              <Button asChild variant="secondary">
                <Link href={ROUTES.resetPassword("expired")}>Preview expired link</Link>
              </Button>
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
          <TextField
            ref={emailRef}
            label="Email"
            type="email"
            name="email"
            autoComplete="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (error) setError(null);
            }}
            error={error}
            placeholder="you@example.com"
          />

          <Button type="submit" size="lg" loading={submitting} className="w-full">
            Send reset link
          </Button>
        </form>
      )}

      <p className="mt-6 text-center text-sm text-text-secondary">
        Remembered your password?{" "}
        <Link href={ROUTES.login} className="font-semibold text-primary hover:underline">
          Back to log in
        </Link>
      </p>
    </section>
  );
}
