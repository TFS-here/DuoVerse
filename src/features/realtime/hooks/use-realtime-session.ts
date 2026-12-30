"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ConversationRemovedEventSchema,
  ConversationUpdatedEventSchema,
  MatchEndedDeliveryEnvelopeSchema,
  MatchmakingMatchedEventSchema,
  MessageDeliveredEventSchema,
  MessageNewDeliveryEnvelopeSchema,
  MessageReadReceiptEventSchema,
  type AuthSessionResponseDTO,
  type Presence,
  type PresenceUpdateEventDTO,
  type RoomChatMessageDTO,
  type RoomInviteDTO,
  type RoomStateDTO,
} from "@duoverse/contracts";
import { AUTH_SESSION_QUERY_KEY } from "@/features/auth/hooks/use-auth-session";
import {
  applyConversationTombstoneToCache,
  applyConversationUpdatedToCache,
  applyDeliveredEventToCache,
  applyReadReceiptEventToCache,
  mergeMessagesIntoCache,
  MESSAGING_QUERY_KEYS,
} from "@/features/messaging/messaging-cache";
import {
  detectSeqGap,
  shouldAcceptConversationEvent,
} from "@/features/messaging/messaging-logic";
import { resyncConversationOverSocket } from "@/features/messaging/messaging-resync";
import { isMockMode } from "@/lib/env";
import { getRealtimeSocket } from "@/lib/socket/client";
import { useMessagingUiStore } from "@/stores/use-messaging-ui-store";
import { useRealtimeStore } from "@/stores/use-realtime-store";

const HEARTBEAT_INTERVAL_MS = 30_000;

/**
 * Manages the single live Socket.IO session lifecycle when `NEXT_PUBLIC_API_MODE=http`.
 * - Connects via HttpOnly cookie auth (zero localStorage tokens).
 * - Sends periodic presence heartbeats.
 * - Automatically sends `room:resync` and `conversation:resync` on reconnect or seq/version gap.
 * - Integrates M13.3 messaging events (`message:new`, `message:delivered`, `message:read_receipt`,
 *   `conversation:updated`, `conversation:removed`) with strict Zod validation, tombstone gating,
 *   and fenced `message:delivered_ack` receipts.
 * - Invalidates TanStack Query caches on `match:ended` (authoritative XP/stats/quests).
 * - Completely inert in mock mode.
 */
