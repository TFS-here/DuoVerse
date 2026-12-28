/**
 * Centralized XP & Level progression rules shared by server (authoritative)
 * and client (display preview).
 *
 * Confirmed product rule: XP required to complete level N = N × 100.
 */

export const XP_PER_LEVEL_MULTIPLIER = 100;

export const MATCH_XP_REWARDS = {
  win: 30,
  draw: 20,
  loss: 10,
  forfeit_loser: 0,
  forfeit_winner: 30,
  void: 0,
} as const;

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
