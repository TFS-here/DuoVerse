import {
  VoiceTokenResponseSchema,
  type VoiceTokenResponseDTO,
} from "@duoverse/contracts";
import { apiRequest } from "@/lib/api/client";

/**
 * Requests a short-lived (300s), least-privilege microphone-only LiveKit token
 * from the authoritative NestJS backend.
 *
 * Security:
 *  - Token is returned in JS memory only; callers must never persist it in storage.
 *  - Uses HttpOnly session cookie + X-CSRF-Token via `apiRequest`.
 */
export async function mintVoiceTokenWithApi(
  partyId: string,
  options?: { signal?: AbortSignal },
): Promise<VoiceTokenResponseDTO> {
  return apiRequest(`/api/v1/parties/${encodeURIComponent(partyId)}/voice-token`, {
    method: "POST",
    body: {},
    responseSchema: VoiceTokenResponseSchema,
    signal: options?.signal,
    requestId: crypto.randomUUID(),
  });
}
