# Milestone 13 — Frontend Integration Plan (Messaging & Voice)

**Status:** Architecture Planning — Finalized Decisions Applied (NO frontend source edits)  
**Date:** 2026-12-27  
**Design Language:** Preserves M0–M12 design tokens, Tailwind CSS v4 variables, `AppShell` responsive layouts (`360px` / `768px` / `1280px` / `1440px`), Bangla/English Unicode typography (`Figtree` + `Noto Sans Bengali`), and `reduceMotion` support.

---

## 1. Existing Implementation

- `src/app/(app)/messages/page.tsx` — stub `StatusView` (`code="M8"`).
- `src/lib/constants/routes.ts` — `ROUTES.messages`, `ROUTES.conversation(id)`, and `ROUTES_WITHOUT_FRIENDS_PANEL` already hide the right-hand Friends panel on `/messages` and `/messages/*`.
- `src/components/layouts/app-shell.tsx` — mounts `useRealtimeSession(!isMockMode)`, drives `badges.chat`, renders `DesktopRail`, `TopBar`, `FriendsPanel`, `MobileTabBar`, and reserves space for the bottom voice/activity bar (`hasBottomBar`). **Note:** Currently seeds mock party unconditionally when `previewMode !== "new"` — must be strictly gated behind `isMockMode` when live voice ships!
- `src/features/realtime/hooks/use-realtime-session.ts` & `src/stores/use-realtime-store.ts` — established singleton Socket.IO lifecycle + strict Zod envelope validation + ACK-after-apply pattern.
- `src/lib/voice/client.ts` & `src/stores/use-voice-store.ts` — `VoiceClientAdapter` contract + Stage 5 deafen state machine.
- `src/features/settings/components/audio-settings-view.tsx` — device selectors, opt-in mic test stub, game volume slider.
- `src/features/social/` — Friends list, Duo view, Find Players, Player Profile, Notifications.

---

## 2. Missing Implementation

- `/messages/[conversationId]/page.tsx` route file does not exist yet.
- No `src/features/messaging/` feature module (`api`, `hooks`, `components`, `mock adapter`).
- No `src/providers/voice-provider.tsx` or live `createLiveKitVoiceAdapter()` in `src/lib/voice/`.
- No voice participant panel or explicit "Join voice" button wired into Duo / Waiting Room / Friends.
- No live `unreadMessageCount` wired from TanStack Query (`["conversations", "unread-count"]`) into `AppShell` `badges.chat` (still uses mock dashboard value).
- `AudioSettingsView` has no live device listing / opt-in loopback test mode when `!isMockMode`.

---

## 3. Proposed Design

### A. State Ownership Matrix
| Data / State | Owner | Rationale |
| --- | --- | --- |
| Durable messages & conversations | PostgreSQL | Authoritative history, ordering (`seq`), idempotency, retention |
| Conversation list, thread pages, unread total, `conversationDetail` | **TanStack Query** (`["conversations"]`, `["messages", convId]`, `["unread-messages"]`) | Cached server state, infinite cursor pagination, optimistic rollback |
| Active conversation ID, composer draft text (memory only), pending outbox retry UI | **Zustand** (`useMessagingUiStore`) | Ephemeral UI state; never duplicates server history arrays |
| Real-time delivery (`message:new`, `message:delivered`, `message:read_receipt`, `conversation:updated`) | **Socket.IO** (`useRealtimeSession`) | Validates strict Zod envelope, updates TanStack Query cache cleanly, emits `message:delivered_ack` |
| Active voice connection, mic mute/deafen, active speakers, device list, permission error | **LiveKit SDK** mirrored into **Zustand** (`useVoiceStore` via `VoiceProvider`) | Live media state; survives route transitions across `AppShell` |
| Selected mic/speaker IDs, game volume | `useSettingsStore` (`localStorage`) | Device-local preferences (`docs/settings-persistence-boundary.md`) |

### B. Proposed Feature Modules & Components

#### Messaging (`src/features/messaging/`)
- `src/lib/api/messaging.ts` — typed HTTP client wrappers using `@duoverse/contracts` (`listConversations`, `openConversation`, `getConversation`, `listMessages`, `sendMessage`, `markConversationRead`, `updateConversationPrefs`, `getUnreadMessageCount`), plus mock adapter preserving `NEXT_PUBLIC_API_MODE=mock`.
- `src/features/messaging/hooks/use-messaging-queries.ts` — `useConversationsQuery`, `useMessagesInfiniteQuery`, `useUnreadMessagesQuery`, `useSendMessageMutation` (optimistic pending bubble keyed by `idempotencyKey`, reconciled against server ACK/HTTP response, rollback with explicit retry button on failure).
- `src/features/messaging/components/`:
  - `messages-shell.tsx` — responsive split view (`360px`: single pane inbox ↔ thread; `768px+`: two-column list + active thread, right Friends panel hidden via existing `ROUTES_WITHOUT_FRIENDS_PANEL`).
  - `conversation-list.tsx` — searchable friend threads, avatar, Bangla-safe nickname + single-line preview, `UnreadBadge`, privacy-filtered presence dot, loading/empty/error states.
  - `conversation-view.tsx` — header (peer avatar, presence, quick Invite to Play, Mute/Hide/Report/Block menu, Back button on mobile), virtualized/scrollable reverse message list ("Load older messages" cursor button), read-only banner when unfriended.
  - `message-bubble.tsx` — plain escaped Unicode **text only** (stickers deferred per Decision 1; mixed Bangla/English verified), UTC-localized timestamp, delivery/read indicator (`Sending…` / `Sent` / `Delivered` / `Read` — per-message `delivered` backed by `messages.delivered_at`, hides `Read` when either user disables `readReceipts`).
  - `message-composer.tsx` — auto-growing textarea enforcing **Decision 4 bounds** (`1..500` graphemes, `<= 2,000` Unicode code points, `<= 8,000` UTF-8 bytes using shared helper from `@duoverse/contracts`), disabled in `readOnly` threads (unfriended) or when `CHAT_RESTRICTED`, `Enter` to send / `Shift+Enter` newline, keyboard-safe bottom padding via existing `useIsVirtualKeyboardOpen()`.
  - `read-receipt-indicator.tsx` — accessible icon + screen-reader text (`"Delivered"`, `"Read"`).
  - `unread-badge.tsx` — reusable numeric cap (`99+`) matching `DesktopRail` / `MobileTabBar`.
