# Milestone 8 — REST API Specification (`/api/v1`)

**Status:** Contract-first specification only (no NestJS controllers or services implemented).  
**Base URL:** `https://<api-origin>/api/v1`  
**Transport:** HTTPS, JSON (`Content-Type: application/json`), HttpOnly Secure cookies (`credentials: "include"`), `X-CSRF-Token` on all mutating cookie-authenticated requests, optional/required `X-Request-Id` idempotency key where noted.

**Common Error Codes:** Every protected endpoint can return `401 UNAUTHENTICATED`, `403 CSRF_INVALID`, `403 ORIGIN_DENIED`, `403 ACCOUNT_SUSPENDED` (except `/auth/logout`, `/users/me/appeals`), `429 RATE_LIMITED` (with `Retry-After`), `400 VALIDATION_ERROR`, and `500 INTERNAL_ERROR`.

---

## 1. Authentication & Sessions (`/auth`)

| Method & Path | Auth | Authorization Rules | Request Schema | Response Schema | Key Errors | Rate Limit | Idempotency |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /auth/csrf` | Public | Origin allowlist | — | `{ csrfToken: string }` + non-HttpOnly CSRF cookie | `403 ORIGIN_DENIED` | 60/min/IP | Safe (GET) |
| `POST /auth/register` | Public | Origin + CSRF; server UTC 13+ check | `RegisterRequestSchema` | `201 { user: CurrentPlayerDTO, emailVerificationSent: true }` | `400 AGE_NOT_ELIGIBLE`, `409 EMAIL_ALREADY_USED` (or neutral message per policy) | 5/hr/IP | Optional `X-Request-Id` |
| `POST /auth/login` | Public | Origin + CSRF; constant-time Argon2id check | `LoginRequestSchema` | `200 { user: CurrentPlayerDTO }` + HttpOnly session cookie | `401 INVALID_CREDENTIALS`, `403 ACCOUNT_SUSPENDED` | 10/15m/IP+email | No |
| `POST /auth/logout` | Session | Allowed even if suspended/unverified | — | `204 No Content` (revokes session + emits WS disconnect) | `401` | 30/min/user | Safe |
| `GET /auth/me` | Session | Returns own session snapshot | — | `200 { user: CurrentPlayerDTO, deletion: AccountDeletionDTO }` | `401` | 120/min/user | Safe (GET) |
| `POST /auth/verify-email/resend` | Session | Must be unverified | — | `202 { ok: true }` | `409 ALREADY_VERIFIED` | 3/hr/user | Optional |
| `POST /auth/verify-email/confirm` | Public | Single-use hashed token | `VerifyTokenRequestSchema` | `200 { verified: true }` | `400 TOKEN_INVALID_OR_EXPIRED` | 10/15m/IP | Safe per token |
| `POST /auth/password/forgot` | Public | Always neutral response | `ForgotPasswordRequestSchema` | `202 { ok: true }` | `429 RATE_LIMITED` | 5/hr/IP+email | No |
| `POST /auth/password/reset` | Public | Single-use token; revokes all sessions | `ResetPasswordRequestSchema` | `200 { ok: true }` | `400 TOKEN_INVALID_OR_EXPIRED` | 10/15m/IP | No |
| `POST /auth/reauth` | Session | Current password check; grants 10m window | `ReauthRequestSchema` | `200 { reauthValidUntil: IsoDateTime }` | `401 INVALID_CREDENTIALS` | 5/15m/user | No |

---

## 2. Onboarding & Profiles (`/profiles`, `/me`)

| Method & Path | Auth | Authorization Rules | Request Schema | Response Schema | Key Errors | Rate Limit | Idempotency |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `POST /me/onboarding/nickname` | Session | Not suspended; onboarding incomplete | `OnboardingNicknameRequestSchema` | `200 { user: CurrentPlayerDTO }` | `409 NICKNAME_TAKEN`, `400 NICKNAME_BLOCKED`, `409 ALREADY_ONBOARDED` | 10/min/user | Optional |
| `GET /me/profile` | Session | Owner | — | `200 OwnProfileDTO` | `401` | 60/min/user | Safe |
| `PATCH /me/profile` | Session | Owner, not suspended | `UpdateProfileRequestSchema` | `200 OwnProfileDTO` | `409 NICKNAME_TAKEN`, `400 NICKNAME_BLOCKED` | 10/min/user | Optional |
| `PATCH /me/avatar` | Session | Owner, allowlisted built-in SVG fields | `AvatarConfigSchema` | `200 { avatar: AvatarConfig }` | `400 VALIDATION_ERROR` | 20/min/user | Safe |
| `GET /me/match-history` | Session | Owner | `?cursor&limit` | `200 CursorPage<MatchHistoryEntryDTO>` | `400` | 60/min/user | Safe |
| `GET /players/:uid` | Session | Bidirectional block → `404`; `bio`/`stats` projected **only** for self/friend/Duo | `uid` param (`UidSchema`) | `200 PublicProfileDTO` | `404 PLAYER_NOT_FOUND` | 60/min/user | Safe |

---

## 3. Friends, Discovery & Duo (`/social`, `/duo`)

| Method & Path | Auth | Authorization Rules | Request Schema | Response Schema | Key Errors | Rate Limit | Idempotency |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /players/search` | Session | Excludes blocked (both ways) & non-findable (unless exact UID) | `?q&cursor&limit` | `200 CursorPage<PlayerCardDTO>` | `400` | 30/min/user | Safe |
| `GET /friends` | Session | Owner | `?cursor&limit` | `200 CursorPage<FriendSummaryDTO>` | — | 60/min/user | Safe |
| `DELETE /friends/:uid` | Session | Ends friendship + any Duo (24h Duo cooldown applies) | `uid` param | `204 No Content` | `404 NOT_FRIENDS` | 20/min/user | Safe |
| `GET /friend-requests` | Session | Owner | `?direction=incoming\|outgoing&cursor&limit` | `200 CursorPage<FriendRequestDTO>` | — | 60/min/user | Safe |
| `POST /friend-requests` | Session | Verified email; no block; respects `friendRequestPolicy`; mutual auto-accept | `CreateFriendRequestSchema` | `201 FriendRequestDTO` (or `200` if mutual accept) | `403 EMAIL_UNVERIFIED`, `403 FRIEND_REQUESTS_DISABLED`, `404 PLAYER_NOT_FOUND`, `409 REQUEST_ALREADY_PENDING` | 20/hr/user | **Required** `X-Request-Id` |
| `POST /friend-requests/:id/accept` | Session | Recipient only | — | `200 { relationship: "friend" }` | `404 REQUEST_NOT_FOUND` | 30/min/user | **Required** |
| `POST /friend-requests/:id/decline` | Session | Recipient only (silent, no notice sent) | — | `204 No Content` | `404 REQUEST_NOT_FOUND` | 30/min/user | Safe |
| `DELETE /friend-requests/:id` | Session | Sender only | — | `204 No Content` | `404 REQUEST_NOT_FOUND` | 30/min/user | Safe |
| `GET /duo` | Session | Owner | — | `200 DuoOverviewDTO` (`active: null` if none) | — | 60/min/user | Safe |
| `POST /duo/requests` | Session | Verified; existing friend; neither has Duo; 24h cooldown elapsed | `CreateDuoRequestSchema` | `201 DuoRequestDTO` | `409 NOT_FRIENDS`, `409 SELF_HAS_DUO`, `409 TARGET_HAS_DUO`, `409 DUO_COOLDOWN_ACTIVE` | 5/day/user | **Required** |
| `POST /duo/requests/:id/accept` | Session | Recipient; DB unique constraint prevents double Duo | — | `200 DuoOverviewDTO` | `409 SELF_HAS_DUO`, `409 TARGET_HAS_DUO` | 10/min/user | **Required** |
| `POST /duo/requests/:id/decline` | Session | Recipient | — | `204 No Content` | `404` | 20/min/user | Safe |
| `DELETE /duo/requests/:id` | Session | Sender | — | `204 No Content` | `404` | 20/min/user | Safe |
| `POST /duo/end` | Session | Active Duo member; resets streak, starts 24h UTC cooldown | — | `200 { cooldownUntil: IsoDateTime }` | `404 NO_ACTIVE_DUO` | 5/day/user | **Required** |

