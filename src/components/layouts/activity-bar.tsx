"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Headphones, LogOut, Mic, MicOff, Plus } from "lucide-react";
import { Avatar } from "@/components/shared/avatar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/icon-button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useMediaQuery } from "@/lib/hooks/use-media-query";
import { ROUTES } from "@/lib/constants/routes";
import { isMockMode } from "@/lib/env";
import { copyToClipboard } from "@/lib/utils/clipboard";
import { useInviteBannerStore } from "@/stores/use-invite-banner-store";
import { useOverlayStore } from "@/stores/use-overlay-store";
import { useToastStore } from "@/stores/use-toast-store";
import { useVoiceSession } from "@/providers/voice-provider";
import { useVoiceStore } from "@/stores/use-voice-store";
import { cn } from "@/lib/utils/cn";

function PartyPanelBody({ onInviteClick }: { onInviteClick: () => void }) {
  const members = useVoiceStore((s) => s.members);
  const muted = useVoiceStore((s) => s.muted);
  const deafened = useVoiceStore((s) => s.deafened);
  const isMockPreview = useVoiceStore((s) => s.isMockPreview);
  const connectionState = useVoiceStore((s) => s.connectionState);

  return (
    <div className="mt-3 space-y-2">
      {isMockPreview ? (
        <p className="rounded-[var(--radius-sm)] border border-border-subtle bg-bg-raised px-2.5 py-1.5 text-xs leading-4 text-text-muted">
          Mock voice preview only — no microphone permission or LiveKit connection is active.
        </p>
      ) : (
        <p className="rounded-[var(--radius-sm)] border border-border-subtle bg-bg-raised px-2.5 py-1.5 text-xs leading-4 text-text-muted">
          {connectionState === "connecting"
            ? "Connecting to party voice (starts muted)…"
            : connectionState === "reconnecting"
              ? "Reconnecting to party voice…"
              : connectionState === "unstable"
                ? "Voice connection is unstable."
                : connectionState === "mic_denied"
                  ? "Mic access denied — listening only."
                  : "Live audio via LiveKit · Audio only, starts muted."}
        </p>
      )}

      {members.map((member, index) => {
        const isSelf = index === 0;
        const statusText = isSelf
          ? deafened
            ? "Deafened (mic muted)"
            : muted
              ? "Muted"
              : "Microphone on"
          : member.muted
            ? "Muted"
            : "Microphone on";

        return (
          <div
            key={member.player.uid}
            className="flex items-center gap-3 rounded-[var(--radius-md)] bg-bg-raised p-2"
          >
            <Avatar
              avatar={member.player.avatar}
              label={`${member.player.nickname} in voice`}
              size={40}
              presence="in_voice"
            />
            <div className="min-w-0 flex-1">
              <b className="block truncate text-sm font-bold leading-5 text-text-primary">
                {isSelf ? "You" : member.player.nickname}
              </b>
              <span className="block text-xs font-medium leading-4 text-text-muted">
                {statusText}
              </span>
            </div>
          </div>
        );
      })}

      <Button variant="secondary" className="mt-3 w-full" onClick={onInviteClick}>
        <Plus className="h-4 w-4" aria-hidden="true" />
        Invite a friend
      </Button>
    </div>
  );
}

interface ActivityBarProps {
  hidden?: boolean;
  /** Shrinks to a floating mute pill on mobile during active FocusLayout matches (Stage 7). */
  compactFloating?: boolean;
}

