import { z } from "zod";
import { AMBIGUOUS_ROOM_CODE_CHARS, ROOM_CODE_LENGTH } from "@/lib/utils/room-code";

export const gameIdSchema = z.enum(["tic-tac-toe", "four-in-a-row", "memory-match"]);

export const roomCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .length(ROOM_CODE_LENGTH, "Enter all 6 characters.")
  .refine((val) => /^[A-Z0-9]+$/.test(val), "Use letters and numbers only.")
  .refine(
    (val) => !AMBIGUOUS_ROOM_CODE_CHARS.test(val),
    "Room codes never use 0, O, 1 or I. Check the code.",
  );

export type RoomCodeInput = z.infer<typeof roomCodeSchema>;
