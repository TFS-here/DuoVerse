# Milestone 13 — LiveKit Voice Architecture & Security Design

**Status:** Architecture Planning — Finalized Decisions Applied (NO LiveKit SDK installed or connected)  
**Date:** 2026-12-27  
**Approved Voice Transport:** **LiveKit Cloud** SFU for Release 1 (Decision 6). **NO raw WebRTC mesh (`voice:signal`).**

---

## 1. Existing Implementation

- **Transport abstraction:** `src/lib/voice/client.ts` defines `VoiceClientAdapter` (`isMock`, `join`, `leave`, `setMuted`, `setDeafened`) and `createMockVoiceAdapter()`, explicitly documenting LiveKit over WebRTC mesh.
- **Voice UI store:** `src/stores/use-voice-store.ts` manages `inParty`, `connectionState`, `muted`, `deafened`, `wasMutedBeforeDeafen`, `members`, `isMockPreview` and implements the Stage 5 deafen contract (`deafen` mutes and preserves prior mic state; `unmute` while deafened also undeafens).
  - *Existing mock quirk:* `AppShell` (`src/components/layouts/app-shell.tsx`) currently calls `seedMockParty(MOCK_PARTY_MEMBERS_RETURNING)` in preview mode with `muted: false` — **must stay gated to mock mode only!**
- **Audio Settings UI stub:** `src/features/settings/components/audio-settings-view.tsx` provides input/output selectors, opt-in mic test stub (zero `getUserMedia()`), and game volume slider.
- **Env configuration:**
  - Server (`apps/api/src/config/env.schema.ts`): `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` already validated as server-only strings (never exposed via `NEXT_PUBLIC_*`).
  - Client (`src/lib/env.ts`): `env.livekitUrl` (`NEXT_PUBLIC_LIVEKIT_URL`) already declared (public WSS URL only).
- **Error codes & presence:** `ApiErrorCodeSchema` already defines `VOICE_RESTRICTED`, `PARTY_FULL`, `VOICE_FORBIDDEN`. `PresenceSchema` already includes `"in_voice"`.

---

## 2. Missing Implementation

- No authoritative **Party / Voice Room** model or service exists (current M12 `rooms` are 2-player game rooms; voice parties up to 4 players or Duo-only voice need explicit server ownership!).
- No `apps/api/src/voice/` NestJS module or `POST /api/v1/parties/:partyId/voice-token` endpoint.
- No `livekit-server-sdk` (backend) or `livekit-client` (frontend) dependency installed.
- No `VoiceProvider` React context wrapping authenticated app routes, no live `createLiveKitVoiceAdapter()`, no real device enumeration/selection, and no LiveKit webhook/revocation integration.
- No `ScopeRestrictionGuard("voice")` checking `User.restrictedScope === "voice"`.
- No LiveKit participant revocation calls wired into M11 `blockPlayer`, Duo `endDuo`, M10 logout/suspension, or session expiry.

---

## 3. Proposed Design

### A. Clear Separation of Concerns
| Concern | Owner | Protocol |
| --- | --- | --- |
| Party creation, membership, invites, size limit (`<=4`), block checks, `in_voice` presence | NestJS + Redis/PostgreSQL + Socket.IO `/realtime` | HTTP REST + Socket.IO |
| Audio media transport, jitter buffering, Opus encoding, active-speaker detection, SFU routing | LiveKit Cloud / self-hosted LiveKit | WSS signaling + UDP/SRTP (DTLS) |
| Microphone hardware capture, mute/deafen track control, output device routing | Browser + `livekit-client` inside `VoiceProvider` | Explicitly triggered by user click only |

### B. Authoritative Voice Scope & Ephemeral Session State (Decision 5)
Release 1 voice supports **ONLY two contexts (max 2 participants each)**:
1. **Active Duo pairs:** Authorized directly from authoritative M11 `duo_active_slots` / `duo_relationships`.
2. **Existing eligible 2-player game rooms:** Authorized directly from authoritative M12 Redis `dv:room:<code>`.

**Standalone 4-player friend parties are DEFERRED out of Release 1.**
- **Ephemeral voice session state** lives in **Redis** (standalone/Sentinel, TTL 4h): tracks `roomEpoch` (integer incremented on block/Duo-end/room reset), active LiveKit `roomName` (`dv-duo-<duoId>-e<epoch>` or `dv-room-<code>-e<epoch>`), and joined participant UIDs.
- **Persistent security audit metadata** lives in PostgreSQL (`voice_audit_events`: `id`, `actor_uid`, `room_type` [`duo` | `room`], `room_ref`, `room_epoch`, `event_type` [`token_issued`, `token_denied`, `participant_removed`, `webhook_rejected`, `unauthorized_rejoin_blocked`], `request_id`, `created_at`). **Zero voice audio, waveforms, or transcripts are ever stored.**
- **Membership invariant:** Every participant must pass `EmailVerifiedGuard`, `AccountStatusGuard`, `ScopeRestrictionGuard("voice")`, authoritative Duo/room membership, zero bidirectional block, and `members.length <= 2` (`PARTY_FULL` otherwise).

