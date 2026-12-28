import { randomUUID } from "node:crypto";

/**
 * Shared outbox lease, delivery-attempt, and backoff helpers (M12/M13).
 * Keeps internal worker `leaseToken` strictly separate from client-facing `deliveryAttemptId`.
 */

export const DEFAULT_OUTBOX_MAX_ATTEMPTS = 12 as const;
export const DEFAULT_OUTBOX_LEASE_MS = 15_000 as const;
export const DEFAULT_OUTBOX_MAX_BACKOFF_MS = 60_000 as const;
export const OUTBOX_OFFLINE_RETRY_MS = 60_000 as const;

export interface OutboxLeasePair {
  leaseToken: string;
  deliveryAttemptId: string;
}

export function generateOutboxLeasePair(): OutboxLeasePair {
  return {
    leaseToken: randomUUID(),
    deliveryAttemptId: randomUUID(),
  };
}

export function computeOutboxBackoffMs(
  attempts: number,
  maxBackoffMs = DEFAULT_OUTBOX_MAX_BACKOFF_MS,
): number {
  const safeAttempts = Math.max(1, Math.floor(attempts));
  return Math.min(maxBackoffMs, 1_000 * 2 ** Math.min(safeAttempts, 6));
}

export function isActiveOutboxLease(
  row: {
    status: string;
    leaseToken: string | null;
    deliveryAttemptId: string | null;
    lockedUntil: Date | null;
  },
  expectedDeliveryAttemptId: string,
  now: Date,
): boolean {
  return (
    row.status === "processing" &&
    row.leaseToken !== null &&
    row.deliveryAttemptId === expectedDeliveryAttemptId &&
    row.lockedUntil !== null &&
    row.lockedUntil.getTime() > now.getTime()
  );
}
