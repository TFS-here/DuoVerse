import { z } from "zod";
import { NonEmptyIdSchema, RoomCodeSchema } from "../common/index.ts";

/**
 * M13.5 Voice Contracts (LiveKit Cloud, Duo + eligible 2-player game rooms ONLY).
 * Zero audio data, zero secret/API key exposure.
 * Initial JWT TTL is 300s (not a guaranteed maximum connected lifetime — see Section 7B).
 */

export const VOICE_INITIAL_TOKEN_TTL_SECONDS = 300 as const;
export const VOICE_MAX_PARTICIPANTS = 2 as const;

export const VoiceRoomTypeSchema = z.enum(["duo", "room"]);
export type VoiceRoomType = z.infer<typeof VoiceRoomTypeSchema>;

export const VoiceTokenRequestSchema = z
  .object({
    roomType: VoiceRoomTypeSchema.optional(),
  })
  .strict();

export const VoiceTokenResponseSchema = z
  .object({
    url: z.string().min(1),
    token: z.string().min(1),
    roomName: NonEmptyIdSchema,
    roomType: VoiceRoomTypeSchema,
    roomRef: NonEmptyIdSchema,
    epoch: z.number().int().positive(),
    expiresInSeconds: z.literal(VOICE_INITIAL_TOKEN_TTL_SECONDS),
    startMuted: z.literal(true),
  })
  .strict();

export const VoiceRevocationReplayResponseSchema = z
  .object({
    eventId: NonEmptyIdSchema,
    status: z.enum(["pending"]),
    oldEpoch: z.number().int().nonnegative(),
    targetEpoch: z.number().int().nonnegative(),
  })
  .strict();

export function parseVoicePartyId(
  rawPartyId: string,
): { roomType: "duo"; roomRef: string } | { roomType: "room"; roomRef: string } | null {
  const trimmed = rawPartyId.trim();
  if (trimmed.startsWith("duo:")) {
    const id = trimmed.slice(4);
    const uuid = z.string().uuid().safeParse(id);
    return uuid.success ? { roomType: "duo", roomRef: uuid.data } : null;
  }
  if (trimmed.startsWith("room:")) {
    const code = RoomCodeSchema.safeParse(trimmed.slice(5));
    return code.success ? { roomType: "room", roomRef: code.data } : null;
  }
  const asRoom = RoomCodeSchema.safeParse(trimmed);
  if (asRoom.success) return { roomType: "room", roomRef: asRoom.data };
  const asUuid = z.string().uuid().safeParse(trimmed);
  if (asUuid.success) return { roomType: "duo", roomRef: asUuid.data };
  return null;
}

export function buildLiveKitRoomName(
  roomType: VoiceRoomType,
  roomRef: string,
  epoch: number,
): string {
  return `dv-${roomType}-${roomRef}-e${epoch}`;
}

export type VoiceTokenRequestDTO = z.infer<typeof VoiceTokenRequestSchema>;
export type VoiceTokenResponseDTO = z.infer<typeof VoiceTokenResponseSchema>;
export type VoiceRevocationReplayResponseDTO = z.infer<typeof VoiceRevocationReplayResponseSchema>;
