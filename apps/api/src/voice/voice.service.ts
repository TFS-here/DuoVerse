import { randomUUID } from "node:crypto";
import { HttpStatus, Inject, Injectable, Logger } from "@nestjs/common";
import {
  buildLiveKitRoomName,
  parseVoicePartyId,
  type VoiceRevocationReplayResponseDTO,
  type VoiceTokenResponseDTO,
} from "@duoverse/contracts";
import { RATE_LIMITER } from "../auth/auth.constants";
import { isScopeRestricted } from "../auth/auth.guards";
import type { AuthContext, RateLimiter } from "../auth/auth.types";
import { ApiException } from "../common/api-exception";
import { REALTIME_KV_STORE, REDIS_KEYS } from "../realtime/realtime.constants";
import type { RealtimeKvStore } from "../realtime/realtime.types";
import { isLiveKitNotFoundError } from "./livekit-sdk.adapter";
import {
  PrismaVoiceRepository,
  type VoiceUserEligibilitySnapshot,
} from "./prisma-voice.repository";
import { VoiceRevocationWorker } from "./voice-revocation.worker";
import {
  LIVEKIT_CLIENT_PORT,
  VOICE_EMPTY_TIMEOUT_SECONDS,
  VOICE_MAX_PARTICIPANTS,
  VOICE_MAX_RESERVATIONS,
  VOICE_RATE_LIMITS,
  VOICE_RESERVATION_TTL_MS,
  VOICE_TOKEN_TTL_SECONDS,
} from "./voice.constants";
import type { LiveKitClientPort } from "./voice.types";

const MAX_LOCK_UPGRADE_RETRIES = 3;

function isUserSuspended(user: VoiceUserEligibilitySnapshot, now: Date): boolean {
  return (
    user.suspendedAt !== null &&
    (user.suspendedUntil === null || user.suspendedUntil.getTime() > now.getTime())
  );
}

function sameUidSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((u) => set.has(u));
}

/**
 * Authoritative M13.5 Voice Service (LiveKit Cloud).
 *
 * Implements the single canonical three-phase `mintVoiceToken` protocol (Section 7C):
 *  - Phase A: provisional reservation (6 guards on room) / Duo PG epoch read + `SET_MAX_LUA`
 *             BEFORE calling `liveKit.createRoom()` (safe under `--auto-create=false`).
 *  - Phase B: acquire canonical `lockUidList` covering actor + all seated peers; revalidate
 *             every eligibility, block, suspension, restriction, unresolved outbox, intent,
 *             and epoch invariant; sign JWT LOCALLY while lock is held; run
 *             `finalizeVoiceIssuance` on Redis; record metadata-only audit event; commit PG.
 *  - Phase C: exact `reservationId` cleanup + conditional empty/stale LiveKit room deletion.
 */
@Injectable()
export class VoiceService {
  private readonly logger = new Logger(VoiceService.name);

  constructor(
    private readonly repo: PrismaVoiceRepository,
    @Inject(REALTIME_KV_STORE) private readonly kv: RealtimeKvStore,
    @Inject(LIVEKIT_CLIENT_PORT) private readonly liveKit: LiveKitClientPort,
    @Inject(RATE_LIMITER) private readonly rateLimiter: RateLimiter,
    private readonly worker: VoiceRevocationWorker,
  ) {}

  private async enforceRateLimit(bucket: string, key: string, limit: number, windowSeconds: number) {
    const res = await this.rateLimiter.consume(`voice:${bucket}:${key}`, limit, windowSeconds);
    if (!res.allowed) {
      throw new ApiException({
        status: HttpStatus.TOO_MANY_REQUESTS,
        code: "RATE_LIMITED",
        message: "Too many voice requests. Please slow down.",
        retryAfterSeconds: res.retryAfterSeconds,
      });
    }
  }

  private assertLiveKitConfigured(): void {
    if (!this.liveKit.isConfigured) {
      throw new ApiException({
        status: HttpStatus.SERVICE_UNAVAILABLE,
        code: "INTERNAL_ERROR",
        message: "Voice service is not configured.",
      });
    }
  }