---

## 4. Blocking & Reporting (`/blocks`, `/reports`)

| Method & Path | Auth | Authorization Rules | Request Schema | Response Schema | Key Errors | Rate Limit | Idempotency |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /blocks` | Session | Owner | `?cursor&limit` | `200 CursorPage<PlayerCardDTO>` | — | 30/min/user | Safe |
| `POST /blocks` | Session | Clears friendship/Duo/requests; disconnects shared voice/room | `CreateBlockSchema` | `201 { uid: UID, blocked: true }` | `400 CANNOT_SELF_TARGET`, `409 ALREADY_BLOCKED` | 30/hr/user | **Required** |
| `DELETE /blocks/:uid` | Session | Owner | `uid` param | `204 No Content` | `404 BLOCK_NOT_FOUND` | 30/hr/user | Safe |
| `POST /reports` | Session | Write-only; reported player never notified; optional `alsoBlock` | `CreateReportSchema` | `201 MyReportDTO` (`status: "received"`) | `400 CANNOT_REPORT_SELF`, `429 DUPLICATE_REPORT_RECENT` | 10/day/user | **Required** |
| `GET /me/reports` | Session | Reporter only; **omits** moderator notes/other users' data | `?cursor&limit` | `200 CursorPage<MyReportDTO>` | — | 30/min/user | Safe |

---

## 5. Notifications (`/notifications`)

| Method & Path | Auth | Authorization Rules | Request Schema | Response Schema | Key Errors | Rate Limit | Idempotency |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /notifications` | Session | Owner; 30-day retention backend job | `?filter=all\|unread&cursor&limit` | `200 { items, nextCursor, unreadCount }` | — | 60/min/user | Safe |
| `POST /notifications/:id/read` | Session | Owner | — | `200 { id, read: true, unreadCount }` | `404` | 60/min/user | Safe |
| `POST /notifications/read-all` | Session | Owner | — | `200 { unreadCount: 0 }` | — | 20/min/user | Safe |

