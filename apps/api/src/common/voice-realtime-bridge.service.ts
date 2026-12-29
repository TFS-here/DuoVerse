import { Injectable } from "@nestjs/common";
import type { RoomVoiceStatus } from "../realtime/realtime.types";

export interface SerializedRoomAdmissionInput<T> {
  resultingSeatUids: readonly string[];
  sessionId?: string;
  now: Date;
  /** Runs the authoritative Redis room/seat write WHILE holding `lockUidList`. */
  onWrite: (initialVoiceStatus: Extract<RoomVoiceStatus, "open" | "revoked">) => Promise<T>;
  /** Best-effort compensating cleanup when Redis fails or times out ambiguously. */
  onCompensate?: () => Promise<void>;
  /** Optional defense-in-depth post-commit hook returning the room code for mismatch checks. */
  getRoomCode?: (result: T) => string;
}

export interface VoiceBridgeHandlers {
  runSerializedRoomAdmission: <T>(input: SerializedRoomAdmissionInput<T>) => Promise<T>;
  onRevocationCommitted: () => void;
  onRoomCloseIntentCommitted: () => void;
  onSessionRevoked?: (input: { uid: string; sessionId?: string; now: Date }) => Promise<void>;
}

/**
 * Decouples AuthModule, SocialModule, RealtimeModule, and VoiceModule post-commit and
 * admission-serialization paths with zero circular NestJS DI imports.
 */
@Injectable()
export class VoiceRealtimeBridgeService {
  private handlers: VoiceBridgeHandlers | null = null;

  register(handlers: VoiceBridgeHandlers): void {
    this.handlers = handlers;
  }

  unregister(): void {
    this.handlers = null;
  }

  async runSerializedRoomAdmission<T>(input: SerializedRoomAdmissionInput<T>): Promise<T> {
    if (!this.handlers) {
      return input.onWrite("open");
    }
    return this.handlers.runSerializedRoomAdmission(input);
  }

  notifyRevocationCommitted(): void {
    this.handlers?.onRevocationCommitted();
  }

  notifyRoomCloseIntentCommitted(): void {
    this.handlers?.onRoomCloseIntentCommitted();
  }

  async notifySessionRevoked(input: { uid: string; sessionId?: string; now: Date }): Promise<void> {
    if (this.handlers?.onSessionRevoked) {
      await this.handlers.onSessionRevoked(input);
    }
  }
}
