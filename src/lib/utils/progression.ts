/**
 * Centralized XP & Level progression utilities.
 *
 * Per confirmed decision #2, follows the UI/UX specification rule:
 *   XP needed to complete level N = N × 100
 *
 * Change only this module if the progression curve is tuned later.
 */

export const XP_PER_LEVEL_MULTIPLIER = 100;

export const MATCH_XP_REWARDS = {
  win: 30,
  draw: 20,
  loss: 10,
  leave: 0,
} as const;

export function getXpRequiredForLevel(level: number): number {
  const safeLevel = Math.max(1, Math.floor(level));
  return safeLevel * XP_PER_LEVEL_MULTIPLIER;
}

export function getXpProgressPercent(xp: number, level: number): number {
  const required = getXpRequiredForLevel(level);
  if (required <= 0) return 0;
  return Math.max(0, Math.min(100, (xp / required) * 100));
}

export function formatXpFraction(xp: number, level: number): string {
  const required = getXpRequiredForLevel(level);
  return `${Math.max(0, Math.floor(xp))} / ${required} XP`;
}
