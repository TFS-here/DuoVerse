"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { MockNotice } from "@/components/shared/mock-notice";
import { PasswordField, TextField } from "@/components/shared/text-field";
import { Button } from "@/components/ui/button";
import { AUTH_SESSION_QUERY_KEY } from "@/features/auth/hooks/use-auth-session";
import { loginWithApi } from "@/lib/api/auth";
import { DuoVerseApiError } from "@/lib/api/client";
import { ROUTES } from "@/lib/constants/routes";
import { isMockMode } from "@/lib/env";
import { mockLogin } from "@/mocks/api/auth";
import { loginSchema } from "@/schemas/auth.schema";
import { useAnniversaryIntroStore } from "@/stores/use-anniversary-intro-store";
import { useMockAccountStore } from "@/stores/use-mock-account-store";

export function LoginForm() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const setPendingVerificationEmail = useMockAccountStore((s) => s.setPendingVerificationEmail);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [rateLimitSeconds, setRateLimitSeconds] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (rateLimitSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setRateLimitSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [rateLimitSeconds]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting || rateLimitSeconds > 0) return;

    setFormError(null);
    const parsed = loginSchema.safeParse({ email, password });

    if (!parsed.success) {
      const nextErrors: { email?: string; password?: string } = {};
      for (const issue of parsed.error.issues) {
        if (issue.path[0] === "email" && !nextErrors.email) nextErrors.email = issue.message;
        if (issue.path[0] === "password" && !nextErrors.password) {
          nextErrors.password = issue.message;
        }
      }
      setFieldErrors(nextErrors);
      if (nextErrors.email) emailRef.current?.focus();
      else if (nextErrors.password) passwordRef.current?.focus();
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      if (!isMockMode) {
        const session = await loginWithApi({
          email: parsed.data.email,
          password: parsed.data.password,
        });
        queryClient.setQueryData(AUTH_SESSION_QUERY_KEY, session);
        if (session.user.suspended) {
          router.push(ROUTES.suspended);
          return;
        }
        useAnniversaryIntroStore.getState().queueAfterLogin();
        router.push(session.user.onboardingComplete ? ROUTES.home : ROUTES.welcomeNickname);
        return;
      }

      const result = await mockLogin(parsed.data.email, parsed.data.password);
      if (result.status === "invalid_credentials") {
        setFormError(result.message);
        return;
      }
      if (result.status === "rate_limited") {
        setRateLimitSeconds(result.retryAfterSeconds);
        setFormError(result.message);
        return;
      }
      if (result.status === "suspended") {
        router.push(ROUTES.suspended);
        return;
      }
      setPendingVerificationEmail(result.email, true);
      useAnniversaryIntroStore.getState().queueAfterLogin();
      router.push(ROUTES.home);
    } catch (err) {
      if (err instanceof DuoVerseApiError) {
        if (err.details.code === "ACCOUNT_SUSPENDED") {
          router.push(ROUTES.suspended);
          return;
        }
        if (err.details.status === 429 && err.details.retryAfterSeconds) {
          setRateLimitSeconds(err.details.retryAfterSeconds);
        }
        setFormError(err.details.message);
        return;
      }
      setFormError("We couldn’t log you in right now. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="mx-auto max-w-[640px] rounded-[var(--radius-xl)] bg-bg-surface p-6 sm:p-8">
      <h1 className="text-[24px] font-bold leading-8 text-text-primary sm:text-[28px] sm:leading-9">
        Log in
      </h1>
      <p className="mt-1.5 text-sm leading-5 text-text-secondary">
        Welcome back. Pick up right where your party left off.
      </p>

      {isMockMode && (
        <MockNotice
          className="mt-4"
          message="Mock preview only — no real authentication or password storage exists. Demo emails: wrong@duoverse.test (invalid), locked@duoverse.test (wait timer), suspended@duoverse.test (suspended route)."
        />
      )}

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
            if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: undefined }));
          }}
          error={fieldErrors.email}
          placeholder="you@example.com"
        />

        <PasswordField
          ref={passwordRef}
          label="Password"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (fieldErrors.password) setFieldErrors((prev) => ({ ...prev, password: undefined }));
          }}
          error={fieldErrors.password}
        />

        <div className="flex justify-end">
          <Link
            href={ROUTES.forgotPassword}
            className="text-sm font-semibold text-primary hover:underline"
          >
            Forgot password?
          </Link>
        </div>

        {formError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-danger/50 bg-bg-raised px-3.5 py-2.5 text-sm leading-5 text-danger"
          >
            <AlertTriangle className="mt-[2px] h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {rateLimitSeconds > 0
                ? `Too many attempts. Try again in ${rateLimitSeconds}s.`
                : formError}
            </span>
          </div>
        )}

        <Button
          type="submit"
          size="lg"
          loading={submitting}
          disabled={rateLimitSeconds > 0}
          className="w-full"
        >
          {rateLimitSeconds > 0 ? (
            <span className="dv-mono">Wait {rateLimitSeconds}s</span>
          ) : (
            "Log in"
          )}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-text-secondary">
        New to DuoVerse?{" "}
        <Link href={ROUTES.register} className="font-semibold text-primary hover:underline">
          Create an account
        </Link>
      </p>
    </section>
  );
}
