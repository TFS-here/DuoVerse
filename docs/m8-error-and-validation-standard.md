# Milestone 8 — Error, Validation & Security Contract Standard

**Status:** Contract-first standard (zero backend logic implemented).  
**Scope:** Applies uniformly across Next.js (`apiRequest`), NestJS HTTP (`/api/v1`), Socket.IO (`/realtime`), and LiveKit token authorization.

---

## 1. Canonical Error Envelope

All non-2xx HTTP responses and failed Socket.IO acknowledgements use the exact same envelope (`ApiErrorEnvelopeSchema`):

```json
{
  "error": {
    "code": "RATE_LIMITED",
    "message": "Too many attempts. Please wait and try again.",
    "requestId": "req_01J9XK2M8P4Q",
    "retryAfterSeconds": 30,
    "fieldErrors": {
      "nickname": "Use at least 3 characters."
    }
  }
}
```

### Safe Error Rules
- **Never leak internals:** Stack traces, SQL/Prisma errors, Redis keys, internal IDs, secret values, or hostnames must never reach clients.
- **No account/block enumeration:**
  - `POST /auth/password/forgot` always returns `202 { ok: true }` whether or not the email exists.
  - `POST /auth/login` always returns generic `401 INVALID_CREDENTIALS` (never `"Email not found"` vs `"Wrong password"`).
  - Blocked players (either direction) receive `404 PLAYER_NOT_FOUND` with zero hint of who blocked whom.
- **Correlation:** Every response echoes `X-Request-Id` matching `error.requestId` for structured server log lookup.

---

## 2. Standard Error Code Registry

| Code | HTTP | Retryable | Meaning / Client UX |
| --- | --- | --- | --- |
| `VALIDATION_ERROR` | `400` | No | Zod validation failed; render `fieldErrors` inline |
| `AGE_NOT_ELIGIBLE` | `400` | No | Registration below 13+ UTC minimum age; neutral refusal |
| `TOKEN_INVALID_OR_EXPIRED` | `400` | No | Email verify or password reset token invalid/used/expired |
| `UNAUTHENTICATED` | `401` | No | Missing/expired session cookie; trigger `onSessionExpired()` → `/login` |
| `INVALID_CREDENTIALS` | `401` | No | Generic login / re-auth failure |
| `CSRF_INVALID` / `ORIGIN_DENIED` | `403` | No | Missing/mismatched `X-CSRF-Token` or untrusted `Origin` |
| `EMAIL_UNVERIFIED` | `403` | No | Action requires verified email (friends, messaging, voice, rooms) |
| `ACCOUNT_SUSPENDED` | `403` | No | Redirect to `/suspended`; disconnect WS/LiveKit |
| `CHAT_RESTRICTED` / `VOICE_RESTRICTED` | `403` | No | Temporary moderation restriction active |
| `REAUTH_REQUIRED` | `403` | No | Prompt current password re-auth (email/password change, deletion) |
| `FORBIDDEN_ROLE` / `MFA_REQUIRED` | `403` | No | Admin endpoint guard failure |
| `FRIEND_REQUESTS_DISABLED` | `403` | No | Target policy is `no_one` |
| `PLAYER_NOT_FOUND` / `ROOM_NOT_FOUND` / `NOT_FOUND` | `404` | No | Missing resource **or** blocked player |
| `REQUEST_ALREADY_PENDING` / `ALREADY_FRIENDS` | `409` | No | Duplicate/contradictory social transition |
| `SELF_HAS_DUO` / `TARGET_HAS_DUO` / `DUO_COOLDOWN_ACTIVE` | `409` | No | Duo exclusivity or 24h UTC cooldown |
| `ROOM_FULL` / `VERSION_CONFLICT` / `NOT_YOUR_TURN` | `409` | Resync | Stale room version or illegal turn timing |
| `EXPORT_IN_PROGRESS` / `ALREADY_SCHEDULED` / `NOT_SCHEDULED` | `409` | No | Invalid account lifecycle transition |
| `EXPORT_EXPIRED` | `410` | No | Pre-signed export archive expired |
| `RATE_LIMITED` | `429` | After wait | Honor `Retry-After` header / `retryAfterSeconds` |
| `INTERNAL_ERROR` | `500` | Yes | Generic safe message + `requestId` |

