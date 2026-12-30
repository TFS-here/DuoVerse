"use client";

import Link from "next/link";
import { Copy, Hash, Plus, Share2, Users } from "lucide-react";
import { BrandHeroOrbit } from "@/components/shared/brand-hero-orbit";
import { MagneticButton } from "@/components/shared/magnetic-button";
import { PlayerRow } from "@/components/shared/player-row";
import { ScrambleTicket } from "@/components/shared/scramble-ticket";
import { SpotlightSurface } from "@/components/shared/spotlight-surface";
import { Button } from "@/components/ui/button";
import { ROUTES } from "@/lib/constants/routes";
import { copyToClipboard } from "@/lib/utils/clipboard";
import { useOverlayStore } from "@/stores/use-overlay-store";
import { useToastStore } from "@/stores/use-toast-store";
import type { CurrentPlayer, FriendSummary } from "@/types";

interface HomeHeroProps {
  me: CurrentPlayer;
  friends: FriendSummary[];
  isNewPlayer: boolean;
  invitedMap: Record<string, boolean>;
  onInvite: (friend: FriendSummary) => void;
}

export function HomeHero({
  me,
  friends,
  isNewPlayer,
  invitedMap,
  onInvite,
}: HomeHeroProps) {
  const openCreateRoom = useOverlayStore((s) => s.openCreateRoom);
  const openJoinCode = useOverlayStore((s) => s.openJoinCode);
  const pushToast = useToastStore((s) => s.push);

  const onlineFriends = friends.filter((f) => f.presence !== "offline");
  const quickCrew = onlineFriends.slice(0, 3);

  const handleCopyUid = async () => {
    const ok = await copyToClipboard(me.uid);
    pushToast(
      ok ? `Copied ${me.uid}` : "Couldn't copy. Select the ID instead.",
      ok ? "success" : "error",
    );
  };

  const handleShareUid = async () => {
    const shareText = `Add me on DuoVerse with player ID ${me.uid}`;
    if (typeof navigator !== "undefined" && navigator.share) {
      try {
        await navigator.share({ title: "DuoVerse player ID", text: shareText });
        return;
      } catch {
        // User cancelled or share failed — fall through to clipboard.
      }
    }
    await handleCopyUid();
  };

  return (
    <section
      aria-labelledby="home-hero-heading"
      className="dv-surface dv-hero-container dv-enter relative overflow-hidden rounded-[var(--radius-xl)] [grid-area:hero]"
    >
      <SpotlightSurface className="rounded-[var(--radius-xl)]">
        <BrandHeroOrbit />

        <div className="relative px-5 pb-5 pt-6 sm:px-6 sm:pt-7">
          <h2
            id="home-hero-heading"
            className="max-w-[14ch] font-display text-[26px] font-semibold leading-[1.2] tracking-[-0.02em] text-text-primary sm:text-[30px]"
          >
            {isNewPlayer ? "Bring a friend into your verse" : "Play with friends"}
          </h2>

          <p className="mt-2 max-w-[36ch] text-[15px] leading-6 text-text-secondary">
            {isNewPlayer
              ? "Share your player ID, or add a friend by theirs."
              : `${onlineFriends.length} ${onlineFriends.length === 1 ? "friend is" : "friends are"} online right now.`}
          </p>

          <div className="mt-5 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:gap-3">
            {isNewPlayer ? (
              <MagneticButton className="w-full sm:w-auto">
                <Button asChild size="lg" className="w-full sm:w-auto">
                  <Link href={ROUTES.friendsFind}>
                    <Users className="h-[18px] w-[18px]" aria-hidden="true" />
                    Add a friend
                  </Link>
                </Button>
              </MagneticButton>
            ) : (
              <MagneticButton className="w-full sm:w-auto">
                <Button size="lg" className="w-full sm:w-auto" onClick={() => openCreateRoom()}>
                  <Plus className="h-[18px] w-[18px]" aria-hidden="true" />
                  Create room
                </Button>
              </MagneticButton>
            )}

            <Button size="lg" variant="secondary" className="w-full sm:w-auto" onClick={openJoinCode}>
              <Hash className="h-[18px] w-[18px]" aria-hidden="true" />
              Join with code
            </Button>
          </div>
        </div>

        <div className="dv-crew-grid relative border-t border-border-subtle bg-bg-base/55 p-3">
          {isNewPlayer ? (
            <div className="dv-crew-span flex flex-wrap items-center gap-3 rounded-[var(--radius-md)] border border-border-subtle bg-bg-raised p-3">
              <div className="min-w-[160px] flex-1">
                <span className="block text-xs font-medium leading-4 text-text-muted">
                  Your player ID
                </span>
                <b className="dv-ticket mt-1 inline-block rounded-[var(--radius-sm)] px-2.5 py-0.5 text-[15px] font-medium text-text-primary">
                  <ScrambleTicket value={me.uid} />
                </b>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" onClick={handleCopyUid}>
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  Copy
                </Button>
                <Button variant="secondary" size="sm" onClick={handleShareUid}>
                  <Share2 className="h-4 w-4" aria-hidden="true" />
                  Share
                </Button>
              </div>
            </div>
          ) : quickCrew.length === 0 ? (
            <p className="dv-crew-span px-2 py-2 text-sm text-text-muted">
              No friends online yet — create a room and share the code.
            </p>
          ) : (
            quickCrew.map((friend) => (
              <PlayerRow
                key={friend.uid}
                friend={friend}
                invited={Boolean(invitedMap[friend.uid])}
                onInvite={onInvite}
                highlightDuo
              />
            ))
          )}
        </div>
      </SpotlightSurface>
    </section>
  );
}
