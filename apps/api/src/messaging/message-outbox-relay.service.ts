import { Inject, Injectable, type OnModuleDestroy } from "@nestjs/common";
import type { MessageNewDeliveryEnvelopeDTO } from "@duoverse/contracts";
import { APP_ENV } from "../config/config.module";
import type { AppEnv } from "../config/env.schema";
import { StructuredLoggerService } from "../observability/structured-logger.service";
import {
  MESSAGE_OUTBOX_LEASE_MS,
  MESSAGE_OUTBOX_MAX_ATTEMPTS,
  MESSAGE_OUTBOX_OFFLINE_ERROR,
  MESSAGE_OUTBOX_OFFLINE_RETRY_MS,
  MESSAGE_OUTBOX_POLL_INTERVAL_MS,
  MESSAGING_REPOSITORY,
} from "./messaging.constants";
import type { MessageOutboxRecord, MessagingRepository } from "./messaging.types";

/**
 * Durable PostgreSQL outbox relay for `message:new` events (M13.3).
 * - Multi-instance safe claiming via `FOR UPDATE SKIP LOCKED`.
 * - Independent internal `lease_token` and client-facing `delivery_attempt_id`.
 * - Checks online socket presence STRICTLY BEFORE acquiring L1 lock.
 * - Executes pre-emit L1 -> L2 -> L3 -> L4 authorization + synchronous non-blocking
 *   `socket.emit()` inside `authorizeAndEmitMessageOutbox()` so no emit can be
 *   authorized after a block commits.
 * - Offline recipients refund their attempt so offline time never exhausts the
 *   12-attempt connected-delivery ACK budget; reconnect replays immediately.
 * - NEVER marks rows delivered on emit — only authenticated `message:delivered_ack`
 *   or `message:delivered_ack_batch` commits `delivered`.
 */
@Injectable()
export class MessageOutboxRelayService implements OnModuleDestroy {
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private isPolling = false;
  private pollQueued = false;
  private isRecipientOnline: ((uid: string) => Promise<boolean>) | null = null;
  private emitToUserSync: ((uid: string, envelope: MessageNewDeliveryEnvelopeDTO) => void) | null = null;

  constructor(
    @Inject(APP_ENV) private readonly env: AppEnv,
    @Inject(MESSAGING_REPOSITORY) private readonly repo: MessagingRepository,
    private readonly logger: StructuredLoggerService,
  ) {}

