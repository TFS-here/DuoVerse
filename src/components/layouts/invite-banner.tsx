"use client";

import { Avatar } from "@/components/shared/avatar";
import { Button } from "@/components/ui/button";
import { useInviteBannerStore } from "@/stores/use-invite-banner-store";
import { useToastStore } from "@/stores/use-toast-store";

/**
 * Persistent incoming invite banner (Stage 4):
 * - Never steals focus
 * - Auto-dismisses after 30 seconds
 * - Top right on desktop, under top bar on mobile
 */
export function InviteBanner() {
  const invite = useInviteBannerStore((s) => s.invite);
  const dismissInvite = useInviteBannerStore((s) => s.dismissInvite);
  const setActiveRoom = useInviteBannerStore((s) => s.setActiveRoom);
  const pushToast = useToastStore((s) => s.push);

  if (!invite) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed left-3 right-3 top-[calc(var(--topbar)+var(--banner-offset)+8px)] z-[var(--z-banner)] rounded-[var(--radius-lg)] border border-border-subtle bg-bg-overlay p-4 shadow-overlay-panel sm:left-auto sm:right-3 sm:w-[340px]"
    >
      <div className="flex items-center gap-3">
        <Avatar
          avatar={invite.inviter.avatar}
          label={invite.inviter.nickname}
          size={40}
          presence="online"
        />
        <div className="min-w-0 flex-1">
          <b className="block truncate text-sm font-bold leading-5 text-text-primary">
            {invite.inviter.nickname} invited you
          </b>
          <span className="block text-xs font-medium leading-4 text-text-muted">
            {invite.gameName} · expires soon
          </span>
        </div>
      </div>

      <div className="mt-3 flex gap-2">
        <Button
          size="sm"
          onClick={() => {
            setActiveRoom({ code: invite.roomCode, gameId: invite.gameId });
            dismissInvite();
            pushToast(`Joined ${invite.inviter.nickname}’s room (mock preview)`, "success");
          }}
        >
          Join room
        </Button>
        <Button size="sm" variant="secondary" onClick={dismissInvite}>
          Not now
        </Button>
      </div>
    </div>
  );
}
