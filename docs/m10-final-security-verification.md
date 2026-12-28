# Milestone 10 — Final Security Verification Gate Report

**Date:** 2026-12-26  
**Scope:** Security verification & hardening pass on Milestone 10 authentication (zero M11 social features, zero UI redesigns, zero production data/credentials).

---

## 1. Environment Readiness Findings

Checked directly on this Windows host (`node v22.19.0`, `pnpm 12.23.0`):

| Dependency / Tool | Status | Evidence |
| --- | --- | --- |
| Docker Desktop / `docker` CLI | **Missing** | `Get-Command docker` not found |
| PostgreSQL (`psql`, `pg_isready`, port `5432`) | **Missing** | No service, `PORT_5432=False` |
| Redis (`redis-server`, `redis-cli`, port `6379`) | **Missing** | No service, `PORT_6379=False` |
| Playwright (`@playwright/test` / `playwright`) | **Missing** | Not installed in `node_modules` |

**Impact:** Live PostgreSQL migration/concurrency tests, live Redis multi-instance atomicity tests, and browser-to-backend Playwright E2E tests **cannot** execute on this host. None of those are claimed as passed.

---

## 2. Security Hardening Applied During This Pass

Four real security improvements were identified during code review and fixed immediately:

1. **HMAC Session-Bound CSRF (`dv_csrf`):**
   - Authenticated `dv_csrf` cookies are now derived deterministically as `s.HMAC-SHA256(SESSION_SECRET, "csrf-session:" + SHA256(rawSessionToken))` (`apps/api/src/auth/crypto.util.ts`) and rotated automatically on `POST /auth/register` and `POST /auth/login`.
   - Unauthenticated pre-auth endpoints (`/login`, `/register`, `/password/forgot`, `/password/reset`, `/verify-email/confirm`) require a server-signed anonymous token (`a.<nonce>.<HMAC>`).
   - Defeats sibling-subdomain cookie-tossing CSRF fixation and cross-session token reuse.
   - `src/lib/api/client.ts` & `src/lib/api/auth.ts` cache the rotated `csrfToken` in **volatile module memory only** (never `localStorage`) and clear it on `401`, `logout`, and `password/reset` so same-site `app.*` ↔ `api.*` requests work seamlessly.
2. **Atomic Lua Redis Rate Limiter & Fail-Closed Behavior:**
   - Replaced separate `INCR` + `EXPIRE` round trips in `apps/api/src/auth/redis-rate-limiter.service.ts` with a **single atomic Lua script** that sets `EXPIRE` on `current == 1` and self-heals keys with `TTL == -1`.
   - On Redis outage, returns `503` instead of silently bypassing brute-force protection.
3. **Production Restriction on `ConsoleEmailSenderService`:**
   - Blocked `EMAIL_PROVIDER=console` in `NODE_ENV=production` at **both** startup env validation (`EnvSchema.superRefine`) and runtime send (`assertNonProduction()`).
   - Verified zero raw verification/reset tokens are logged even in development.
4. **Expanded Security Test Coverage:**
   - Added tests in `apps/api/src/auth/auth.security.spec.ts` and `env.schema.spec.ts` covering forged/cookie-tossed CSRF tokens, cross-session CSRF binding failure, signed anonymous pre-auth tokens, fail-closed `503` on Redis failure, and `ConsoleEmailSenderService` production rejection & token-free logs.

---

## 3. Verification Matrix

### A. Verified by Automated Tests (All Passing)

| Suite | Command | Result |
| --- | --- | --- |
| `@duoverse/contracts` build | `pnpm contracts:build` | Exit `0` |
| `@duoverse/contracts` tests | `pnpm contracts:test` | **4/4 passed** (exit `0`) |
| `@duoverse/api` build | `pnpm api:build` | Exit `0` (`nest build`) |
| `@duoverse/api` unit + security tests | `pnpm api:test` | **9/9 passed** (exit `0`) |
| Frontend unit tests (M0–M6) | `pnpm test` | **34/34 passed** (exit `0`) |
| Workspace typecheck (web + contracts + api) | `pnpm typecheck:all` | Exit `0` |
| Workspace ESLint | `pnpm lint` | Exit `0` (0 errors, 0 warnings) |
| Next.js production build | `pnpm build` | Exit `0` (**39 routes**) |
| Prisma schema validate & generate | `prisma validate` / `prisma generate` | Valid & generated (`v6.19.3`) |

