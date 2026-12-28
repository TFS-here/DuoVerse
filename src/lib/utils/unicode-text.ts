/**
 * Unicode-safe character utilities for nicknames, bios, and Bangla/English text.
 * Uses Intl.Segmenter when available so grapheme clusters (like Bangla matras) count naturally.
 */

export function countGraphemes(text: string): number {
  const value = text.trim();
  if (!value) return 0;

  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    let count = 0;
    for (const _ of segmenter.segment(value)) {
      void _;
      count += 1;
    }
    return count;
  }

  return Array.from(value).length;
}

/** Counts raw grapheme clusters including internal spaces (for live input counters). */
export function countRawGraphemes(text: string): number {
  if (!text) return 0;
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    let count = 0;
    for (const _ of segmenter.segment(text)) {
      void _;
      count += 1;
    }
    return count;
  }
  return Array.from(text).length;
}

/**
 * Placeholder client-side filter for obvious offensive sample tokens.
 * Real moderation and wordlists must always run on the backend server.
 */
const PLACEHOLDER_BLOCKED_TERMS = ["badword", "slur", "admin", "moderator", "duoverse official"];

export function containsPlaceholderBlockedTerm(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  return PLACEHOLDER_BLOCKED_TERMS.some((term) => normalized.includes(term));
}
