"use client";

import Link from "next/link";
import { Copy, Hash, Plus, Share2, Users } from "lucide-react";
import { BrandHeroOrbit } from "@/components/shared/brand-hero-orbit";
import { PlayerRow } from "@/components/shared/player-row";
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
      className="bg-brand-gradient dv-hero-container relative overflow-hidden rounded-[var(--radius-xl)] text-text-on-accent [grid-area:hero]"
    >
      <BrandHeroOrbit />

      <div className="relative px-5 pb-5 pt-6">
        <h2
          id="home-hero-heading"
          className="max-w-[13ch] font-display text-[30px] font-bold leading-[38px] tracking-[-0.01em] text-text-on-accent"
        >
          {isNewPlayer ? "Bring a friend into your verse" : "Play with friends"}
        </h2>

        <p className="mt-2 max-w-[34ch] font-medium leading-6 text-text-on-accent">
          {isNewPlayer
            ? "Share your ID, or add a friend by theirs."
            : `${onlineFriends.length} friends are online right now.`}
        </p>

        <div className="mt-5 flex flex-wrap gap-3">
          {isNewPlayer ? (
            <Button
              asChild
              size="lg"
              className="bg-text-on-accent text-text-primary hover:bg-bg-overlay focus-visible:outline-[var(--text-on-accent)]"
            >
              <Link href={ROUTES.friendsFind}>
                <Users className="h-5 w-5" aria-hidden="true" />
                Add a friend
              </Link>
            </Button>
          ) : (
            <Button
              size="lg"
              onClick={() => openCreateRoom()}
              className="bg-text-on-accent text-text-primary hover:bg-bg-overlay focus-visible:outline-[var(--text-on-accent)]"
            >
              <Plus className="h-5 w-5" aria-hidden="true" />
              Create room
            </Button>
          )}

          <Button
            size="lg"
            variant="secondary"
            onClick={openJoinCode}
            className="border-text-on-accent text-text-on-accent hover:bg-[var(--hero-secondary-hover)] focus-visible:outline-[var(--text-on-accent)]"
          >
            <Hash className="h-5 w-5" aria-hidden="true" />
            Join with code
          </Button>
        </div>
      </div>

      {/* Nested crew surface matching prototype; neutral border for new-player UID card */}
      <div className="dv-crew-grid relative mx-2 mb-2 rounded-[var(--radius-lg)] bg-bg-surface p-2 text-text-primary">
        {isNewPlayer ? (
          <div className="dv-crew-span flex flex-wrap items-center gap-3 rounded-[var(--radius-md)] border border-border-strong bg-bg-raised p-3">
            <div className="min-w-[160px] flex-1">
              <span className="block text-xs font-medium leading-4 text-text-muted">
                Your player ID
              </span>
              <b className="dv-mono block text-[18px] font-semibold leading-6 text-text-primary">
                {me.uid}
              </b>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={handleCopyUid}>
                <Copy className="h-4 w-4" aria-hidden="true" />
                Copy
              </Button>
              <Button variant="secondary" onClick={handleShareUid}>
                <Share2 className="h-4 w-4" aria-hidden="true" />
                Share
              </Button>
            </div>
          </div>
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
    </section>
  );
}