Specifically verified inside `auth.security.spec.ts`:
- Argon2id password hashing (`$argon2id$...`), UTC 13+ eligibility rejection, `birthDate`/`email` omitted from `CurrentPlayerDTO`, duplicate registration rejection, `.strict()` mass-assignment rejection.
- Generic `401 INVALID_CREDENTIALS` + dummy Argon2id verify on unknown email + generic `202` forgot-password confirmation + `429` rate limit with `retryAfterSeconds`.
- Single-use verification & reset tokens (replay & expired rejected), session rotation invalidating prior token, password reset revoking **all** active sessions.
- `CsrfOriginGuard` (`ORIGIN_DENIED`, forged cookie-toss `CSRF_INVALID`, wrong-session `CSRF_INVALID`, valid bound & valid signed anon tokens).
- `AuthGuard` post-logout rejection, `EmailVerifiedGuard`, `AccountStatusGuard` (suspended), `RolesGuard` (player → admin denied, admin without `mfaVerifiedAt` denied, admin with MFA allowed).
- `RedisRateLimiterService` fail-closed `503` on Redis outage.
- `ConsoleEmailSenderService` throws in `NODE_ENV=production` and never logs raw tokens in dev.
- `AuthenticationAuditEvent` metadata contains zero raw passwords or tokens.

### B. Verified Against Live Infrastructure
- **NestJS compiled runtime** (`apps/api/dist/main.js`, verified in M9): `GET /api/v1/health` (`200`, `X-Request-Id`, Helmet `Cross-Origin-Resource-Policy: same-site`, `contractVersion: "v1"`), `GET /api/v1/nonexistent` (`404` canonical `ApiErrorEnvelope`), `GET /api/v1/health/ready` (`503 degraded` when DB/Redis offline).
- **Live PostgreSQL & Live Redis:** **NONE** (blocked by missing local services/Docker — see Section 5).

### C. Verified in a Browser
- Prior M0–M6 frontend mock UI flows verified in isolated Chrome (`360px`–`1440px`, 0 console errors/warnings/hydration issues/404s) — **no UI changes were made in M10 final verification**.
- Live frontend-to-NestJS authenticated browser E2E: **NONE** (blocked by missing PostgreSQL, Redis, Docker, and Playwright on this host).

### D. Not Tested (Requires Infrastructure / CI Runner)
- Applying `apps/api/prisma/migrations/20261226000000_m10_auth_foundation/migration.sql` to a clean PostgreSQL 16 database.
- Concurrent duplicate registrations against PostgreSQL `UNIQUE(email)` constraint.
- Concurrent single-use token verification & password-reset transaction rollback against real PostgreSQL.
- PostgreSQL restart/reconnection recovery under `PrismaService`.
- Live Redis concurrent requests, Lua script atomicity under load, multi-instance shared limiter state, TTL expiry/reset, and live Redis outage recovery.
- Playwright end-to-end interactive browser flows against live Next.js + NestJS + PostgreSQL + Redis.
- Cross-subdomain `SameSite=Lax` cookie behavior in deployed TLS staging (`app.duoverse.<domain>` ↔ `api.duoverse.<domain>`).

---

## 4. `SameSite` & Production Email Configuration Notes

### Deployment Topology & `SameSite=Lax`
- **Recommended:** Deploy frontend and API on the **same registrable site** (e.g., `app.<domain>` and `api.<domain>`, or reverse-proxied under `<domain>/api/v1`). Under the Public Suffix List, `app.<domain>` and `api.<domain>` are **same-site**, so `SameSite=Lax` + `Secure` + `HttpOnly` cookies transmit cleanly on XHR/fetch (`credentials: "include"`) and remain protected against cross-site request forgery.
- **Avoid** placing frontend and API on unrelated domains (e.g., `*.vercel.app` ↔ `*.onrender.com`), which forces `SameSite=None; Secure` and increases third-party cookie blocking risk.
- **CSRF note:** `dv_csrf` is kept readable/returned via JSON (`{ csrfToken }`) and cached strictly in volatile memory on the frontend, while `dv_session` stays `HttpOnly`.

### Production Email Provider Requirements
- Set `EMAIL_PROVIDER` to `resend`, `smtp`, or `ses` (never `console` — blocked automatically in production).
- Configure `EMAIL_API_KEY` and verified sender `EMAIL_FROM` strictly in backend secrets manager (never `NEXT_PUBLIC_*`).
- Ensure SPF, DKIM, and DMARC DNS records are configured before launch.
- Email provider templates must **never** log raw verification or reset URLs/tokens.

---

## 5. Remaining Blockers Before Production Approval of M10

1. **Docker / PostgreSQL 16 / Redis 7 CI environment** required to execute:
   - `docker compose up -d && docker compose ps` healthchecks
   - `prisma migrate deploy` + concurrent DB uniqueness/token-claim/reset-revocation tests
   - Live Redis Lua limiter concurrency, expiry, multi-instance, and outage tests
2. **Playwright E2E suite** running interactive registration → verification → login → persistence → logout → password reset → old-session revocation → CSRF rejection → suspended/unverified checks against staging stack.
3. **Real email provider adapter** implementing `EmailSender` (`resend` / `smtp` / `ses`) before enabling `NEXT_PUBLIC_API_MODE=http` in staging/production.
4. **Admin 2FA enrollment/verification endpoints** before exposing any production `/admin/*` endpoint (`RolesGuard` already enforces `mfaVerifiedAt`).
