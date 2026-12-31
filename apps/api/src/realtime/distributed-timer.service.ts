import { Inject, Injectable, type OnModuleDestroy } from "@nestjs/common";
import { BOT_PLAYER_UID, type MatchEndedEventDTO, type RoomStateDTO } from "@duoverse/contracts";
import { APP_ENV } from "../config/config.module";
import type { AppEnv } from "../config/env.schema";
import { StructuredLoggerService } from "../observability/structured-logger.service";
import {
  REALTIME_KV_STORE,
  ROOM_TTL_SECONDS,
  TIMER_LEASE_MS,
  TIMER_POLL_INTERVAL_MS,
  TIMER_RECONCILE_INTERVAL_MS,
} from "./realtime.constants";
import type { DistributedTimerJob, RealtimeKvStore } from "./realtime.types";
import { RoomsService } from "./rooms.service";

export interface TimerDispatchCallbacks {
  onRoomUpdated: (dto: RoomStateDTO) => void;
  onMatchStarted: (dto: RoomStateDTO) => void;
  onMatchEnded: (events: Array<{ uid: string; event: MatchEndedEventDTO }>) => void;
}

/**
 * Multi-instance distributed timer worker backed by Redis sorted sets (`dv:timers:due`).
 * - Replaces process-local `roomTimers`, `mismatchTimers`, and `graceTimers` Maps.
 * - Claims due jobs atomically via `CLAIM_DUE_TIMERS_LUA` with a 10s lease so only ONE
 *   NestJS instance executes each job at a time.
 * - Passes `job.expectedVersion` into CAS room transitions so stale/duplicate jobs are harmless.
 * - Survives worker crashes/restarts (lease expires and another instance reclaims automatically).
 */
@Injectable()
export class DistributedTimerService implements OnModuleDestroy {
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private reconcileTimer: ReturnType<typeof setInterval> | null = null;
  private isPolling = false;
  private isReconciling = false;
  private callbacks: TimerDispatchCallbacks | null = null;

  constructor(
    @Inject(APP_ENV) private readonly env: AppEnv,
    @Inject(REALTIME_KV_STORE) private readonly kv: RealtimeKvStore,
    private readonly rooms: RoomsService,
    private readonly logger: StructuredLoggerService,
  ) {}

  start(callbacks: TimerDispatchCallbacks): void {
    this.callbacks = callbacks;
    if (this.env.NODE_ENV === "test" || this.pollTimer) return;
    // Rebuild missing derived timer-index entries immediately on startup/restart.
    void this.reconcileOnce();
    this.pollTimer = setInterval(() => {
      void this.pollOnce();
    }, TIMER_POLL_INTERVAL_MS);
    this.reconcileTimer = setInterval(() => {
      void this.reconcileOnce();
    }, TIMER_RECONCILE_INTERVAL_MS);
  }

