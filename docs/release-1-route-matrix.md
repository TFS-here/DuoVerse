# DuoVerse — Release 1 Route Completion Matrix

**Status:** Read-only route audit against `src/lib/constants/routes.ts` and `src/app/` (39 routes currently compiled by `next build`).  
**Exclusions:** v1.1 economy routes (`Shop`, `Wallet`, `Inventory`) and `[later]` features are intentionally excluded.

---

## 1. Existing Implementation vs Missing Implementation

### Status Legend
- **Mock Complete:** Full interactive UI implemented in M0–M6, responsive (`360px`–`1440px`), mock-backed, ready for API wiring.
- **Stub Page:** Route file exists in `src/app/`, currently renders `StatusView` placeholder only.
- **Missing Route:** Constant exists in `src/lib/constants/routes.ts`, no `page.tsx` file exists yet.

### A. Public & Legal Routes (`(public)`)

| Route | Status | Current Implementation | Backend Readiness Gap |
| --- | --- | --- | --- |
| `/` | Mock Complete | Landing page with brand hero orbit | Static public page; add SEO/OG meta |
| `/login` | Mock Complete | Validated login form + mock states | Wire HttpOnly cookie session, CSRF, `429` cooldown |
| `/register` | Mock Complete | Age check (13+), validation, terms link | Server UTC age check, Argon2id, verification email |
| `/forgot-password` | Mock Complete | Neutral confirmation UI | Server rate-limited reset token email |
| `/reset-password/[token]` | Mock Complete | Valid/expired token UI | Server single-use hashed token validation |
| `/verify-email` | Mock Complete | Resend verification UI | Server rate-limited resend + polling/refresh |
| `/verify-email/[token]` | Mock Complete | Valid/expired token UI | Server token consume + session flag refresh |
| `/join/[code]` | **Missing Route** | Defined in `ROUTES.joinInvite(code)` only | Add invite landing/redirect route into `/room/[code]` after auth check |
| `/terms` | Mock Complete | Clearly labeled placeholder legal page | Replace with finalized legal copy |
| `/privacy` | Mock Complete | Clearly labeled placeholder legal page | Replace with finalized legal copy |
| `/guidelines` | Mock Complete | Clearly labeled placeholder legal page | Replace with finalized community guidelines |

### B. Onboarding Routes (`(onboarding)`)

| Route | Status | Current Implementation | Backend Readiness Gap |
| --- | --- | --- | --- |
| `/welcome/nickname` | Mock Complete | Unicode/Bangla nickname form | Wire uniqueness + server profanity/NFKC check |
| `/welcome/avatar` | **Missing Route** | Defined in `ROUTES.welcomeAvatar` only | Either add onboarding step or route directly to `/me/avatar` |
| `/welcome/friends` | **Missing Route** | Defined in `ROUTES.welcomeFriends` only | Either add onboarding step or route directly to `/friends/find` |

### C. Core Player App Routes (`(app)`)

| Route | Status | Current Implementation | Backend Readiness Gap |
| --- | --- | --- | --- |
| `/home` | Mock Complete | Dashboard matching HTML prototype, dev preview switcher | Wire TanStack Query + real dashboard aggregation |
| `/quests` | Mock Complete | `00:00 UTC` countdown, 3 mock quests (no Coins) | Server-authoritative `GET /quests` & UTC rollover |
| `/play` | Mock Complete | Game Registry library + category filters | Wire server catalog metadata if dynamic |
| `/play/[gameId]` | Mock Complete | Game detail, how-to-play, create room | Validate game status & create room via API |
| `/room/[code]` | Mock Complete | Waiting room (`AppShell`) + active match (`FocusLayout`) for TTT, Four in a Row, Memory Match | Socket.IO gateway, Redis timers, server-authoritative engines |
| `/friends` | Mock Complete | Duo highlight card, online/offline lists, actions | Wire social graph API + real presence |
| `/friends/requests` | Mock Complete | Incoming/outgoing friend requests | Wire transactional accept/decline/cancel |
| `/friends/find` | Mock Complete | Search by nickname/UID, privacy-safe results | Wire server search respecting `findableByNickname` & blocks |
| `/friends/duo` | Mock Complete | Active Duo hero, streak, H2H, End Duo confirm, empty state | Wire Duo exclusivity DB constraint + 24h UTC cooldown |
| `/players/[uid]` | Mock Complete | Relationship-aware profile, privacy gates, report/block | Server-enforced `404` on blocks & bio/stats DTO projection |
| `/messages` | **Stub Page** | Renders `M8` placeholder (`StatusView`) | Full M8 1:1 friends-only chat list UI + API/WS |
| `/messages/[conversationId]` | **Missing Route** | Defined in `ROUTES.conversation(id)` only | Full M8 chat thread UI + read receipts + Unicode/Bangla |
| `/ranks` | Mock Complete | Friends leaderboard with tie handling & empty/loading states | Wire server-aggregated wins/win-rate query |
| `/notifications` | Mock Complete | `All`/`Unread` filters, `Mark all as read`, synced with TopBar | Wire backend notification feed + 30-day retention job |
| `/me` | Mock Complete | Identity header, cover, XP bar, stats, mobile Settings button | Wire `/me` + remove mock demo toggles in prod |
| `/me/avatar` | Mock Complete | Built-in SVG avatar editor | Wire `PATCH /me/avatar` + allowlist validation |
| `/me/history` | **Missing Route** | Defined in `ROUTES.meHistory` only | Paginated match history page reading server match logs |

