import { createHash, randomBytes } from "node:crypto";
import type { MatchActionCommandDTO } from "@duoverse/contracts";

export const REALTIME_KV_STORE = Symbol("REALTIME_KV_STORE");
export const ROOM_INVITE_REPOSITORY = Symbol("ROOM_INVITE_REPOSITORY");

export const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // omits 0, O, 1, I
export const ROOM_CODE_LENGTH = 6;

export { CONTROL_DISCONNECT_CHANNEL } from "../auth/auth.constants";

export const PRESENCE_TTL_SECONDS = 90;
export const PRESENCE_HEARTBEAT_SECONDS = 30;
export const ROOM_TTL_SECONDS = 2 * 60 * 60; // 2 hours
export const IDEMPOTENCY_TTL_SECONDS = 300; // 5 minutes
export const INVITE_TTL_MS = 2 * 60 * 1_000; // 2 minutes
export const COUNTDOWN_MS = 3_000; // 3 seconds
export const DISCONNECT_GRACE_MS = 30_000; // 30 seconds
export const MEMORY_MISMATCH_MS = 1_000; // 1 second
export const BOT_MOVE_DELAY_MS = 550; // 550ms natural pacing for server-authoritative bot moves
export const MATCHMAKING_TTL_SECONDS = 60; // 60s queue timeout
export const TIMER_LEASE_MS = 10_000; // 10s atomic worker claim lease
export const TIMER_POLL_INTERVAL_MS = 250; // 250ms distributed poll tick
export const TIMER_RECONCILE_INTERVAL_MS = 10_000; // 10s idempotent derived timer index rebuild
export const OUTBOX_POLL_INTERVAL_MS = 1_000; // 1s durable outbox relay tick
export const OUTBOX_LEASE_MS = 15_000; // 15s worker claim lease
export const OUTBOX_MAX_ATTEMPTS = 12; // retry cap before marking failed for operator inspection
export const OUTBOX_OFFLINE_RETRY_MS = 60_000; // 60s gentle offline poll interval (reconnect replays immediately)
export const OUTBOX_DELIVERED_RETENTION_DAYS = 7;
export const OUTBOX_PENDING_RETENTION_DAYS = 30;
export const OUTBOX_FAILED_RETENTION_DAYS = 90; // explicit opt-in archival cutoff only
export const MAX_ROOM_RECORD_BYTES = 65_536; // 64 KiB hard cap protecting Redis memory
export const VOICE_METADATA_RESERVED_BYTES = 8_192; // 8 KiB reserved strictly for revocation metadata
export const MAX_GAMEPLAY_ROOM_RECORD_BYTES = MAX_ROOM_RECORD_BYTES - VOICE_METADATA_RESERVED_BYTES; // 56 KiB cap for normal gameplay writes
export const MAX_VOICE_RESERVATIONS = 8;
export const VOICE_RESERVATION_TTL_MS = 10_000;
export const MAX_IDEMPOTENCY_RECORDS = 64; // bounded per-room embedded successful ack table
export const MATCHMAKING_SCAN_WINDOW = 50; // inspect up to 50 oldest entries (avoids HOL cap)
export const MAX_CAS_RETRIES = 4;

export const TURN_DURATION_MS = {
  "tic-tac-toe": 30_000,
  "four-in-a-row": 30_000,
  "memory-match": 20_000,
} as const;

export const REALTIME_RATE_LIMITS = {
  presenceHeartbeat: { limit: 6, windowSeconds: 30 },
  roomCreate: { limit: 15, windowSeconds: 60 },
  roomJoin: { limit: 30, windowSeconds: 60 },
  roomAction: { limit: 30, windowSeconds: 60 },
  roomChat: { limit: 10, windowSeconds: 15 },
  roomInvite: { limit: 20, windowSeconds: 60 },
  matchAction: { limit: 60, windowSeconds: 15 },
  matchEndedAck: { limit: 60, windowSeconds: 15 },
  matchmaking: { limit: 10, windowSeconds: 60 },
  msgSend: { limit: 30, windowSeconds: 60 },
  msgAck: { limit: 120, windowSeconds: 15 },
  msgAckBatch: { limit: 30, windowSeconds: 15 },
  msgRead: { limit: 60, windowSeconds: 15 },
  convResync: { limit: 30, windowSeconds: 30 },
} as const;

export const REDIS_KEYS = {
  presenceSessions: (uid: string) => `dv:presence:sessions:${uid}`,
  presenceStatus: (uid: string) => `dv:presence:status:${uid}`,
  roomState: (code: string) => `dv:room:${code}`,
  userActiveRoom: (uid: string) => `dv:user:room:${uid}`,
  /** Scoped strictly by matchId + authenticated actorUid + client idempotencyKey. */
  matchIdempotency: (matchId: string, actorUid: string, key: string) =>
    `dv:match:idem:${matchId}:${actorUid}:${key}`,
  queueZset: (gameId: string) => `dv:mm:queue:${gameId}`,
  queueUserTicket: (uid: string) => `dv:mm:user:${uid}`,
  timersDueZset: () => `dv:timers:due`,
  timerJob: (jobId: string) => `dv:timers:job:${jobId}`,
  timerRoomPointer: (code: string, type: string) => `dv:timers:room:${code}:${type}`,
  voiceDuoEpoch: (duoId: string) => `dv:voice:epoch:duo:${duoId}`,
  voiceRevokeIntentsPending: () => `dv:voice:revoke_intents:pending`,
} as const;

export function generateRoomCode(): string {
  const bytes = randomBytes(ROOM_CODE_LENGTH);
  let code = "";
  for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
    code += ROOM_CODE_ALPHABET[(bytes[i] ?? 0) % ROOM_CODE_ALPHABET.length] ?? "A";
  }
  return code;
}

export function extractCookieValue(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  const prefix = `${name}=`;
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return decodeURIComponent(trimmed.slice(prefix.length));
    }
  }
  return undefined;
}

/**
 * Deterministic versioned SHA-256 fingerprint for match action idempotency.
 * Canonical representation (`v1`): sorted action keys + authenticated actorUid + expectedVersion.
 */
export function computeActionFingerprint(
  actorUid: string,
  cmd: MatchActionCommandDTO,
): string {
  const actionObj = cmd.action as Record<string, unknown>;
  const sortedAction: Record<string, unknown> = {};
  for (const key of Object.keys(actionObj).sort()) {
    sortedAction[key] = actionObj[key];
  }
  const canonical = [
    "v1",
    cmd.matchId,
    actorUid,
    cmd.gameId,
    String(cmd.expectedVersion),
    JSON.stringify(sortedAction),
  ].join("|");
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export function buildMatchEndedEventId(matchId: string, recipientUid: string): string {
  return `match-ended:${matchId}:${recipientUid}`;
}

/** Embedded key inside authoritative `ServerRoomRecord.idempotencyRecords`. */
export function buildEmbeddedIdempotencyKey(
  matchId: string,
  actorUid: string,
  idempotencyKey: string,
): string {
  return `${matchId}:${actorUid}:${idempotencyKey}`;
}
