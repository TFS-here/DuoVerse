# DuoVerse — Backend Security & Authorization Requirements

**Status:** Security design specification (documentation only — no backend code implemented yet).  
**Stack:** Next.js + NestJS + PostgreSQL (Prisma) + Redis + Socket.IO + LiveKit + Phaser.js (approved stack only).

---

## 1. Existing Implementation

- **Client-side input validation (UX only):** Zod schemas for auth, room codes, nicknames, and bios (`src/schemas/`), plus grapheme counting (`src/lib/utils/unicode-text.ts`).
- **Hidden-state card discipline:** Memory Match `projectPublicCards()` emits `face: null` for unrevealed/unmatched cards (`src/games/memory-match/engine.ts`).
- **Mock-only disclaimers & safety boundaries:**
  - `MockNotice` clearly distinguishes client previews from real enforcement on Auth, Profile, Rooms, Social, Quests, Ranks, Duo, and Settings.
  - `docs/settings-persistence-boundary.md` separates local prefs, server-persisted privacy settings, and server-enforced security/moderation controls.
  - Audio/mic settings never request `navigator.mediaDevices.getUserMedia` automatically.
- **Minimal Next.js hardening:** `poweredByHeader: false` in `next.config.ts`; no secrets inside `.env.example` or `src/`.
- **Admin shell honesty:** No fake 2FA/security gate on `/admin`.

---

## 2. Missing Implementation

