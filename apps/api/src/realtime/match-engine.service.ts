import { randomInt, randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import {
  BOT_PLAYER_UID,
  type BotDifficulty,
  type GameId,
  type MatchActionCommandDTO,
  type MatchOutcomeDTO,
  type MatchStateDTO,
  type RoomStateDTO,
} from "@duoverse/contracts";
import {
  computeBotMatchXp,
  fourInARow,
  MATCH_XP_REWARDS,
  memoryMatch,
  type PlayerSeat,
  ticTacToe,
} from "@duoverse/game-engines";
import { MEMORY_MISMATCH_MS, TURN_DURATION_MS } from "./realtime.constants";
import type {
  InternalGameEngineState,
  ServerMatchRecord,
  ServerRoomRecord,
} from "./realtime.types";

/** Cryptographically unbiased RNG wrapper for server-side deck shuffling & fallback moves. */
function cryptoRng(): number {
  return randomInt(0, 1_000_000) / 1_000_000;
}

export type ApplyServerActionResult =
  | {
      ok: true;
      match: ServerMatchRecord;
      needsMismatchTimer: boolean;
      ended: boolean;
    }
  | {
      ok: false;
      code:
        | "MATCH_NOT_FOUND"
        | "MATCH_ALREADY_ENDED"
        | "VERSION_CONFLICT"
        | "NOT_YOUR_TURN"
        | "INVALID_MOVE"
        | "RESOLVING_MISMATCH"
        | "FORBIDDEN_ROLE";
      message: string;
    };

/**
 * Pure server-authoritative game engine coordinator.
 * - Uses canonical `@duoverse/game-engines` rules.
 * - Keeps Memory Match deck order and unrevealed faces strictly server-side.
 * - Always projects outbound state via `memoryMatch.projectPublicCards()`.
 */
@Injectable()
export class MatchEngineService {
  createInitialMatch(
    gameId: GameId,
    startingSeat: PlayerSeat = 1,
    now = new Date(),
  ): ServerMatchRecord {
    const turnDeadlineIso = new Date(now.getTime() + TURN_DURATION_MS[gameId]).toISOString();
    let engine: InternalGameEngineState;
    if (gameId === "four-in-a-row") {
      engine = { kind: "four-in-a-row", state: fourInARow.createInitialFourState(startingSeat) };
    } else if (gameId === "memory-match") {
      engine = {
        kind: "memory-match",
        state: memoryMatch.createInitialMemoryState(startingSeat, cryptoRng),
      };
    } else {
      engine = { kind: "tic-tac-toe", state: ticTacToe.createInitialGameState(startingSeat) };
    }

    return {
      id: randomUUID(),
      gameId,
      version: 1,
      startedAtIso: now.toISOString(),
      turnDeadlineIso,
      mismatchResolveAtIso: null,
      engine,
      outcome: null,
      finalized: false,
    };
  }

  getSeatForUid(room: ServerRoomRecord, uid: string): PlayerSeat | null {
    if (room.slots[0]?.player.uid === uid) return 1;
    if (room.slots[1]?.player.uid === uid) return 2;
    return null;
  }

  getUidForSeat(room: ServerRoomRecord, seat: PlayerSeat): string | null {
    return room.slots[seat - 1]?.player.uid ?? null;
  }

  getMoveCount(match: ServerMatchRecord): number {
    return match.engine.state.moveCount;
  }

  getScores(match: ServerMatchRecord): [number, number] | undefined {
    if (match.engine.kind === "memory-match") {
      return [match.engine.state.scores[0], match.engine.state.scores[1]];
    }
    return undefined;
  }

  /** Converts engine outcome into public wire-safe MatchOutcomeDTO using real player UIDs. */
  projectOutcome(room: ServerRoomRecord, match: ServerMatchRecord): MatchOutcomeDTO {
    if (match.outcome) return match.outcome;
    const raw = match.engine.state.outcome;
    if (!raw) return null;
    if (raw.type === "draw") return { type: "draw" };
    if (raw.type === "forfeit") {
      const winnerUid = this.getUidForSeat(room, raw.winner);
      return winnerUid ? { type: "forfeit", winnerUid } : { type: "void" };
    }
    const winnerUid = this.getUidForSeat(room, raw.winner);
    if (!winnerUid) return { type: "void" };
    const line = "line" in raw ? [...raw.line] : undefined;
    return {
      type: "win",
      winnerUid,
      ...(line ? { line } : {}),
    };
  }

  /**
   * Wire-safe projection of a match. Memory Match NEVER exposes hidden `face` values.
   */
  projectMatchState(room: ServerRoomRecord): MatchStateDTO | null {
    const match = room.match;
    if (!match) return null;

    const turnSeat = match.engine.state.turn;
    const turnUid = this.getUidForSeat(room, turnSeat) ?? room.hostUid;
    const outcome = this.projectOutcome(room, match);

    if (match.engine.kind === "memory-match") {
      return {
        id: match.id,
        gameId: match.gameId,
        version: room.version,
        turnUid,
        board: memoryMatch.projectPublicCards(match.engine.state),
        scores: [match.engine.state.scores[0], match.engine.state.scores[1]],
        pendingMismatch: match.engine.state.pendingMismatch,
        outcome,
      };
    }

    return {
      id: match.id,
      gameId: match.gameId,
      version: room.version,
      turnUid,
      board: [...match.engine.state.board],
      outcome,
    };
  }

  projectRoomState(room: ServerRoomRecord): RoomStateDTO {
    return {
      code: room.code,
      gameId: room.gameId,
      hostUid: room.hostUid,
      version: room.version,
      status: room.status,
      slots: [
        room.slots[0]
          ? {
              player: room.slots[0].player,
              ready: room.slots[0].ready,
              connected: room.slots[0].connected,
              wantsRematch: room.slots[0].wantsRematch,
            }
          : null,
        room.slots[1]
          ? {
              player: room.slots[1].player,
              ready: room.slots[1].ready,
              connected: room.slots[1].connected,
              wantsRematch: room.slots[1].wantsRematch,
            }
          : null,
      ],
      match: this.projectMatchState(room),
      deadlineIso: room.deadlineIso,
      ...(room.botDifficulty ? { botDifficulty: room.botDifficulty } : {}),
    };
  }

  applyAction(
    room: ServerRoomRecord,
    actorUid: string,
    cmd: MatchActionCommandDTO,
    now = new Date(),
  ): ApplyServerActionResult {
    const match = room.match;
    if (!match || match.id !== cmd.matchId) {
      return { ok: false, code: "MATCH_NOT_FOUND", message: "Active match not found." };
    }
    if (room.status !== "playing" || match.outcome || match.engine.state.outcome) {
      return { ok: false, code: "MATCH_ALREADY_ENDED", message: "This match has already ended." };
    }
    const seat = this.getSeatForUid(room, actorUid);
    if (!seat) {
      return { ok: false, code: "FORBIDDEN_ROLE", message: "You are not a player in this match." };
    }
    if (cmd.expectedVersion !== room.version) {
      return {
        ok: false,
        code: "VERSION_CONFLICT",
        message: "Game state has changed. Resynchronizing.",
      };
    }
    if (cmd.gameId !== match.gameId) {
      return { ok: false, code: "INVALID_MOVE", message: "Action does not match active game." };
    }

    // Server timer expiration guard — reject late client moves.
    if (Date.parse(match.turnDeadlineIso) <= now.getTime()) {
      return {
        ok: false,
        code: "VERSION_CONFLICT",
        message: "Turn timer expired.",
      };
    }

    const nextDeadlineIso = new Date(now.getTime() + TURN_DURATION_MS[match.gameId]).toISOString();

    if (match.engine.kind === "tic-tac-toe" && cmd.action.type === "ttt_place") {
      const res = ticTacToe.applyMove(match.engine.state, cmd.action.cell, seat);
      if (!res.ok) {
        return {
          ok: false,
          code: res.reason === "WRONG_TURN" ? "NOT_YOUR_TURN" : res.reason === "GAME_OVER" ? "MATCH_ALREADY_ENDED" : "INVALID_MOVE",
          message: res.message,
        };
      }
      const nextMatch: ServerMatchRecord = {
        ...match,
        version: match.version + 1,
        turnDeadlineIso: nextDeadlineIso,
        engine: { kind: "tic-tac-toe", state: res.state },
        outcome: null,
      };
      nextMatch.outcome = this.projectOutcome(room, nextMatch);
      return {
        ok: true,
        match: nextMatch,
        needsMismatchTimer: false,
        ended: nextMatch.outcome !== null,
      };
    }

    if (match.engine.kind === "four-in-a-row" && cmd.action.type === "four_drop") {
      const res = fourInARow.applyColumnDrop(match.engine.state, cmd.action.col, seat);
      if (!res.ok) {
        return {
          ok: false,
          code: res.reason === "WRONG_TURN" ? "NOT_YOUR_TURN" : res.reason === "GAME_OVER" ? "MATCH_ALREADY_ENDED" : "INVALID_MOVE",
          message: res.message,
        };
      }
      const nextMatch: ServerMatchRecord = {
        ...match,
        version: match.version + 1,
        turnDeadlineIso: nextDeadlineIso,
        engine: { kind: "four-in-a-row", state: res.state },
        outcome: null,
      };
      nextMatch.outcome = this.projectOutcome(room, nextMatch);
      return {
        ok: true,
        match: nextMatch,
        needsMismatchTimer: false,
        ended: nextMatch.outcome !== null,
      };
    }

    if (match.engine.kind === "memory-match" && cmd.action.type === "memory_flip") {
      const res = memoryMatch.flipCard(match.engine.state, cmd.action.index, seat);
      if (!res.ok) {
        return {
          ok: false,
          code:
            res.reason === "RESOLVING_MISMATCH"
              ? "RESOLVING_MISMATCH"
              : res.reason === "WRONG_TURN"
                ? "NOT_YOUR_TURN"
                : res.reason === "GAME_OVER"
                  ? "MATCH_ALREADY_ENDED"
                  : "INVALID_MOVE",
          message: res.message,
        };
      }
      const nextMatch: ServerMatchRecord = {
        ...match,
        version: match.version + 1,
        turnDeadlineIso: nextDeadlineIso,
        mismatchResolveAtIso: res.mismatchFound
          ? new Date(now.getTime() + MEMORY_MISMATCH_MS).toISOString()
          : null,
        engine: { kind: "memory-match", state: res.state },
        ...(room.botDifficulty
          ? { botMemory: memoryMatch.rememberRevealedCards(match.botMemory, res.state) }
          : {}),
        outcome: null,
      };
      nextMatch.outcome = this.projectOutcome(room, nextMatch);
      return {
        ok: true,
        match: nextMatch,
        needsMismatchTimer: res.mismatchFound,
        ended: nextMatch.outcome !== null,
      };
    }

    return { ok: false, code: "INVALID_MOVE", message: "Invalid action for this game." };
  }

  resolveMemoryMismatch(match: ServerMatchRecord, now = new Date()): ServerMatchRecord {
    if (match.engine.kind !== "memory-match" || !match.engine.state.pendingMismatch) {
      return match;
    }
    return {
      ...match,
      version: match.version + 1,
      mismatchResolveAtIso: null,
      turnDeadlineIso: new Date(now.getTime() + TURN_DURATION_MS["memory-match"]).toISOString(),
      engine: {
        kind: "memory-match",
        state: memoryMatch.resolveMismatch(match.engine.state),
      },
    };
  }

  /**
   * Server-side turn timeout action: applies a deterministic legal fallback move or forfeits
   * if a player stalls past their deadline.
   */
  applyTurnTimeout(room: ServerRoomRecord, now = new Date()): ServerMatchRecord | null {
    const match = room.match;
    if (!match || match.outcome || match.engine.state.outcome) return null;
    if (match.engine.kind === "memory-match" && match.engine.state.pendingMismatch) {
      return this.resolveMemoryMismatch(match, now);
    }
    const turnSeat = match.engine.state.turn;
    const nextDeadlineIso = new Date(now.getTime() + TURN_DURATION_MS[match.gameId]).toISOString();

    if (match.engine.kind === "tic-tac-toe") {
      const cell = ticTacToe.pickSimulatedMove(match.engine.state.board, turnSeat, cryptoRng);
      if (cell === null) return this.applyForfeit(room, turnSeat);
      const res = ticTacToe.applyMove(match.engine.state, cell, turnSeat);
      if (!res.ok) return null;
      const next: ServerMatchRecord = {
        ...match,
        version: match.version + 1,
        turnDeadlineIso: nextDeadlineIso,
        engine: { kind: "tic-tac-toe", state: res.state },
        outcome: null,
      };
      next.outcome = this.projectOutcome(room, next);
      return next;
    }

    if (match.engine.kind === "four-in-a-row") {
      const col = fourInARow.pickSimulatedColumn(match.engine.state.board, turnSeat, cryptoRng);
      if (col === null) return this.applyForfeit(room, turnSeat);
      const res = fourInARow.applyColumnDrop(match.engine.state, col, turnSeat);
      if (!res.ok) return null;
      const next: ServerMatchRecord = {
        ...match,
        version: match.version + 1,
        turnDeadlineIso: nextDeadlineIso,
        engine: { kind: "four-in-a-row", state: res.state },
        outcome: null,
      };
      next.outcome = this.projectOutcome(room, next);
      return next;
    }

    const cardIdx = memoryMatch.pickSimulatedCardFlip(match.engine.state, cryptoRng);
    if (cardIdx === null) return this.applyForfeit(room, turnSeat);
    const res = memoryMatch.flipCard(match.engine.state, cardIdx, turnSeat);
    if (!res.ok) return null;
    const next: ServerMatchRecord = {
      ...match,
      version: match.version + 1,
      turnDeadlineIso: nextDeadlineIso,
      mismatchResolveAtIso: res.mismatchFound
        ? new Date(now.getTime() + MEMORY_MISMATCH_MS).toISOString()
        : null,
      engine: { kind: "memory-match", state: res.state },
      ...(room.botDifficulty
        ? { botMemory: memoryMatch.rememberRevealedCards(match.botMemory, res.state) }
        : {}),
      outcome: null,
    };
    next.outcome = this.projectOutcome(room, next);
    return next;
  }

  /**
   * Executes one server-authoritative move for DuoBot when it holds the active turn.
   * Memory Match strictly uses `match.botMemory` (publicly revealed faces only).
   */
  applyBotMove(
    room: ServerRoomRecord,
    now = new Date(),
  ): { match: ServerMatchRecord; needsMismatchTimer: boolean; ended: boolean } | null {
    const difficulty = room.botDifficulty;
    const match = room.match;
    if (!difficulty || !match || room.status !== "playing" || match.outcome || match.engine.state.outcome) {
      return null;
    }
    const turnSeat = match.engine.state.turn;
    if (this.getUidForSeat(room, turnSeat) !== BOT_PLAYER_UID) return null;
    if (match.engine.kind === "memory-match" && match.engine.state.pendingMismatch) {
      return null;
    }

    const nextDeadlineIso = new Date(now.getTime() + TURN_DURATION_MS[match.gameId]).toISOString();

    if (match.engine.kind === "tic-tac-toe") {
      const cell = ticTacToe.pickBotMove(match.engine.state.board, turnSeat, difficulty, cryptoRng);
      if (cell === null) return null;
      const res = ticTacToe.applyMove(match.engine.state, cell, turnSeat);
      if (!res.ok) return null;
      const next: ServerMatchRecord = {
        ...match,
        version: match.version + 1,
        turnDeadlineIso: nextDeadlineIso,
        engine: { kind: "tic-tac-toe", state: res.state },
        outcome: null,
      };
      next.outcome = this.projectOutcome(room, next);
      return { match: next, needsMismatchTimer: false, ended: next.outcome !== null };
    }

    if (match.engine.kind === "four-in-a-row") {
      const col = fourInARow.pickBotColumn(match.engine.state.board, turnSeat, difficulty, cryptoRng);
      if (col === null) return null;
      const res = fourInARow.applyColumnDrop(match.engine.state, col, turnSeat);
      if (!res.ok) return null;
      const next: ServerMatchRecord = {
        ...match,
        version: match.version + 1,
        turnDeadlineIso: nextDeadlineIso,
        engine: { kind: "four-in-a-row", state: res.state },
        outcome: null,
      };
      next.outcome = this.projectOutcome(room, next);
      return { match: next, needsMismatchTimer: false, ended: next.outcome !== null };
    }

    const cardIdx = memoryMatch.pickBotCardFlip(
      match.engine.state,
      match.botMemory ?? {},
      difficulty,
      cryptoRng,
    );
    if (cardIdx === null) return null;
    const res = memoryMatch.flipCard(match.engine.state, cardIdx, turnSeat);
    if (!res.ok) return null;
    const next: ServerMatchRecord = {
      ...match,
      version: match.version + 1,
      turnDeadlineIso: nextDeadlineIso,
      mismatchResolveAtIso: res.mismatchFound
        ? new Date(now.getTime() + MEMORY_MISMATCH_MS).toISOString()
        : null,
      engine: { kind: "memory-match", state: res.state },
      botMemory: memoryMatch.rememberRevealedCards(match.botMemory, res.state),
      outcome: null,
    };
    next.outcome = this.projectOutcome(room, next);
    return {
      match: next,
      needsMismatchTimer: res.mismatchFound,
      ended: next.outcome !== null,
    };
  }

  applyForfeit(room: ServerRoomRecord, forfeitingSeat: PlayerSeat): ServerMatchRecord | null {
    const match = room.match;
    if (!match || match.outcome || match.engine.state.outcome) return null;
    let nextEngine: InternalGameEngineState;
    if (match.engine.kind === "four-in-a-row") {
      nextEngine = {
        kind: "four-in-a-row",
        state: fourInARow.forfeitFourMatch(match.engine.state, forfeitingSeat),
      };
    } else if (match.engine.kind === "memory-match") {
      nextEngine = {
        kind: "memory-match",
        state: memoryMatch.forfeitMemoryMatch(match.engine.state, forfeitingSeat),
      };
    } else {
      nextEngine = {
        kind: "tic-tac-toe",
        state: ticTacToe.forfeitMatch(match.engine.state, forfeitingSeat),
      };
    }
    const next: ServerMatchRecord = {
      ...match,
      version: match.version + 1,
      mismatchResolveAtIso: null,
      engine: nextEngine,
      outcome: null,
    };
    next.outcome = this.projectOutcome(room, next);
    return next;
  }

  computeXpForSeat(
    outcome: MatchOutcomeDTO,
    seatUid: string,
    moveCount: number,
    botDifficulty?: BotDifficulty,
  ): { result: "won" | "lost" | "draw" | "void"; xp: number } {
    if (!outcome || outcome.type === "void") {
      return { result: "void", xp: MATCH_XP_REWARDS.void };
    }
    // Anti-exploit guard: instant 0-move forfeit yields 0 XP to prevent win-trading spam.
    if (outcome.type === "forfeit" && moveCount === 0) {
      return { result: "void", xp: 0 };
    }
    const reward = (key: keyof typeof MATCH_XP_REWARDS) =>
      botDifficulty ? computeBotMatchXp(botDifficulty, key) : MATCH_XP_REWARDS[key];
    if (outcome.type === "draw") {
      return { result: "draw", xp: reward("draw") };
    }
    if (outcome.winnerUid === seatUid) {
      return {
        result: "won",
        xp: outcome.type === "forfeit" ? reward("forfeit_winner") : reward("win"),
      };
    }
    return {
      result: "lost",
      xp: outcome.type === "forfeit" ? reward("forfeit_loser") : reward("loss"),
    };
  }
}