  start(deps: {
    isRecipientOnline: (uid: string) => Promise<boolean>;
    emitToUserSync: (uid: string, envelope: MessageNewDeliveryEnvelopeDTO) => void;
  }): void {
    this.isRecipientOnline = deps.isRecipientOnline;
    this.emitToUserSync = deps.emitToUserSync;
    if (this.env.NODE_ENV === "test" || this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      void this.pollOnce();
    }, MESSAGE_OUTBOX_POLL_INTERVAL_MS);
  }

  /** Claims and dispatches one global batch of due message outbox events. */
  async pollOnce(
    now = new Date(),
    batchSize = 25,
  ): Promise<{ emitted: number; retried: number; suppressed: number; skipped: number }> {
    if (!this.isRecipientOnline || !this.emitToUserSync || !this.repo.claimDueMessageOutboxEvents) {
      return { emitted: 0, retried: 0, suppressed: 0, skipped: 0 };
    }
    if (this.isPolling) {
      this.pollQueued = true;
      return { emitted: 0, retried: 0, suppressed: 0, skipped: 0 };
    }
    this.isPolling = true;
    try {
      const items = await this.repo.claimDueMessageOutboxEvents(
        now,
        batchSize,
        MESSAGE_OUTBOX_LEASE_MS,
        MESSAGE_OUTBOX_MAX_ATTEMPTS,
      );
      return await this.dispatchClaimedItems(items, now);
    } catch (error) {
      this.logger.warn("message_outbox_poll_error", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      return { emitted: 0, retried: 0, suppressed: 0, skipped: 0 };
    } finally {
      this.isPolling = false;
      if (this.pollQueued && this.env.NODE_ENV !== "test") {
        this.pollQueued = false;
        void this.pollOnce();
      }
    }
  }

  /** Unified reconnect replay path scoped strictly to `recipientUid`. */
  async dispatchForRecipient(
    recipientUid: string,
    now = new Date(),
    batchSize = 20,
  ): Promise<{ emitted: number; retried: number; suppressed: number; skipped: number }> {
    if (
      !this.isRecipientOnline ||
      !this.emitToUserSync ||
      !this.repo.claimPendingMessageOutboxForRecipient
    ) {
      return { emitted: 0, retried: 0, suppressed: 0, skipped: 0 };
    }
    try {
      const items = await this.repo.claimPendingMessageOutboxForRecipient(
        recipientUid,
        now,
        batchSize,
        MESSAGE_OUTBOX_LEASE_MS,
        MESSAGE_OUTBOX_MAX_ATTEMPTS,
      );
      return await this.dispatchClaimedItems(items, now);
    } catch (error) {
      this.logger.warn("message_outbox_reconnect_error", {
        recipientUid,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      return { emitted: 0, retried: 0, suppressed: 0, skipped: 0 };
    }
  }

  private async dispatchClaimedItems(
    items: MessageOutboxRecord[],
    now: Date,
  ): Promise<{ emitted: number; retried: number; suppressed: number; skipped: number }> {
    const isOnline = this.isRecipientOnline;
    const emitSync = this.emitToUserSync;
    const authorizeAndEmit = this.repo.authorizeAndEmitMessageOutbox?.bind(this.repo);
    const markRetry = this.repo.markMessageOutboxRetry?.bind(this.repo);
    if (!isOnline || !emitSync || !authorizeAndEmit || !markRetry) {
      return { emitted: 0, retried: 0, suppressed: 0, skipped: 0 };
    }

    let emitted = 0;
    let retried = 0;
    let suppressed = 0;
    let skipped = 0;

    for (const item of items) {
      if (!item.leaseToken || !item.deliveryAttemptId) {
        skipped += 1;
        continue;
      }

      // Check presence STRICTLY OUTSIDE L1 (never call fetchSockets() while holding advisory locks).
      let online = false;
      try {
        online = await isOnline(item.recipientUid);
      } catch (error) {
        this.logger.warn("message_outbox_presence_check_failed", {
          eventId: item.eventId,
          errorName: error instanceof Error ? error.name : "PresenceError",
        });
        await markRetry(
          item.eventId,
          "PRESENCE_CHECK_FAILED",
          new Date(now.getTime() + 5_000),
          false,
          item.leaseToken,
          true,
        );
        retried += 1;
        continue;
      }

      if (!online) {
        // Offline recipient: refund attempt so offline duration never exhausts 12 ACK attempts.
        await markRetry(
          item.eventId,
          MESSAGE_OUTBOX_OFFLINE_ERROR,
          new Date(now.getTime() + MESSAGE_OUTBOX_OFFLINE_RETRY_MS),
          false,
          item.leaseToken,
          true,
        );
        retried += 1;
        continue;
      }

      try {
        const res = await authorizeAndEmit({
          item,
          now,
          maxAttempts: MESSAGE_OUTBOX_MAX_ATTEMPTS,
          emitSync: (envelope) => emitSync(item.recipientUid, envelope),
          onPgLockEvent: (metric) => {
            this.logger.warn(metric, { eventId: item.eventId, conversationId: item.conversationId });
          },
        });
        if (res.outcome === "emitted") {
          emitted += 1;
        } else if (res.outcome === "suppressed_by_block") {
          suppressed += 1;
        } else if (res.outcome === "emit_error_retried") {
          this.logger.warn("message_outbox_emit_failed", {
            eventId: item.eventId,
            attempts: item.attempts,
            terminal: res.terminal,
            errorName: res.errorName,
          });
          retried += 1;
        } else if (res.outcome === "deferred_suspended") {
          retried += 1;
        } else if (res.outcome === "lock_timeout_deferred") {
          await markRetry(
            item.eventId,
            "LOCK_TIMEOUT",
            new Date(now.getTime() + 2_000),
            false,
            item.leaseToken,
            true,
          );
          retried += 1;
        } else {
          skipped += 1;
        }
      } catch (error) {
        const backoffMs = Math.min(300_000, Math.pow(2, Math.min(item.attempts, 9)) * 1_000);
        const terminal = item.attempts >= MESSAGE_OUTBOX_MAX_ATTEMPTS;
        const errorName = error instanceof Error ? error.name : "DeliveryError";
        await markRetry(
          item.eventId,
          errorName,
          new Date(now.getTime() + backoffMs),
          terminal,
          item.leaseToken,
        );
        this.logger.warn("message_outbox_dispatch_error", {
          eventId: item.eventId,
          attempts: item.attempts,
          terminal,
          errorName,
        });
        retried += 1;
      }
    }

    return { emitted, retried, suppressed, skipped };
  }

  onModuleDestroy(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}
