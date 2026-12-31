"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { MockNotice } from "@/components/shared/mock-notice";
import { PasswordField, TextField } from "@/components/shared/text-field";
import { Button } from "@/components/ui/button";
import { AUTH_SESSION_QUERY_KEY } from "@/features/auth/hooks/use-auth-session";
import { registerWithApi } from "@/lib/api/auth";
import { DuoVerseApiError } from "@/lib/api/client";
import { ROUTES } from "@/lib/constants/routes";
import { isMockMode } from "@/lib/env";
import { mockRegister } from "@/mocks/api/auth";
import { registerSchema } from "@/schemas/auth.schema";
import { useMockAccountStore } from "@/stores/use-mock-account-store";

interface RegisterErrors {
  email?: string;
  password?: string;
  birthDate?: string;
  acceptedTerms?: string;
}

export function RegisterForm() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const birthDateRef = useRef<HTMLInputElement>(null);
  const termsRef = useRef<HTMLInputElement>(null);
  const setPendingVerificationEmail = useMockAccountStore((s) => s.setPendingVerificationEmail);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<RegisterErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;

    setFormError(null);
    const parsed = registerSchema.safeParse({
      email,
      password,
      birthDate,
      acceptedTerms,
    });

    if (!parsed.success) {
      const nextErrors: RegisterErrors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === "email" && !nextErrors.email) nextErrors.email = issue.message;
        if (key === "password" && !nextErrors.password) nextErrors.password = issue.message;
        if (key === "birthDate" && !nextErrors.birthDate) nextErrors.birthDate = issue.message;
        if (key === "acceptedTerms" && !nextErrors.acceptedTerms) {
          nextErrors.acceptedTerms = issue.message;
        }
      }
      setFieldErrors(nextErrors);
      if (nextErrors.email) emailRef.current?.focus();
      else if (nextErrors.password) passwordRef.current?.focus();
      else if (nextErrors.birthDate) birthDateRef.current?.focus();
      else if (nextErrors.acceptedTerms) termsRef.current?.focus();
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      if (!isMockMode) {
        const res = await registerWithApi({
          email: parsed.data.email,
          password: parsed.data.password,
          birthDate: parsed.data.birthDate,
          acceptedTerms: true,
        });
        queryClient.setQueryData(AUTH_SESSION_QUERY_KEY, { user: res.user });
        setPendingVerificationEmail(parsed.data.email, false, !res.emailVerificationSent);
        router.push(ROUTES.verifyEmail);
        return;
      }

      const result = await mockRegister({
        email: parsed.data.email,
        birthDate: parsed.data.birthDate,
      });

      if (result.status === "underage" || result.status === "error") {
        setFormError(result.message);
        return;
      }

      // Store email only in volatile memory — never store passwords anywhere.
      setPendingVerificationEmail(result.email, false);
      router.push(ROUTES.verifyEmail);
    } catch (err) {
      if (err instanceof DuoVerseApiError) {
        setFormError(err.details.message);
        return;
      }
      setFormError("We couldn’t create your account right now. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="mx-auto max-w-[640px] rounded-[var(--radius-xl)] bg-bg-surface p-6 sm:p-8">
      <h1 className="text-[24px] font-bold leading-8 text-text-primary sm:text-[28px] sm:leading-9">
        Create account
      </h1>
      <p className="mt-1.5 text-sm leading-5 text-text-secondary">
        Start playing quick matches and talking with friends.
      </p>

      {isMockMode && (
        <MockNotice
          className="mt-4"
          message="Mock preview only — no account is saved, no password is stored, and no verification email is sent. Try error@duoverse.test to preview a service error."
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
          autoComplete="new-password"
          helperText={fieldErrors.password ? undefined : "Use at least 8 characters."}
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (fieldErrors.password) setFieldErrors((prev) => ({ ...prev, password: undefined }));
          }}
          error={fieldErrors.password}
        />

        {/* Spec Stage 5 rule: do NOT show the age limit beside the birth date field. */}
        <TextField
          ref={birthDateRef}
          label="Birth date"
          type="date"
          name="birthDate"
          autoComplete="bday"
          value={birthDate}
          onChange={(e) => {
            setBirthDate(e.target.value);
            if (fieldErrors.birthDate) setFieldErrors((prev) => ({ ...prev, birthDate: undefined }));
          }}
          error={fieldErrors.birthDate}
        />

        <div className="space-y-1.5">
          <label className="flex min-h-[44px] cursor-pointer items-start gap-3 py-1 text-sm leading-5 text-text-secondary">
            <input
              ref={termsRef}
              type="checkbox"
              checked={acceptedTerms}
              aria-invalid={Boolean(fieldErrors.acceptedTerms)}
              aria-describedby={fieldErrors.acceptedTerms ? "terms-error" : undefined}
              onChange={(e) => {
                setAcceptedTerms(e.target.checked);
                if (fieldErrors.acceptedTerms) {
                  setFieldErrors((prev) => ({ ...prev, acceptedTerms: undefined }));
                }
              }}
              className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--primary)]"
            />
            <span>
              I agree to the{" "}
              <Link href={ROUTES.terms} className="font-semibold text-primary hover:underline">
                Terms (placeholder)
              </Link>
              ,{" "}
              <Link href={ROUTES.privacy} className="font-semibold text-primary hover:underline">
                Privacy Policy (placeholder)
              </Link>
              , and{" "}
              <Link
                href={ROUTES.guidelines}
                className="font-semibold text-primary hover:underline"
              >
                Community Guidelines (placeholder)
              </Link>
              .
            </span>
          </label>
          {fieldErrors.acceptedTerms && (
            <p
              id="terms-error"
              role="alert"
              className="flex items-start gap-1.5 text-sm leading-5 text-danger"
            >
              <AlertTriangle className="mt-[2px] h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{fieldErrors.acceptedTerms}</span>
            </p>
          )}
        </div>

        {formError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[var(--radius-md)] border border-danger/50 bg-bg-raised px-3.5 py-2.5 text-sm leading-5 text-danger"
          >
            <AlertTriangle className="mt-[2px] h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{formError}</span>
          </div>
        )}

        <Button type="submit" size="lg" loading={submitting} className="w-full">
          Create account
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-text-secondary">
        Already have an account?{" "}
        <Link href={ROUTES.login} className="font-semibold text-primary hover:underline">
          Log in
        </Link>
      </p>
    </section>
  );
}
