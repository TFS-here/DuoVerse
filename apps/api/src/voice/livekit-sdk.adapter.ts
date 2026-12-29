import { Inject, Injectable } from "@nestjs/common";
import {
  AccessToken,
  RoomServiceClient,
  TrackSource,
  WebhookReceiver,
  type VideoGrant,
} from "livekit-server-sdk";
import { APP_ENV } from "../config/config.module";
import type { AppEnv } from "../config/env.schema";
import type { LiveKitClientPort, LiveKitWebhookEventPayload } from "./voice.types";

/**
 * Exact authoritative M13 Section 7A least-privilege `VideoGrant` allowlist
 * verified against pinned `livekit-server-sdk@2.21.0` (`dist/grants.d.ts`).
 *
 * 9 required R1 capabilities + 9 explicitly denied capabilities + `destinationRoom` omitted.
 * Audio-only microphone publishing (`TrackSource.MICROPHONE`, encoded as `["microphone"]`).
 * Zero camera, screen share, data channel, recording, ingress, agent, or room admin rights.
 */
export function buildVoiceParticipantGrant(roomName: string): VideoGrant {
  return {
    // 9 Required R1 capabilities
    room: roomName,
    roomJoin: true,
    roomCreate: false,
    roomList: false,
    roomAdmin: false,
    canPublish: true,
    canPublishSources: [TrackSource.MICROPHONE],
    canPublishData: false,
    canSubscribe: true,

    // 9 Explicitly denied capabilities (and `destinationRoom` strictly omitted)
    roomRecord: false,
    ingressAdmin: false,
    agent: false,
    canManageAgentSession: false,
    canUpdateOwnMetadata: false,
    canSubscribeMetrics: false,
    canReceiveSensitiveData: [],
    hidden: false,
    recorder: false,
  };
}

export function isLiveKitNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { status?: number; code?: string | number; message?: string };
  if (e.status === 404 || e.code === "not_found" || e.code === 404) return true;
  const msg = typeof e.message === "string" ? e.message.toLowerCase() : "";
  return (
    msg.includes("participant does not exist") ||
    msg.includes("room does not exist") ||
    msg.includes("not found")
  );
}

/**
 * Production LiveKit Cloud adapter using pinned `livekit-server-sdk@2.21.0`.
 * Never logs or exposes `LIVEKIT_API_KEY` or `LIVEKIT_API_SECRET`.
 * Note: deployment MUST set `lk project update --auto-create=false`.
 */
@Injectable()
export class LiveKitSdkAdapter implements LiveKitClientPort {
  private readonly apiUrl: string;
  private readonly apiKey: string;
  private readonly apiSecret: string;
  private readonly roomService: RoomServiceClient | null;
  private readonly webhookReceiver: WebhookReceiver | null;

  constructor(@Inject(APP_ENV) env: AppEnv) {
    this.apiUrl = env.LIVEKIT_URL.trim();
    this.apiKey = env.LIVEKIT_API_KEY.trim();
    this.apiSecret = env.LIVEKIT_API_SECRET.trim();

    if (this.isConfigured) {
      const httpHost = this.apiUrl
        .replace(/^wss:\/\//i, "https://")
        .replace(/^ws:\/\//i, "http://");
      this.roomService = new RoomServiceClient(httpHost, this.apiKey, this.apiSecret);
      this.webhookReceiver = new WebhookReceiver(this.apiKey, this.apiSecret);
    } else {
      this.roomService = null;
      this.webhookReceiver = null;
    }
  }

  get isConfigured(): boolean {
    return Boolean(this.apiUrl && this.apiKey && this.apiSecret);
  }

  get publicUrl(): string {
    return this.apiUrl;
  }

  async signParticipantJwt(input: {
    identity: string;
    name: string;
    roomName: string;
    ttlSeconds: number;
  }): Promise<string> {
    if (!this.isConfigured) {
      throw new Error("LiveKit credentials are not configured.");
    }
    const token = new AccessToken(this.apiKey, this.apiSecret, {
      identity: input.identity,
      name: input.name,
      ttl: input.ttlSeconds,
    });
    token.addGrant(buildVoiceParticipantGrant(input.roomName));
    return token.toJwt();
  }

  async createRoom(input: {
    name: string;
    maxParticipants: number;
    emptyTimeout: number;
  }): Promise<void> {
    if (!this.roomService) {
      throw new Error("LiveKit RoomServiceClient is not configured.");
    }
    await this.roomService.createRoom({
      name: input.name,
      maxParticipants: input.maxParticipants,
      emptyTimeout: input.emptyTimeout,
    });
  }

  async removeParticipant(input: {
    room: string;
    identity: string;
    revokeTokenTs: bigint;
  }): Promise<void> {
    if (!this.roomService) {
      throw new Error("LiveKit RoomServiceClient is not configured.");
    }
    await this.roomService.removeParticipant(input.room, input.identity, {
      revokeTokenTs: input.revokeTokenTs,
    });
  }

  async deleteRoom(roomName: string): Promise<void> {
    if (!this.roomService) {
      throw new Error("LiveKit RoomServiceClient is not configured.");
    }
    await this.roomService.deleteRoom(roomName);
  }

  async listParticipantsCount(roomName: string): Promise<number> {
    if (!this.roomService) {
      throw new Error("LiveKit RoomServiceClient is not configured.");
    }
    try {
      const participants = await this.roomService.listParticipants(roomName);
      return participants.length;
    } catch (err) {
      if (isLiveKitNotFoundError(err)) return 0;
      throw err;
    }
  }

  async verifyWebhook(
    rawBody: string,
    authHeader: string | undefined,
  ): Promise<LiveKitWebhookEventPayload> {
    if (!this.webhookReceiver) {
      throw new Error("LiveKit WebhookReceiver is not configured.");
    }
    const event = await this.webhookReceiver.receive(rawBody, authHeader);
    return {
      event: event.event,
      room: event.room ? { name: event.room.name } : undefined,
      participant: event.participant ? { identity: event.participant.identity } : undefined,
    };
  }
}