### C. Backend Voice Token Endpoint (`POST /api/v1/parties/:partyId/voice-token`)
- **Guards:** `CsrfOriginGuard`, `AuthGuard`, `AccountStatusGuard`, `EmailVerifiedGuard`, `ScopeRestrictionGuard("voice")`.
- **Rate limit:** `10 / min / user` (Redis fail-closed).
- **Authorization checks (server-authoritative):**
  1. Resolve `partyId` to an active Duo pair or active 2-player game room (else `404 NOT_FOUND`).
  2. Authenticated `actorUid` is currently an active member of that Duo / game room (else `403 VOICE_FORBIDDEN`).
  3. Zero bidirectional block exists between `actorUid` and the peer member (else `403 VOICE_FORBIDDEN` without disclosing blocker).
  4. Capacity valid (`<= 2` in R1; else `409 PARTY_FULL`).
- **LiveKit JWT Minting (`livekit-server-sdk` `AccessToken` — Decision 6):**
  - `LIVEKIT_API_KEY` + `LIVEKIT_API_SECRET` stay strictly server-side (validated required when `VOICE_ENABLED=true` in production).
  - `identity`: immutable `actorUid` (e.g., `DV-7K3M-9QPX`) — never email or mutable nickname!
  - `name`: sanitized display nickname (optional UI hint).
  - `ttl`: **short-lived `5 minutes`** (`300s` — Decision 6!).
  - **Least-privilege `VideoGrant`:**
    ```ts
    {
      roomJoin: true,
      room: currentRoomName, // e.g. `dv-duo-${duoId}-e${epoch}` or `dv-room-${code}-e${epoch}`
      canPublish: true,
      canPublishSources: [TrackSource.MICROPHONE], // AUDIO ONLY — NO camera, NO screen share!
      canSubscribe: true,
      canPublishData: false, // Data channel disabled — Socket.IO owns app events!
      roomCreate: false,
      roomAdmin: false,
      roomList: false,
    }
    ```
  - **Response (`VoiceTokenResponseDTO`):** `{ url, token, roomName, expiresAtIso, maxParticipants: 2 }`. (`token` kept in JS memory ONLY — **never** stored in `localStorage`, `sessionStorage`, or cookies!)

### D. Token Expiration, Residual Risk & Unauthorized Rejoin Protection (Decision 6)
> **Important Residual Risk:** `RoomServiceClient.removeParticipant()` disconnects an active session **only** — it does **NOT** cryptographically revoke an already-minted unexpired JWT (<5m). Never claim `removeParticipant()` invalidates previously issued tokens!

Active containment layers:
1. **Room epoch rotation (`e<epoch>`):** On block, `endDuo`, suspension, or room close, increment `roomEpoch` in Redis and close the old epoch room (`deleteRoom(oldRoomName)`), so any previously issued token for epoch `e` points to a closed/abandoned room name and cannot join the active epoch `e+1` session.
2. **Signed LiveKit webhook guard (`POST /api/v1/voice/webhook`):** On `participant_joined`, verify LiveKit's signed `Authorization` JWT header, then re-check authoritative Redis voice state + M11 Duo / M12 room membership + `roomEpoch` + zero bidirectional blocks + non-suspended + not voice-restricted. If unauthorized, **immediately call `removeParticipant()`**, log `unauthorized_rejoin_blocked` to `voice_audit_events`, and emit a security alert!
3. **Trigger → Server Action:**
   - **User blocks another participant:** Remove blocked participant via `removeParticipant()`, rotate epoch / delete room, emit `party:updated` / `voice:kicked` over Socket.IO.
   - **User leaves Duo (`endDuo`):** Remove both participants, delete old epoch room (`deleteRoom`), clear Redis voice session.
   - **User is suspended or receives `restrictedScope = "voice"`:** Disconnect `/realtime` sockets via `CONTROL_DISCONNECT_CHANNEL`, call `removeParticipant()`, rotate epoch if peer remains.
   - **Session expires / logout / logout-all / password reset:** Publish `control:disconnect` and revoke voice session (unless user retains another valid active session).
   - **Room membership changes (user leaves room):** Clear member from Redis voice session, call `removeParticipant()`, rotate epoch if needed.
