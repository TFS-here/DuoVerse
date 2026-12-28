/**
 * Daily quest reset countdown utility — anchored strictly to 00:00 UTC.
 *
 * RESET POLICY & SERVER INTEGRATION BOUNDARY:
 * - Daily quests reset every day at 00:00 UTC (independent of client local timezone).
 * - Countdown values rendered here are display-only helpers based on the local clock.
 * - In production, quest assignment, match-driven progress increments, daily reset cutoffs,
 *   and XP reward grants are strictly server-authoritative (future NestJS `GET /quests`
 *   endpoint backed by PostgreSQL timestamps). Client state must never grant persistent rewards.
 */

export const DAILY_QUEST_RESET_UTC_LABEL = "00:00 UTC";

export function getUtcResetCountdown(now: Date = new Date()): string {
  const elapsedMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  const remainingMinutes = Math.max(0, 1440 - elapsedMinutes);
  const hours = Math.floor(remainingMinutes / 60);
  const minutes = remainingMinutes % 60;
  return `${hours}h ${minutes}m`;
}
