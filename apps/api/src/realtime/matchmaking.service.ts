import { randomUUID } from "node:crypto";
import { HttpStatus, Inject, Injectable } from "@nestjs/common";
import type {
  GameId,
  MatchmakingMatchedEventDTO,
  MatchmakingQueueStatusDTO,
} from "@duoverse/contracts";
import { ApiException } from "../common/api-exception";
import { SOCIAL_REPOSITORY } from "../social/social.constants";
import type { SocialRepository } from "../social/social.types";
import {
  MATCHMAKING_SCAN_WINDOW,
  MATCHMAKING_TTL_SECONDS,
  REALTIME_KV_STORE,
} from "./realtime.constants";
import type { RealtimeKvStore, ServerRoomRecord } from "./realtime.types";
import { RoomsService } from "./rooms.service";

export interface MatchmakingResult {
  status: "queued" | "matched";
  queueStatus: MatchmakingQueueStatusDTO;
  room?: ServerRoomRecord;
  matchedEvents?: Array<{ uid: string; event: MatchmakingMatchedEventDTO }>;
}

/**
 * Atomic Redis-backed matchmaking service.
 * - Lua script scans up to 50 oldest entries (avoids HOL blocking) and supports `excludeUids`.
 * - Preserves original enqueue timestamps when re-queuing after a bidirectional block check.
 * - Prevents duplicate queue entries and active-room double booking.
 */
@Injectable()
export class MatchmakingService {
  constructor(
    @Inject(REALTIME_KV_STORE) private readonly kv: RealtimeKvStore,
    @Inject(SOCIAL_REPOSITORY) private readonly socialRepo: SocialRepository,
    private readonly roomsService: RoomsService,
  ) {}

  async joinQueue(actorUid: string, gameId: GameId, now = new Date()): Promise<MatchmakingResult> {
    const ticketId = randomUUID();
    const excludeUids: string[] = [];
    const deferredRequeues: Array<{ uid: string; ticketId: string; enqueuedAtMs: number }> = [];

    try {
      for (let attempt = 0; attempt < MATCHMAKING_SCAN_WINDOW; attempt += 1) {
        const res = await this.kv.enqueueOrMatch({
          gameId,
          uid: actorUid,
          ticketId,
          nowMs: now.getTime(),
          ttlSeconds: MATCHMAKING_TTL_SECONDS,
          excludeUids,
        });

        if (res.status === "already_in_room") {
          throw new ApiException({
            status: HttpStatus.CONFLICT,
            code: "ALREADY_IN_ROOM",
            message: "Leave your current room before entering matchmaking.",
          });
        }
        if (res.status === "already_queued") {
          throw new ApiException({
            status: HttpStatus.CONFLICT,
            code: "ALREADY_IN_MATCH",
            message: "You are already searching for a match.",
          });
        }

        if (res.status === "matched" && res.opponentUid) {
          if (await this.socialRepo.isBlockedEitherWay(actorUid, res.opponentUid)) {
            // Hold opponent aside preserving original queue timestamp, exclude from next scan.
            excludeUids.push(res.opponentUid);
            deferredRequeues.push({
              uid: res.opponentUid,
              ticketId: res.opponentTicketId ?? randomUUID(),
              enqueuedAtMs: res.opponentEnqueuedAtMs ?? now.getTime(),
            });
            continue;
          }

          let room: ServerRoomRecord;
          try {
            room = await this.roomsService.createMatchedRoom(
              actorUid,
              res.opponentUid,
              gameId,
              now,
            );
          } catch (err) {
            if (
              err instanceof ApiException &&
              (err.code === "ACCOUNT_SUSPENDED" ||
                err.code === "REVOCATION_IN_PROGRESS" ||
                err.code === "ROOM_NOT_FOUND")
            ) {
              // Preserve the unaffected waiting opponent's original queue timestamp on admission rejection.
              excludeUids.push(res.opponentUid);
              deferredRequeues.push({
                uid: res.opponentUid,
                ticketId: res.opponentTicketId ?? randomUUID(),
                enqueuedAtMs: res.opponentEnqueuedAtMs ?? now.getTime(),
              });
              continue;
            }
            throw err;
          }
          const p1 = room.slots[0]!.player;
          const p2 = room.slots[1]!.player;
          const matchedAtIso = now.toISOString();

          return {
            status: "matched",
            queueStatus: { status: "matched", gameId },
            room,
            matchedEvents: [
              {
                uid: p1.uid,
                event: { roomCode: room.code, gameId, opponent: p2, matchedAtIso },
              },
              {
                uid: p2.uid,
                event: { roomCode: room.code, gameId, opponent: p1, matchedAtIso },
              },
            ],
          };
        }

        return {
          status: "queued",
          queueStatus: {
            status: "queued",
            gameId,
            ticketId: res.ticketId ?? ticketId,
            enqueuedAtIso: now.toISOString(),
            expiresAtIso: new Date(now.getTime() + MATCHMAKING_TTL_SECONDS * 1_000).toISOString(),
          },
        };
      }

      // If every scanned candidate was blocked, enqueue actor cleanly.
      await this.kv.requeueWaitingPlayer({
        gameId,
        uid: actorUid,
        ticketId,
        enqueuedAtMs: now.getTime(),
        nowMs: now.getTime(),
        ttlSeconds: MATCHMAKING_TTL_SECONDS,
      });
      return {
        status: "queued",
        queueStatus: {
          status: "queued",
          gameId,
          ticketId,
          enqueuedAtIso: now.toISOString(),
          expiresAtIso: new Date(now.getTime() + MATCHMAKING_TTL_SECONDS * 1_000).toISOString(),
        },
      };
    } finally {
      // Restore all skipped blocked opponents with their ORIGINAL queue priority timestamps.
      for (const opp of deferredRequeues) {
        await this.kv.requeueWaitingPlayer({
          gameId,
          uid: opp.uid,
          ticketId: opp.ticketId,
          enqueuedAtMs: opp.enqueuedAtMs,
          nowMs: now.getTime(),
          ttlSeconds: MATCHMAKING_TTL_SECONDS,
        });
      }
    }
  }

  async cancelQueue(actorUid: string): Promise<{ cancelled: boolean }> {
    const res = await this.kv.cancelQueue(actorUid);
    return { cancelled: res.cancelled };
  }

  async getStatus(actorUid: string, now = new Date()): Promise<MatchmakingQueueStatusDTO> {
    const entry = await this.kv.getQueueEntry(actorUid);
    if (!entry) return { status: "idle" };
    const expiresMs = entry.enqueuedAtMs + MATCHMAKING_TTL_SECONDS * 1_000;
    if (now.getTime() >= expiresMs) {
      await this.kv.cancelQueue(actorUid);
      return { status: "timeout", gameId: entry.gameId };
    }
    return {
      status: "queued",
      gameId: entry.gameId,
      ticketId: entry.ticketId,
      enqueuedAtIso: new Date(entry.enqueuedAtMs).toISOString(),
      expiresAtIso: new Date(expiresMs).toISOString(),
    };
  }

  async sweepTimeouts(gameId: GameId, now = new Date()): Promise<string[]> {
    return this.kv.pruneStaleQueueEntries(gameId, now.getTime(), MATCHMAKING_TTL_SECONDS);
  }
}