4. Set `emptyTimeout = 60s` on LiveKit rooms so abandoned rooms close automatically.

### E. Frontend `VoiceProvider` & `createLiveKitVoiceAdapter()`
- Mount `VoiceProvider` globally inside `AppShell` (only active when `!isMockMode`) so voice survives route navigation between `/home`, `/play`, `/room/[code]`, `/friends`, and `/messages`.
- **Mandatory Privacy Rules (Zero Exceptions):**
  - **NEVER** call `navigator.mediaDevices.getUserMedia()` on page load, app mount, or room visit.
  - **NEVER** auto-join voice when entering a game room or opening Duo.
  - **Join voice starts `muted: true`** until the user explicitly unmutes (or explicitly clicks "Join & Unmute" — default safest is `muted: true`!).
  - **Deafen contract (preserves `useVoiceStore`):** Deafening sets incoming audio playback volume to `0` / unsubscribes audio tracks AND mutes mic while remembering `wasMutedBeforeDeafen`; undeafening restores prior mic state.
- **Device selection:** Re-use `selectedInputDevice` / `selectedOutputDevice` from `useSettingsStore` (`localStorage`). Call `navigator.mediaDevices.enumerateDevices()` and `room.switchActiveDevice()` **only after** explicit user permission grant.
- **Connection states:** `"idle" | "requesting_token" | "connecting" | "connected" | "reconnecting" | "error"`.
- **Microphone permission errors:** Catch `NotAllowedError`, `NotFoundError`, `NotReadableError` cleanly → show actionable inline message, keep user connected in **listen-only muted mode** (do not crash or force disconnect!).
- **Reconnection:** LiveKit SDK handles transient WebRTC/WSS drops automatically with exponential backoff; if token expired during long drop, `VoiceProvider` re-calls `POST /api/v1/parties/:partyId/voice-token` (which re-verifies auth, membership, blocks, and suspension!).
- **Audio Settings mic test:** Upgrade `AudioSettingsView` to allow explicit click-triggered local loopback meter (properly stopping all `MediaStreamTrack`s on stop/unmount so the OS mic indicator turns off immediately!).

---

## 4. Security Considerations

- `LIVEKIT_API_SECRET` strictly server-side; fails startup in production if voice enabled without HTTPS/WSS `LIVEKIT_URL` and strong secret.
- Audio-only `VideoGrant` (`canPublishSources: [MICROPHONE]`, `canPublishData: false`, `roomAdmin: false`).
- LiveKit webhook endpoint (`POST /api/v1/voice/webhook`) MUST verify LiveKit's signed `Authorization` JWT header (exempt from browser `CsrfOriginGuard` ONLY on the verified webhook path!).
- Never store LiveKit JWTs in `localStorage`/`sessionStorage`, logs, or error envelopes.
- Rate-limit token issuance (`10 / min / user`) to prevent cost/bandwidth abuse.

---

## 5. Dependencies

- New packages (NOT installed yet): `livekit-server-sdk` (`apps/api`), `livekit-client` (root web app).
- New `ScopeRestrictionGuard("voice")` in `apps/api/src/auth/auth.guards.ts`.
- New `apps/api/src/voice/` module + authoritative party membership store.
- LiveKit Cloud project (approved for R1 — Decision 6; TLS + managed TURN included).

---

## 6. Acceptance Criteria

- [ ] Zero raw WebRTC mesh signaling (`voice:signal`) exists anywhere in the architecture.
- [ ] Zero `getUserMedia()` calls happen automatically on page load or route navigation.
- [ ] R1 voice scope is restricted strictly to active Duo pairs and eligible 2-player game rooms (max 2 participants; standalone 4-player parties deferred).
- [ ] Ephemeral voice state lives in Redis; security audit metadata persists in PostgreSQL (`voice_audit_events`) with zero audio stored.
- [ ] LiveKit Cloud tokens are ≤5m (`300s`) TTL, audio-only, non-admin, scoped to an epoched room name, and never expose `LIVEKIT_API_SECRET`.
- [ ] Residual unexpired-token risk is explicitly mitigated via room-epoch rotation + signed `participant_joined` webhook re-validation + immediate `removeParticipant()`.
- [ ] LiveKit media state stays strictly isolated from Socket.IO application state.
- [ ] Mock mode (`NEXT_PUBLIC_API_MODE=mock`) continues to work with zero LiveKit network calls or mic prompts.
