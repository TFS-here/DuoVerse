"use client";

import type { BotDifficulty } from "@duoverse/contracts";
import { create } from "zustand";
import {
  applyColumnDrop,
  createFourRematchState,
  createInitialFourState,
  forfeitFourMatch,
  type FourInARowState,
} from "@/games/four-in-a-row/engine";
import {
  createInitialMemoryState,
  createMemoryRematchState,
  flipCard,
  forfeitMemoryMatch,
  rememberRevealedCards,
  resolveMismatch,
  type MemoryFaceId,
  type MemoryMatchState,
} from "@/games/memory-match/engine";
import {
  applyMove,
  createInitialGameState,
  createRematchState,
  forfeitMatch,
  type PlayerSeat,
  type TicTacToeState,
} from "@/games/tic-tac-toe/engine";
import type { GameMode } from "@/games/registry";
import { MOCK_PLAYERS } from "@/mocks/fixtures/home";
import type { AvatarConfig, GameId, PlayerCard, RoomStatus } from "@/types";

export interface RoomChatMessage {
  id: string;
  senderName: string;
  text: string;
  isSelf: boolean;
  timestampLabel: string;
  kind?: "user" | "system";
  avatar?: AvatarConfig;
}

interface RoomSessionState {
  code: string | null;
  gameId: GameId;
  status: RoomStatus;
  mode: GameMode;
  botDifficulty: BotDifficulty;
  memoryBotKnownFaces: Record<number, MemoryFaceId>;
  hostReady: boolean;
  peer: PlayerCard | null;
  peerReady: boolean;
  countdownSeconds: number;
  chatMessages: RoomChatMessage[];
  tttState: TicTacToeState;
  fourState: FourInARowState;
  memoryState: MemoryMatchState;
  lastMoveError: string | null;
  initRoom: (code: string, gameId?: GameId, botDifficulty?: BotDifficulty) => void;
  setGameId: (gameId: GameId) => void;
  setMode: (mode: GameMode) => void;
  setBotDifficulty: (difficulty: BotDifficulty) => void;
  toggleHostReady: () => void;
  simulatePeerJoin: (peer?: PlayerCard) => void;
  togglePeerReady: () => void;
  removePeer: () => void;
  tickCountdown: () => void;
  startMatchNow: () => void;
  playTttMove: (index: number, seat: PlayerSeat) => boolean;
  playFourDrop: (col: number, seat: PlayerSeat) => boolean;
  flipMemoryCard: (index: number, seat: PlayerSeat) => boolean;
  resolveMemoryMismatch: () => void;
  forfeitMatch: (forfeitingSeat: PlayerSeat) => void;
  rematch: () => void;
  restartLocalMatch: () => void;
  returnToWaitingRoom: () => void;
  addChatMessage: (
    senderName: string,
    text: string,
    isSelf: boolean,
    opts?: { kind?: "user" | "system"; avatar?: AvatarConfig },
  ) => void;
  addPresetMessage: (senderName: string, text: string, isSelf: boolean) => void;
  leaveRoom: () => void;
}

const MATCH_FOCUS_STATUSES: ReadonlySet<RoomStatus> = new Set([
  "countdown",
  "playing",
  "reconnecting",
  "result",
]);

export function isFocusRoomStatus(status: RoomStatus): boolean {
  return MATCH_FOCUS_STATUSES.has(status);
}

