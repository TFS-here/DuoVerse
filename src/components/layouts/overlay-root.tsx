"use client";

import { useRouter } from "next/navigation";
import { CreateRoomDialog, JoinCodeDialog } from "@/components/layouts/room-dialogs";
import { DuoVerseApiError } from "@/lib/api/client";
import { createLiveRoom, joinLiveRoom } from "@/lib/api/games";
import { GAMES } from "@/lib/constants/games";
import { ROUTES } from "@/lib/constants/routes";
import { isMockMode } from "@/lib/env";
import { useInviteBannerStore } from "@/stores/use-invite-banner-store";
import { useOverlayStore } from "@/stores/use-overlay-store";
import { useRealtimeStore } from "@/stores/use-realtime-store";
import { useRoomSessionStore } from "@/stores/use-room-session-store";
import { useToastStore } from "@/stores/use-toast-store";

export function OverlayRoot() {
  const router = useRouter();
  const dialog = useOverlayStore((s) => s.dialog);
  const closeDialog = useOverlayStore((s) => s.closeDialog);
  const setActiveRoom = useInviteBannerStore((s) => s.setActiveRoom);
  const initRoom = useRoomSessionStore((s) => s.initRoom);
  const pushToast = useToastStore((s) => s.push);

  if (!dialog) return null;

  if (dialog.type === "create-room") {
    return (
      <CreateRoomDialog
        initialGameId={dialog.gameId}
        onClose={closeDialog}
        onCreate={async (gameId, mockCode) => {
          if (isMockMode) {
            setActiveRoom({ code: mockCode, gameId });
            initRoom(mockCode, gameId);
            closeDialog();
            pushToast(`${GAMES[gameId].name} room ${mockCode} created (mock preview)`, "success");
            router.push(ROUTES.room(mockCode));
            return;
          }
          try {
            const room = await createLiveRoom(gameId);
            useRealtimeStore.getState().applyRoomState(room);
            setActiveRoom({ code: room.code, gameId: room.gameId });
            closeDialog();
            pushToast(`${GAMES[gameId].name} room ${room.code} created`, "success");
            router.push(ROUTES.room(room.code));
          } catch (err) {
            pushToast(
              err instanceof DuoVerseApiError ? err.message : "Could not create room.",
              "error",
            );
          }
        }}
      />
    );
  }

  return (
    <JoinCodeDialog
      onClose={closeDialog}
      onJoin={async (code) => {
        if (isMockMode) {
          setActiveRoom({ code });
          initRoom(code, "tic-tac-toe");
          closeDialog();
          pushToast(`Joined room ${code} (mock preview)`, "success");
          router.push(ROUTES.room(code));
          return;
        }
        try {
          const room = await joinLiveRoom(code);
          useRealtimeStore.getState().applyRoomState(room);
          setActiveRoom({ code: room.code, gameId: room.gameId });
          closeDialog();
          pushToast(`Joined room ${room.code}`, "success");
          router.push(ROUTES.room(room.code));
        } catch (err) {
          pushToast(
            err instanceof DuoVerseApiError ? err.message : "Could not join room.",
            "error",
          );
        }
      }}
    />
  );
}
