"use client";

import { create } from "zustand";
import type {
  GameId,
  MatchEndedEventDTO,
  MatchmakingQueueStatusDTO,
  Presence,
  RoomChatMessageDTO,
  RoomInviteDTO,
  RoomStateDTO,
} from "@duoverse/contracts";
import type { SocketConnectionStatus } from "@/lib/socket/client";

/**
 * Ephemeral live Socket.IO state store (Zustand).
 * Persistent server-owned records (match history, quests, leaderboard) live in TanStack Query.
 * Remains inert in mock mode so M0–M11 preview state is untouched.
 */
interface RealtimeState {
  connectionStatus: SocketConnectionStatus;
  presenceByUid: Record<string, Presence>;
  liveRoom: RoomStateDTO | null;
  lastSeenVersion: number;
  roomChat: RoomChatMessageDTO[];
  incomingInvite: RoomInviteDTO | null;
  matchmaking: MatchmakingQueueStatusDTO;
  matchedRoom: { code: string; gameId: GameId; opponentName: string } | null;
  lastMatchEnded: MatchEndedEventDTO | null;
  seenMatchEndedEventIds: string[];
  revokedReason: string | null;

  setConnectionStatus: (status: SocketConnectionStatus) => void;
  applyPresenceSnapshot: (items: Array<{ uid: string; presence: Presence }>) => void;
  applyPresenceUpdate: (uid: string, presence: Presence) => void;
  /** Enforces monotonic version checking: ignores stale versions and reports version gaps. */
  applyRoomState: (room: RoomStateDTO) => { applied: boolean; needsResync: boolean };
  clearLiveRoom: () => void;
  appendRoomChat: (message: RoomChatMessageDTO) => void;
  setIncomingInvite: (invite: RoomInviteDTO | null) => void;
  setMatchmakingStatus: (status: MatchmakingQueueStatusDTO) => void;
  setMatchedRoom: (
    room: { code: string; gameId: GameId; opponentName: string } | null,
  ) => void;
  setLastMatchEnded: (event: MatchEndedEventDTO | null) => void;
  /**
   * Applies a validated `match:ended` event and returns `true` iff it is newly seen.
   * Returning `false` lets callers suppress duplicate query invalidations while still ACKing.
   */
  applyMatchEndedEvent: (event: MatchEndedEventDTO) => boolean;
  setRevokedReason: (reason: string | null) => void;
}

export const useRealtimeStore = create<RealtimeState>((set, get) => ({
  connectionStatus: "mock",
  presenceByUid: {},
  liveRoom: null,
  lastSeenVersion: 0,
  roomChat: [],
  incomingInvite: null,
  matchmaking: { status: "idle" },
  matchedRoom: null,
  lastMatchEnded: null,
  seenMatchEndedEventIds: [],
  revokedReason: null,

  setConnectionStatus: (connectionStatus) => set({ connectionStatus }),

  applyPresenceSnapshot: (items) => {
    const map: Record<string, Presence> = {};
    for (const item of items) {
      map[item.uid] = item.presence;
    }
    set({ presenceByUid: map });
  },

  applyPresenceUpdate: (uid, presence) =>
    set((state) => ({
      presenceByUid: {
        ...state.presenceByUid,
        [uid]: presence,
      },
    })),

  applyRoomState: (room) => {
    const current = get();
    const sameRoom = current.liveRoom?.code === room.code;
    if (sameRoom && room.version <= current.lastSeenVersion) {
      return { applied: false, needsResync: false };
    }
    const needsResync = sameRoom && room.version > current.lastSeenVersion + 1;
    set({
      liveRoom: room,
      lastSeenVersion: room.version,
      ...(sameRoom ? {} : { roomChat: [], lastMatchEnded: null }),
    });
    return { applied: true, needsResync };
  },

  clearLiveRoom: () =>
    set({ liveRoom: null, lastSeenVersion: 0, roomChat: [], lastMatchEnded: null }),

  appendRoomChat: (message) =>
    set((state) => ({
      roomChat: [...state.roomChat.slice(-99), message],
    })),

  setIncomingInvite: (incomingInvite) => set({ incomingInvite }),

  setMatchmakingStatus: (matchmaking) => set({ matchmaking }),

  setMatchedRoom: (matchedRoom) => set({ matchedRoom }),

  applyMatchEndedEvent: (event) => {
    const state = get();
    if (event.eventId && state.seenMatchEndedEventIds.includes(event.eventId)) {
      // Deduplicate retried match:ended delivery using stable server eventId.
      return false;
    }
    set({
      lastMatchEnded: event,
      seenMatchEndedEventIds: event.eventId
        ? [...state.seenMatchEndedEventIds.slice(-49), event.eventId]
        : state.seenMatchEndedEventIds,
    });
    return true;
  },

  setLastMatchEnded: (lastMatchEnded) => {
    if (!lastMatchEnded) {
      set({ lastMatchEnded: null });
      return;
    }
    get().applyMatchEndedEvent(lastMatchEnded);
  },

  setRevokedReason: (revokedReason) => set({ revokedReason }),
}));
