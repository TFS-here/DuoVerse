import assert from "node:assert/strict";
import test from "node:test";
import {
  buildVoicePartyMembers,
  FALLBACK_PEER_AVATAR,
  mapDisconnectReason,
  mapMicrophoneError,
  mapVoiceError,
} from "./voice-logic.ts";

const SELF = {
  uid: "DV-SELF-2345",
  nickname: "BetaAlpha",
  avatar: FALLBACK_PEER_AVATAR,
  level: 3,
  presence: "in_voice" as const,
};

const PEER = {
  uid: "DV-PEER-6789",
  nickname: "BetaBravo",
  avatar: { ...FALLBACK_PEER_AVATAR, outfit: "#E882B4" },
  level: 4,
  presence: "in_voice" as const,
};

test("mapVoiceError maps authoritative M13.5 error codes cleanly without exposing internals", () => {
  assert.equal(mapVoiceError({ code: "REVOCATION_IN_PROGRESS" }).connectionState, "needs_rejoin");
  assert.equal(mapVoiceError({ code: "REVOCATION_IN_PROGRESS" }).retryable, true);
  assert.equal(mapVoiceError({ code: "VOICE_FORBIDDEN" }).retryable, false);
  assert.equal(mapVoiceError({ code: "ACCOUNT_SUSPENDED" }).connectionState, "idle");
  assert.equal(mapVoiceError({ code: "FEATURE_RESTRICTED", message: "Voice restricted" }).message, "Voice restricted");
  assert.equal(mapVoiceError({ code: "VOICE_RESTRICTED", message: "Voice restricted" }).connectionState, "idle");
  assert.equal(mapVoiceError({ code: "EMAIL_UNVERIFIED" }).retryable, false);
  assert.equal(mapVoiceError({ code: "EMAIL_NOT_VERIFIED" }).retryable, false);
  assert.equal(mapVoiceError({ code: "RATE_LIMITED", retryAfterSeconds: 12 }).message.includes("12s"), true);
  assert.equal(mapVoiceError({ code: "UNKNOWN_XYZ" }).message.includes("Try again"), true);
});

test("mapMicrophoneError distinguishes permission denial vs missing mic", () => {
  assert.equal(mapMicrophoneError({ name: "NotAllowedError" }).connectionState, "mic_denied");
  assert.equal(mapMicrophoneError({ name: "NotFoundError" }).retryable, false);
  assert.equal(mapMicrophoneError(new Error("boom")).connectionState, "connected");
});

test("mapDisconnectReason treats client initiated cleanly and flags removal/room end", () => {
  assert.deepEqual(mapDisconnectReason("CLIENT_INITIATED"), {
    intentional: true,
    connectionState: "idle",
    message: null,
  });
  const removed = mapDisconnectReason("PARTICIPANT_REMOVED");
  assert.equal(removed.intentional, false);
  assert.equal(removed.connectionState, "needs_rejoin");
  const deleted = mapDisconnectReason("ROOM_DELETED");
  assert.equal(deleted.connectionState, "idle");
  const dup = mapDisconnectReason("DUPLICATE_IDENTITY");
  assert.equal(dup.connectionState, "needs_rejoin");
});

test("buildVoicePartyMembers keeps self at index 0, enforces deafen mute, and preserves peer avatar", () => {
  const members = buildVoicePartyMembers({
    self: SELF,
    selfMuted: false,
    selfDeafened: true,
    selfSpeaking: true,
    remotes: [
      { identity: SELF.uid, name: "SelfEcho", muted: false, speaking: true },
      { identity: PEER.uid, name: "BetaBravo", muted: false, speaking: true },
      { identity: "DV-OTHER-2345", name: "Guest", muted: true, speaking: true },
    ],
    peerFallback: PEER,
  });

  assert.equal(members.length, 3);
  assert.equal(members[0]?.player.uid, SELF.uid);
  assert.equal(members[0]?.muted, true); // deafen forces mute
  assert.equal(members[0]?.speaking, false);
  assert.equal(members[1]?.player.nickname, "BetaBravo");
  assert.equal(members[1]?.player.avatar.outfit, "#E882B4");
  assert.equal(members[1]?.speaking, true);
  assert.equal(members[2]?.speaking, false); // muted remote cannot be speaking
});
