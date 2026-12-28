# Milestone 8 — Contract Test Plan

**Status:** Test strategy specification (existing unit tests: **34/34 passing**; contract schema tests added under `packages/contracts/` without modifying `package.json`).  
**Goal:** Verify strict contract parity, negative security boundaries, and zero schema drift before and during NestJS backend wiring.

---

## 1. Test Pyramid for Contracts

1. **Tier 1 — Pure Schema Unit Tests (`packages/contracts`)**
   - Run with Node 22 native test runner (`node --experimental-strip-types --test`).
   - Fast, zero DB/network/React dependencies.
2. **Tier 2 — HTTP & Socket.IO Contract Integration Tests (Future NestJS `apps/api`)**
   - Validate real NestJS responses and Socket.IO emits against `packages/contracts` Zod schemas using Supertest + `socket.io-client`.
3. **Tier 3 — Cross-Stack E2E Tests (Future Playwright)**
   - Run Next.js against staging NestJS + Postgres + Redis + mock/test LiveKit verifying real cookies, CSRF, reconnects, and privacy rules.

---

## 2. Schema Validation Test Matrix (Tier 1)

| Domain | Positive Cases | Negative Cases (Must Fail) |
| --- | --- | --- |
| **common** | Valid `DV-7K3M-9QPX`, valid `K7QM4X`, valid `ApiErrorEnvelope`, cursor pagination (`limit: 20`) | UID/code containing `0/O/1/I`, `limit: 0` or `limit: 100`, error missing `requestId` |
| **auth** | Valid login/register/reset/re-auth payloads; Bangla/English nicknames | Weak password (`<8`), invalid email, future birthDate, extra key `{ role: "admin" }` rejected by `.strict()` |
| **profiles** | Built-in SVG `AvatarConfig`, valid `UpdateProfile` with Bangla bio (`<=160` graphemes) | Extra key `{ xp: 99999, level: 50 }`, bio `>160` graphemes, invalid hex color |
| **social / duo** | All 8 `Relationship` states, valid search query, Duo request | Unknown relationship string, self-report/self-block fields missing validation |
| **games** | `PublicMemoryCard` with `face: null` (hidden) and revealed face; valid TTT/Four/Memory actions | Out-of-range cell (`9`), column (`7`), card index (`16`), invalid `gameId: "fruit-slicer"` for active rooms |
| **rooms** | Valid `RoomStateDTO` with monotonic `version >= 1`, `VoiceTokenResponseDTO` | `version: 0`, `slots` length `!= 2`, `canPublishVideo` field injected |
| **settings** | `active \| scheduled_deletion`, `idle \| preparing \| ready`, `everyone \| no_one` | Unknown enum values, missing `disclaimer` on export DTO |
| **reports / admin** | Valid `CreateReport` with reason enum, `ReportDecision` (`under_review \| closed`) | Invalid reason, missing audit `reason` on admin suspension/ban |

---

## 3. Security & Negative Boundary Tests (Tier 2 — Required Before Launch)

- **Hidden state leakage (Memory Match):** Inspect raw WebSocket frames for `match:state`; assert every unmatched, unrevealed card has `face === null`.
- **Bidirectional block enforcement:** User A blocks User B → verify **both** A and B receive `404 PLAYER_NOT_FOUND` on `GET /players/:uid`, cannot send friend/Duo requests, cannot invite/join each other's room, cannot message, and cannot get voice tokens into a shared party.
- **Privacy projection:** Non-friend calls `GET /players/:uid` → assert response JSON contains no `bio`, `stats`, `email`, or `birthDate`. Offline/hidden presence emits no `presence:update`.
- **Mass-assignment rejection:** Send `{ nickname: "OkName", xp: 9999, level: 99, role: "admin" }` to `PATCH /me/profile` → assert `400 VALIDATION_ERROR`.
- **CSRF & Origin rejection:** Send `POST /api/v1/friend-requests` without `X-CSRF-Token` or with untrusted `Origin` → assert `403`.
- **Session expiry & revocation:** Call logout or change password → assert old cookie immediately gets `401` on HTTP and disconnects open Socket.IO sockets.
- **Idempotency replay:** Replay `POST /api/v1/friend-requests` and `match:action` with identical `X-Request-Id` / `idempotencyKey` → assert single DB side effect and deterministic ack.
- **Optimistic concurrency:** Send two simultaneous `match:action` calls with `expectedVersion: 5` → exactly one succeeds (`version: 6`), the second receives `409 VERSION_CONFLICT`.
- **Rate-limit enforcement:** Exceed auth/report/invite limits → assert `429 RATE_LIMITED` + valid `Retry-After` integer header.
- **LiveKit voice token gating:** Verify unverified, suspended, restricted, non-member, or 5th party user receives `403`/`409` with no JWT issued.
- **Admin MFA & RBAC:** Regular user and moderator-without-MFA both receive `403` on `/admin/*`; moderator cannot trigger `admin`-only permanent ban or announcements.

---

## 4. Acceptance Criteria

- [ ] Tier 1 contract schema tests run in `<1s` and pass 100% locally and in CI.
- [ ] Every Tier 2 negative security test above is implemented and green before switching `NEXT_PUBLIC_API_MODE=http` in staging.
- [ ] Contract drift check fails CI if NestJS responses or Socket.IO payloads violate `packages/contracts` Zod schemas.