  async mintVoiceToken(
    auth: AuthContext,
    rawPartyId: string,
    requestId: string,
    now = new Date(),
  ): Promise<VoiceTokenResponseDTO> {
    await this.enforceRateLimit(
      "mint",
      auth.user.uid,
      VOICE_RATE_LIMITS.mintToken.limit,
      VOICE_RATE_LIMITS.mintToken.windowSeconds,
    );
    this.assertLiveKitConfigured();

    const parsed = parseVoicePartyId(rawPartyId);
    if (!parsed) {
      throw new ApiException({
        status: HttpStatus.NOT_FOUND,
        code: "ROOM_NOT_FOUND",
        message: "Voice party not found.",
      });
    }

    if (parsed.roomType === "duo") {
      return this.mintDuoVoiceToken(auth, parsed.roomRef, requestId, now);
    }
    return this.mintRoomVoiceToken(auth, parsed.roomRef, requestId, now);
  }

  private async mintDuoVoiceToken(
    auth: AuthContext,
    duoId: string,
    requestId: string,
    now: Date,
  ): Promise<VoiceTokenResponseDTO> {
    const actorUid = auth.user.uid;

    // Phase A: read authoritative PostgreSQL Duo epoch + sync Redis monotonic cache BEFORE createRoom().
    const duoMeta = await this.repo.getDuoWithEpoch(duoId);
    if (!duoMeta || !duoMeta.active) {
      throw new ApiException({
        status: HttpStatus.FORBIDDEN,
        code: "VOICE_FORBIDDEN",
        message: "Active Duo membership is required for voice.",
      });
    }
    if (duoMeta.userLowUid !== actorUid && duoMeta.userHighUid !== actorUid) {
      throw new ApiException({
        status: HttpStatus.FORBIDDEN,
        code: "VOICE_FORBIDDEN",
        message: "You are not a member of this Duo.",
      });
    }

    const candidateEpoch = duoMeta.voiceEpoch;
    const syncedEpoch = await this.kv.setMaxEpoch?.(
      REDIS_KEYS.voiceDuoEpoch(duoId),
      candidateEpoch,
    );
    if (syncedEpoch !== undefined && syncedEpoch > candidateEpoch) {
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "REVOCATION_IN_PROGRESS",
        message: "Voice room epoch is rotating. Please retry.",
      });
    }

    const candidateRoomName = buildLiveKitRoomName("duo", duoId, candidateEpoch);

    // Pre-check before LiveKit side effect so ineligible/blocked/revoking pairs never trigger createRoom().
    const preUnresolved = await this.repo.hasUnresolvedRevocationNonLocking({
      roomType: "duo",
      roomRef: duoId,
      participantUids: [duoMeta.userLowUid, duoMeta.userHighUid],
    });
    if (preUnresolved) {
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "REVOCATION_IN_PROGRESS",
        message: "Voice access is temporarily paused while a security update completes.",
      });
    }

    await this.liveKit.createRoom({
      name: candidateRoomName,
      maxParticipants: VOICE_MAX_PARTICIPANTS,
      emptyTimeout: VOICE_EMPTY_TIMEOUT_SECONDS,
    });

    // Phase B: canonical pair lock -> full revalidation -> local JWT signing -> audit commit.
    let signedToken: string | null = null;
    try {
      signedToken = await this.repo.runInSerializedTransaction(
        [duoMeta.userLowUid, duoMeta.userHighUid],
        async (tx) => {
          const lockedDuo = await this.repo.txGetDuoWithEpochForUpdate(tx, duoId);
          if (!lockedDuo || !lockedDuo.active) {
            throw new ApiException({
              status: HttpStatus.FORBIDDEN,
              code: "VOICE_FORBIDDEN",
              message: "Duo is no longer active.",
            });
          }
          if (lockedDuo.voiceEpoch !== candidateEpoch) {
            throw new ApiException({
              status: HttpStatus.CONFLICT,
              code: "VERSION_CONFLICT",
              message: "Voice room rotated. Please retry.",
            });
          }
          if (
            !(await this.repo.txHasActiveDuoSlot(
              tx,
              duoId,
              lockedDuo.userLowUid,
              lockedDuo.userHighUid,
            ))
          ) {
            throw new ApiException({
              status: HttpStatus.FORBIDDEN,
              code: "VOICE_FORBIDDEN",
              message: "Duo is no longer active.",
            });
          }
          if (await this.repo.txIsBlockedPair(tx, lockedDuo.userLowUid, lockedDuo.userHighUid)) {
            throw new ApiException({
              status: HttpStatus.NOT_FOUND,
              code: "ROOM_NOT_FOUND",
              message: "Voice party not found.",
            });
          }

          const users = await this.repo.txGetUsersForVoice(tx, [
            lockedDuo.userLowUid,
            lockedDuo.userHighUid,
          ]);
          const actorUser = users.find((u) => u.uid === actorUid);
          if (!actorUser || actorUser.emailVerifiedAt === null) {
            throw new ApiException({
              status: HttpStatus.FORBIDDEN,
              code: "EMAIL_UNVERIFIED",
              message: "Verify your email address before using voice.",
            });
          }
          for (const u of users) {
            if (isUserSuspended(u, now)) {
              throw new ApiException({
                status: HttpStatus.FORBIDDEN,
                code: "ACCOUNT_SUSPENDED",
                message: "Voice access is unavailable for this party.",
              });
            }
            if (
              isScopeRestricted(
                {
                  restrictedScope: u.restrictedScope,
                  restrictedUntil: u.restrictedUntil,
                },
                "voice",
                now,
              )
            ) {
              throw new ApiException({
                status: HttpStatus.FORBIDDEN,
                code: "VOICE_RESTRICTED",
                message: "Voice chat is currently restricted.",
              });
            }
          }

          const unresolved = await this.repo.txHasUnresolvedRevocation(tx, {
            roomType: "duo",
            roomRef: duoId,
            participantUids: [lockedDuo.userLowUid, lockedDuo.userHighUid],
          });
          if (unresolved) {
            throw new ApiException({
              status: HttpStatus.CONFLICT,
              code: "REVOCATION_IN_PROGRESS",
              message: "Voice revocation is in progress. Please retry shortly.",
            });
          }

          // Sign JWT LOCALLY while holding the L1 lock + duo_relationships FOR UPDATE.
          const token = await this.liveKit.signParticipantJwt({
            identity: actorUid,
            name: actorUser.nickname ?? "Player",
            roomName: candidateRoomName,
            ttlSeconds: VOICE_TOKEN_TTL_SECONDS,
          });

          await this.repo.recordVoiceAuditEvent(
            {
              actorUid,
              roomType: "duo",
              roomRef: duoId,
              roomEpoch: candidateEpoch,
              eventType: "token_issued",
              requestId,
              metadata: {
                ttlSeconds: VOICE_TOKEN_TTL_SECONDS,
                startMuted: true,
              },
              createdAt: now,
            },
            tx,
          );

          return token;
        },
      );
    } catch (err) {
      // Phase C: best-effort cleanup of candidate room ONLY if epoch rotated or room is empty.
      await this.cleanupCandidateRoomBestEffort("duo", duoId, candidateEpoch, candidateRoomName);
      throw err;
    }

    return {
      url: this.liveKit.publicUrl,
      token: signedToken,
      roomName: candidateRoomName,
      roomType: "duo",
      roomRef: duoId,
      epoch: candidateEpoch,
      expiresInSeconds: VOICE_TOKEN_TTL_SECONDS,
      startMuted: true,
    };
  }

  private async mintRoomVoiceToken(
    auth: AuthContext,
    roomCode: string,
    requestId: string,
    now: Date,
  ): Promise<VoiceTokenResponseDTO> {
    const actorUid = auth.user.uid;
    const nowMs = now.getTime();

    for (let attempt = 0; attempt < MAX_LOCK_UPGRADE_RETRIES; attempt += 1) {
      const reservationId = randomUUID();

      // Phase A: provisional reservation BEFORE calling LiveKit createRoom().
      const reserve = await this.kv.reserveVoiceIssuance?.({
        code: roomCode,
        actorUid,
        reservationId,
        nowMs,
        ttlMs: VOICE_RESERVATION_TTL_MS,
        maxReservations: VOICE_MAX_RESERVATIONS,
      });

      if (!reserve) {
        throw new ApiException({
          status: HttpStatus.SERVICE_UNAVAILABLE,
          code: "INTERNAL_ERROR",
          message: "Voice reservation store is unavailable.",
        });
      }
      if (reserve.status !== "reserved") {
        this.throwForReservationFailure(reserve.status);
      }

      const candidateEpoch = reserve.epoch;
      const candidateRoomName = buildLiveKitRoomName("room", roomCode, candidateEpoch);
      const participantUids = [...new Set([...reserve.seatedUids, actorUid])].sort((a, b) =>
        a < b ? -1 : a > b ? 1 : 0,
      );

      let finalized = false;
      try {
        await this.liveKit.createRoom({
          name: candidateRoomName,
          maxParticipants: VOICE_MAX_PARTICIPANTS,
          emptyTimeout: VOICE_EMPTY_TIMEOUT_SECONDS,
        });

        // Phase B: canonical lockUidList -> revalidate -> local JWT sign -> finalize Redis -> PG audit commit.
        const outcome = await this.repo.runInSerializedTransaction(participantUids, async (tx) => {
          const users = await this.repo.txGetUsersForVoice(tx, participantUids);
          const actorUser = users.find((u) => u.uid === actorUid);
          if (!actorUser || actorUser.emailVerifiedAt === null) {
            throw new ApiException({
              status: HttpStatus.FORBIDDEN,
              code: "EMAIL_UNVERIFIED",
              message: "Verify your email address before using voice.",
            });
          }

          for (const u of users) {
            if (isUserSuspended(u, now)) {
              throw new ApiException({
                status: HttpStatus.FORBIDDEN,
                code: "ACCOUNT_SUSPENDED",
                message: "Voice access is unavailable for this room.",
              });
            }
            if (
              isScopeRestricted(
                {
                  restrictedScope: u.restrictedScope,
                  restrictedUntil: u.restrictedUntil,
                },
                "voice",
                now,
              )
            ) {
              throw new ApiException({
                status: HttpStatus.FORBIDDEN,
                code: "VOICE_RESTRICTED",
                message: "Voice chat is currently restricted.",
              });
            }
          }

          for (let i = 0; i < participantUids.length; i += 1) {
            for (let j = i + 1; j < participantUids.length; j += 1) {
              if (await this.repo.txIsBlockedPair(tx, participantUids[i]!, participantUids[j]!)) {
                throw new ApiException({
                  status: HttpStatus.NOT_FOUND,
                  code: "ROOM_NOT_FOUND",
                  message: "Voice party not found.",
                });
              }
            }
          }

          const unresolved = await this.repo.txHasUnresolvedRevocation(tx, {
            roomType: "room",
            roomRef: roomCode,
            participantUids,
          });
          if (unresolved) {
            throw new ApiException({
              status: HttpStatus.CONFLICT,
              code: "REVOCATION_IN_PROGRESS",
              message: "Voice revocation is in progress. Please retry shortly.",
            });
          }

          // Re-check room seats inside the lock before finalizing so lock coverage is complete.
          const currentRoom = await this.kv.getRoom(roomCode);
          if (!currentRoom || currentRoom.status === "closed") {
            throw new ApiException({
              status: HttpStatus.NOT_FOUND,
              code: "ROOM_NOT_FOUND",
              message: "Room not found or has closed.",
            });
          }
          const currentSeated = currentRoom.slots
            .map((s) => s?.player.uid)
            .filter((u): u is string => Boolean(u))
            .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

          if (!currentSeated.includes(actorUid)) {
            throw new ApiException({
              status: HttpStatus.FORBIDDEN,
              code: "VOICE_FORBIDDEN",
              message: "You are no longer seated in this room.",
            });
          }
          if (!sameUidSet(currentSeated, participantUids)) {
            return { retryWithUids: true as const };
          }

          // Sign JWT LOCALLY while holding the L1 lock.
          const token = await this.liveKit.signParticipantJwt({
            identity: actorUid,
            name: actorUser.nickname ?? "Player",
            roomName: candidateRoomName,
            ttlSeconds: VOICE_TOKEN_TTL_SECONDS,
          });

          const fin = await this.kv.finalizeVoiceIssuance?.({
            code: roomCode,
            reservationId,
            expectedEpoch: candidateEpoch,
            nowMs: Date.now(),
          });
          if (!fin || fin.status !== "committed") {
            // Discard locally signed JWT immediately — never return it!
            throw new ApiException({
              status: HttpStatus.CONFLICT,
              code: "REVOCATION_IN_PROGRESS",
              message: "Voice room changed while issuing token. Please retry.",
            });
          }
          finalized = true;

          await this.repo.recordVoiceAuditEvent(
            {
              actorUid,
              roomType: "room",
              roomRef: roomCode,
              roomEpoch: candidateEpoch,
              eventType: "token_issued",
              requestId,
              metadata: {
                ttlSeconds: VOICE_TOKEN_TTL_SECONDS,
                startMuted: true,
              },
              createdAt: now,
            },
            tx,
          );

          return { retryWithUids: false as const, token };
        });

        if (outcome.retryWithUids) {
          await this.kv.cancelVoiceReservation?.(roomCode, reservationId);
          continue;
        }

        return {
          url: this.liveKit.publicUrl,
          token: outcome.token,
          roomName: candidateRoomName,
          roomType: "room",
          roomRef: roomCode,
          epoch: candidateEpoch,
          expiresInSeconds: VOICE_TOKEN_TTL_SECONDS,
          startMuted: true,
        };
      } catch (err) {
        // Phase C: cancel ONLY our exact `reservationId`, then conditionally clean up empty/stale LiveKit room.
        if (!finalized) {
          await this.kv.cancelVoiceReservation?.(roomCode, reservationId).catch(() => {});
          await this.cleanupCandidateRoomBestEffort("room", roomCode, candidateEpoch, candidateRoomName);
        }
        throw err;
      }
    }

    throw new ApiException({
      status: HttpStatus.CONFLICT,
      code: "VERSION_CONFLICT",
      message: "Room membership changed repeatedly. Please retry.",
    });
  }

  private throwForReservationFailure(
    status: Exclude<
      Awaited<ReturnType<NonNullable<RealtimeKvStore["reserveVoiceIssuance"]>>>["status"],
      "reserved"
    >,
  ): never {
    switch (status) {
      case "not_found":
        throw new ApiException({
          status: HttpStatus.NOT_FOUND,
          code: "ROOM_NOT_FOUND",
          message: "Room not found or has closed.",
        });
      case "voice_forbidden":
        throw new ApiException({
          status: HttpStatus.FORBIDDEN,
          code: "VOICE_FORBIDDEN",
          message: "Only seated room participants can join voice.",
        });
      case "room_not_eligible":
      case "voice_revoked":
        throw new ApiException({
          status: HttpStatus.FORBIDDEN,
          code: "VOICE_FORBIDDEN",
          message: "Voice is not available for this room.",
        });
      case "voice_revocation_pending":
      case "version_conflict":
        throw new ApiException({
          status: HttpStatus.CONFLICT,
          code: "REVOCATION_IN_PROGRESS",
          message: "Voice revocation is in progress. Please retry shortly.",
        });
      case "reservation_limit":
        throw new ApiException({
          status: HttpStatus.TOO_MANY_REQUESTS,
          code: "RATE_LIMITED",
          message: "Too many concurrent voice token requests for this room.",
        });
      default:
        throw new ApiException({
          status: HttpStatus.INTERNAL_SERVER_ERROR,
          code: "INTERNAL_ERROR",
          message: "Unable to reserve voice session.",
        });
    }
  }

  private async cleanupCandidateRoomBestEffort(
    roomType: "duo" | "room",
    roomRef: string,
    candidateEpoch: number,
    roomName: string,
  ): Promise<void> {
    try {
      let epochRotated = false;
      if (roomType === "duo") {
        const duo = await this.repo.getDuoWithEpoch(roomRef);
        epochRotated = !duo || !duo.active || duo.voiceEpoch > candidateEpoch;
      } else {
        const room = await this.kv.getRoom(roomRef);
        epochRotated = !room || room.status === "closed" || (room.voiceEpoch ?? 1) > candidateEpoch;
      }
      if (epochRotated) {
        await this.liveKit.deleteRoom(roomName);
        return;
      }
      const count = await this.liveKit.listParticipantsCount(roomName);
      if (count === 0) {
        await this.liveKit.deleteRoom(roomName);
      }
    } catch (err) {
      if (!isLiveKitNotFoundError(err)) {
        this.logger.warn(`voice_candidate_cleanup_failed room=${roomName}: ${String(err)}`);
      }
    }
  }

  /**
   * Verified LiveKit Webhook receiver (exempt from CSRF/session auth, strictly HMAC-verified).
   * Reactively evicts unauthorized/stale-epoch joins with `removeParticipant(..., { revokeTokenTs })`.
   */
  async handleWebhook(
    rawBody: string,
    authHeader: string | undefined,
    requestId: string,
    now = new Date(),
  ): Promise<{ ok: true; action: "ignored" | "allowed" | "evicted" }> {
    this.assertLiveKitConfigured();
    let event;
    try {
      event = await this.liveKit.verifyWebhook(rawBody, authHeader);
    } catch {
      throw new ApiException({
        status: HttpStatus.UNAUTHORIZED,
        code: "UNAUTHENTICATED",
        message: "Invalid LiveKit webhook signature.",
      });
    }

    if (event.event !== "participant_joined") {
      return { ok: true, action: "ignored" };
    }

    const roomName = event.room?.name ?? "";
    const identity = event.participant?.identity ?? "";
    const match = /^dv-(duo|room)-(.+)-e(\d+)$/.exec(roomName);
    if (!match || !identity) {
      return { ok: true, action: "ignored" };
    }

    const roomType = match[1] as "duo" | "room";
    const roomRef = match[2]!;
    const joinedEpoch = Number(match[3]!);

    const allowed = await this.isParticipantAuthorizedForEpoch(roomType, roomRef, joinedEpoch, identity, now);
    if (allowed.ok) {
      return { ok: true, action: "allowed" };
    }

    const revokeTs = BigInt(Math.floor(now.getTime() / 1_000));
    try {
      await this.liveKit.removeParticipant({
        room: roomName,
        identity,
        revokeTokenTs: revokeTs,
      });
      if (allowed.staleEpoch) {
        await this.liveKit.deleteRoom(roomName).catch(() => {});
      }
    } catch (err) {
      if (!isLiveKitNotFoundError(err)) {
        this.logger.warn(
          `voice_webhook_eviction_failed room=${roomName} uid=${identity}: ${String(err)}`,
        );
      }
    }

    await this.repo
      .recordVoiceAuditEvent({
        actorUid: identity,
        roomType,
        roomRef,
        roomEpoch: joinedEpoch,
        eventType: "unauthorized_rejoin_blocked",
        requestId,
        metadata: { reason: allowed.reason, staleEpoch: allowed.staleEpoch },
        createdAt: now,
      })
      .catch(() => {});

    return { ok: true, action: "evicted" };
  }

  private async isParticipantAuthorizedForEpoch(
    roomType: "duo" | "room",
    roomRef: string,
    joinedEpoch: number,
    uid: string,
    now: Date,
  ): Promise<{ ok: true } | { ok: false; reason: string; staleEpoch: boolean }> {
    let participantUids: string[] = [uid];
    if (roomType === "duo") {
      const duo = await this.repo.getDuoWithEpoch(roomRef);
      if (!duo || !duo.active) return { ok: false, reason: "duo_inactive", staleEpoch: true };
      if (duo.voiceEpoch !== joinedEpoch) {
        return { ok: false, reason: "stale_epoch", staleEpoch: true };
      }
      if (duo.userLowUid !== uid && duo.userHighUid !== uid) {
        return { ok: false, reason: "not_member", staleEpoch: false };
      }
      participantUids = [duo.userLowUid, duo.userHighUid];
    } else {
      const room = await this.kv.getRoom(roomRef);
      if (!room || room.status === "closed") {
        return { ok: false, reason: "room_closed", staleEpoch: true };
      }
      if ((room.voiceEpoch ?? 1) !== joinedEpoch) {
        return { ok: false, reason: "stale_epoch", staleEpoch: true };
      }
      if ((room.voiceStatus ?? "open") !== "open" || room.voiceRevocationIntent || room.needsCloseRevocation) {
        return { ok: false, reason: "voice_revoked", staleEpoch: true };
      }
      const seated = room.slots.map((s) => s?.player.uid).filter((u): u is string => Boolean(u));
      if (!seated.includes(uid)) {
        return { ok: false, reason: "not_seated", staleEpoch: false };
      }
      participantUids = seated;
    }

    const users = await this.repo.findUsersForVoice(participantUids);
    for (const u of users) {
      if (isUserSuspended(u, now)) {
        return { ok: false, reason: "suspended", staleEpoch: false };
      }
      if (
        isScopeRestricted(
          { restrictedScope: u.restrictedScope, restrictedUntil: u.restrictedUntil },
          "voice",
          now,
        )
      ) {
        return { ok: false, reason: "voice_restricted", staleEpoch: false };
      }
    }

    if (participantUids.length >= 2) {
      for (let i = 0; i < participantUids.length; i += 1) {
        for (let j = i + 1; j < participantUids.length; j += 1) {
          if (await this.repo.isBlockedPairNonLocking(participantUids[i]!, participantUids[j]!)) {
            return { ok: false, reason: "blocked", staleEpoch: false };
          }
        }
      }
    }

    const unresolved = await this.repo.hasUnresolvedRevocationNonLocking({
      roomType,
      roomRef,
      participantUids,
    });
    if (unresolved) {
      return { ok: false, reason: "revocation_pending", staleEpoch: true };
    }

    return { ok: true };
  }

  /**
   * MFA-gated admin replay for `failed` revocations.
   * Refuses `completed` rows with HTTP 409 (`INVALID_STATE_TRANSITION`).
   */
  async replayRevocation(
    auth: AuthContext,
    eventId: string,
    requestId: string,
    now = new Date(),
  ): Promise<VoiceRevocationReplayResponseDTO> {
    await this.enforceRateLimit(
      "replay",
      auth.user.uid,
      VOICE_RATE_LIMITS.replay.limit,
      VOICE_RATE_LIMITS.replay.windowSeconds,
    );
    if (auth.user.role !== "admin" || !auth.session.mfaVerifiedAt) {
      throw new ApiException({
        status: HttpStatus.FORBIDDEN,
        code: "MFA_REQUIRED",
        message: "Admin role with verified MFA is required.",
      });
    }

    const res = await this.repo.replayFailedRevocation(eventId, now);
    if (!res.ok) {
      if (res.reason === "not_found") {
        throw new ApiException({
          status: HttpStatus.NOT_FOUND,
          code: "NOT_FOUND",
          message: "Voice revocation event not found.",
        });
      }
      throw new ApiException({
        status: HttpStatus.CONFLICT,
        code: "INVALID_STATE_TRANSITION",
        message: "Completed voice revocation events cannot be replayed.",
      });
    }

    this.logger.warn(`VOICE_REVOCATION_REPLAYED actor=${auth.user.uid} eventId=${eventId}`);
    await this.repo.recordVoiceAuditEvent({
      actorUid: auth.user.uid,
      roomType: res.record.roomType,
      roomRef: res.record.roomRef,
      roomEpoch: res.record.targetEpoch,
      eventType: "revocation_replayed",
      requestId,
      metadata: {
        eventId: res.record.eventId,
        oldEpoch: res.record.oldEpoch,
        targetEpoch: res.record.targetEpoch,
      },
      createdAt: now,
    });

    this.worker.wake();
    return {
      eventId: res.record.eventId,
      status: "pending",
      oldEpoch: res.record.oldEpoch,
      targetEpoch: res.record.targetEpoch,
    };
  }
}