---

## 3. Input Validation & Unicode/Bangla Standard

1. **Zod `.strict()` on all mutations:** Unknown properties (e.g., `xp`, `level`, `role`, `winnerUid`, `emailVerified`) fail with `400 VALIDATION_ERROR`.
2. **Unicode & Bangla rules:**
   - Apply `NFKC` normalization server-side on nicknames, bios, and chat messages.
   - Strip dangerous ASCII/Unicode control chars and bidi override codepoints (`U+202A`–`U+202E`, `U+2066`–`U+2069`) while preserving valid Bangla conjuncts (ZWJ/ZWNJ inside Bangla ranges).
   - Measure lengths in **grapheme clusters** (`Intl.Segmenter`), never UTF-16 code units:
     - Nickname: `3..20` graphemes.
     - Bio: `0..160` graphemes.
     - Chat message (M8): `1..500` graphemes.
3. **Identifier formats:**
   - `UID`: `^DV-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$` (omits `0, O, 1, I`).
   - `RoomCode`: `^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$` (uppercase, 6 chars, omits `0, O, 1, I`).
4. **Pagination bounds:** Cursor-based only; `limit` integer clamped `1..50` (default `20`).
5. **No raw HTML rendering:** User text is plain text only (never `dangerouslySetInnerHTML`).

---

## 4. Security Contract Summary

| Layer | Requirement |
| --- | --- |
| **HttpOnly Cookie Sessions** | Opaque hashed session IDs stored in Redis/Postgres; `HttpOnly`, `Secure`, `SameSite=Lax`. Zero JWTs/passwords in `localStorage`. |
| **CSRF / Origin Validation** | Exact `Origin` allowlist + matching `X-CSRF-Token` header on all `POST`/`PUT`/`PATCH`/`DELETE` HTTP requests (fetched via `GET /auth/csrf`). |
| **Server-Side RBAC** | Default-deny `AuthGuard`; explicit `@Public()`, `@RequireEmailVerified()`, `@RequireNotSuspended()`, `@Roles('moderator' \| 'admin')`. |
| **Admin MFA** | Mandatory verified TOTP/WebAuthn session flag (`mfaVerifiedAt`) on **every** `/admin/*` endpoint; short idle timeout. |
| **Block & Privacy Enforcement** | Bidirectional block checks in SQL/service layer across profile, search, requests, invites, rooms, chat, and voice. `bio`/`stats` projected only for owner/friend/Duo. |
| **Rate Limits (Redis)** | Sliding-window per IP + per user ID; returns `429 RATE_LIMITED` with standard `Retry-After` integer seconds. |
| **Idempotency** | Mutating create/accept/grant/export/delete/report endpoints accept `X-Request-Id` (UUID, 24h Redis key TTL). Replays return the original result safely without double side effects. |
| **WebSocket Auth** | Same HttpOnly session cookie + `Origin` check at Socket.IO handshake; Redis `control:disconnect` terminates live sockets on logout/ban/password change. |
| **LiveKit Token Auth** | Short-lived (5–15 min) audio-only JWT issued by `POST /api/v1/parties/:partyId/voice-token`, scoped to `party:<partyId>`, gated on verified + non-restricted + non-blocked + `<=4` members. |
| **Server Clocks & Anti-Cheat** | UTC server clock drives age check, token TTL, `00:00 UTC` quest reset, Duo streaks/cooldowns, 14-day deletion window, and game turn timers. |

---

## 5. Acceptance Criteria

- [ ] Every HTTP and Socket.IO error matches `ApiErrorEnvelopeSchema` with zero leaked stack traces or DB internals.
- [ ] Every mutation schema uses `.strict()` and rejects mass-assignment fields.
- [ ] Mixed Bangla/English grapheme counts match between frontend UX and server validation.
- [ ] `429` responses always include `Retry-After` and `error.retryAfterSeconds`.
- [ ] Blocked-user lookups return identical `404 PLAYER_NOT_FOUND` across profiles, requests, invites, and chat.