  /**
   * Cursor-complete derived index reconciliation worker (never uses Redis KEYS):
   * Iterates ALL `dv:room:*` keys in bounded `SCAN` batches until cursor returns `"0"`.
   * Rebuilds missing derived timer-index entries from `room.timerIntents` AND restores
   * missing derived `dv:user:room:<uid>` pointers for active seated players.
   */
  async reconcileOnce(
    batchSize = 100,
  ): Promise<{ scanned: number; synced: number; skipped: number; pointersHealed: number }> {
    if (this.isReconciling) return { scanned: 0, synced: 0, skipped: 0, pointersHealed: 0 };
    this.isReconciling = true;
    let scanned = 0;
    let synced = 0;
    let skipped = 0;
    let pointersHealed = 0;
    const seen = new Set<string>();
    try {
      let cursor = "0";
      do {
        const batch = await this.kv.scanRoomCodesBatch(cursor, batchSize);
        cursor = batch.nextCursor;
        for (const code of batch.codes) {
          if (seen.has(code)) continue;
          seen.add(code);
          const room = await this.kv.getRoom(code);
          if (!room || room.status === "closed") continue;
          scanned += 1;
          const res = await this.kv.syncTimerIndexForRoom(room);
          synced += res.synced;
          skipped += res.skipped;
          for (const slot of room.slots) {
            if (!slot || slot.player.uid === BOT_PLAYER_UID) continue;
            const currentPtr = await this.kv.getUserActiveRoom(slot.player.uid);
            if (currentPtr === null) {
              await this.kv.setUserActiveRoom(slot.player.uid, room.code, ROOM_TTL_SECONDS);
              pointersHealed += 1;
            } else if (currentPtr !== room.code) {
              this.logger.warn("active_room_pointer_mismatch", {
                uid: slot.player.uid,
                pointerCode: currentPtr,
                roomCode: room.code,
              });
            }
          }
        }
      } while (cursor !== "0");
      return { scanned, synced, skipped, pointersHealed };
    } catch (error) {
      this.logger.warn("timer_index_reconcile_error", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      return { scanned, synced, skipped, pointersHealed };
    } finally {
      this.isReconciling = false;
    }
  }

  /** Claims and executes one batch of due distributed timer jobs (also callable in tests). */
  async pollOnce(now = new Date(), batchSize = 20): Promise<number> {
    if (this.isPolling) return 0;
    this.isPolling = true;
    let processed = 0;

    try {
      const jobs = await this.kv.claimDueTimers(now.getTime(), batchSize, TIMER_LEASE_MS);
      for (const job of jobs) {
        await this.executeJob(job, now);
        processed += 1;
      }
      return processed;
    } catch (error) {
      this.logger.warn("distributed_timer_poll_error", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      return processed;
    } finally {
      this.isPolling = false;
    }
  }

  private async executeJob(job: DistributedTimerJob, now: Date): Promise<void> {
    try {
      if (job.type === "countdown") {
        const started = await this.rooms.startMatchFromCountdown(
          job.roomCode,
          job.expectedVersion,
          now,
        );
        if (started && this.callbacks) {
          this.callbacks.onMatchStarted(started);
        }
      } else if (job.type === "memory_mismatch") {
        const updated = await this.rooms.resolveMismatch(
          job.roomCode,
          job.expectedVersion,
          now,
        );
        if (updated && this.callbacks) {
          this.callbacks.onRoomUpdated(updated);
        }
      } else if (job.type === "turn_timeout") {
        const outcome = await this.rooms.triggerTurnTimeout(
          job.roomCode,
          job.expectedVersion,
          now,
        );
        if (outcome && this.callbacks) {
          this.callbacks.onRoomUpdated(outcome.dto);
          if (outcome.endedEvents && outcome.endedEvents.length > 0) {
            this.callbacks.onMatchEnded(outcome.endedEvents);
          }
        }
      } else if (job.type === "disconnect_grace") {
        const outcome = await this.rooms.expireDisconnectGrace(
          job.roomCode,
          job.expectedVersion,
          now,
        );
        if (outcome && this.callbacks) {
          this.callbacks.onRoomUpdated(outcome.dto);
          if (outcome.endedEvents && outcome.endedEvents.length > 0) {
            this.callbacks.onMatchEnded(outcome.endedEvents);
          }
        }
      } else if (job.type === "bot_move") {
        const outcome = await this.rooms.executeBotMove(
          job.roomCode,
          job.expectedVersion,
          now,
        );
        if (outcome && this.callbacks) {
          this.callbacks.onRoomUpdated(outcome.dto);
          if (outcome.endedEvents && outcome.endedEvents.length > 0) {
            this.callbacks.onMatchEnded(outcome.endedEvents);
          }
        }
      }
    } finally {
      try {
        await this.kv.completeTimer(job.jobId, job.roomCode, job.type);
      } catch (error) {
        this.logger.warn("distributed_timer_complete_error", {
          jobId: job.jobId,
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
      }
    }
  }

  onModuleDestroy(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.reconcileTimer) {
      clearInterval(this.reconcileTimer);
      this.reconcileTimer = null;
    }
  }
}