- Routes:
  - `src/app/(app)/messages/page.tsx` — replaces stub with `MessagesShell` (inbox on mobile, inbox + empty prompt on desktop).
  - `src/app/(app)/messages/[conversationId]/page.tsx` — renders `MessagesShell` focused on `conversationId`.
- Social entry points:
  - Wire existing "Message" button on `/friends`, `/friends/duo`, and `/players/[uid]` (friends/Duo only!) to `openConversation(peerUid)` → navigate to `/messages/[conversationId]`.

#### LiveKit Voice (`src/lib/voice/` + `src/providers/` + `src/features/voice/`)
- `src/lib/voice/livekit-adapter.ts` — implements `VoiceClientAdapter` wrapping `livekit-client` (`Room`, `RoomEvent`, `Track.Source.Microphone`). Loaded lazily via dynamic `import("livekit-client")` **only** when the user explicitly clicks "Join voice" so users who never use voice pay zero bundle cost!
- `src/providers/voice-provider.tsx` — wraps `AppShell` children; exposes `joinPartyVoice(partyId)`, `leavePartyVoice()`, `toggleMute()`, `toggleDeafen()`, `switchInputDevice(id)`, `switchOutputDevice(id)`, `clearError()`. Handles reconnect token refresh, suspension/logout auto-leave, and `AudioContext` / track teardown on unmount.
- `src/features/voice/components/`:
  - `voice-connection-status.tsx` — accessible status pill (`Connecting…` / `Connected` / `Reconnecting…` / `Listen-only` / `Error`), respects `reduceMotion`.
  - `voice-controls.tsx` — explicit `Join voice` / `Mute` / `Deafen` / `Leave` buttons (44px min touch targets, `M` / `D` single-key shortcuts when `singleKeyShortcuts` enabled and focus is not in an input!).
  - `voice-participant-panel.tsx` — up to **2 participants** in R1 (active Duo or 2-player game room — Decision 5) with avatar, active-speaker ring (static border when `reduceMotion === "on"`), muted badge, and quick Mute/Report/Block actions.
- `src/components/layouts/app-shell.tsx`:
  - Gate `seedMockParty(...)` behind `if (isMockMode && previewMode !== "new")`.
  - In live mode, `badges.chat` reads `useUnreadMessagesQuery().data?.totalUnread ?? 0`.
  - Keep `hasBottomBar` active whenever `inParty || Boolean(activeRoom)` so persistent voice controls survive route navigation!
- `src/features/settings/components/audio-settings-view.tsx`:
  - Keep mock stub strictly when `isMockMode`.
  - In live mode, show "Enable device list" / "Start mic test" button that requests `getUserMedia({ audio: true })` **only on click**, shows real RMS level bar, and calls `track.stop()` on stop/unmount.

### C. Accessibility & Mobile Ergonomics
- Proper `role="log" aria-live="polite"` on incoming message stream (announcing sender + generic preview without flooding rapid bursts).
- Focus returns cleanly to composer after sending; `Escape` closes mobile menus/dialogs.
- Verified at `360px`, `768px`, `1280px`, `1440px` including virtual-keyboard open state (`useIsVirtualKeyboardOpen()`).
- Mixed Bangla + English line height/shaping checked with `Noto Sans Bengali`.

---

## 4. Security Considerations

- Zero `dangerouslySetInnerHTML`; messages rendered as plain text nodes.
- Zero `localStorage` persistence of message drafts, message bodies, or LiveKit JWTs.
- Dynamic `getUserMedia()` strictly behind explicit user click; mic starts muted on join.
- Mock mode (`NEXT_PUBLIC_API_MODE=mock`) stays cleanly isolated with zero backend/LiveKit calls.

---

## 5. Dependencies

- `@duoverse/contracts` M13 extensions.
- `livekit-client` (lazy-loaded on explicit join).
- `src/features/messaging/`, `src/features/voice/`, and `VoiceProvider`.

---

## 6. Acceptance Criteria

- [ ] TanStack Query owns durable server state; Zustand owns only ephemeral UI/voice state.
- [ ] Messages route works seamlessly on `360px` (stacked) and `768px+` (split pane) with FriendsPanel hidden.
- [ ] Text-only composer matches Decision 4 Unicode bounds (`1..500` graphemes, `<= 2,000` code points, `<= 8,000` UTF-8 bytes).
- [ ] Voice participant panel caps at 2 participants (active Duo / 2-player room) and never joins automatically.
- [ ] `livekit-client` is lazy-loaded and never requests mic permission before explicit user click.
- [ ] `seedMockParty()` never runs when `NEXT_PUBLIC_API_MODE=http`.
- [ ] `badges.chat` stays synchronized across `DesktopRail`, `MobileTabBar`, and `/messages` via one server-derived source.
- [ ] Mock mode preserves M0–M12 behavior cleanly.
