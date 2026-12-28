# Milestone 10 — Authentication & Account Security Plan & Threat Model

## 1. Preflight Summary (Phase 0)

- **Workspace:** pnpm v12 monorepo with root Next.js `16.5.3` frontend, `@duoverse/contracts` (`v1`), and `@duoverse/api` (NestJS `11.2.15`, Prisma `6.19.3`, `ioredis@5.11.1`, Helmet `8.3.1`).
- **Existing contracts reused unchanged:** `LoginRequestSchema`, `RegisterRequestSchema`, `ForgotPasswordRequestSchema`, `ResetPasswordRequestSchema`, `VerifyTokenRequestSchema`, `ReauthRequestSchema`, `CsrfResponseSchema`, `AuthSessionResponseSchema`, `ReauthResponseSchema`, and `ApiErrorEnvelopeSchema` from `@duoverse/contracts`.
- **Environment finding:** Docker, PostgreSQL, Redis, and Playwright are **not** installed locally on this Windows host. Accordingly:
  - Full Prisma schema + SQL migration (`migrations/20261226000000_m10_auth_foundation/migration.sql`) are committed and validated with `prisma validate` + `prisma generate`.
  - Automated security integration tests execute against the **real** NestJS `AuthService`, guards, CSRF/Origin checks, Argon2id hashing, token hashing, rate limiting, and session cookies via an injected test `AuthRepository` (`InMemoryAuthRepository` under `test/` only).
  - Running `prisma migrate deploy` against PostgreSQL, Redis live rate-limiting, Docker Compose healthchecks, and Playwright browser E2E must be executed in CI / Docker-enabled staging before production launch.

---

## 2. Authentication Data Model (Phase 1 — Auth Only)

Six models added to `apps/api/prisma/schema.prisma` (no social, game, wallet, or messaging tables):

1. **`User`** — `id` (UUID PK), immutable `uid` (`DV-XXXX-XXXX`, UNIQUE), normalized `email` (lowercase/trimmed, UNIQUE), `role` (`player | moderator | admin`), `nickname` (nullable until onboarding), `avatarJson` (default SVG config), `birthDate` (`DATE`, **never exposed in API responses**), `emailVerifiedAt`, `onboardingCompletedAt`, `suspendedAt`, `suspendedUntil`, `suspensionReason`, `restrictedScope`, `restrictedUntil`, `restrictionReason`, `mfaEnabled`, `createdAt`, `updatedAt`.
2. **`Credential`** — `id` (UUID PK), `userId` (UNIQUE FK → `User`), `passwordHash` (Argon2id string), `passwordUpdatedAt`.
3. **`Session`** — `id` (UUID PK), `userId` (FK → `User`), `tokenHash` (SHA-256 hex, UNIQUE), `csrfSecretHash` (optional/bound or double-submit), `reauthValidUntil`, `mfaVerifiedAt`, `ipAddress`, `userAgent`, `expiresAt`, `revokedAt`, `createdAt`, `lastSeenAt`.
4. **`EmailVerificationToken`** — `id` (UUID PK), `userId` (FK → `User`), `tokenHash` (SHA-256 hex, UNIQUE), `expiresAt`, `consumedAt`, `createdAt`.
5. **`PasswordResetToken`** — `id` (UUID PK), `userId` (FK → `User`), `tokenHash` (SHA-256 hex, UNIQUE), `expiresAt`, `consumedAt`, `createdAt`.
6. **`AuthenticationAuditEvent`** — `id` (UUID PK), `userId` (nullable FK → `User`), `eventType`, `outcome` (`success | failure | blocked`), `requestId`, `ipAddress`, `userAgent`, `metadata` (JSON, **never contains passwords/tokens/cookies**), `createdAt`.

---

## 3. Threat Model & Mitigations

| Threat | Mitigation |
| --- | --- |
| **Credential stuffing / brute force** | Argon2id password hashing + per-IP & per-email sliding-window rate limits returning `429` with `Retry-After`. |
| **Account enumeration (timing or text)** | Identical `401 INVALID_CREDENTIALS` for unknown email vs wrong password; dummy Argon2id verification on unknown email; always `202 { ok: true }` on `POST /auth/password/forgot`; neutral registration error for ineligible age. |
| **Token theft via DB leak** | Session IDs, email-verification tokens, and password-reset tokens are generated from 256-bit `crypto.randomBytes(32)` and stored strictly as SHA-256 hex hashes; never logged or returned after creation. |
| **Token replay** | Verification & reset tokens are single-use (`consumedAt` checked atomically) and expire quickly (24h verify / 30m reset). |
| **Session fixation** | Every login, registration, and password reset issues a brand-new random session ID and revokes the previous cookie session if present. |
| **XSS credential/session theft** | Session cookie is `HttpOnly`, `Secure` (prod), `SameSite=Lax`. Zero JWTs, passwords, or session secrets touch `localStorage` or `sessionStorage`. |
| **CSRF on cookie mutations** | All mutating routes (`POST`/`PUT`/`PATCH`/`DELETE`) require exact `Origin` allowlist check **and** constant-time `X-CSRF-Token` double-submit cookie verification. |
| **Password reset takeover persistence** | Completing a password reset revokes **all** active `Session` rows for the user atomically. |
| **Privilege escalation / mass assignment** | Request schemas use Zod `.strict()`; `role`, `emailVerified`, `suspended`, `xp`, `level` cannot be passed by clients. Admin routes require `RolesGuard` **and** `mfaVerifiedAt` on the session. |
| **Secret/PII leakage in logs** | `StructuredLoggerService` redacts sensitive keys; `birthDate`, `email`, and hashes are excluded from public profile DTOs and audit metadata. |
| **Client-side auth bypass** | All authorization runs in NestJS guards (`AuthGuard`, `EmailVerifiedGuard`, `AccountStatusGuard`, `OnboardingCompleteGuard`, `RolesGuard`); Zustand state is never trusted. |

---

## 4. Progressive Frontend Integration (Phase 5)

- Harden `src/lib/api/client.ts` with structured `ApiErrorEnvelope` parsing, `X-CSRF-Token` attachment for mutating HTTP requests, `401` expiry hook, `429 Retry-After` parsing, `AbortSignal` + hard timeout, and Zod runtime validation.
- Add `src/lib/api/auth.ts` and TanStack Query hook `useAuthSession()` (`["auth-session"]`).
- Auth forms seamlessly call real `/api/v1/auth/*` when `NEXT_PUBLIC_API_MODE=http`, while preserving **100% of existing M0–M9 mock behavior** when `NEXT_PUBLIC_API_MODE=mock`.