export function useRealtimeSession(enabled = true) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (isMockMode || !enabled) return;

    const socket = getRealtimeSocket();
    const store = useRealtimeStore.getState();

    const getSelfUid = (): string =>
      queryClient.getQueryData<AuthSessionResponseDTO>(AUTH_SESSION_QUERY_KEY)?.user.uid ?? "";

    const unsubStatus = socket.onStatusChange((status) => {
      useRealtimeStore.getState().setConnectionStatus(status);
      if (status === "connected") {
        const activeRoom = useRealtimeStore.getState().liveRoom;
        const lastSeenVersion = useRealtimeStore.getState().lastSeenVersion;
        if (activeRoom) {
          void socket
            .emitWithAck<{ code: string; lastSeenVersion: number }, { room: RoomStateDTO }>(
              "room:resync",
              { code: activeRoom.code, lastSeenVersion },
            )
            .then((ack) => {
              if (ack.ok) {
                useRealtimeStore.getState().applyRoomState(ack.data.room);
              }
            });
        }

        // Refresh inbox/unread counts & resync active conversation on reconnect.
        void queryClient.invalidateQueries({ queryKey: MESSAGING_QUERY_KEYS.conversations });
        void queryClient.invalidateQueries({ queryKey: MESSAGING_QUERY_KEYS.unreadCount });
        const activeConvId = useMessagingUiStore.getState().activeConversationId;
        if (activeConvId) {
          void resyncConversationOverSocket({
            socket,
            queryClient,
            conversationId: activeConvId,
            selfUid: getSelfUid(),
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

    const unsubMatched = socket.on<unknown>("matchmaking:matched", (rawPayload) => {
      const parsed = MatchmakingMatchedEventSchema.safeParse(rawPayload);
      if (!parsed.success) return;
      const rt = useRealtimeStore.getState();
      rt.setMatchmakingStatus({ status: "matched", gameId: parsed.data.gameId });
      rt.setMatchedRoom({
        code: parsed.data.roomCode,
        gameId: parsed.data.gameId,
        opponentName: parsed.data.opponent.nickname,
      });
    });

    const unsubEnded = socket.on<unknown>("match:ended", (rawPayload) => {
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
        socket.sendMatchEndedAck({ eventId, deliveryAttemptId });
      } catch {
        // Leave unacknowledged if local state application fails so server retries after lease expiry.
      }
    });

    // ---------- M13.3 Messaging Events ----------
    const unsubMsgNew = socket.on<unknown>("message:new", (rawPayload) => {
      const parsed = MessageNewDeliveryEnvelopeSchema.safeParse(rawPayload);
      if (!parsed.success) return;

      const { eventId, deliveryAttemptId, conversationId, message } = parsed.data;
      const removedIds = useMessagingUiStore.getState().removedConversationIds;
      // Never resurrect a tombstoned/removed conversation or ACK it.
      if (!shouldAcceptConversationEvent(removedIds, conversationId)) return;

      try {
        const merged = mergeMessagesIntoCache(queryClient, conversationId, [message], removedIds);
        void queryClient.invalidateQueries({ queryKey: MESSAGING_QUERY_KEYS.conversations });
        void queryClient.invalidateQueries({ queryKey: MESSAGING_QUERY_KEYS.unreadCount });

        // Fenced client receipt ACK emitted strictly after local cache merge succeeds.
        // Never sends `lease_token` or `recipientUid`.
        socket.sendMessageDeliveredAck({ eventId, deliveryAttemptId });

        if (merged) {
          const gap = detectSeqGap(merged);
          if (gap.hasGap) {
            void resyncConversationOverSocket({
              socket,
              queryClient,
              conversationId,
              selfUid: getSelfUid(),
              afterSeqOverride: gap.afterSeq,
            });
          }
        }
      } catch {
        // Leave unacknowledged on local failure so server retries after lease expiry.
      }
    });

    const unsubMsgDelivered = socket.on<unknown>("message:delivered", (rawPayload) => {
      const parsed = MessageDeliveredEventSchema.safeParse(rawPayload);
      if (!parsed.success) return;
      const removedIds = useMessagingUiStore.getState().removedConversationIds;
      applyDeliveredEventToCache(queryClient, parsed.data, getSelfUid(), removedIds);
    });

    const unsubMsgReadReceipt = socket.on<unknown>("message:read_receipt", (rawPayload) => {
      const parsed = MessageReadReceiptEventSchema.safeParse(rawPayload);
      if (!parsed.success) return;
      const removedIds = useMessagingUiStore.getState().removedConversationIds;
      applyReadReceiptEventToCache(queryClient, parsed.data, getSelfUid(), removedIds);
    });

    const unsubConvUpdated = socket.on<unknown>("conversation:updated", (rawPayload) => {
      const parsed = ConversationUpdatedEventSchema.safeParse(rawPayload);
      if (!parsed.success) return;
      const removedIds = useMessagingUiStore.getState().removedConversationIds;
      if (!shouldAcceptConversationEvent(removedIds, parsed.data.conversationId)) return;
      const found = applyConversationUpdatedToCache(queryClient, parsed.data, removedIds);
      if (!found) {
        void queryClient.invalidateQueries({ queryKey: MESSAGING_QUERY_KEYS.conversations });
      }
    });

    const unsubConvRemoved = socket.on<unknown>("conversation:removed", (rawPayload) => {
      const parsed = ConversationRemovedEventSchema.safeParse(rawPayload);
      if (!parsed.success) return;
      const { conversationId, removedAtIso } = parsed.data;
      useMessagingUiStore.getState().markConversationRemoved(conversationId, removedAtIso);
      applyConversationTombstoneToCache(queryClient, conversationId);
    });

    const unsubRevoked = socket.on<{ reason: string }>("system:session_revoked", (payload) => {
      useRealtimeStore.getState().setRevokedReason(payload.reason);
      useMessagingUiStore.getState().resetTransientMessagingState();
      queryClient.removeQueries({ queryKey: MESSAGING_QUERY_KEYS.all });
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
      unsubMsgNew();
      unsubMsgDelivered();
      unsubMsgReadReceipt();
      unsubConvUpdated();
      unsubConvRemoved();
      unsubRevoked();
    };
  }, [enabled, queryClient]);
}
