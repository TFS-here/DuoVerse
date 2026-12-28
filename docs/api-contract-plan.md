# DuoVerse — API Contract & `packages/contracts` Plan

**Status:** Design specification only (no packages added, no `src/` code modified).  
**Stack:** Next.js + TypeScript ↔ NestJS REST + Socket.IO + LiveKit (approved stack only).

---

## 1. Existing Implementation

- **Domain types (`src/types/domain.ts`):** Canonical TypeScript interfaces exist (`UID`, `GameId`, `Presence`, `Relationship`, `PlayerCard`, `CurrentPlayer`, `RoomState`, `MemoryCard`, `NotificationItem`, `HomeDashboardPayload`, `ApiError`).
- **Frontend Zod schemas (`src/schemas/`):**
  - `auth.schema.ts`: `emailSchema`, `loginSchema`, `registerSchema`, `forgotPasswordSchema`, `resetPasswordSchema`, `changeEmailSchema`, `nicknameSchema`, `bioSchema`, `editProfileSchema`, and `isAtLeastMinimumAge()`.
  - `room.schema.ts`: `gameIdSchema`, `roomCodeSchema`.
- **HTTP client (`src/lib/api/client.ts`):**
  - Uses `fetch` with `credentials: "include"`.
  - Sets `Content-Type: application/json` when `body` is present.
  - Passes optional `X-Request-Id` idempotency header.
  - Provides an 8-second `onSlowRequest` timer.
  - Blocks live requests when `NEXT_PUBLIC_API_MODE === "mock"`.
- **Realtime & Voice contracts:**
  - `src/lib/socket/client.ts` (`SocketClientAdapter`).
  - `src/lib/voice/client.ts` (`VoiceClientAdapter` accepting `{ partyId, token? }`).
- **Mock API adapters (`src/mocks/api/`):** Only `auth.ts`, `home.ts`, and `profile.ts` exist.

---

## 2. Missing Implementation

### Shared Contract Gap
- No shared package bridges Next.js frontend and future NestJS backend; DTOs, error envelopes, Zod schemas, and Socket.IO event names currently live only inside `src/`.
- No mock API adapters exist for `social`, `ranks`, `quests`, `room`, `settings`, `messages`, or `admin`.
- No OpenAPI/Swagger contract or runtime schema check verifies that backend responses match frontend expectations.

### API Client Gaps (`src/lib/api/client.ts`)
1. **Structured error parsing:** Non-2xx responses currently discard the response body and throw a generic `HTTP_${res.status}` error without `code`, `fieldErrors`, `requestId`, or `retryAfterSeconds`.
2. **CSRF / Origin protection contract:** No `X-CSRF-Token` header hook or double-submit cookie contract is wired for mutating cookie-authenticated requests (`POST`, `PUT`, `PATCH`, `DELETE`).
3. **401 session-expiry handling:** No centralized callback/interceptor clears stale user queries, disconnects Socket.IO/LiveKit, or redirects to `/login` (or `/suspended` on `403 ACCOUNT_SUSPENDED`).
4. **429 `Retry-After` handling:** Does not parse the `Retry-After` header (integer seconds or HTTP-date) so login, invite, friend-request, and report forms can render accurate cooldown states.
5. **`AbortSignal` and hard timeout support:** Only an 8s slow-request notification exists; requests cannot be aborted cleanly on unmount or hard timeout (e.g., 20s) without leaving hanging promises.
6. **Zod response validation:** `return (await res.json()) as T` relies solely on compile-time casting, providing zero runtime protection against contract drift or malformed payloads.

---

## 3. Recommended Design

### Proposed `packages/contracts` Structure (pnpm Workspace)
When transitioning to a monorepo with `apps/web` (Next.js) and `apps/api` (NestJS), extract shared contracts into a dependency-light pure TypeScript + Zod package:

