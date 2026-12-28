import { Inject, Injectable, type OnModuleDestroy } from "@nestjs/common";
import type { MatchEndedDeliveryEnvelopeDTO } from "@duoverse/contracts";
import { APP_ENV } from "../config/config.module";
import type { AppEnv } from "../config/env.schema";
import { GamesService } from "../games/games.service";
import type { MatchEndedOutboxItem } from "../games/games.types";
import { StructuredLoggerService } from "../observability/structured-logger.service";
import {
  OUTBOX_LEASE_MS,
  OUTBOX_MAX_ATTEMPTS,
  OUTBOX_OFFLINE_RETRY_MS,
  OUTBOX_POLL_INTERVAL_MS,
} from "./realtime.constants";

/**
 * Attempts to push a delivery envelope to active client sockets for `recipientUid`.
 * Returns `true` strictly when an emit was attempted to ≥1 connected socket — NOT proof of receipt!
 */
export type OutboxDeliveryFn = (
  recipientUid: string,
  envelope: MatchEndedDeliveryEnvelopeDTO,
) => Promise<boolean>;

/**
 * Unified durable PostgreSQL outbox relay for `match:ended` events.
 * - Single delivery-attempt lifecycle for polling, fast-path emits, and reconnect replay.
 * - Generates a fresh `deliveryAttemptId` (separate from internal `lease_token`) on every claim.
 * - NEVER calls `markOutboxDelivered()` on socket emit. Rows remain `processing` until an
 *   authenticated `match:ended_ack` arrives or the lease expires and retries automatically.
 * - Safe across multiple NestJS instances via `FOR UPDATE SKIP LOCKED`.
 */
@Injectable()
export class OutboxRelayService implements OnModuleDestroy {
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private isPolling = false;
  private deliver: OutboxDeliveryFn | null = null;

  constructor(
    @Inject(APP_ENV) private readonly env: AppEnv,
    private readonly gamesService: GamesService,
    private readonly logger: StructuredLoggerService,
  ) {}

  start(deliver: OutboxDeliveryFn): void {
    this.deliver = deliver;
    if (this.env.NODE_ENV === "test" || this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      void this.pollOnce();
    }, OUTBOX_POLL_INTERVAL_MS);
  }

  /** Claims and dispatches one global batch of due outbox events. */
  async pollOnce(now = new Date(), batchSize = 25): Promise<{ emitted: number; retried: number }> {
    if (this.isPolling || !this.deliver) return { emitted: 0, retried: 0 };
    this.isPolling = true;
    try {
      const items = await this.gamesService.claimDueOutboxEvents(
        now,
        batchSize,
        OUTBOX_LEASE_MS,
        OUTBOX_MAX_ATTEMPTS,
      );
      return await this.dispatchClaimedItems(items, now);
    } catch (error) {
      this.logger.warn("outbox_poll_error", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      return { emitted: 0, retried: 0 };
    } finally {
      this.isPolling = false;
    }
  }

  /**
   * Unified reconnect replay path: uses the exact same lease claim, fresh `deliveryAttemptId`,
   * envelope structure, and awaiting-ACK lifecycle as `pollOnce()`.
   */
  async dispatchForRecipient(
    recipientUid: string,
    now = new Date(),
    batchSize = 20,
  ): Promise<{ emitted: number; retried: number }> {
    if (!this.deliver) return { emitted: 0, retried: 0 };
    try {
      const items = await this.gamesService.claimPendingOutboxForRecipient(
        recipientUid,
        now,
        batchSize,
        OUTBOX_LEASE_MS,
        OUTBOX_MAX_ATTEMPTS,
      );
      return await this.dispatchClaimedItems(items, now);
    } catch (error) {
      this.logger.warn("outbox_reconnect_dispatch_error", {
        recipientUid,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      return { emitted: 0, retried: 0 };
    }
  }

  private async dispatchClaimedItems(
    items: MatchEndedOutboxItem[],
    now: Date,
  ): Promise<{ emitted: number; retried: number }> {
    if (!this.deliver) return { emitted: 0, retried: 0 };
    let emitted = 0;
    let retried = 0;

    for (const item of items) {
      if (!item.leaseToken || !item.deliveryAttemptId) continue;
      const envelope: MatchEndedDeliveryEnvelopeDTO = {
        eventId: item.eventId,
        deliveryAttemptId: item.deliveryAttemptId,
        event: {
          ...item.event,
          eventId: item.eventId,
        },
      };

      try {
        const attempted = await this.deliver(item.recipientUid, envelope);
        if (attempted) {
          // Leave row in `processing` with active `leaseToken` + `deliveryAttemptId`.
          // ONLY a valid authenticated `match:ended_ack` transitions it to `delivered`.
          emitted += 1;
        } else {
          // Recipient has zero attached sockets right now — refund attempt so offline time
          // never exhausts the connected-delivery ACK retry budget. Reconnect replays immediately.
          await this.gamesService.markOutboxRetry(
            item.eventId,
            "RECIPIENT_OFFLINE",
            new Date(now.getTime() + OUTBOX_OFFLINE_RETRY_MS),
            false,
            item.leaseToken,
            true,
          );
          retried += 1;
        }
      } catch (error) {
        const backoffMs = Math.min(300_000, Math.pow(2, Math.min(item.attempts, 9)) * 1_000);
        const terminal = item.attempts >= OUTBOX_MAX_ATTEMPTS;
        const safeErr = error instanceof Error ? error.name : "DeliveryError";
        await this.gamesService.markOutboxRetry(
          item.eventId,
          safeErr,
          new Date(now.getTime() + backoffMs),
          terminal,
          item.leaseToken,
        );
        this.logger.warn("outbox_delivery_failed", {
          eventId: item.eventId,
          attempts: item.attempts,
          terminal,
          errorName: safeErr,
        });
        retried += 1;
      }
    }

    return { emitted, retried };
  }

  onModuleDestroy(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}
