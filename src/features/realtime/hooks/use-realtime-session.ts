"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  MatchEndedDeliveryEnvelopeSchema,
  type MatchmakingMatchedEventDTO,
  type Presence,
  type PresenceUpdateEventDTO,
  type RoomChatMessageDTO,
  type RoomInviteDTO,
  type RoomStateDTO,
} from "@duoverse/contracts";
import { isMockMode } from "@/lib/env";
import { getRealtimeSocket } from "@/lib/socket/client";
import { useRealtimeStore } from "@/stores/use-realtime-store";

const HEARTBEAT_INTERVAL_MS = 30_000;

/**
 * Manages the single live Socket.IO session lifecycle when `NEXT_PUBLIC_API_MODE=http`.
 * - Connects via HttpOnly cookie auth (zero localStorage tokens).
 * - Sends periodic presence heartbeats.
 * - Automatically sends `room:resync` on reconnect or monotonic version gap.
 * - Invalidates TanStack Query caches on `match:ended` (authoritative XP/stats/quests).
 * - Completely inert in mock mode.
 */
export function useRealtimeSession(enabled = true) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (isMockMode || !enabled) return;

    const socket = getRealtimeSocket();
    const store = useRealtimeStore.getState();

    const unsubStatus = socket.onStatusChange((status) => {
      useRealtimeStore.getState().setConnectionStatus(status);
      if (status === "connected") {
        const active = useRealtimeStore.getState().liveRoom;
        const lastSeenVersion = useRealtimeStore.getState().lastSeenVersion;
        if (active) {
          void socket
            .emitWithAck<{ code: string; lastSeenVersion: number }, { room: RoomStateDTO }>(
              "room:resync",
              { code: active.code, lastSeenVersion },
            )
            .then((ack) => {
              if (ack.ok) {
                useRealtimeStore.getState().applyRoomState(ack.data.room);
              }
            });
        }
      }
    });

    const unsubSnapshot = socket.on<{ items: Array<{ uid: string; presence: Presence }> }>(
      "presence:snapshot",
      (payload) => store.applyPresenceSnapshot(payload.items),
    );

    const unsubPresence = socket.on<PresenceUpdateEventDTO>("presence:update", (payload) => {
      useRealtimeStore.getState().applyPresenceUpdate(payload.uid, payload.presence);
    });

    const unsubRoomState = socket.on<{ room: RoomStateDTO }>("room:state", (payload) => {
      const { needsResync } = useRealtimeStore.getState().applyRoomState(payload.room);
      if (needsResync) {
        void socket
          .emitWithAck<{ code: string; lastSeenVersion: number }, { room: RoomStateDTO }>(
            "room:resync",
            {
              code: payload.room.code,
              lastSeenVersion: useRealtimeStore.getState().lastSeenVersion,
            },
          )
          .then((ack) => {
            if (ack.ok) useRealtimeStore.getState().applyRoomState(ack.data.room);
          });
      }
    });

    const unsubChat = socket.on<{ code: string; message: RoomChatMessageDTO }>(
      "room:chat_message",
      (payload) => useRealtimeStore.getState().appendRoomChat(payload.message),
    );

    const unsubInvite = socket.on<{ invite: RoomInviteDTO }>("room:invite_received", (payload) => {
      useRealtimeStore.getState().setIncomingInvite(payload.invite);
    });

    const unsubInviteExp = socket.on<{ inviteId: string }>("room:invite_expired", (payload) => {
      const current = useRealtimeStore.getState().incomingInvite;
      if (current?.id === payload.inviteId) {
        useRealtimeStore.getState().setIncomingInvite(null);
      }
    });

    const unsubMatched = socket.on<MatchmakingMatchedEventDTO>("matchmaking:matched", () => {
      useRealtimeStore.getState().setMatchmakingStatus({ status: "matched" });
    });

    const unsubEnded = socket.on<unknown>("match:ended", (rawPayload) => {
      // Strictly validate envelope; never apply or ACK malformed payloads.
      const parsed = MatchEndedDeliveryEnvelopeSchema.safeParse(rawPayload);
      if (!parsed.success) return;

      const { eventId, deliveryAttemptId, event } = parsed.data;
      if (event.eventId !== undefined && event.eventId !== eventId) {
        return;
      }

      try {
        const isNew = useRealtimeStore.getState().applyMatchEndedEvent({
          ...event,
          eventId,
        });
        if (isNew) {
          void queryClient.invalidateQueries({ queryKey: ["auth-session"] });
          void queryClient.invalidateQueries({ queryKey: ["match-history"] });
          void queryClient.invalidateQueries({ queryKey: ["quests"] });
          void queryClient.invalidateQueries({ queryKey: ["rankings"] });
        }
        // ACK both new and duplicate valid envelopes after local state application succeeds
        // (a prior ACK may have been lost in transit). Never sends lease_token or recipientUid.
        socket.sendMatchEndedAck({ eventId, deliveryAttemptId });
      } catch {
        // Leave unacknowledged if local state application fails so server retries after lease expiry.
      }
    });

    const unsubRevoked = socket.on<{ reason: string }>("system:session_revoked", (payload) => {
      useRealtimeStore.getState().setRevokedReason(payload.reason);
      socket.disconnect();
    });

    socket.connect();

    const heartbeatTimer = window.setInterval(() => {
      if (socket.status === "connected") {
        socket.emit("presence:heartbeat", {});
      }
    }, HEARTBEAT_INTERVAL_MS);

    return () => {
      window.clearInterval(heartbeatTimer);
      unsubStatus();
      unsubSnapshot();
      unsubPresence();
      unsubRoomState();
      unsubChat();
      unsubInvite();
      unsubInviteExp();
      unsubMatched();
      unsubEnded();
      unsubRevoked();
    };
  }, [enabled, queryClient]);
}
