# Milestone 8 — Shared Contracts Specification (`packages/contracts`)

**Contract Version:** `v1` (`API_CONTRACT_VERSION = "1.0.0"`)  
**Status:** Contract-first design + pure Zod/TypeScript schema package (zero backend logic, zero new dependencies, zero runtime changes to `src/`).  
**Approved Stack:** Next.js App Router + React + TypeScript ↔ NestJS + TypeScript, PostgreSQL + Prisma, Redis, Socket.IO, LiveKit, Zod.

---

## 1. Purpose & Non-Duplication Strategy

`packages/contracts/` is the **single source of truth** shared between the Next.js frontend and the future NestJS backend. It contains **only pure Zod schemas, inferred TypeScript DTO types, constants, and versioned route/event descriptors** — never React components, NestJS decorators, Prisma types, or secrets.

### Mapping to Existing `src/` Definitions (Zero Conflicting DTOs)

| Existing Frontend File | Disposition During Backend Wiring | Canonical Contract Module |
| --- | --- | --- |
| `src/types/domain.ts` | Re-export / replace imports gradually once `pnpm` workspace linking is enabled | `packages/contracts/src/{common,users,profiles,social,duo,notifications,rooms,games,quests,rankings}` |
| `src/schemas/auth.schema.ts` | Re-export `emailSchema`, `loginSchema`, `registerSchema`, `nicknameSchema`, `bioSchema`, `isAtLeastMinimumAge` | `packages/contracts/src/auth/index.ts`, `profiles/index.ts` |
| `src/schemas/room.schema.ts` | Re-export `gameIdSchema`, `roomCodeSchema` | `packages/contracts/src/common/ids.ts`, `games/index.ts` |
| `src/features/settings/account-lifecycle.ts` | Status enums align identically (`active \| scheduled_deletion`, `idle \| preparing \| ready`) | `packages/contracts/src/settings/index.ts` |
| `src/features/social/relationship.ts` | `Relationship` enum matches identically (strict Friend vs Duo separation) | `packages/contracts/src/social/index.ts`, `duo/index.ts` |
| `src/games/*/engine.ts` | `PublicMemoryCard` keeps `face: null` when hidden | `packages/contracts/src/games/index.ts` |
| `src/lib/socket/client.ts` | Wire `ClientToServerEvents` / `ServerToClientEvents` into `SocketClientAdapter` | `packages/contracts/src/rooms/index.ts`, `docs/m8-socket-events.md` |
| `src/lib/voice/client.ts` | Request/response DTOs match `POST /api/v1/parties/:partyId/voice-token` | `packages/contracts/src/rooms/index.ts` |

> **Rule:** Never define a second copy of an enum or DTO in `apps/api` or `apps/web`. When wiring `apps/web` to `apps/api`, `src/types/domain.ts` becomes a thin compatibility re-export until imports migrate.

---

## 2. Package Layout (`packages/contracts/src/`)

```text
packages/contracts/
└── src/
    ├── index.ts                 # Barrel re-export + CONTRACT_VERSION ("v1")
    ├── common/index.ts          # UID, RoomCode, IsoDateTime, Pagination, ErrorEnvelope, IdempotencyKey
    ├── auth/index.ts            # Login, Register, Forgot/Reset Password, Verify Email, Session, CSRF, Re-Auth
    ├── users/index.ts           # Account summary, Role, Restriction, Suspension, Appeal
    ├── profiles/index.ts        # AvatarConfig, PlayerCard, CurrentPlayer, EditProfile, PublicProfileDTO
    ├── social/index.ts          # Relationship, FriendSummary, FriendRequest, Block, Discovery search
    ├── duo/index.ts             # DuoPartnerDTO, DuoRequestDTO, DuoStatsDTO, EndDuo (24h cooldown)
    ├── notifications/index.ts   # NotificationItem, Filter (all|unread), MarkRead, UnreadCount
    ├── messaging/index.ts       # ConversationDTO, MessageDTO, SendMessage, ReadReceipt
    ├── rooms/index.ts           # RoomStatus, RoomState, RoomSlot, InviteDTO, Matchmaking, VoiceTokenDTO
    ├── games/index.ts           # GameId, PublicMemoryCard (face: null), TTT/Four/Memory action & result DTOs
    ├── quests/index.ts          # QuestItem, DailyQuestsResponse (00:00 UTC resetAt)
    ├── rankings/index.ts        # LeaderboardEntry, LeaderboardResponse (ties, win rate)
    ├── settings/index.ts        # PrivacySettings, NotificationSettings, ExportJobDTO, DeletionLifecycleDTO
    ├── reports/index.ts         # ReportReason, ReportStatus, CreateReport, MyReportDTO
    └── admin/index.ts           # AdminReportDetail, AdminUserAction, AppealDecision, Announcement, AuditLogEntry
```

---

## 3. Domain Contract Summary (All 15 Domains)

