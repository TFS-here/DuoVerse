/**
 * Centralized XP & Level progression rules shared by server (authoritative)
 * and client (display preview).
 *
 * Confirmed product rule: XP required to complete level N = N × 100.
 */

export const XP_PER_LEVEL_MULTIPLIER = 100;

export const DAILY_BOT_XP_CAP = 150;

export type BotDifficultyLevel = "easy" | "medium" | "hard";

export const MATCH_XP_REWARDS = {
  win: 30,
  draw: 20,
  loss: 10,
  forfeit_loser: 0,
  forfeit_winner: 30,
  void: 0,
} as const;

export const BOT_XP_REWARDS = {
  easy: { win: 10, draw: 6, loss: 3, forfeit_loser: 0, forfeit_winner: 10, void: 0 },
  medium: { win: 18, draw: 10, loss: 5, forfeit_loser: 0, forfeit_winner: 18, void: 0 },
  hard: { win: 25, draw: 15, loss: 8, forfeit_loser: 0, forfeit_winner: 25, void: 0 },
} as const satisfies Record<BotDifficultyLevel, typeof MATCH_XP_REWARDS | Record<keyof typeof MATCH_XP_REWARDS, number>>;

export function computeBotMatchXp(
  difficulty: BotDifficultyLevel,
  result: keyof typeof MATCH_XP_REWARDS,
): number {
  return BOT_XP_REWARDS[difficulty][result];
}

export function getXpRequiredForLevel(level: number): number {
  const safeLevel = Math.max(1, Math.floor(level));
  return safeLevel * XP_PER_LEVEL_MULTIPLIER;
}

export function applyXpGain(
  currentLevel: number,
  currentXp: number,
  xpDelta: number,
): { level: number; xp: number; leveledUp: boolean } {
  let level = Math.max(1, Math.floor(currentLevel));
  let xp = Math.max(0, Math.floor(currentXp)) + Math.max(0, Math.floor(xpDelta));
  const startLevel = level;

  while (xp >= getXpRequiredForLevel(level)) {
    xp -= getXpRequiredForLevel(level);
    level += 1;
  }

  return { level, xp, leveledUp: level > startLevel };
}