- No real authentication, Argon2id password hashing, HttpOnly session store, email/reset token hashing, or session revocation.
- No server-side authorization middleware/guards on HTTP, Socket.IO, or LiveKit.
- No CSRF tokens, `Origin` validation, or Redis rate limiting.
- No HTTP security headers (`Content-Security-Policy`, HSTS, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`).
- No server-side Unicode normalization, homoglyph/bidi stripping, or real profanity/abuse moderation pipeline.
- No bidirectional database enforcement for blocks, Duo exclusivity, or 24h cooldowns.
- No real admin RBAC, TOTP/WebAuthn 2FA, or immutable audit logging.
- No structured audit/security event logging or secret management pipeline.

---

## 3. Recommended Design

### A. HTTP (NestJS REST API) Authorization & Protection

| Control | Requirement |
| --- | --- |
| **Session Cookies** | `HttpOnly`, `Secure`, `SameSite=Lax` (or `None` only if cross-site required with strict CSRF). Store opaque hashed session IDs in Redis/PostgreSQL; never put JWTs or passwords in `localStorage`. |
| **Route Guards** | Default-deny global `AuthGuard`; explicitly mark public endpoints (`@Public()`). Separate guards for `@RequireEmailVerified()`, `@RequireNotSuspended()`, `@RequireNotRestricted('chat_and_voice')`, and `@Roles('moderator' \| 'admin')` + `@Require2FA()`. |
| **CSRF & Origin** | Verify `Origin` header against `ALLOWED_ORIGINS` allowlist AND require matching `X-CSRF-Token` (double-submit or session-bound token) on every `POST`/`PUT`/`PATCH`/`DELETE` request. |
| **Rate Limiting (Redis)** | Sliding-window limits per IP + per user ID on: login, register, password reset, email resend, friend requests, Duo requests, room creation, invites, reports, search, and account export/delete. Return `429` with `Retry-After`. |
| **IDOR & Block Enforcement** | Every resource lookup checks ownership or permitted relationship. Blocked players (either direction) receive `404 { code: "PLAYER_NOT_FOUND" }` without leaking who blocked whom. |
| **DTO Projection** | Never return raw Prisma rows. Return explicit response DTOs (`bio`/`stats` only to owner/friends/Duo; `birthDate`, `email`, password hash, and internal mod notes never exposed to other players). |
| **Security Headers (Next.js + NestJS)** | Strict CSP (`script-src`, `connect-src` limited to API/WS/LiveKit origins, `frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, HSTS. |
| **Password & Re-Auth** | Hash with Argon2id. Require current password (or recent re-auth `<10 min`) for email change, password change, and account deletion. Revoke all other sessions on password change/reset. |
| **Server Clock UTC** | Age check (13+), token expiry, daily quest reset (`00:00 UTC`), Duo streaks, 24h Duo cooldown, and 14-day deletion window strictly use server UTC time — never client timestamps. |

### B. Socket.IO Gateway Authorization

| Control | Requirement |
| --- | --- |
| **Handshake Auth** | Parse & validate the HttpOnly session cookie inside `handleConnection()` AND verify `Origin` header against `ALLOWED_ORIGINS`. Reject unauthenticated, expired, or suspended sockets immediately. |
| **Room Join Authorization** | Before joining Socket.IO room `room:<code>`, verify user is a valid participant/slot holder, is not blocked by any current occupant, and room status allows join. Never let clients join arbitrary room names (e.g., `user:<otherUid>` or `admin`). |
| **Event Payload Validation** | Validate every inbound event with Zod schemas from `packages/contracts`; drop unknown fields and cap payload size. |
| **Authoritative Game Actions** | On `match:action`, verify `socket.data.userId` owns the active seat, `expectedVersion === currentVersion`, move is legal via shared engine, and turn deadline has not elapsed. Broadcast projected safe DTO (`face: null` for hidden Memory Match cards). |
| **Presence & Privacy Filtering** | Before broadcasting `presence:update` or `read_receipt`, respect the sender's `showOnlineStatus` / `readReceipts` settings and exclude blocked users. |
| **Per-Socket Rate Limits** | Throttle chat messages, ready toggles, invite pushes, and invalid action spam; disconnect abusive connections cleanly. |
| **Horizontal Scaling & Revocation** | Use `@socket.io/redis-adapter`. Publish a `session:revoked` / `user:suspended` control event on Redis to immediately disconnect live sockets when a user logs out, changes password, or is suspended. |

### C. LiveKit Voice Authorization

| Control | Requirement |
| --- | --- |
| **Short-Lived Scoped Tokens** | `POST /parties/:partyId/voice-token` issues a LiveKit JWT with short TTL (e.g., 5–15 min), bound strictly to `room = party:<partyId>` and `identity = user.uid`. Never expose `LIVEKIT_API_KEY` or `LIVEKIT_API_SECRET` to the frontend. |
| **Pre-Token Checks** | Verify: authenticated session, `emailVerified === true`, not suspended, not `chat_and_voice` restricted, member of the party, party size `<= 4`, and no active bidirectional block with current party members. |
| **Moderation Disconnect** | On suspension, restriction, kick, or block, immediately revoke LiveKit participant via LiveKit Server SDK `removeParticipant()` in addition to stopping future token issuance. |
| **Least-Privilege Grants** | Issue only `roomJoin: true`, `canPublish: true` (audio only — disable screen/video publish in R1), `canSubscribe: true`. |
| **Explicit User Consent** | Frontend never requests microphone access or calls `room.connect()` without explicit user click (`Join voice` / `Start mic test`). |

### D. Content Sanitization, Games, Future Economy & Admin

- **Unicode & Bangla safety:** Normalize user text (NFKC), strip control/bidi-override characters while preserving valid Bangla ZWJ/ZWNJ sequences where needed, enforce grapheme length limits server-side, apply profanity/abuse screening, and always render as escaped text (never `dangerouslySetInnerHTML`).
- **Authoritative scoring & XP:** Award match outcomes, XP (`level × 100`), streaks, and quests inside one atomic DB transaction keyed by unique `matchId` to prevent replay/double-grant exploits.
- **Anti-abuse for future 2D Phaser games (`Fruit Slicer`):** Require server-issued match session seeds, duration/score sanity checks, and anomaly logging before awarding ranked stats or rewards.
- **Future v1.1 Coin Ledger:** Append-only `coin_ledger_entries` table (`BIGINT` minor units, unique `idempotency_key`), transactional row-locked debits preventing negative balances, server-side catalog pricing.
- **Admin & Moderation:** Mandatory TOTP/WebAuthn 2FA, IP/session timeout policies, strict RBAC separating `moderator` vs `admin`, and append-only `audit_logs` capturing actor, action, target, reason, and timestamp on every moderation decision.
- **Account Export & Deletion:** Encrypted private object storage archives with short-lived pre-signed URLs scoped to owner; 14-day deletion window enforced on server UTC clock with complete session revocation and PII scrub/anonymization on final purge.

---

## 4. Acceptance Criteria

- [ ] No mutating HTTP endpoint or Socket.IO event executes without auth (unless `@Public()`), CSRF/Origin check, Zod validation, and rate limiting.
- [ ] Direct API/WS/LiveKit access tests confirm blocked users receive `404` / rejection and cannot bypass client UI filters.
- [ ] Memory Match WebSocket payloads never include hidden card `face` values before reveal.
- [ ] LiveKit tokens are short-lived, audio-only, party-scoped, and rejected for unverified, suspended, restricted, or blocked users.
- [ ] Security headers & strict CSP pass header-audit verification on staging.
- [ ] No secrets (`DATABASE_URL`, `REDIS_URL`, `LIVEKIT_API_SECRET`, session/email/storage keys) appear in client bundles or `NEXT_PUBLIC_*` env vars.
- [ ] Admin routes enforce real RBAC + 2FA and write immutable audit log entries for every moderation action.