---

## 6. Messaging (`/conversations`) — Future M8 UI Wiring

| Method & Path | Auth | Authorization Rules | Request Schema | Response Schema | Key Errors | Rate Limit | Idempotency |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /conversations` | Session | Owner; hides blocked threads | `?cursor&limit` | `200 CursorPage<ConversationDTO>` | — | 60/min/user | Safe |
| `POST /conversations` | Session | Verified, non-restricted, accepted friend/Duo | `OpenConversationSchema` | `200 ConversationDTO` | `403 CHAT_RESTRICTED`, `403 NOT_FRIENDS`, `404 PLAYER_NOT_FOUND` | 30/min/user | **Required** |
| `GET /conversations/:id/messages` | Session | Participant only; not blocked | `?cursor&limit` | `200 CursorPage<MessageDTO>` | `404 CONVERSATION_NOT_FOUND` | 60/min/user | Safe |
| `POST /conversations/:id/messages` | Session | Verified, non-restricted, participant, accepted friend, Unicode sanitized | `SendMessageSchema` | `201 MessageDTO` | `403 CHAT_RESTRICTED`, `403 NOT_FRIENDS`, `400 MESSAGE_TOO_LONG` | 30/min/user | **Required** `X-Request-Id` |
| `POST /conversations/:id/read` | Session | Participant; respects `readReceipts` before WS broadcast | `MarkConversationReadSchema` | `200 { lastReadMessageId }` | `404` | 60/min/user | Safe |

---

## 7. Rooms, Matchmaking, Voice Tokens & Game Results

| Method & Path | Auth | Authorization Rules | Request Schema | Response Schema | Key Errors | Rate Limit | Idempotency |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `POST /rooms` | Session | Verified, not suspended | `CreateRoomSchema` | `201 RoomStateDTO` | `400 GAME_NOT_SUPPORTED`, `409 ALREADY_IN_ROOM` | 15/min/user | **Required** |
| `GET /rooms/:code` | Session | Valid code; no block with host | `code` (`RoomCodeSchema`) | `200 RoomStateDTO` | `404 ROOM_NOT_FOUND` | 60/min/user | Safe |
| `POST /rooms/:code/join` | Session | Not blocked by occupant; slot open | — | `200 RoomStateDTO` | `404 ROOM_NOT_FOUND`, `409 ROOM_FULL` | 30/min/user | **Required** |
| `POST /rooms/:code/invites` | Session | Host/participant; target is friend, no block | `CreateRoomInviteSchema` | `201 RoomInviteDTO` | `403 NOT_FRIENDS`, `404 PLAYER_NOT_FOUND` | 20/min/user | **Required** |
| `POST /rooms/:code/leave` | Session | Participant (counts as forfeit if playing) | — | `200 { ok: true, forfeited: boolean }` | `404` | 30/min/user | Safe |
| `POST /matchmaking/queue` | Session | Verified, not suspended (optional R1+ quick-match) | `JoinQueueSchema` | `202 { ticketId, status: "queued" }` | `409 ALREADY_IN_MATCH` | 10/min/user | **Required** |
| `DELETE /matchmaking/queue` | Session | Ticket owner | — | `204 No Content` | — | 20/min/user | Safe |
| `GET /matches/:matchId` | Session | Participant (or admin with audit) | `matchId` | `200 MatchResultDTO` | `404 MATCH_NOT_FOUND` | 60/min/user | Safe |
| `POST /parties/:partyId/voice-token` | Session | Verified, non-restricted, party member, size `<=4`, no block | — | `200 VoiceTokenResponseDTO` (`token`, `url`, `expiresAtIso`) | `403 EMAIL_UNVERIFIED`, `403 VOICE_RESTRICTED`, `409 PARTY_FULL` | 10/min/user | No |

> **No client `POST /games/result` endpoint exists.** Game outcomes, XP, streaks, and quests are computed strictly by the NestJS server from authoritative move state.

---

## 8. Dashboard, Quests & Rankings

| Method & Path | Auth | Authorization Rules | Request Schema | Response Schema | Key Errors | Rate Limit | Idempotency |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /home` | Session | Owner; aggregates server counts (`unreadNotifications`, `pendingFriendRequests`, `unreadMessages`) | — | `200 HomeDashboardDTO` | `401` | 60/min/user | Safe |
| `GET /quests` | Session | Owner; server `00:00 UTC` reset clock | — | `200 DailyQuestsResponseDTO` | `401` | 60/min/user | Safe |
| `GET /rankings` | Session | Authenticated; friends circle + self | `?gameId=all\|tic-tac-toe\|four-in-a-row\|memory-match` | `200 LeaderboardResponseDTO` | `400 GAME_NOT_SUPPORTED` | 30/min/user | Safe |

