import type { ApiClientErrorDetails } from "@/lib/api/client";
import type { AvatarConfig, PartyMember, PlayerCard, VoiceConnectionState } from "@/types";

export interface VoiceErrorMapping {
  message: string;
  connectionState: VoiceConnectionState;
  retryable: boolean;
}

export interface RemoteVoiceParticipantSnapshot {
  identity: string;
  name: string;
  muted: boolean;
  speaking: boolean;
}

export const FALLBACK_PEER_AVATAR: AvatarConfig = {
  bg: "#3D3178",
  skin: "#C68642",
  hair: "#241936",
  outfit: "#8B6DF0",
  hairStyle: "short",
  accessory: "none",
};

/** Maps structured backend voice API errors to safe, user-facing messages. */
export function mapVoiceError(details: Partial<ApiClientErrorDetails>): VoiceErrorMapping {
  switch (details.code) {
    case "REVOCATION_IN_PROGRESS":
      return {
        message: "Voice access is briefly paused while a security update finishes. Try again in a moment.",
        connectionState: "needs_rejoin",
        retryable: true,
      };
    case "VOICE_FORBIDDEN":
      return {
        message: "You are not allowed to join voice for this party.",
        connectionState: "idle",
        retryable: false,
      };
    case "ACCOUNT_SUSPENDED":
      return {
        message: "Your account is currently suspended from voice.",
        connectionState: "idle",
        retryable: false,
      };
    case "VOICE_RESTRICTED":
    case "FEATURE_RESTRICTED":
      return {
        message: details.message ?? "Voice chat is currently restricted on your account.",
        connectionState: "idle",
        retryable: false,
      };
    case "EMAIL_UNVERIFIED":
    case "EMAIL_NOT_VERIFIED":
      return {
        message: "Verify your email before joining party voice.",
        connectionState: "idle",
        retryable: false,
      };
    case "ROOM_NOT_FOUND":
      return {
        message: "This voice party is no longer available.",
        connectionState: "idle",
        retryable: false,
      };
    case "RATE_LIMITED":
      return {
        message: details.retryAfterSeconds
          ? `Too many voice attempts. Try again in ${details.retryAfterSeconds}s.`
          : "Too many voice attempts. Please slow down.",
        connectionState: "needs_rejoin",
        retryable: true,
      };
    case "UNAUTHENTICATED":
      return {
        message: "Please log in again to join party voice.",
        connectionState: "idle",
        retryable: false,
      };
    case "MOCK_MODE_ACTIVE":
      return {
        message: "Live voice is disabled in mock preview mode.",
        connectionState: "idle",
        retryable: false,
      };
    default:
      return {
        message: "Couldn't connect to party voice right now. Try again.",
        connectionState: "needs_rejoin",
        retryable: true,
      };
  }
}

/** Maps browser microphone errors (`getUserMedia`) to safe UX state. */
export function mapMicrophoneError(err: unknown): VoiceErrorMapping {
  const name =
    err && typeof err === "object" && "name" in err && typeof err.name === "string"
      ? err.name
      : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return {
      message: "Microphone access was denied. You can still listen or allow mic in browser settings.",
      connectionState: "mic_denied",
      retryable: true,
    };
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return {
      message: "No microphone was found. You can stay connected to listen.",
      connectionState: "mic_denied",
      retryable: false,
    };
  }
  return {
    message: "Couldn't turn on your microphone. You are still muted.",
    connectionState: "connected",
    retryable: true,
  };
}

/**
 * Maps LiveKit disconnect reason strings/names to safe user-facing state.
 * Works with numeric enum values or string labels without importing livekit-client.
 */
export function mapDisconnectReason(reasonName: string | undefined): {
  intentional: boolean;
  connectionState: VoiceConnectionState;
  message: string | null;
} {
  const normalized = (reasonName ?? "").toUpperCase();
  if (!normalized || normalized.includes("CLIENT_INITIATED")) {
    return { intentional: true, connectionState: "idle", message: null };
  }
  if (normalized.includes("PARTICIPANT_REMOVED") || normalized.includes("USER_REJECTED")) {
    return {
      intentional: false,
      connectionState: "needs_rejoin",
      message: "You were disconnected from voice because access changed.",
    };
  }
  if (normalized.includes("ROOM_DELETED") || normalized.includes("ROOM_CLOSED")) {
    return {
      intentional: false,
      connectionState: "idle",
      message: "The voice party ended.",
    };
  }
  if (normalized.includes("DUPLICATE_IDENTITY")) {
    return {
      intentional: false,
      connectionState: "needs_rejoin",
      message: "Voice was opened in another tab or device.",
    };
  }
  return {
    intentional: false,
    connectionState: "needs_rejoin",
    message: "Voice disconnected. Tap Join voice to reconnect.",
  };
}

/** Builds ordered PartyMember[] with self always at index 0 (expected by ActivityBar). */
export function buildVoicePartyMembers(input: {
  self: PlayerCard;
  selfMuted: boolean;
  selfDeafened: boolean;
  selfSpeaking: boolean;
  remotes: RemoteVoiceParticipantSnapshot[];
  peerFallback?: PlayerCard | null;
}): PartyMember[] {
  const members: PartyMember[] = [
    {
      player: input.self,
      muted: input.selfMuted || input.selfDeafened,
      deafened: input.selfDeafened,
      speaking: !input.selfMuted && !input.selfDeafened && input.selfSpeaking,
    },
  ];

  for (const remote of input.remotes) {
    if (remote.identity === input.self.uid) continue;
    const matchedFallback =
      input.peerFallback && input.peerFallback.uid === remote.identity
        ? input.peerFallback
        : null;
    members.push({
      player: matchedFallback ?? {
        uid: remote.identity,
        nickname: remote.name || "Player",
        avatar: FALLBACK_PEER_AVATAR,
        level: 1,
        presence: "in_voice",
      },
      muted: remote.muted,
      deafened: false,
      speaking: !remote.muted && remote.speaking,
    });
  }

  return members;
}

export function isVoiceSupportedBrowser(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(window.RTCPeerConnection);
}
