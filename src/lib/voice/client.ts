/**
 * Voice client contract prepared for future LiveKit integration.
 *
 * Conflict note from audit:
 * The UI/UX specification suggests raw WebRTC mesh signaling (`voice:signal`),
 * whereas our approved backend stack uses LiveKit. This adapter abstracts
 * voice sessions behind token-based join/leave and mute/deafen controls so
 * UI components never depend on a specific transport.
 *
 * No live microphone capture or audio transmission occurs in Milestone 0/1.
 */

export interface VoiceJoinRequest {
  partyId: string;
  /** Future short-lived LiveKit token issued by NestJS. */
  token?: string;
}

export interface VoiceClientAdapter {
  readonly isMock: boolean;
  join(req: VoiceJoinRequest): Promise<void>;
  leave(): Promise<void>;
  setMuted(muted: boolean): Promise<void>;
  setDeafened(deafened: boolean): Promise<void>;
}

export function createMockVoiceAdapter(): VoiceClientAdapter {
  return {
    isMock: true,
    async join() {
      // Mock state only — no mic permission requested in M1.
    },
    async leave() {
      // Mock state only.
    },
    async setMuted() {
      // Mock state only.
    },
    async setDeafened() {
      // Mock state only.
    },
  };
}
