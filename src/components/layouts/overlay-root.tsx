"use client";

import { useRouter } from "next/navigation";
import { CreateRoomDialog, JoinCodeDialog } from "@/components/layouts/room-dialogs";
import { GAMES } from "@/lib/constants/games";
import { ROUTES } from "@/lib/constants/routes";
import { useInviteBannerStore } from "@/stores/use-invite-banner-store";
import { useOverlayStore } from "@/stores/use-overlay-store";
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
        onCreate={(gameId, code) => {
          setActiveRoom({ code, gameId });
          initRoom(code, gameId);
          closeDialog();
          pushToast(`${GAMES[gameId].name} room ${code} created (mock preview)`, "success");
          router.push(ROUTES.room(code));
        }}
      />
    );
  }

  return (
    <JoinCodeDialog
      onClose={closeDialog}
      onJoin={(code) => {
        setActiveRoom({ code });
        initRoom(code, "tic-tac-toe");
        closeDialog();
        pushToast(`Joined room ${code} (mock preview)`, "success");
        router.push(ROUTES.room(code));
      }}
    />
  );
}