```text
packages/contracts/
├── package.json              # Exports ESM/CJS types & Zod schemas (no React, no NestJS decorators)
├── tsconfig.json
└── src/
    ├── index.ts
    ├── common/
    │   ├── errors.ts         # ApiErrorSchema, ApiErrorCode enum, FieldErrorSchema
    │   ├── pagination.ts     # CursorPageSchema<T>, LimitQuerySchema
    │   └── ids.ts            # UidSchema (DV-XXXX-XXXX), RoomCodeSchema (6 chars, no 0/O/1/I)
    ├── auth/
    │   ├── schemas.ts        # login, register, reset, verify, session snapshot DTO
    │   └── routes.ts         # Typed path builders (/auth/login, /auth/me, /auth/logout, ...)
    ├── profile/
    │   ├── schemas.ts        # PlayerCardSchema, CurrentPlayerSchema, AvatarConfigSchema, updateProfile
    │   └── routes.ts
    ├── social/
    │   ├── schemas.ts        # Relationship enum, FriendRequestDTO, DuoDTO, NotificationDTO, ReportDTO
    │   └── routes.ts
    ├── games/
    │   ├── schemas.ts        # GameId, RoomStateSchema, PublicMemoryCardSchema (face: null when hidden)
    │   └── events.ts         # Typed Socket.IO event map (ClientToServerEvents, ServerToClientEvents)
    ├── progression/
    │   ├── schemas.ts        # QuestDTO, LeaderboardEntrySchema, utcResetAtIso
    │   └── routes.ts
    ├── settings/
    │   ├── schemas.ts        # PrivacySettingsDTO, NotificationSettingsDTO, ExportJobDTO, DeletionStatusDTO
    │   └── routes.ts
    ├── voice/
    │   └── schemas.ts        # VoiceTokenRequestSchema, VoiceTokenResponseSchema (LiveKit short-lived JWT)
    └── admin/
        └── schemas.ts        # ModerationReportDTO, AppealDTO, AuditLogEntryDTO, SuspensionDTO
```

> **Note:** Use `packages/contracts` as the single source of truth for both frontend `apiRequest` Zod validation and NestJS Zod validation pipes (or generate OpenAPI docs from these schemas).

### Hardened `apiRequest` Contract (Design Specification)
Extend `ApiRequestOptions` and `DuoVerseApiError` in the future wiring milestone:

```ts
// Recommended interface shape (NOT implemented yet)
export interface ApiRequestOptions<T> extends Omit<RequestInit, "body" | "signal"> {
  body?: unknown;
  /** Optional idempotency key (`X-Request-Id`) for create/send/grant mutations. */
  requestId?: string;
  /** Zod schema validated at runtime before returning data to callers. */
  responseSchema: z.ZodType<T>;
  /** Caller AbortSignal merged with an internal hard timeout (default 20_000 ms). */
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Slow-request UX callback (default 8_000 ms). */
  onSlowRequest?: () => void;
  /** Skip CSRF header only for safe GET/HEAD or explicitly exempted public routes. */
  skipCsrf?: boolean;
}
```

#### Error Envelope Standard (`ApiErrorSchema`)
```json
{
  "error": {
    "code": "RATE_LIMITED",
    "message": "Too many attempts. Try again shortly.",
    "requestId": "req_01J...",
    "retryAfterSeconds": 30,
    "fieldErrors": {
      "nickname": "Use at least 3 characters."
    }
  }
}
```

- **CSRF / Origin contract:** For state-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`), attach `X-CSRF-Token` read from the backend-issued non-HttpOnly CSRF cookie (or `/auth/csrf` handshake). NestJS verifies both `X-CSRF-Token` match and `Origin` header allowlist.
- **401 handling:** On `401 Unauthorized` (excluding `/auth/login`), fire a single registered `onSessionExpired()` callback that clears authenticated TanStack Query cache, closes Socket.IO/LiveKit, and routes to `/login?next=<safeRelativePath>`. Prevent infinite redirect loops.
- **403 account state handling:** On `403 ACCOUNT_SUSPENDED`, redirect to `/suspended`; on `403 EMAIL_UNVERIFIED`, surface verification banner/action.
- **429 handling:** Parse `Retry-After` header (numeric seconds or HTTP-date fallback to `body.error.retryAfterSeconds`) and attach to `DuoVerseApiError.details.retryAfterSeconds`.
- **Timeout & abort:** Combine caller `signal` + `AbortSignal.timeout(timeoutMs)` (with fallback controller), clearing slow/timeout timers inside `finally`.
- **Runtime Zod validation:** Parse response JSON with `responseSchema.safeParse(raw)`. On mismatch, throw `DuoVerseApiError({ code: "INVALID_RESPONSE_SCHEMA", requestId })` and report to observability — never pass unvalidated shapes into UI components.

---

## 4. Acceptance Criteria

- [ ] `packages/contracts` package structure approved for `apps/web` + `apps/api` monorepo.
- [ ] Every HTTP endpoint and Socket.IO event has both request and response Zod schemas (no `any` or unchecked `as T` casts).
- [ ] `apiRequest` handles structured error bodies, `X-CSRF-Token`, `401` expiry hook, `403` suspension/verification codes, `429 Retry-After`, `AbortSignal` + hard timeout, and runtime Zod parsing.
- [ ] Hidden Memory Match card faces remain strictly `face: null` in `PublicMemoryCardSchema`.
- [ ] Mock API adapters (`src/mocks/api/*`) implement the exact same typed contract signatures as live HTTP adapters, allowing `NEXT_PUBLIC_API_MODE=mock|http` swapping with zero UI component rewrites.
- [ ] Zero raw `fetch()` calls exist inside React UI components.
