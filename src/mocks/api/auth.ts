import { isAtLeastMinimumAge } from "@/schemas/auth.schema";

const MOCK_LATENCY_MS = 450;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export type MockLoginResult =
  | { status: "ok"; email: string }
  | { status: "invalid_credentials"; message: string }
  | { status: "rate_limited"; retryAfterSeconds: number; message: string }
  | { status: "suspended" };

/**
 * Mock authentication adapter for Milestone 2 UI verification ONLY.
 * No real sessions, cookies, password hashing, or backend calls occur here.
 *
 * Demo trigger emails:
 * - wrong@duoverse.test     -> generic invalid email/password error
 * - locked@duoverse.test    -> rate limit wait state
 * - suspended@duoverse.test -> redirect to /suspended
 */
export async function mockLogin(email: string, _password: string): Promise<MockLoginResult> {
  void _password;
  await sleep(MOCK_LATENCY_MS);
  const normalized = email.trim().toLowerCase();

  if (normalized === "wrong@duoverse.test") {
    return {
      status: "invalid_credentials",
      message: "Incorrect email or password.",
    };
  }
  if (normalized === "locked@duoverse.test") {
    return {
      status: "rate_limited",
      retryAfterSeconds: 30,
      message: "Too many attempts. Try again in 30 seconds.",
    };
  }
  if (normalized === "suspended@duoverse.test") {
    return { status: "suspended" };
  }

  return { status: "ok", email: email.trim() };
}

export type MockRegisterResult =
  | { status: "ok"; email: string }
  | { status: "underage"; message: string }
  | { status: "error"; message: string };

/**
 * Mock registration adapter — simulates the server-side minimum-age check without
 * storing passwords anywhere.
 */
export async function mockRegister(input: {
  email: string;
  birthDate: string;
}): Promise<MockRegisterResult> {
  await sleep(MOCK_LATENCY_MS);
  if (!isAtLeastMinimumAge(input.birthDate)) {
    return {
      status: "underage",
      message: "We can’t create this account.",
    };
  }
  if (input.email.trim().toLowerCase() === "error@duoverse.test") {
    return {
      status: "error",
      message: "We couldn’t reach the preview service. Please try again.",
    };
  }
  return { status: "ok", email: input.email.trim() };
}

/**
 * Always returns the same neutral confirmation regardless of whether the email exists
 * (per Stage 5 account entry privacy rules).
 */
export async function mockRequestPasswordReset(_email: string): Promise<{ ok: true }> {
  void _email;
  await sleep(MOCK_LATENCY_MS);
  return { ok: true };
}

export async function mockResetPassword(
  token: string,
  _newPassword: string,
): Promise<{ status: "ok" } | { status: "expired"; message: string }> {
  void _newPassword;
  await sleep(MOCK_LATENCY_MS);
  if (token.toLowerCase() === "expired") {
    return {
      status: "expired",
      message: "This password reset link has expired. Request a new one.",
    };
  }
  return { status: "ok" };
}

export async function mockResendVerification(_email: string): Promise<{ ok: true }> {
  void _email;
  await sleep(MOCK_LATENCY_MS);
  return { ok: true };
}

export async function mockVerifyEmailToken(
  token: string,
): Promise<{ status: "ok" } | { status: "expired"; message: string }> {
  await sleep(300);
  if (token.toLowerCase() === "expired") {
    return {
      status: "expired",
      message: "This verification link has expired. Request a new link to continue.",
    };
  }
  return { status: "ok" };
}
