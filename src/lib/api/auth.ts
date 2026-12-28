import { z } from "zod";
import {
  AuthSessionResponseSchema,
  type AuthSessionResponseDTO,
  type LoginRequestDTO,
  type RegisterRequestDTO,
  type ResetPasswordRequestDTO,
} from "@duoverse/contracts";
import { apiRequest, setCachedCsrfToken } from "@/lib/api/client";

const SessionWithCsrfSchema = AuthSessionResponseSchema.extend({
  csrfToken: z.string().min(16).optional(),
});

const RegisterResponseSchema = SessionWithCsrfSchema.extend({
  emailVerificationSent: z.literal(true),
});

const OkResponseSchema = z.object({ ok: z.literal(true) });
const VerifiedResponseSchema = z.object({ verified: z.literal(true) });

/**
 * Live HTTP authentication API adapter (`/api/v1/auth/*`).
 * Uses HttpOnly cookie sessions and CSRF tokens — never stores passwords or tokens in browser storage.
 */
export async function fetchAuthSession(signal?: AbortSignal): Promise<AuthSessionResponseDTO> {
  return apiRequest("/api/v1/auth/me", {
    method: "GET",
    responseSchema: AuthSessionResponseSchema,
    signal,
  });
}

export async function loginWithApi(input: LoginRequestDTO): Promise<AuthSessionResponseDTO> {
  const res = await apiRequest("/api/v1/auth/login", {
    method: "POST",
    body: input,
    responseSchema: SessionWithCsrfSchema,
  });
  if (res.csrfToken) setCachedCsrfToken(res.csrfToken);
  return { user: res.user, deletion: res.deletion };
}

export async function registerWithApi(input: RegisterRequestDTO) {
  const res = await apiRequest("/api/v1/auth/register", {
    method: "POST",
    body: input,
    responseSchema: RegisterResponseSchema,
  });
  if (res.csrfToken) setCachedCsrfToken(res.csrfToken);
  return { user: res.user, deletion: res.deletion, emailVerificationSent: res.emailVerificationSent };
}

export async function logoutWithApi(): Promise<void> {
  try {
    return await apiRequest<void>("/api/v1/auth/logout", {
      method: "POST",
    });
  } finally {
    setCachedCsrfToken(null);
  }
}

export async function requestPasswordResetWithApi(email: string) {
  return apiRequest("/api/v1/auth/password/forgot", {
    method: "POST",
    body: { email },
    responseSchema: OkResponseSchema,
  });
}

export async function resetPasswordWithApi(input: ResetPasswordRequestDTO) {
  const res = await apiRequest("/api/v1/auth/password/reset", {
    method: "POST",
    body: input,
    responseSchema: OkResponseSchema,
  });
  setCachedCsrfToken(null);
  return res;
}

export async function resendVerificationWithApi() {
  return apiRequest("/api/v1/auth/verify-email/resend", {
    method: "POST",
    responseSchema: OkResponseSchema,
  });
}

export async function confirmVerificationWithApi(token: string) {
  return apiRequest("/api/v1/auth/verify-email/confirm", {
    method: "POST",
    body: { token },
    responseSchema: VerifiedResponseSchema,
  });
}
