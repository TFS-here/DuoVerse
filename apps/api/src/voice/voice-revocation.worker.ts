import { randomUUID } from "node:crypto";
import {
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common";
import { buildLiveKitRoomName } from "@duoverse/contracts";
import { ApiException } from "../common/api-exception";
import { VoiceRealtimeBridgeService } from "../common/voice-realtime-bridge.service";
import { REALTIME_KV_STORE, REDIS_KEYS, ROOM_TTL_SECONDS } from "../realtime/realtime.constants";
import type { RealtimeKvStore } from "../realtime/realtime.types";
import { isLiveKitNotFoundError } from "./livekit-sdk.adapter";
import { PrismaVoiceRepository } from "./prisma-voice.repository";
import {
  computeVoiceRevocationBackoffMs,
  LIVEKIT_CLIENT_PORT,
  VOICE_INTENT_CONFLICT_RETRY_MS,
  VOICE_INTENT_RECONCILE_INTERVAL_MS,
  VOICE_RESERVATION_DRAIN_RETRY_MS,
  VOICE_REVOCATION_LEASE_MS,
  VOICE_REVOCATION_MAX_ATTEMPTS,
  VOICE_REVOCATION_POLL_INTERVAL_MS,
} from "./voice.constants";
import type { LiveKitClientPort, VoiceRevocationOutboxRecord } from "./voice.types";

/**
 * Durable Voice Revocation Worker & Redis Embedded-Intent Reconciler (M13.5).
 *
 * Guarantees:
 *  - ZERO Redis `KEYS` commands anywhere: uses cursor-complete `SCAN MATCH dv:room:* COUNT 100`.
 *  - Coalesced wakeup prevents concurrent scan storms.
 *  - Embedded `voiceRevocationIntent` bridges to PostgreSQL outbox before clearing by exact `intentId`.
 *  - `all_active` fan-out uses lookup-before-mutate against `UNIQUE(parent_event_id, room_type, room_ref)`.
 *  - Child revocation strictly orders:
 *      (1) Redis `SET_MAX_LUA` epoch advance
 *      (2) Drain unexpired `voiceIssuanceReservations`
 *      (3) Targeted `removeParticipant(oldRoomName, uid, { revokeTokenTs: bigint })` for every targetUid
 *      (4) `deleteRoom(oldRoomName)` strictly after all participants removed & epoch > oldEpoch
 *      (5) Mark `completed` + metadata-only `voice_audit_events`.
 */
@Injectable()
export class VoiceRevocationWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(VoiceRevocationWorker.name);
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private reconcileTimer: ReturnType<typeof setInterval> | null = null;
  private runningTick = false;
  private tickQueued = false;
  private runningReconcile = false;
  private reconcileQueued = false;
  private started = false;

  constructor(
    private readonly repo: PrismaVoiceRepository,
    @Inject(REALTIME_KV_STORE) private readonly kv: RealtimeKvStore,
    @Inject(LIVEKIT_CLIENT_PORT) private readonly liveKit: LiveKitClientPort,
    private readonly bridge: VoiceRealtimeBridgeService,
  ) {}

  onModuleInit(): void {
    this.started = true;
    this.bridge.register({
      runSerializedRoomAdmission: async (input) => {
        try {
          return await this.repo.runInSerializedTransaction(input.resultingSeatUids, async (tx) => {
            const elig = await this.repo.checkAdmissionEligibilityUnderLocks(tx, {
              resultingSeatUids: input.resultingSeatUids,
              sessionId: input.sessionId,
              now: input.now,
            });
            if (!elig.allowed) {
              throw new ApiException({
                status:
                  elig.code === "ACCOUNT_SUSPENDED"
                    ? HttpStatus.FORBIDDEN
                    : elig.code === "ROOM_NOT_FOUND"
                      ? HttpStatus.NOT_FOUND
                      : HttpStatus.CONFLICT,
                code: elig.code,
                message: elig.message,
              });
            }
            return input.onWrite(elig.initialVoiceStatus);
          });
        } catch (err) {
          if (input.onCompensate && !(err instanceof ApiException)) {
            try {
              await input.onCompensate();
            } catch {
              // Best-effort compensation on ambiguous Redis failure
            }
          }
          throw err;
        }
      },
      onRevocationCommitted: () => {
        this.wake();
      },
      onRoomCloseIntentCommitted: () => {
        this.wakeReconcile();
      },
      onSessionRevoked: async ({ uid, now }) => {
        await this.repo.createAllActiveParent({
          eventType: "session_revoked",
          targetUid: uid,
          now,
        });
        this.wake();
      },
    });

    // Immediate startup scan + periodic polling/reconciliation
    void this.reconcileEmbeddedIntents().catch((err) => {
      this.logger.warn(`voice_intent_startup_reconcile_failed: ${String(err)}`);
    });
    this.pollTimer = setInterval(() => {
      void this.runTick().catch((err) => {
        this.logger.warn(`voice_revocation_poll_failed: ${String(err)}`);
      });
    }, VOICE_REVOCATION_POLL_INTERVAL_MS);
    this.pollTimer.unref?.();

    this.reconcileTimer = setInterval(() => {
      void this.reconcileEmbeddedIntents().catch((err) => {
        this.logger.warn(`voice_intent_reconcile_failed: ${String(err)}`);
      });
    }, VOICE_INTENT_RECONCILE_INTERVAL_MS);
    this.reconcileTimer.unref?.();
  }

  onModuleDestroy(): void {
    this.started = false;
    this.bridge.unregister();
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.reconcileTimer) {
      clearInterval(this.reconcileTimer);
      this.reconcileTimer = null;
    }
  }

  wake(): void {
    if (!this.started) return;
    if (this.runningTick) {
      this.tickQueued = true;
      return;
    }
    void this.runTick().catch((err) => {
      this.logger.warn(`voice_revocation_wake_failed: ${String(err)}`);
    });
  }

  wakeReconcile(): void {
    if (!this.started) return;
    if (this.runningReconcile) {
      this.reconcileQueued = true;
      return;
    }
    void this.reconcileEmbeddedIntents().catch((err) => {
      this.logger.warn(`voice_intent_wake_reconcile_failed: ${String(err)}`);
    });
  }

  /**
   * Cursor-complete Redis `SCAN` reconciler over `dv:room:*` (NEVER uses `KEYS`).
   * Persists every embedded `voiceRevocationIntent` to PostgreSQL outbox before clearing
   * strictly by matching `intentId`.
   */
  async reconcileEmbeddedIntents(now = new Date()): Promise<{
    scannedRooms: number;
    bridgedIntents: number;
    clearedIntents: number;
    promotedFollowups: number;
  }> {
    if (this.runningReconcile) {
      this.reconcileQueued = true;
      return { scannedRooms: 0, bridgedIntents: 0, clearedIntents: 0, promotedFollowups: 0 };
    }
    this.runningReconcile = true;
    let scannedRooms = 0;
    let bridgedIntents = 0;
    let clearedIntents = 0;
    let promotedFollowups = 0;

    try {
      const codes = await this.kv.listAllRoomCodes();
      scannedRooms = codes.length;
      for (const code of codes) {
        const res = await this.reconcileSingleRoomIntent(code, now);
        if (res.bridged) bridgedIntents += 1;
        if (res.cleared) clearedIntents += 1;
        if (res.promotedFollowup) promotedFollowups += 1;
      }
      if (bridgedIntents > 0 || promotedFollowups > 0) {
        this.wake();
      }
      return { scannedRooms, bridgedIntents, clearedIntents, promotedFollowups };
    } finally {
      this.runningReconcile = false;
      if (this.reconcileQueued && this.started) {
        this.reconcileQueued = false;
        void this.reconcileEmbeddedIntents().catch(() => {});
      }
    }
  }

  async reconcileSingleRoomIntent(
    code: string,
    now = new Date(),
  ): Promise<{ bridged: boolean; cleared: boolean; promotedFollowup: boolean }> {
    const room = await this.kv.getRoom(code);
    const intent = room?.voiceRevocationIntent;
    if (!room || !intent) {
      await this.kv.removePendingRevokeHint?.(code);
      return { bridged: false, cleared: false, promotedFollowup: false };
    }

    await this.repo.upsertRoomIntentToOutbox({
      parentEventId: intent.parentEventId ?? null,
      eventId: intent.eventId,
      eventType: intent.eventType,
      roomRef: code,
      oldEpoch: intent.oldEpoch,
      targetEpoch: intent.targetEpoch,
      targetUids: intent.targetUids,
      now,
    });

    const clearRes = await this.kv.clearRevocationIntent?.({
      code,
      expectedIntentId: intent.intentId,
      followupIntentId: randomUUID(),
      nowMs: now.getTime(),
      restoreTtlSeconds: ROOM_TTL_SECONDS,
    });

    if (clearRes?.status === "followup_intent_promoted") {
      // Immediately bridge the promoted `room_closed` follow-up intent too.
      const promoted = clearRes.intent;
      await this.repo.upsertRoomIntentToOutbox({
        parentEventId: null,
        eventId: promoted.eventId,
        eventType: promoted.eventType,
        roomRef: code,
        oldEpoch: promoted.oldEpoch,
        targetEpoch: promoted.targetEpoch,
        targetUids: promoted.targetUids,
        now,
      });
      await this.kv.clearRevocationIntent?.({
        code,
        expectedIntentId: promoted.intentId,
        followupIntentId: randomUUID(),
        nowMs: now.getTime(),
        restoreTtlSeconds: ROOM_TTL_SECONDS,
      });
      return { bridged: true, cleared: true, promotedFollowup: true };
    }

    return {
      bridged: true,
      cleared: clearRes?.status === "cleared",
      promotedFollowup: false,
    };
  }

  async runTick(now = new Date()): Promise<{
    parentsProcessed: number;
    childrenProcessed: number;
  }> {
    if (this.runningTick) {
      this.tickQueued = true;
      return { parentsProcessed: 0, childrenProcessed: 0 };
    }
    this.runningTick = true;
    let parentsProcessed = 0;
    let childrenProcessed = 0;

    try {
      const parents = await this.repo.claimDueRevocationEvents({
        limit: 10,
        leaseMs: VOICE_REVOCATION_LEASE_MS,
        now,
        roomTypeFilter: "all_active",
      });
      for (const parent of parents) {
        await this.processParentEvent(parent, now);
        parentsProcessed += 1;
      }

      const children = await this.repo.claimDueRevocationEvents({
        limit: 20,
        leaseMs: VOICE_REVOCATION_LEASE_MS,
        now,
        roomTypeFilter: "child",
      });
      for (const child of children) {
        await this.processChildEvent(child, now);
        childrenProcessed += 1;
      }

      return { parentsProcessed, childrenProcessed };
    } finally {
      this.runningTick = false;
      if (this.tickQueued && this.started) {
        this.tickQueued = false;
        void this.runTick().catch(() => {});
      }
    }
  }

  async processParentEvent(parent: VoiceRevocationOutboxRecord, now = new Date()): Promise<void> {
    if (!parent.leaseToken) return;
    if (parent.expansionComplete) {
      const completed = await this.repo.tryCompleteParent(parent.id, now);
      if (!completed) {
        await this.repo.markRevocationRetry({
          id: parent.id,
          leaseToken: parent.leaseToken,
          incrementAttempts: false,
          nextAttemptAt: new Date(now.getTime() + 1_000),
          errorMessage: "WAITING_ON_CHILDREN",
          maxAttempts: VOICE_REVOCATION_MAX_ATTEMPTS,
        });
      }
      return;
    }

    try {
      // 1. Discover active Duos for single-user parents only (`player_blocked` already links its Duo child atomically in PG).
      if (parent.eventType !== "player_blocked" && parent.targetUids.length === 1) {
        const duoIds = await this.repo.findActiveDuoIdsForUser(parent.targetUids[0]!);
        for (const duoId of duoIds) {
          const existing = await this.repo.lookupExistingChild(parent.id, "duo", duoId);
          if (existing) continue;
          await this.repo.createDuoChildForParentAtomic({
            parentEventId: parent.id,
            eventType: parent.eventType as
              | "duo_ended"
              | "player_blocked"
              | "account_suspended"
              | "voice_restricted",
            duoId,
            now,
          });
        }
      }

      // 2. Cursor-complete Redis `SCAN` across ALL `dv:room:*` records (NEVER `KEYS`).
      let deferredDueToConflict = false;
      let cursor = "0";
      do {
        const batch = await this.kv.scanRoomCodesBatch(cursor, 100);
        cursor = batch.nextCursor;
        for (const code of batch.codes) {
          const room = await this.kv.getRoom(code);
          if (!room) continue;

          // Match exact target set: single-user events match if uid seated; `player_blocked` requires BOTH seated.
          const seatedUids = room.slots
            .map((s) => s?.player.uid)
            .filter((u): u is string => Boolean(u));
          const allTargetsSeated =
            parent.targetUids.length > 0 &&
            parent.targetUids.every((u) => seatedUids.includes(u));
          if (!allTargetsSeated) continue;

          // Lookup-before-mutate: if a child for (parent.id, 'room', code) already exists, never bump epoch again!
          const existingChild = await this.repo.lookupExistingChild(parent.id, "room", code);
          if (existingChild) {
            if (room.voiceRevocationIntent?.parentEventId === parent.id) {
              await this.kv.clearRevocationIntent?.({
                code,
                expectedIntentId: room.voiceRevocationIntent.intentId,
                followupIntentId: randomUUID(),
                nowMs: now.getTime(),
                restoreTtlSeconds: ROOM_TTL_SECONDS,
              });
            }
            continue;
          }

          const revokeRes = await this.kv.revokeRoomVoiceOnly?.({
            code,
            intentId: randomUUID(),
            eventType: parent.eventType,
            parentEventId: parent.id,
            targetUids: parent.targetUids,
            nowMs: now.getTime(),
          });

          if (!revokeRes || revokeRes.status === "not_found" || revokeRes.status === "seat_mismatch") {
            continue;
          }
          if (revokeRes.status === "intent_conflict") {
            // Reconcile the blocking intent first, then defer this parent without setting expansion_complete!
            await this.reconcileSingleRoomIntent(code, now);
            deferredDueToConflict = true;
            continue;
          }
          if (revokeRes.status === "record_too_large" || revokeRes.status === "invalid_input") {
            deferredDueToConflict = true;
            this.logger.error(`voice_parent_room_revoke_error code=${code} status=${revokeRes.status}`);
            continue;
          }

          const intent = revokeRes.intent;
          await this.repo.upsertRoomIntentToOutbox({
            parentEventId: parent.id,
            eventId: intent.eventId,
            eventType: intent.eventType,
            roomRef: code,
            oldEpoch: intent.oldEpoch,
            targetEpoch: intent.targetEpoch,
            targetUids: intent.targetUids,
            now,
          });

          await this.kv.clearRevocationIntent?.({
            code,
            expectedIntentId: intent.intentId,
            followupIntentId: randomUUID(),
            nowMs: now.getTime(),
            restoreTtlSeconds: ROOM_TTL_SECONDS,
          });
        }
      } while (cursor !== "0");

      if (deferredDueToConflict) {
        await this.repo.markRevocationRetry({
          id: parent.id,
          leaseToken: parent.leaseToken,
          incrementAttempts: false,
          nextAttemptAt: new Date(now.getTime() + VOICE_INTENT_CONFLICT_RETRY_MS),
          errorMessage: "INTENT_CONFLICT_DEFERRED",
          maxAttempts: VOICE_REVOCATION_MAX_ATTEMPTS,
        });
        return;
      }

      await this.repo.markParentExpansionComplete(parent.id, parent.leaseToken, now);
    } catch (err) {
      const status = await this.repo.markRevocationRetry({
        id: parent.id,
        leaseToken: parent.leaseToken,
        incrementAttempts: true,
        nextAttemptAt: new Date(now.getTime() + computeVoiceRevocationBackoffMs(parent.attempts + 1)),
        errorMessage: err instanceof Error ? err.message : String(err),
        maxAttempts: VOICE_REVOCATION_MAX_ATTEMPTS,
      });
      if (status === "failed") {
        this.logger.error(`voice_revocation_exhausted eventId=${parent.eventId} type=all_active`);
      }
    }
  }

  async processChildEvent(event: VoiceRevocationOutboxRecord, now = new Date()): Promise<void> {
    if (!event.leaseToken) return;
    if (event.roomType === "all_active") return;

    try {
      // Step 1: Guarantee active epoch in Redis is >= targetEpoch via monotonic SET_MAX_LUA.
      if (event.roomType === "duo") {
        await this.kv.setMaxEpoch?.(REDIS_KEYS.voiceDuoEpoch(event.roomRef), event.targetEpoch);
      }

      // Step 2: Drain unexpired issuance reservations on game rooms before removing participants.
      if (event.roomType === "room") {
        const room = await this.kv.getRoom(event.roomRef);
        const nowMs = now.getTime();
        const hasLiveReservation = Object.values(room?.voiceIssuanceReservations ?? {}).some(
          (r) => r && r.expiresAtMs > nowMs,
        );
        if (hasLiveReservation) {
          await this.repo.markRevocationRetry({
            id: event.id,
            leaseToken: event.leaseToken,
            incrementAttempts: false,
            nextAttemptAt: new Date(nowMs + VOICE_RESERVATION_DRAIN_RETRY_MS),
            errorMessage: "DRAINING_ISSUANCE_RESERVATIONS",
            maxAttempts: VOICE_REVOCATION_MAX_ATTEMPTS,
          });
          return;
        }
      }

      const oldRoomName = buildLiveKitRoomName(event.roomType, event.roomRef, event.oldEpoch);
      const revokeTs = BigInt(Math.floor(now.getTime() / 1_000));
      const removedSet = new Set(event.removedUids);

      // Step 3: Targeted removeParticipant(..., { revokeTokenTs: bigint }) for each pending targetUid.
      if (this.liveKit.isConfigured) {
        const pendingTargets = event.targetUids.filter((u) => !removedSet.has(u));
        for (const uid of pendingTargets) {
          try {
            await this.liveKit.removeParticipant({
              room: oldRoomName,
              identity: uid,
              revokeTokenTs: revokeTs,
            });
            removedSet.add(uid);
            await this.repo.markParticipantRemoved(event.id, event.leaseToken, uid);
          } catch (err) {
            if (isLiveKitNotFoundError(err)) {
              removedSet.add(uid);
              await this.repo.markParticipantRemoved(event.id, event.leaseToken, uid);
            } else {
              this.logger.warn(
                `voice_remove_participant_failures eventId=${event.eventId} room=${oldRoomName} uid=${uid}`,
              );
              throw err;
            }
          }
        }

        // Step 4: deleteRoom(oldRoomName) strictly ONLY after all targetUids removed AND epoch > oldEpoch.
        const allRemoved = event.targetUids.every((u) => removedSet.has(u));
        if (!allRemoved) {
          throw new Error("INCOMPLETE_PARTICIPANT_REMOVAL");
        }
        if (event.targetEpoch <= event.oldEpoch) {
          throw new Error("EPOCH_NOT_ADVANCED");
        }

        try {
          await this.liveKit.deleteRoom(oldRoomName);
        } catch (err) {
          if (!isLiveKitNotFoundError(err)) {
            throw err;
          }
        }
      }

      // Step 5: Mark completed + audit log (metadata only, zero secrets/tokens).
      const completed = await this.repo.markRevocationCompleted(event.id, event.leaseToken, now);
      if (completed) {
        await this.repo.recordVoiceAuditEvent({
          actorUid: event.targetUids[0] ?? "system",
          roomType: event.roomType,
          roomRef: event.roomRef,
          roomEpoch: event.targetEpoch,
          eventType: "participant_removed",
          requestId: event.eventId.slice(0, 64),
          metadata: {
            revocationEventType: event.eventType,
            oldEpoch: event.oldEpoch,
            targetEpoch: event.targetEpoch,
            removedCount: removedSet.size,
            liveKitConfigured: this.liveKit.isConfigured,
          },
          createdAt: now,
        });

        if (event.parentEventId) {
          await this.repo.tryCompleteParent(event.parentEventId, now);
        }
      }
    } catch (err) {
      const status = await this.repo.markRevocationRetry({
        id: event.id,
        leaseToken: event.leaseToken,
        incrementAttempts: true,
        nextAttemptAt: new Date(now.getTime() + computeVoiceRevocationBackoffMs(event.attempts + 1)),
        errorMessage: err instanceof Error ? err.message : String(err),
        maxAttempts: VOICE_REVOCATION_MAX_ATTEMPTS,
      });
      if (status === "failed") {
        this.logger.error(
          `voice_revocation_exhausted eventId=${event.eventId} roomType=${event.roomType} roomRef=${event.roomRef}`,
        );
      }
    }
  }
}
