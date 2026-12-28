/**
 * Room code generation & validation helpers.
 * Spec rule (Stage 4): 6 characters, never uses 0, O, 1, or I.
 */

export const ROOM_CODE_LENGTH = 6;
export const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const AMBIGUOUS_ROOM_CODE_CHARS = /[01OI]/;

export function normalizeRoomCodeInput(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, ROOM_CODE_LENGTH);
}

export function validateRoomCode(code: string): string | null {
  if (code.length < ROOM_CODE_LENGTH) {
    return "Enter all 6 characters.";
  }
  if (AMBIGUOUS_ROOM_CODE_CHARS.test(code)) {
    return "Room codes never use 0, O, 1 or I. Check the code.";
  }
  return null;
}

export function generatePreviewRoomCode(): string {
  let code = "";
  for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
    const idx = Math.floor(Math.random() * ROOM_CODE_ALPHABET.length);
    code += ROOM_CODE_ALPHABET[idx] ?? "A";
  }
  return code;
}
