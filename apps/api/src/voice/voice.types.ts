import type {
  VoiceRevocationEventType,
  VoiceRevocationRoomType,
  VoiceRevocationStatus,
} from "@prisma/client";

export interface VoiceRevocationOutboxRecord {
  id: string;
  parentEventId: string | null;
  expansionComplete: boolean;
  eventId: string;
  eventType: VoiceRevocationEventType;
  roomType: VoiceRevocationRoomType;
  roomRef: string;
  oldEpoch: number;
  targetEpoch: number;
  targetUids: string[];
  removedUids: string[];
  status: VoiceRevocationStatus;
  attempts: number;
  nextAttemptAt: Date;
  lockedUntil: Date | null;
  leaseToken: string | null;
  lastError: string | null;
  createdAt: Date;
  completedAt: Date | null;
}

export interface LiveKitWebhookEventPayload {
  event: string;
  room?: { name?: string };
  participant?: { identity?: string };
}

export interface LiveKitClientPort {
  readonly isConfigured: boolean;
  readonly publicUrl: string;
  signParticipantJwt(input: {
    identity: string;
    name: string;
    roomName: string;
    ttlSeconds: number;
  }): Promise<string>;
  createRoom(input: {
    name: string;
    maxParticipants: number;
    emptyTimeout: number;
  }): Promise<void>;
  /**
   * Passes explicit `revokeTokenTs?: bigint` (Unix seconds within 60s of LiveKit Cloud clock).
   */
  removeParticipant(input: {
    room: string;
    identity: string;
    revokeTokenTs: bigint;
  }): Promise<void>;
  deleteRoom(roomName: string): Promise<void>;
  listParticipantsCount(roomName: string): Promise<number>;
  verifyWebhook(rawBody: string, authHeader: string | undefined): Promise<LiveKitWebhookEventPayload>;
}

export interface VoiceAuditEventInput {
  actorUid: string;
  roomType: "duo" | "room" | "all_active";
  roomRef: string;
  roomEpoch: number;
  eventType: string;
  requestId: string;
  metadata?: Record<string, unknown>;
  createdAt?: Date;
}

export interface VoiceDuoEpochInfo {
  duoId: string;
  userLowUid: string;
  userHighUid: string;
  voiceEpoch: number;
  active: boolean;
}
