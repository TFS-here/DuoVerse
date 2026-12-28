# Settings Persistence & Enforcement Boundary

This document defines where each Milestone 6 setting lives today (mock preview) and where it **must** be persisted and enforced once the NestJS / PostgreSQL backend is connected.

## 1. Client-Side Preferences (`localStorage` / Device-Local)

Stored locally per browser/device (optional account sync later for convenience, never security-critical):

| Setting | Current Store | Future Persistence | Notes |
| --- | --- | --- | --- |
| Reduce motion (`system \| on \| off`) | `useUiPrefsStore` | Device `localStorage` | Immediate CSS + Framer Motion `<MotionConfig>` control; respects `prefers-reduced-motion`. |
| Single-key shortcuts (`M`, `D`) | `useUiPrefsStore` | Device `localStorage` | Disabled inside text inputs; `Escape` always closes overlays. |
| Sound effects & game volume | `useUiPrefsStore` / `useSettingsStore` | Device `localStorage` | Currently UI stubs; no audio assets loaded yet. |
| Selected mic / speaker device IDs | `useSettingsStore` | Device `localStorage` | Re-validate against `navigator.mediaDevices` only after explicit user permission. |

## 2. Server-Persisted Privacy & Notification Preferences

Owned by the backend user profile/settings table (`PATCH /me/settings`) and **not** authoritative in client state:

| Setting | Current Store | Future Persistence & Enforcement |
| --- | --- | --- |
| Findable by nickname | `useSettingsStore` | PostgreSQL column; enforced by `GET /players/search` query filter (exact UID remains shareable). |
| Who can send friend requests (`everyone \| no_one`) | `useSettingsStore` | PostgreSQL column; enforced inside `POST /friend-requests` before creating records. |
| Show online status | `useSettingsStore` | PostgreSQL column; enforced server-side before broadcasting Socket.IO presence events. |
| Read receipts | `useSettingsStore` | PostgreSQL column; enforced by chat gateway before emitting read-receipt payloads. |
| Alert categories (requests, invites, messages, announcements) | `useSettingsStore` | PostgreSQL column; checked before creating/pushing notifications (30-day retention is backend-enforced via scheduled job). |

## 3. Server-Enforced Security, Lifecycle & Moderation Controls

**Never trust the client.** UI forms and toggles are UX previews only; production guarantees live exclusively on the backend:

| Control | Current Mock State | Future Backend Requirement |
| --- | --- | --- |
| Email change & verification | `useMockAccountStore` | Requires re-authentication (current password), signed expiring verification token, rate limiting, and transactional update. |
| Password change | Ephemeral form state (never stored) | Argon2/bcrypt hashing, session invalidation across other devices, brute-force rate limit. |
| Data export (`idle → preparing → ready`) | `account-lifecycle.ts` + `useSettingsStore` | Async backend job generating signed, time-limited download URL (scoped to authenticated owner); current UI strictly disclaims no real file is created. |
| Account deletion (14-day window) | `account-lifecycle.ts` + `useSettingsStore` | Server-clock UTC grace window (`deletion_scheduled_at`), re-auth confirmation, immediate session revocation on final purge, atomic anonymization/deletion job, cancelable endpoint during the 14 days. |
| Block / Unblock | `useSocialStore` + `relationship.ts` | Bidirectional server filter across profiles (`404 Player not found`), search, invites, friend/Duo requests, chat, and Socket.IO rooms. |
| Report submission & review statuses | `useSocialStore.reports` | Write-only reporter submission; reported users never see reporter identity; real moderation queue (`Received`, `Under review`, `Closed`) protected by RBAC + audit logs. |
| Moderation & safety notices | Locked ON in UI | Non-mutable backend policy — always delivered regardless of notification preferences. |
| Profile bio & stats privacy | `canViewProfileBioAndStats()` | Server-side DTO projection returning bio/stats only when caller is the owner, an accepted friend, or Duo partner. |
