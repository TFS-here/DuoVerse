# DuoVerse — Frontend State Migration Plan (Zustand → TanStack Query)

**Status:** Audit & migration blueprint only (no runtime code changes performed).  
**Rule:** **Server state** belongs in **TanStack Query**. **Client/ephemeral UI state & live transport mirrors** belong in **Zustand**.

---

## 1. Existing Implementation

### Current Data Fetching
- Only **one** TanStack Query hook exists: `useHomeDashboard()` (`src/features/home/hooks/use-home-dashboard.ts`).
- `AppProviders` configures `QueryClient` with `staleTime: 30_000`, `retry: 1`, `refetchOnWindowFocus: false`.

### Current Zustand Stores (All 10 Ephemeral In-Memory)
1. `useUiPrefsStore` (`reduceMotion`, `singleKeyShortcuts`, `soundEffectsStub`)
2. `useToastStore` (toast notification queue)
3. `useOverlayStore` (modal/popover UI flags)
4. `useDevMockStore` (dev preview mode & Bangla toggle)
5. `useVoiceStore` (party members, `muted`, `deafened`, `wasMutedBeforeDeafen`, `connectionState`)
6. `useInviteBannerStore` (active invite banner, `invitedUids`, `activeRoom`)
7. `useMockAccountStore` (email, verified, nickname, UID, level, XP, bio, cover, avatar, stats, history)
8. `useSocialStore` (directory, relationships, `duoStreakDays`, notifications, reports)
9. `useRoomSessionStore` (waiting room, countdown, 3 game engines, preset chat)
10. `useSettingsStore` (privacy/notification toggles, audio device/volume stubs, export & deletion lifecycles)

### Verified Duplicate Mock Fixtures & Inconsistent Counts
Direct code inspection confirmed the following inconsistencies that **must** be eliminated during migration:

| Issue | Exact Location | Details |
| --- | --- | --- |
| **Dead duplicate notifications fixture** | `src/mocks/fixtures/home.ts` (`MOCK_NOTIFICATIONS_RETURNING`) vs `src/mocks/fixtures/social.ts` (`INITIAL_NOTIFICATIONS`) | `home.ts` defines **2 unread** notifications (`notif-fr-kamal`, `notif-msg-nusrat`); `social.ts` defines **6 items / 3 unread** (adding `notif-invite-rafi`). `AppShell` and `/notifications` already read `useSocialStore` (`INITIAL_NOTIFICATIONS`), making `MOCK_NOTIFICATIONS_RETURNING` stale dead code. |
| **Hardcoded dashboard badge counts** | `src/mocks/api/home.ts` lines 69–70 | `pendingFriendRequestCount: 1` and `unreadMessageCount: 2` are hardcoded literals rather than derived from `INITIAL_RELATIONSHIPS` / `useSocialStore`. `AppShell` overrides `friends` badge from `useSocialStore`, but still reads `unreadMessageCount` from `fetchMockHomeDashboard()`. |
| **Duplicated friend records** | `MOCK_FRIENDS_RETURNING` (`home.ts`) vs `MOCK_SOCIAL_DIRECTORY` (`social.ts`) | `Nusrat`, `Rafi`, `Sadia`, `Mahin`, and `Arif` are duplicated in two separate files. Blocking `Arif` in `useSocialStore` required an explicit filter patch inside `AppShell` so the right rail stayed in sync. |
| **Duplicated account/stats data** | `MOCK_ME_RETURNING` (`home.ts`) vs `useMockAccountStore` | `level`, `xp`, `nickname`, `uid`, `stats`, and `history` are seeded separately from `home.ts` and `mocks/fixtures/ranks.ts`. |

---

## 2. Missing Implementation

- No TanStack Query keys/hooks for `me`, `profile`, `friends`, `requests`, `duo`, `notifications`, `quests`, `ranks`, `reports`, `blocks`, `settings`, `matchHistory`, or `messages`.
- No `persist` middleware + SSR hydration guard for client-local `useUiPrefsStore` or audio device selections.
- No standardized cache invalidation table connecting Socket.IO events (`friend:request`, `notification:new`, `presence:update`, `match:ended`) to `queryClient.invalidateQueries()` / `setQueryData()`.
- No single canonical mock fixture graph replacing the duplicated `home.ts` / `social.ts` fixtures.

---

## 3. Recommended Design

### Ownership Split Matrix