### D. Settings Routes (`(app)/settings/*`)

| Route | Status | Current Implementation | Backend Readiness Gap |
| --- | --- | --- | --- |
| `/settings/account` | Mock Complete | Email/password mock forms, export & 14-day deletion lifecycles | Wire re-auth, Argon2id, BullMQ export & deletion jobs |
| `/settings/privacy` | Mock Complete | Discovery, online status, read receipts, friend request policy | Wire `PATCH /me/settings` + server enforcement |
| `/settings/audio` | Mock Complete | Device/volume stubs + opt-in mic test UI stub (no `getUserMedia`) | Wire LiveKit device selection + explicit opt-in mic test |
| `/settings/notifications` | Mock Complete | Category toggles, sound stub, locked-ON moderation notices | Wire notification prefs + audio assets |
| `/settings/accessibility` | Mock Complete | Live `reduceMotion` + `singleKeyShortcuts` | Persist to `localStorage` with hydration guard |
| `/settings/blocked` | Mock Complete | Live-synced blocked list + `Unblock` | Wire server block table & `DELETE /blocks/:uid` |
| `/settings/reports` | Mock Complete | Live session reports + 3 sample lifecycle badges | Wire reporter-scoped `GET /me/reports` (no mod notes) |

### E. Status & System Routes (`(status)` + special)

| Route | Status | Current Implementation | Backend Readiness Gap |
| --- | --- | --- | --- |
| `/suspended` | **Stub Page** | Renders placeholder notice | Display real reason, end date, and appeal form (M7) |
| `/maintenance` | **Stub Page** | Renders placeholder notice | Wire health check retry + maintenance mode flag |
| `not-found.tsx` / `error.tsx` | Mock Complete | Styled fallback error/404 views | Connect error boundary to observability (`requestId`) |

### F. Admin & Moderation Routes (`(admin)`)

| Route | Status | Current Implementation | Backend Readiness Gap |
| --- | --- | --- | --- |
| `/admin` | **Stub Page** | Plain-surface `AdminShell` placeholder | RBAC + 2FA gate + overview metrics (M7) |
| `/admin/reports` | **Missing Route** | Defined in `ROUTES.adminReports` only | Report moderation queue (M7) |
| `/admin/reports/[id]` | **Missing Route** | Defined in `ROUTES.adminReportDetail(id)` only | Evidence review & decision actions (M7) |
| `/admin/appeals` | **Missing Route** | Defined in `ROUTES.adminAppeals` only | Suspension appeal review queue (M7) |
| `/admin/users` | **Missing Route** | Defined in `ROUTES.adminUsers` only | User lookup table (M7) |
| `/admin/users/[uid]` | **Missing Route** | Defined in `ROUTES.adminUserDetail(uid)` only | Account moderation & restriction history (M7) |
| `/admin/announcements` | **Missing Route** | Defined in `ROUTES.adminAnnouncements` only | Platform announcement composer (M7) |
| `/admin/audit-log` | **Missing Route** | Defined in `ROUTES.adminAuditLog` only | Immutable moderator action log viewer (M7) |

---

## 2. Recommended Design

1. **Public invite entry (`/join/[code]`):** Validate code shape with `roomCodeSchema`; redirect authenticated users to `/room/[code]` and unauthenticated users to `/login?next=/join/[code]`.
2. **Onboarding decision:** Decide whether `/welcome/avatar` and `/welcome/friends` are separate Release 1 steps or skipped after `/welcome/nickname` (removing unused constants if deferred).
3. **Prioritize R1 completion order:**
   - **Pre-launch required:** `/join/[code]`, `/me/history`, `/suspended` appeal flow, `/messages` + `/messages/[conversationId]` (M8), `/admin/*` moderation suite (M7).
   - **Deferrable/optional:** `/welcome/avatar`, `/welcome/friends` (already reachable from `/me/avatar` and `/friends/find`).

---

## 3. Acceptance Criteria

- [ ] Every route constant in `src/lib/constants/routes.ts` either maps to a implemented `page.tsx` or is explicitly marked deferred/removed prior to launch.
- [ ] All `(app)/*` routes enforce server-verified session auth; all `(admin)/*` routes enforce RBAC + 2FA.
- [ ] Legal pages (`/terms`, `/privacy`, `/guidelines`) contain approved, non-placeholder policy text before public launch.
- [ ] `/suspended` and `/maintenance` disconnect active LiveKit voice sessions automatically on entry.
