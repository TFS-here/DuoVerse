# DuoVerse — Backend Readiness Checklist

**Status:** Pre-backend gate (documentation only — no backend code or migrations started).  
**Approved Stack:** Next.js + React + TypeScript, NestJS, PostgreSQL + Prisma, Redis, Socket.IO, LiveKit, Phaser.js (for 2D arcade games).  
**Explicit Exclusions:** No separate Express backend, no MongoDB, no Vite, no raw WebRTC mesh signaling.

---

## 1. Existing Implementation

- **Frontend shell & core features (M0–M6):** Next.js `16.5.3` App Router, React `19.3.1`, TypeScript `5.9.3`, Tailwind CSS `4.3.5`, Zustand `5.1.1`, TanStack Query `5.108.9`, Zod `4.6.7`, Framer Motion `15.0.3`.
- **Route health:** 39 compiled App Router routes with strict dark-theme Stage 3 tokens, WCAG AA focus/contrast, `Noto Sans Bengali` fallback, and responsive layouts (`360px`–`1440px`).
- **Modular game engines:** Pure, immutable, deterministic engines for `tic-tac-toe`, `four-in-a-row`, and `memory-match` (including Stage 7 `projectPublicCards()` hiding `face: null` on hidden cards), registered statically in `src/games/registry.ts`.
- **Pure domain logic:**
  - Social relationship & Duo separation state machine (`src/features/social/relationship.ts`).
  - Leaderboard sorting & tie handling with invalid-data sanitization (`src/features/ranks/ranking.ts`).
  - Account export & 14-day deletion lifecycle state machines (`src/features/settings/account-lifecycle.ts`).
  - Centralized XP progression (`level × 100 XP` in `src/lib/utils/progression.ts`) and UTC reset helpers (`src/lib/utils/utc-reset.ts`).
- **Transport boundaries prepared:**
  - `src/lib/api/client.ts` (`credentials: "include"`, `X-Request-Id`, 8s slow-request callback, mock-mode guard).
  - `src/lib/socket/client.ts` (`SocketClientAdapter` interface + mock no-op).
  - `src/lib/voice/client.ts` (`VoiceClientAdapter` interface prepared for LiveKit tokens).
- **Environment switches:** `.env.example` defines only public `NEXT_PUBLIC_*` switches (`NEXT_PUBLIC_API_MODE`, `NEXT_PUBLIC_ENABLE_DEV_CONTROLS`, `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_SOCKET_URL`, `NEXT_PUBLIC_LIVEKIT_URL`).
- **Unit tests:** 34/34 passing via Node 22 native test runner (`pnpm test`).
- **Settings boundary doc:** `docs/settings-persistence-boundary.md`.

---

## 2. Missing Implementation

### Infrastructure & Repository Setup
- No monorepo workspace (`packages/contracts`, `apps/api`, `apps/web`) or OpenAPI/DTO codegen pipeline.
- No NestJS backend, Prisma schema, PostgreSQL database, Redis instance, or LiveKit server/cloud credentials.
- No CI/CD pipeline enforcing lint, typecheck, unit tests, build, or Playwright E2E checks.
- No observability stack (structured JSON logging with `requestId`, Sentry/error reporting, `/health` & `/ready` probes).

### Frontend Integration Prerequisites
- No TanStack Query hooks outside `useHomeDashboard` (`profile`, `social`, `ranks`, `quests`, `notifications`, `settings` still read Zustand/fixtures directly).
- `src/lib/api/client.ts` lacks structured error parsing, CSRF/Origin contract, `401` expiry handling, `429 Retry-After` parsing, `AbortSignal`/timeout support, and Zod response validation.
- No Next.js route-protection middleware (`middleware.ts`) or server-verified session checks for `(app)/*` and `(admin)/*`.
- No HTTP security headers or CSP in `next.config.ts` (only `poweredByHeader: false` is set).
- Duplicate/dead mock fixtures (`MOCK_NOTIFICATIONS_RETURNING`, duplicated friend lists across `home.ts` and `social.ts`, hardcoded `pendingFriendRequestCount` and `unreadMessageCount` in `mocks/api/home.ts`).
- Missing Release 1 routes & sub-routes (see `docs/release-1-route-matrix.md`).
- No automated Playwright E2E suite or unit tests for `progression.ts`, `room-code.ts`, `unicode-text.ts`, `utc-reset.ts`, and `auth.schema.ts`.

