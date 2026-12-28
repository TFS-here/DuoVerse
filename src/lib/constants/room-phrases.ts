/**
 * Preset room chat phrases per Stage 5 of the UI/UX specification.
 * Free-text room chat is intentionally deferred until Milestone 8 (after moderation in M7).
 */
export const ROOM_PRESET_PHRASES = [
  "Good luck",
  "Nice move",
  "Good game",
  "One more?",
  "Give me a second.",
] as const;

export type RoomPresetPhrase = (typeof ROOM_PRESET_PHRASES)[number];
