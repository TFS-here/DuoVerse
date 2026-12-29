export const VOICE_REPOSITORY = Symbol("VOICE_REPOSITORY");
export const LIVEKIT_CLIENT_PORT = Symbol("LIVEKIT_CLIENT_PORT");

export const VOICE_TOKEN_TTL_SECONDS = 300 as const;
export const VOICE_MAX_PARTICIPANTS = 2 as const;
export const VOICE_EMPTY_TIMEOUT_SECONDS = 60 as const;
export const VOICE_RESERVATION_TTL_MS = 10_000;
export const VOICE_MAX_RESERVATIONS = 8;

export const VOICE_REVOCATION_MAX_ATTEMPTS = 10;
export const VOICE_REVOCATION_LEASE_MS = 15_000;
export const VOICE_REVOCATION_POLL_INTERVAL_MS = 1_000;
export const VOICE_INTENT_RECONCILE_INTERVAL_MS = 5_000;
export const VOICE_REVOCATION_MAX_BACKOFF_MS = 60_000;
export const VOICE_REVOCATION_RETENTION_DAYS = 30;
export const VOICE_RESERVATION_DRAIN_RETRY_MS = 1_000;
export const VOICE_INTENT_CONFLICT_RETRY_MS = 2_000;

export const VOICE_RATE_LIMITS = {
  mintToken: { limit: 20, windowSeconds: 60 },
  replay: { limit: 20, windowSeconds: 60 },
} as const;

export function buildVoiceRevocationEventId(
  eventType: string,
  roomType: string,
  roomRef: string,
  oldEpoch: number,
): string {
  return `voice-revoke:${eventType}:${roomType}:${roomRef}:e${oldEpoch}`;
}

export function computeVoiceRevocationBackoffMs(attempts: number): number {
  const exp = Math.min(Math.max(1, attempts), 6);
  return Math.min(VOICE_REVOCATION_MAX_BACKOFF_MS, 1_000 * 2 ** (exp - 1));
}