function nowTimeLabel(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

function freshGameStates() {
  return {
    tttState: createInitialGameState(1),
    fourState: createInitialFourState(1),
    memoryState: createInitialMemoryState(1),
    memoryBotKnownFaces: {} as Record<number, MemoryFaceId>,
  };
}

/**
 * Ephemeral mock-backed room session store supporting all 3 Release 1 games:
 * Tic Tac Toe, Four in a Row, and Memory Match.
 * No Socket.IO server or backend authority exists in M5.
 */
export const useRoomSessionStore = create<RoomSessionState>((set, get) => ({
  code: null,
  gameId: "tic-tac-toe",
  status: "waiting",
  mode: "simulated_peer",
  botDifficulty: "medium",
  hostReady: false,
  peer: MOCK_PLAYERS.nusrat,
  peerReady: true,
  countdownSeconds: 3,
  chatMessages: [],
  ...freshGameStates(),
  lastMoveError: null,

  initRoom: (code, gameId, botDifficulty) => {
    const current = get();
    if (current.code === code) return;
    set({
      code,
      gameId: gameId ?? "tic-tac-toe",
      status: "waiting",
      mode: "simulated_peer",
      botDifficulty: botDifficulty ?? "medium",
      hostReady: false,
      peer: MOCK_PLAYERS.nusrat,
      peerReady: true,
      countdownSeconds: 3,
      chatMessages: [
        {
          id: "sys-welcome",
          senderName: "System",
          text: "Local room preview — type a message, drop an emoji, or tap a quick phrase.",
          isSelf: false,
          kind: "system",
          timestampLabel: nowTimeLabel(),
        },
      ],
      ...freshGameStates(),
      lastMoveError: null,
    });
  },

  setGameId: (gameId) =>
    set((state) => ({
      gameId,
      hostReady: false,
      status: state.status === "countdown" ? "waiting" : state.status,
      countdownSeconds: 3,
    })),

  setMode: (mode) => set({ mode }),

  setBotDifficulty: (botDifficulty) => set({ botDifficulty }),

  toggleHostReady: () =>
    set((state) => {
      const nextHostReady = !state.hostReady;
      const canStart =
        nextHostReady &&
        (state.mode === "local_2p" || (Boolean(state.peer) && state.peerReady));

      if (canStart) {
        return {
          hostReady: nextHostReady,
          status: "countdown",
          countdownSeconds: 3,
          ...freshGameStates(),
          lastMoveError: null,
        };
      }
      return {
        hostReady: nextHostReady,
        status: state.status === "countdown" ? "waiting" : state.status,
        countdownSeconds: 3,
      };
    }),

  simulatePeerJoin: (peer = MOCK_PLAYERS.nusrat) =>
    set({
      peer,
      peerReady: true,
    }),

  togglePeerReady: () =>
    set((state) => {
      if (!state.peer) return state;
      const nextPeerReady = !state.peerReady;
      const canStart =
        state.hostReady && nextPeerReady && state.mode === "simulated_peer";

      if (canStart) {
        return {
          peerReady: nextPeerReady,
          status: "countdown",
          countdownSeconds: 3,
          ...freshGameStates(),
          lastMoveError: null,
        };
      }
      return {
        peerReady: nextPeerReady,
        status: state.status === "countdown" ? "waiting" : state.status,
        countdownSeconds: 3,
      };
    }),

  removePeer: () =>
    set((state) => ({
      peer: null,
      peerReady: false,
      status: state.status === "countdown" ? "waiting" : state.status,
      countdownSeconds: 3,
    })),

  tickCountdown: () =>
    set((state) => {
      if (state.status !== "countdown") return state;
      if (state.countdownSeconds <= 1) {
        return { status: "playing", countdownSeconds: 0 };
      }
      return { countdownSeconds: state.countdownSeconds - 1 };
    }),

  startMatchNow: () =>
    set({
      status: "playing",
      countdownSeconds: 0,
      ...freshGameStates(),
      lastMoveError: null,
    }),

  playTttMove: (index, seat) => {
    const state = get();
    if (state.status !== "playing") return false;
    const result = applyMove(state.tttState, index, seat);
    if (!result.ok) {
      set({ lastMoveError: result.message });
      return false;
    }
    set({
      tttState: result.state,
      status: result.state.outcome ? "result" : "playing",
      lastMoveError: null,
    });
    return true;
  },

  playFourDrop: (col, seat) => {
    const state = get();
    if (state.status !== "playing") return false;
    const result = applyColumnDrop(state.fourState, col, seat);
    if (!result.ok) {
      set({ lastMoveError: result.message });
      return false;
    }
    set({
      fourState: result.state,
      status: result.state.outcome ? "result" : "playing",
      lastMoveError: null,
    });
    return true;
  },

  flipMemoryCard: (index, seat) => {
    const state = get();
    if (state.status !== "playing") return false;
    const result = flipCard(state.memoryState, index, seat);
    if (!result.ok) {
      set({ lastMoveError: result.message });
      return false;
    }
    set({
      memoryState: result.state,
      memoryBotKnownFaces: rememberRevealedCards(state.memoryBotKnownFaces, result.state),
      status: result.state.outcome ? "result" : "playing",
      lastMoveError: null,
    });
    return true;
  },

  resolveMemoryMismatch: () =>
    set((state) => ({
      memoryState: resolveMismatch(state.memoryState),
      lastMoveError: null,
    })),

  forfeitMatch: (forfeitingSeat) =>
    set((state) => {
      if (state.gameId === "four-in-a-row") {
        return {
          fourState: forfeitFourMatch(state.fourState, forfeitingSeat),
          status: "result",
          lastMoveError: null,
        };
      }
      if (state.gameId === "memory-match") {
        return {
          memoryState: forfeitMemoryMatch(state.memoryState, forfeitingSeat),
          status: "result",
          lastMoveError: null,
        };
      }
      return {
        tttState: forfeitMatch(state.tttState, forfeitingSeat),
        status: "result",
        lastMoveError: null,
      };
    }),

  rematch: () =>
    set((state) => {
      if (state.gameId === "four-in-a-row") {
        return {
          fourState: createFourRematchState(state.fourState.startingPlayer),
          status: "countdown",
          countdownSeconds: 3,
          lastMoveError: null,
        };
      }
      if (state.gameId === "memory-match") {
        return {
          memoryState: createMemoryRematchState(state.memoryState.startingPlayer),
          memoryBotKnownFaces: {},
          status: "countdown",
          countdownSeconds: 3,
          lastMoveError: null,
        };
      }
      return {
        tttState: createRematchState(state.tttState.startingPlayer),
        status: "countdown",
        countdownSeconds: 3,
        lastMoveError: null,
      };
    }),

  restartLocalMatch: () =>
    set((state) => {
      if (state.gameId === "four-in-a-row") {
        return {
          fourState: createInitialFourState(state.fourState.startingPlayer),
          status: "playing",
          lastMoveError: null,
        };
      }
      if (state.gameId === "memory-match") {
        return {
          memoryState: createInitialMemoryState(state.memoryState.startingPlayer),
          memoryBotKnownFaces: {},
          status: "playing",
          lastMoveError: null,
        };
      }
      return {
        tttState: createInitialGameState(state.tttState.startingPlayer),
        status: "playing",
        lastMoveError: null,
      };
    }),

  returnToWaitingRoom: () =>
    set({
      status: "waiting",
      hostReady: false,
      countdownSeconds: 3,
      lastMoveError: null,
    }),

  addChatMessage: (senderName, text, isSelf, opts) =>
    set((state) => ({
      chatMessages: [
        ...state.chatMessages.slice(-199),
        {
          id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          senderName,
          text,
          isSelf,
          kind: opts?.kind ?? "user",
          avatar: opts?.avatar,
          timestampLabel: nowTimeLabel(),
        },
      ],
    })),

  addPresetMessage: (senderName, text, isSelf) =>
    get().addChatMessage(senderName, text, isSelf, { kind: "user" }),

  leaveRoom: () =>
    set({
      code: null,
      status: "waiting",
      hostReady: false,
      countdownSeconds: 3,
      lastMoveError: null,
      ...freshGameStates(),
    }),
}));