---

## 9. Privacy, Settings, Export & Deletion (`/me/settings`, `/me/exports`, `/me/deletion-request`)

| Method & Path | Auth | Authorization Rules | Request Schema | Response Schema | Key Errors | Rate Limit | Idempotency |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `GET /me/settings` | Session | Owner | — | `200 SettingsDTO` (privacy + notification prefs) | `401` | 60/min/user | Safe |
| `PATCH /me/settings` | Session | Owner; moderation notices remain locked ON | `UpdateSettingsSchema` | `200 SettingsDTO` | `400 VALIDATION_ERROR` | 30/min/user | Safe |
| `POST /me/email` | Session + **Re-auth** | Sends verification link; does not switch until confirmed | `ChangeEmailRequestSchema` | `202 { pendingEmail: string }` | `403 REAUTH_REQUIRED`, `409 EMAIL_ALREADY_USED` | 3/hr/user | **Required** |
| `POST /me/password` | Session + **Re-auth** | Argon2id update; revokes all other sessions | `ChangePasswordRequestSchema` | `204 No Content` | `403 REAUTH_REQUIRED`, `401 INVALID_CREDENTIALS` | 5/hr/user | No |
| `GET /me/exports` | Session | Owner | — | `200 ExportJobDTO` | — | 30/min/user | Safe |
| `POST /me/exports` | Session | Owner; async BullMQ job → private R2/S3 | — | `202 ExportJobDTO` (`status: "preparing"`) | `409 EXPORT_IN_PROGRESS` | 1/day/user | **Required** |
| `GET /me/exports/:id/download` | Session | Owner only; short-lived pre-signed URL | — | `200 { url: string, expiresAtIso: string }` | `404`, `410 EXPORT_EXPIRED` | 10/hr/user | Safe |
| `GET /me/deletion-request` | Session | Owner | — | `200 AccountDeletionDTO` | — | 30/min/user | Safe |
| `POST /me/deletion-request` | Session + **Re-auth** | Server UTC `+14 days` window | — | `202 AccountDeletionDTO` | `403 REAUTH_REQUIRED`, `409 ALREADY_SCHEDULED` | 3/day/user | **Required** |
| `DELETE /me/deletion-request` | Session | Allowed anytime during 14-day window | — | `200 AccountDeletionDTO` (`status: "active"`) | `409 NOT_SCHEDULED` | 10/day/user | Safe |

