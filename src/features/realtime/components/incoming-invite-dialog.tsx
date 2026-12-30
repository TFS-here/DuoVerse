"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { RoomStateDTO } from "@duoverse/contracts";
import { Avatar } from "@/components/shared/avatar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { GAME_REGISTRY } from "@/games/registry";
import { DuoVerseApiError } from "@/lib/api/client";
import { joinLiveRoom } from "@/lib/api/games";
import { ROUTES } from "@/lib/constants/routes";
import { getRealtimeSocket } from "@/lib/socket/client";
import { useInviteBannerStore } from "@/stores/use-invite-banner-store";
import { useRealtimeStore } from "@/stores/use-realtime-store";
import { useToastStore } from "@/stores/use-toast-store";

/**
 * Live room invitation dialog triggered by Socket.IO `room:invite_received`.
 * Accepting joins the authoritative server room immediately via Socket.IO
 * (falling back to HTTP `joinLiveRoom` if the socket is reconnecting).
 */
export function IncomingInviteDialog() {
  const router = useRouter();
  const invite = useRealtimeStore((s) => s.incomingInvite);
  const connectionStatus = useRealtimeStore((s) => s.connectionStatus);
  const setIncomingInvite = useRealtimeStore((s) => s.setIncomingInvite);
  const applyRoomState = useRealtimeStore((s) => s.applyRoomState);
  const setActiveRoom = useInviteBannerStore((s) => s.setActiveRoom);
  const pushToast = useToastStore((s) => s.push);

  const [busy, setBusy] = useState<"accept" | "decline" | null>(null);

  useEffect(() => {
    if (!invite) return;
    const msLeft = Date.parse(invite.expiresAtIso) - Date.now();
    if (Number.isNaN(msLeft) || msLeft <= 0) {
      const id = window.setTimeout(() => {
        if (useRealtimeStore.getState().incomingInvite?.id === invite.id) {
          setIncomingInvite(null);
        }
      }, 0);
      return () => window.clearTimeout(id);
    }
    const timer = window.setTimeout(() => {
      if (useRealtimeStore.getState().incomingInvite?.id === invite.id) {
        setIncomingInvite(null);
      }
    }, msLeft);
    return () => window.clearTimeout(timer);
  }, [invite, setIncomingInvite]);

  if (!invite) return null;

  const game = GAME_REGISTRY[invite.gameId];

  const handleDecline = async () => {
    setBusy("decline");
    try {
      if (connectionStatus === "connected") {
        await getRealtimeSocket()
          .emitWithAck("room:invite_decline", { inviteId: invite.id })
          .catch(() => {});
      }
    } finally {
      setIncomingInvite(null);
      setBusy(null);
    }
  };

  const handleAccept = async () => {
    setBusy("accept");
    try {
      let room: RoomStateDTO | null = null;
      if (connectionStatus === "connected") {
        const ack = await getRealtimeSocket().emitWithAck<
          { inviteId: string },
          { room: RoomStateDTO }
        >("room:invite_accept", { inviteId: invite.id });
        if (ack.ok) {
          room = ack.data.room;
        } else {
          // Retry HTTP join if invite record is already closed/missed over socket.
          room = await joinLiveRoom(invite.roomCode);
        }
      } else {
        room = await joinLiveRoom(invite.roomCode);
      }
      applyRoomState(room);
      setActiveRoom({ code: room.code, gameId: room.gameId });
      setIncomingInvite(null);
      router.push(ROUTES.room(room.code));
    } catch (err) {
      pushToast(
        err instanceof DuoVerseApiError ? err.message : "Could not join that room.",
        "error",
      );
      setIncomingInvite(null);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && busy === null) void handleDecline();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Game invitation</DialogTitle>
          <DialogDescription>
            {invite.inviter.nickname} invited you to play {game.name}.
          </DialogDescription>
        </DialogHeader>

        <div className="mt-4 flex items-center gap-3 rounded-[var(--radius-md)] bg-bg-raised p-3">
          <Avatar avatar={invite.inviter.avatar} label={invite.inviter.nickname} size={40} />
          <div className="min-w-0 flex-1">
            <b className="block truncate text-sm font-bold text-text-primary">
              {invite.inviter.nickname}
            </b>
            <span className="dv-mono block text-xs text-text-muted">
              {game.name} · Room {invite.roomCode}
            </span>
          </div>
        </div>

        <DialogFooter>
          <Button
            variant="secondary"
            disabled={busy !== null}
            loading={busy === "decline"}
            onClick={() => void handleDecline()}
          >
            Decline
          </Button>
          <Button
            disabled={busy !== null}
            loading={busy === "accept"}
            onClick={() => void handleAccept()}
          >
            Join room
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
