"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { MockNotice } from "@/components/shared/mock-notice";
import { PasswordField } from "@/components/shared/text-field";
import { Button } from "@/components/ui/button";
import { resetPasswordWithApi } from "@/lib/api/auth";
import { DuoVerseApiError } from "@/lib/api/client";
import { ROUTES } from "@/lib/constants/routes";
import { isMockMode } from "@/lib/env";
import { mockResetPassword } from "@/mocks/api/auth";
import { resetPasswordSchema } from "@/schemas/auth.schema";

interface ResetPasswordFormProps {
  token: string;
}

export function ResetPasswordForm({ token }: ResetPasswordFormProps) {
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [errors, setErrors] = useState<{ password?: string; confirmPassword?: string }>({});
  const [tokenExpired, setTokenExpired] = useState(token.toLowerCase() === "expired");
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;

    const parsed = resetPasswordSchema.safeParse({ password, confirmPassword });
    if (!parsed.success) {
      const nextErrors: { password?: string; confirmPassword?: string } = {};
      for (const issue of parsed.error.issues) {
        if (issue.path[0] === "password" && !nextErrors.password) {
          nextErrors.password = issue.message;
        }
        if (issue.path[0] === "confirmPassword" && !nextErrors.confirmPassword) {
          nextErrors.confirmPassword = issue.message;
        }
      }
      setErrors(nextErrors);
      if (nextErrors.password) passwordRef.current?.focus();
      else if (nextErrors.confirmPassword) confirmRef.current?.focus();
      return;
    }

    setErrors({});
    setSubmitting(true);
    try {
      if (!isMockMode) {
        await resetPasswordWithApi({ token, newPassword: parsed.data.password });
        setDone(true);
        return;
      }
      const res = await mockResetPassword(token, parsed.data.password);
      if (res.status === "expired") {
        setTokenExpired(true);
        return;
      }
      setDone(true);
    } catch (err) {
      if (err instanceof DuoVerseApiError && err.details.code === "TOKEN_INVALID_OR_EXPIRED") {
        setTokenExpired(true);
        return;
      }
      setErrors({
        confirmPassword:
          err instanceof DuoVerseApiError
            ? err.details.message
            : "We couldn’t update your password right now.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="mx-auto max-w-[640px] rounded-[var(--radius-xl)] bg-bg-surface p-6 sm:p-8">
      <h1 className="text-[24px] font-bold leading-8 text-text-primary sm:text-[28px] sm:leading-9">
        Choose a new password
      </h1>

      {isMockMode && (
        <MockNotice
          className="mt-4"
          message="Mock preview only — no password is updated or stored."
        />
      )}

      {tokenExpired ? (
        <div className="mt-6 space-y-4">
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-danger/50 bg-bg-raised px-4 py-3 text-sm leading-5 text-danger"
          >
            <AlertTriangle className="mt-[2px] h-4 w-4 shrink-0" aria-hidden="true" />
            <span>This reset link has expired. Request a new one to continue.</span>
          </div>
          <Button asChild>
            <Link href={ROUTES.forgotPassword}>Request new link</Link>
          </Button>
        </div>
      ) : done ? (
        <div className="mt-6 space-y-4">
          <div
            role="status"
            className="flex items-start gap-3 rounded-[var(--radius-lg)] bg-bg-raised p-4"
          >
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden="true" />
            <div>
              <b className="block text-sm font-bold leading-5 text-text-primary">
                Password updated (mock preview)
              </b>
              <p className="mt-1 text-sm leading-5 text-text-secondary">
                You can now return to the log in screen.
              </p>
            </div>
          </div>
          <Button asChild>
            <Link href={ROUTES.login}>Log in</Link>
          </Button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
          <PasswordField
            ref={passwordRef}
            label="New password"
            name="password"
            autoComplete="new-password"
            helperText={errors.password ? undefined : "Use at least 8 characters."}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (errors.password) setErrors((prev) => ({ ...prev, password: undefined }));
            }}
            error={errors.password}
          />
          <PasswordField
            ref={confirmRef}
            label="Confirm password"
            name="confirmPassword"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => {
              setConfirmPassword(e.target.value);
              if (errors.confirmPassword) {
                setErrors((prev) => ({ ...prev, confirmPassword: undefined }));
              }
            }}
            error={errors.confirmPassword}
          />
          <Button type="submit" size="lg" loading={submitting} className="w-full">
            Save new password
          </Button>
        </form>
      )}
    </section>
  );
}