| Domain Data | Target Owner | Query Key / Store | Sync / Persistence Strategy |
| --- | --- | --- | --- |
| Motion preference, single-key shortcuts, audio device IDs, volume, sound toggle | **Zustand** (`persist`) | `useUiPrefsStore` | Device `localStorage` (with SSR-safe hydration check). Never authoritative on server. |
| Toasts, active dialogs/sheets, mobile chat drawer | **Zustand** | `useToastStore`, `useOverlayStore` | Ephemeral memory only. |
| Dev preview switcher (`returning \| new \| loading`, Bangla) | **Zustand** | `useDevMockStore` | Dev-only (`env.enableDevControls`); excluded from prod runtime. |
| Active LiveKit voice session (`muted`, `deafened`, speaking indicators) | **Zustand** | `useVoiceStore` | Synchronized with LiveKit room events; survives route navigation inside `AppShell`. |
| Active incoming invite countdown banner | **Zustand** | `useInviteBannerStore` | Driven by Socket.IO `invite:received` / `invite:expired` events. |
| Active room & live match state (`version`, board, turn timer) | **Zustand** (live socket mirror) | `useRoomSessionStore` | Hydrated from Socket.IO `room:state` / `match:state` (never runs authoritative game engines in client). |
| Current user session & profile (`/auth/me`, `/me`) | **TanStack Query** | `["me"]` | Invalidated on login, logout, verify, nickname/avatar/profile save, `match:ended` (XP change). |
| Home dashboard summary | **TanStack Query** | `["home-dashboard"]` | Server-aggregated counts; invalidated on `friend:request`, `notification:new`, `match:ended`. |
| Player profile by UID (`/players/:uid`) | **TanStack Query** | `["player", uid]` | Invalidated on relationship change, block/unblock. |
| Friends, requests, Duo, blocked list | **TanStack Query** | `["friends"]`, `["friend-requests"]`, `["duo"]`, `["blocks"]` | Mutations update/invalidate all affected keys atomically (removing manual cross-store filtering in `AppShell`). |
| Notifications feed & unread count | **TanStack Query** | `["notifications", filter]` | Single source of truth for both TopBar bell badge and `/notifications`; invalidated on WS `notification:new`. |
| Daily quests & UTC rollover | **TanStack Query** | `["quests"]` | Server-authoritative; refetch on `00:00 UTC` boundary + `match:ended`. |
| Friends leaderboard | **TanStack Query** | `["ranks", gameId]` | Server-computed ranking; `staleTime: 60_000`. |
| Match history | **TanStack Query** (infinite) | `["match-history", cursor]` | Cursor pagination from PostgreSQL. |
| Privacy & notification settings | **TanStack Query** | `["settings"]` | Optimistic toggle with rollback on HTTP error. |
| Account export job & deletion status | **TanStack Query** | `["account-export"]`, `["account-deletion"]` | Poll while `preparing`; invalidated on request/cancel. |
| Submitted reports list | **TanStack Query** | `["my-reports"]` | Reporter-scoped read; invalidated on `POST /reports`. |

### Migration Sequence (When Backend Wiring Starts)
1. **Unify mock fixtures first** (delete dead `MOCK_NOTIFICATIONS_RETURNING`, derive dashboard counts from a single mock DB module, keep `FriendsPanel` synced cleanly).
2. **Add `persist` middleware** to `useUiPrefsStore` (with hydration guard so SSR never mismatches client preferences).
3. **Migrate read/write domain stores one slice at a time** behind typed query/mutation hooks (`me` → `settings` → `social`/`notifications` → `quests`/`ranks` → `room` over Socket.IO → `voice` over LiveKit).
4. **Delete mock-only stores** (`useMockAccountStore`, mock actions inside `useSocialStore` and `useSettingsStore`) once every slice runs on TanStack Query + real adapters.

---

## 4. Acceptance Criteria

- [ ] TopBar bell badge, `/notifications`, `/friends` badge, and right-rail `Friends online` list all derive from one authoritative cache source with zero manual cross-store filtering.
- [ ] `MOCK_NOTIFICATIONS_RETURNING` and duplicate friend/account fixtures are removed during wiring.
- [ ] Zero React components hold server-owned domain entities in local `useState` or un-synced Zustand slices.
- [ ] `useUiPrefsStore` persists safely across refreshes with zero hydration warnings.
- [ ] Socket.IO events trigger targeted `queryClient.invalidateQueries` / `setQueryData` updates without polling storms.
- [ ] `useRoomSessionStore` contains zero authoritative score/winner/XP calculation logic in `NEXT_PUBLIC_API_MODE=http` mode.
