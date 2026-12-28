export const SOCIAL_REPOSITORY = Symbol("SOCIAL_REPOSITORY");

export const DUO_COOLDOWN_MS = 24 * 60 * 60 * 1_000; // 24 hours (server UTC clock)
export const REPORT_DEDUPE_WINDOW_MS = 10 * 60 * 1_000; // 10 minutes
export const DEFAULT_PAGE_LIMIT = 20;
export const MAX_PAGE_LIMIT = 50;

export const SOCIAL_RATE_LIMITS = {
  search: { limit: 30, windowSeconds: 60 },
  friendRequest: { limit: 20, windowSeconds: 3600 },
  duoRequest: { limit: 5, windowSeconds: 86400 },
  block: { limit: 30, windowSeconds: 3600 },
  report: { limit: 10, windowSeconds: 86400 },
} as const;

export function orderUidPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

export function clampPageLimit(limit?: number): number {
  if (typeof limit !== "number" || !Number.isFinite(limit)) return DEFAULT_PAGE_LIMIT;
  return Math.max(1, Math.min(MAX_PAGE_LIMIT, Math.floor(limit)));
}

/** Consistent server UTC suspension check across search, UID lookup, and profiles. */
export function isUserCurrentlySuspended(
  user: { suspendedAt: Date | null; suspendedUntil: Date | null },
  now: Date,
): boolean {
  if (user.suspendedAt === null) return false;
  return user.suspendedUntil === null || user.suspendedUntil.getTime() > now.getTime();
}

export interface KeysetCursor {
  createdAtIso: string;
  id: string;
}

export function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ t: createdAt.toISOString(), i: id }), "utf8").toString(
    "base64url",
  );
}

export function decodeCursor(raw: string | undefined): KeysetCursor | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as {
      t?: unknown;
      i?: unknown;
    };
    if (typeof parsed.t !== "string" || typeof parsed.i !== "string") return null;
    if (Number.isNaN(Date.parse(parsed.t)) || parsed.i.length === 0) return null;
    return { createdAtIso: parsed.t, id: parsed.i };
  } catch {
    return null;
  }
}