---

## 10. Suspension Appeals & Admin Moderation (`/users/me/appeals`, `/admin`)

| Method & Path | Auth | Authorization Rules | Request Schema | Response Schema | Key Errors | Rate Limit | Idempotency |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `POST /users/me/appeals` | Session | Suspended/restricted user only | `CreateAppealSchema` | `201 AppealDTO` | `409 APPEAL_ALREADY_PENDING` | 2/day/user | **Required** |
| `GET /admin/overview` | Session + **RBAC + MFA** | `moderator` or `admin` | — | `200 AdminOverviewDTO` | `403 FORBIDDEN_ROLE`, `403 MFA_REQUIRED` | 60/min/staff | Safe |
| `GET /admin/reports` | Session + **RBAC + MFA** | `moderator` or `admin` | `?status&cursor&limit` | `200 CursorPage<AdminReportSummaryDTO>` | `403` | 60/min/staff | Safe |
| `GET /admin/reports/:id` | Session + **RBAC + MFA** | `moderator` or `admin`; logged read | — | `200 AdminReportDetailDTO` | `404` | 60/min/staff | Safe |
| `POST /admin/reports/:id/decision` | Session + **RBAC + MFA** | Writes immutable `audit_logs` entry | `ReportDecisionSchema` | `200 AdminReportDetailDTO` | `409 INVALID_STATE_TRANSITION` | 30/min/staff | **Required** |
| `GET /admin/appeals` | Session + **RBAC + MFA** | `moderator` or `admin` | `?status&cursor&limit` | `200 CursorPage<AdminAppealDTO>` | `403` | 60/min/staff | Safe |
| `POST /admin/appeals/:id/decision` | Session + **RBAC + MFA** | Writes immutable `audit_logs` entry | `AppealDecisionSchema` | `200 AdminAppealDTO` | `409` | 30/min/staff | **Required** |
| `GET /admin/users` | Session + **RBAC + MFA** | `moderator` or `admin` | `?q&cursor&limit` | `200 CursorPage<AdminUserSummaryDTO>` | `403` | 60/min/staff | Safe |
| `GET /admin/users/:uid` | Session + **RBAC + MFA** | `moderator` or `admin` | `uid` param | `200 AdminUserDetailDTO` | `404` | 60/min/staff | Safe |
| `POST /admin/users/:uid/action` | Session + **RBAC + MFA** | Restrict/suspend/unsuspend; permanent ban is **`admin` only**; revokes WS/LiveKit | `AdminUserActionSchema` | `200 AdminUserDetailDTO` | `403 FORBIDDEN_ROLE` | 20/min/staff | **Required** |
| `POST /admin/announcements` | Session + **RBAC + MFA** | **`admin` only** | `CreateAnnouncementSchema` | `201 AnnouncementDTO` | `403` | 10/hr/admin | **Required** |
| `GET /admin/audit-log` | Session + **RBAC + MFA** | `admin` only (read-only immutable log) | `?actorUid&action&cursor&limit` | `200 CursorPage<AuditLogEntryDTO>` | `403` | 30/min/staff | Safe |