export function ActivityBar({ hidden = false, compactFloating = false }: ActivityBarProps) {
  const router = useRouter();
  const pathname = usePathname();
  const isDesktop = useMediaQuery("(min-width: 640px)", true);
  const inParty = useVoiceStore((s) => s.inParty);
  const members = useVoiceStore((s) => s.members);
  const muted = useVoiceStore((s) => s.muted);
  const deafened = useVoiceStore((s) => s.deafened);
  const isMockPreview = useVoiceStore((s) => s.isMockPreview);
  const connectionState = useVoiceStore((s) => s.connectionState);
  const { toggleMute, toggleDeafen, leaveParty } = useVoiceSession();

  const activeRoom = useInviteBannerStore((s) => s.activeRoom);
  const popover = useOverlayStore((s) => s.popover);
  const setPopover = useOverlayStore((s) => s.setPopover);
  const closePopover = useOverlayStore((s) => s.closePopover);
  const pushToast = useToastStore((s) => s.push);

  // Per Stage 4: show "Return to room" only when the player navigates away from that room.
  const isOnActiveRoomPage =
    activeRoom !== null && pathname.toUpperCase() === ROUTES.room(activeRoom.code).toUpperCase();
  const showReturnToRoom = Boolean(activeRoom) && !isOnActiveRoomPage;

  if (hidden || (!inParty && !showReturnToRoom)) return null;

  // On phones during an active match (FocusLayout), shrink to a floating mute/party button.
  if (compactFloating && !isDesktop) {
    if (!inParty) return null;
    return (
      <>
        <div className="fixed bottom-[calc(env(safe-area-inset-bottom)+14px)] right-3.5 z-[var(--z-bar)]">
          <IconButton
            label={muted ? "Unmute or open party" : "Mute or open party"}
            variant={muted ? "on" : "filled"}
            aria-pressed={muted}
            onClick={() => setPopover(popover === "party" ? null : "party")}
            className="size-12 rounded-full border border-border-strong bg-bg-overlay/92 backdrop-blur-xl shadow-overlay-panel active:scale-[0.92]"
          >
            {muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
          </IconButton>
        </div>

        <Dialog
          open={popover === "party"}
          onOpenChange={(open) => setPopover(open ? "party" : null)}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Party, {members.length} of 4</DialogTitle>
              <DialogDescription>
                {isMockPreview
                  ? "Manage party voice preview controls."
                  : "Manage live party voice controls."}
              </DialogDescription>
            </DialogHeader>
            <div className="mt-3 flex gap-2">
              <Button variant={muted ? "primary" : "secondary"} className="flex-1" onClick={() => void toggleMute()}>
                {muted ? "Unmute" : "Mute"}
              </Button>
              <Button
                variant={deafened ? "primary" : "secondary"}
                className="flex-1"
                onClick={() => void toggleDeafen()}
              >
                {deafened ? "Undeafen" : "Deafen"}
              </Button>
            </div>
            <PartyPanelBody
              onInviteClick={() => {
                closePopover();
                if (isMockMode) {
                  pushToast("Party invites are preview-only in mock mode.", "info");
                } else {
                  router.push(ROUTES.friends);
                }
              }}
            />
          </DialogContent>
        </Dialog>
      </>
    );
  }

  const peer = members[1]?.player;
  const partyStatusLabel =
    connectionState === "connecting"
      ? "Connecting…"
      : connectionState === "reconnecting"
        ? "Reconnecting…"
        : connectionState === "unstable"
          ? "Weak connection"
          : deafened
            ? "Deafened"
            : muted
              ? "You are muted"
              : peer
                ? `Live with ${peer.nickname}`
                : "Connected";

  const handleInviteFriend = () => {
    closePopover();
    if (isMockMode) {
      pushToast("Party invites are preview-only in mock mode.", "info");
      return;
    }
    router.push(ROUTES.friends);
  };

  const handleCopyCode = async () => {
    if (!activeRoom) return;
    const ok = await copyToClipboard(activeRoom.code);
    pushToast(
      ok ? `Copied ${activeRoom.code}` : "Couldn't copy. Select the code instead.",
      ok ? "success" : "error",
    );
  };

  const partyTrigger = (
    <button
      type="button"
      aria-label="Open party panel"
      aria-expanded={popover === "party"}
      onClick={() => {
        if (!isDesktop) {
          setPopover(popover === "party" ? null : "party");
        }
      }}
      className="flex min-w-0 items-center gap-2 rounded-[var(--radius-md)] px-1 py-1 text-left transition-colors hover:bg-bg-raised"
    >
      <span className="flex shrink-0 items-center">
        {members.slice(0, 2).map((member, index) => {
          const isSelf = index === 0;
          const isSpeaking = isSelf ? !muted && !deafened : member.speaking;
          return (
            <span
              key={member.player.uid}
              className={cn(
                "inline-flex rounded-full",
                index > 0 && "-ml-2",
                isSpeaking && "speaking-ring",
              )}
            >
              <Avatar
                avatar={member.player.avatar}
                label={isSelf ? "You" : member.player.nickname}
                size={32}
              />
            </span>
          );
        })}
      </span>

      {!showReturnToRoom && (
        <span className="min-w-0">
          <b className="block truncate text-sm font-bold leading-5 text-text-primary">
            Party voice
          </b>
          <span className="block truncate text-xs font-medium leading-4 text-text-muted">
            {partyStatusLabel}
          </span>
        </span>
      )}
    </button>
  );

  return (
    <>
      <div
        role="region"
        aria-label="Activity bar"
        className="fixed inset-x-0 z-[var(--z-bar)] flex h-[var(--activity)] items-center justify-between gap-2 border-t border-border-subtle bg-bg-overlay/92 px-3 backdrop-blur-xl shadow-[0_-8px_24px_rgb(0_0_0_/_0.32)] sm:px-4"
        style={{ bottom: "calc(var(--tabs) + env(safe-area-inset-bottom))" }}
      >
        <div className="flex min-w-0 items-center gap-2">
          {showReturnToRoom && activeRoom && (
            <>
              <Button asChild size="sm" variant="secondary" className="shrink-0">
                <Link href={ROUTES.room(activeRoom.code)}>
                  <span className="sm:hidden">Return</span>
                  <span className="hidden sm:inline">Return to room</span>
                </Link>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Copy room code ${activeRoom.code}`}
                onClick={handleCopyCode}
                className={cn("dv-mono", inParty && "hidden sm:inline-flex")}
              >
                {activeRoom.code}
              </Button>
            </>
          )}
        </div>

        {inParty && (
          <div className="flex min-w-0 items-center gap-2">
            {isDesktop ? (
              <Popover
                open={popover === "party"}
                onOpenChange={(open) => setPopover(open ? "party" : null)}
              >
                <PopoverTrigger asChild>{partyTrigger}</PopoverTrigger>
                <PopoverContent aria-label="Party" align="end" side="top" sideOffset={8}>
                  <h2 className="text-[18px] font-semibold leading-6 text-text-primary">
                    Party, {members.length} of 4
                  </h2>
                  <PartyPanelBody onInviteClick={handleInviteFriend} />
                </PopoverContent>
              </Popover>
            ) : (
              partyTrigger
            )}

            <IconButton
              label={muted ? "Unmute (M)" : "Mute (M)"}
              tooltip={muted ? "Unmute (M)" : "Mute (M)"}
              variant={muted ? "on" : "filled"}
              aria-pressed={muted}
              onClick={() => void toggleMute()}
            >
              {muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
            </IconButton>

            <IconButton
              label={deafened ? "Undeafen" : "Deafen"}
              tooltip={deafened ? "Undeafen" : "Deafen"}
              variant={deafened ? "on" : "filled"}
              aria-pressed={deafened}
              onClick={() => void toggleDeafen()}
            >
              <Headphones className="h-5 w-5" />
            </IconButton>

            <IconButton
              label="Leave party"
              tooltip="Leave party"
              variant="leave"
              onClick={() => {
                const wasMock = isMockPreview;
                void leaveParty();
                closePopover();
                if (wasMock) {
                  pushToast("You left the party (mock preview)", "success");
                }
              }}
            >
              <LogOut className="h-5 w-5" />
            </IconButton>
          </div>
        )}
      </div>

      {/* Mobile Party Sheet (popover on desktop, sheet on phones per Stage 5) */}
      {!isDesktop && inParty && (
        <Dialog
          open={popover === "party"}
          onOpenChange={(open) => setPopover(open ? "party" : null)}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Party, {members.length} of 4</DialogTitle>
              <DialogDescription>
                {isMockPreview
                  ? "Manage party voice preview controls."
                  : "Manage live party voice controls."}
              </DialogDescription>
            </DialogHeader>
            <PartyPanelBody onInviteClick={handleInviteFriend} />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