### Backend Domain & Safety Controls
- Authentication (Argon2id hashing, HttpOnly cookie sessions, email verification tokens, password reset tokens, session revocation, 13+ age check on server clock).
- Admin RBAC + real 2FA (TOTP/WebAuthn) + append-only audit log.
- Server-authoritative game rooms, Redis turn timers, optimistic `version` checks, hidden-state card projection, idempotent XP/quest grants.
- Bidirectional server-side block/privacy filtering across HTTP, Socket.IO, and LiveKit.
- Async account export worker (encrypted R2/S3 archive + expiring pre-signed URL) and 14-day scheduled deletion purge worker.
- Future v1.1 append-only Coin ledger (no Economy UI in R1).

---

## 3. Recommended Design

### Target Architecture
```text
Browser / Mobile Web
  ├── HTTPS (HttpOnly cookies) ──► Next.js App Router (Frontend)
  ├── HTTPS (HttpOnly cookies) ──► NestJS REST API
  ├── WSS   (HttpOnly cookies) ──► NestJS Socket.IO Gateway (Redis Pub/Sub adapter)
  └── WebRTC (short-lived JWT) ──► LiveKit Cloud / Self-Hosted

Backend Infrastructure
  ├── PostgreSQL + Prisma ORM (users, sessions, social graph, matches, quests, reports, audit logs, future v1.1 ledger)
  ├── Redis (Socket.IO adapter, authoritative turn timers, rate limiting, BullMQ async jobs)
  └── Private Object Storage (encrypted, auto-expiring account export archives)
```

### Readiness Gate Sequence
1. **Gate 1 — Contracts & API Client:** Approve `docs/api-contract-plan.md`, adopt `packages/contracts` (or Zod/OpenAPI package), harden `apiRequest` (structured errors, CSRF, `401`, `429`, `AbortSignal`, Zod).
2. **Gate 2 — Infra Provisioning:** Provision staging PostgreSQL, Redis, LiveKit, email provider, private object storage, and secrets manager (never `NEXT_PUBLIC_*` for secrets).
3. **Gate 3 — Backend Core & Auth:** Scaffold NestJS app with Prisma, session cookies, CSRF, security headers, rate limiting, `/health`, and admin 2FA.
4. **Gate 4 — Progressive Feature Wiring:** Auth/Profile → Social/Privacy/Notifications → Rooms/Games/Quests/Ranks → Settings/Export/Delete → LiveKit Voice & 1:1 Chat (M8) → Admin Moderation (M7).
5. **Gate 5 — Testing & Security Verification:** Add Playwright E2E, contract tests, CSP validation, and load/timer smoke tests before production launch.

---

## 4. Acceptance Criteria

Backend implementation may begin only when all of the following are approved and verified:

- [ ] Stakeholder signs off on all five readiness docs (`backend-readiness-checklist.md`, `api-contract-plan.md`, `release-1-route-matrix.md`, `frontend-state-migration-plan.md`, `backend-security-requirements.md`).
- [ ] Hosting targets confirmed for Next.js, NestJS + Socket.IO, PostgreSQL, Redis, LiveKit, transactional email, and private object storage.
- [ ] Shared contract strategy (`packages/contracts` layout & versioning) approved.
- [ ] Agreed R1 launch scope confirmed for every missing/stub route in `docs/release-1-route-matrix.md`.
- [ ] Security baseline approved (HttpOnly cookie sessions, CSRF/Origin allowlist, server-enforced blocks/privacy, admin 2FA, append-only v1.1 ledger rules).
- [ ] All existing M0–M6 checks (`pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm build`, regression smoke checks) pass cleanly with zero regressions.