| Domain | Key Identifiers | Auth / Authz Summary | Pagination | Core Error Cases |
| --- | --- | --- | --- | --- |
| **common** | `UID` (`DV-XXXX-XXXX`), `RoomCode` (6 chars, omits `0/O/1/I`), `UuidSchema`, `RequestId` | Shared primitives | Cursor (`cursor?`, `limit` 1–50, default 20) | `VALIDATION_ERROR`, `RATE_LIMITED`, `INTERNAL_ERROR` |
| **auth** | `sessionId` (HttpOnly cookie), `token` (hashed single-use) | Public login/register/reset; session for logout/re-auth/`me` | None | `INVALID_CREDENTIALS`, `AGE_NOT_ELIGIBLE`, `TOKEN_EXPIRED`, `EMAIL_UNVERIFIED`, `ACCOUNT_SUSPENDED` |
| **users** | `uid`, `appealId` | Self for own account/appeals; never exposes `email`/`birthDate` to peers | None | `ACCOUNT_SUSPENDED`, `ACCOUNT_RESTRICTED`, `APPEAL_ALREADY_PENDING` |
| **profiles** | `uid`, `coverId` | Public cards hide `bio`/`stats`; owner/friends/Duo receive full profile | Match history cursor-paginated | `PLAYER_NOT_FOUND`, `NICKNAME_TAKEN`, `NICKNAME_BLOCKED` |
| **social** | `uid`, `requestId` | Verified session; bidirectional block filter returns `404 PLAYER_NOT_FOUND` | Cursor-paginated search/friends | `REQUEST_ALREADY_PENDING`, `FRIEND_REQUESTS_DISABLED`, `ALREADY_FRIENDS`, `CANNOT_SELF_TARGET` |
| **duo** | `duoId`, `requestId`, `partnerUid` | Friends only; mutually exclusive; 24h UTC cooldown after end | None | `NOT_FRIENDS`, `SELF_HAS_DUO`, `TARGET_HAS_DUO`, `DUO_COOLDOWN_ACTIVE` |
| **notifications** | `notificationId` | Owner only (`All`/`Unread`, `Mark all as read`); 30-day backend retention | Cursor-paginated | `NOTIFICATION_NOT_FOUND` |
| **messaging** | `conversationId`, `messageId` | Verified, non-restricted, accepted friends/Duo only; blocked returns `404` | Cursor-paginated messages (newest first) | `NOT_FRIENDS`, `CHAT_RESTRICTED`, `CONVERSATION_NOT_FOUND`, `MESSAGE_TOO_LONG` |
| **rooms** | `roomCode`, `partyId`, `inviteId`, `version` (monotonic int) | Verified session (non-suspended); voice token also requires non-restricted & party membership `<=4` | None | `ROOM_NOT_FOUND`, `ROOM_FULL`, `VERSION_CONFLICT`, `PARTY_FULL`, `VOICE_FORBIDDEN` |
| **games** | `matchId`, `gameId`, `version` | Active seat holder only; server owns deck, timers, outcomes, XP | Match history cursor-paginated | `NOT_YOUR_TURN`, `INVALID_MOVE`, `MATCH_ALREADY_ENDED`, `RESOLVING_MISMATCH` |
| **quests** | `questId`, `utcDate` (`YYYY-MM-DD`) | Owner only; server-authoritative `00:00 UTC` rollover | None (3 daily quests) | `QUEST_NOT_FOUND` |
| **rankings** | `gameId` (`all` or playable ID) | Authenticated user; scoped to friends circle (+ self) | Cursor or top-50 list | `GAME_NOT_SUPPORTED` |
| **settings** | `exportJobId` | Owner only; email/password/deletion require recent re-auth (`<10 min`) | None | `REAUTH_REQUIRED`, `EXPORT_IN_PROGRESS`, `ALREADY_SCHEDULED`, `NOT_SCHEDULED` |
| **reports** | `reportId` | Write-only submission; reporter reads own status only (no mod notes/verdicts) | Cursor-paginated | `DUPLICATE_REPORT_RECENT`, `CANNOT_REPORT_SELF` |
| **admin** | `reportId`, `appealId`, `uid`, `announcementId`, `auditId` | `moderator` / `admin` RBAC **+ verified 2FA** (`admin` only for destructive/role actions) | Cursor-paginated queues & logs | `FORBIDDEN_ROLE`, `MFA_REQUIRED`, `INVALID_STATE_TRANSITION` |

---

## 4. Versioning & Evolution Policy

- **Prefix:** All HTTP routes use `/api/v1/...`. All Socket.IO handshakes declare `contractVersion: "v1"`.
- **Additive changes (non-breaking):** Optional fields on response DTOs and new endpoints may be added within `v1`.
- **Breaking changes:** Renaming/removing fields, tightening response enums, or altering auth/error semantics requires `/api/v2` and a documented deprecation window.
- **Strict input validation:** All request schemas use `.strict()` on mutation payloads (rejecting unknown keys) so clients cannot mass-assign fields like `role`, `xp`, `level`, `emailVerified`, or `winnerUid`.

---

## 5. Acceptance Criteria

- [ ] All 15 domains exist as pure Zod + TypeScript modules under `packages/contracts/src/` with zero React/NestJS/Prisma imports.
- [ ] Enum values match `src/types/domain.ts`, `relationship.ts`, and `account-lifecycle.ts` identically.
- [ ] Hidden Memory Match card state (`face: null`) is strictly enforced by `PublicMemoryCardSchema`.
- [ ] Every pagination contract uses cursor pagination (`cursor?`, `limit` clamped 1–50).
- [ ] Existing `src/` runtime behavior and dependencies remain completely unchanged.
