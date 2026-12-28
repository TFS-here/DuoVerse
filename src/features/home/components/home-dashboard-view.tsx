"use client";

import { DailyQuestsCard } from "@/features/home/components/daily-quests-card";
import { FeaturedGameCard } from "@/features/home/components/featured-game-card";
import { HomeHero } from "@/features/home/components/home-hero";
import { PlayerStrip } from "@/features/home/components/player-strip";
import { RecentlyPlayedSection } from "@/features/home/components/recently-played-section";
import { useHomeDashboard } from "@/features/home/hooks/use-home-dashboard";
import { MOCK_ME_RETURNING } from "@/mocks/fixtures/home";
import { useDevMockStore } from "@/stores/use-dev-mock-store";
import { useInviteBannerStore } from "@/stores/use-invite-banner-store";
import { useToastStore } from "@/stores/use-toast-store";
import { useVoiceStore } from "@/stores/use-voice-store";
import type { FriendSummary } from "@/types";

export function HomeDashboardView() {
  const previewMode = useDevMockStore((s) => s.previewMode);
  const setPreviewMode = useDevMockStore((s) => s.setPreviewMode);
  const invitedMap = useInviteBannerStore((s) => s.invitedUids);
  const toggleFriendInvite = useInviteBannerStore((s) => s.toggleFriendInvite);
  const inParty = useVoiceStore((s) => s.inParty);
  const pushToast = useToastStore((s) => s.push);

  const { data } = useHomeDashboard();

  const isLoading = previewMode === "loading" || !data;
  const isNewPlayer = previewMode === "new";
  const isRecentError = previewMode === "error";

  const friends = (data?.friends ?? []).map((friend) =>
    friend.isDuo && !inParty
      ? { ...friend, presence: "online" as const, note: "Online" }
      : friend,
  );

  const handleInvite = (friend: FriendSummary) => {
    const nowInvited = toggleFriendInvite(friend.uid);
    pushToast(
      nowInvited
        ? `Invite sent to ${friend.nickname} (mock preview)`
        : `Invite to ${friend.nickname} cancelled (mock preview)`,
      "success",
    );
  };

  return (
    <div className="dv-home-wrap">
      <PlayerStrip me={data?.me ?? MOCK_ME_RETURNING} isNewPlayer={isNewPlayer} />

      {isLoading ? (
        <div className="dv-home-layout" aria-busy="true" aria-label="Loading home">
          <div className="dv-skeleton h-[330px] [grid-area:hero]" />
          <div className="dv-skeleton h-[300px] [grid-area:quests]" />
          <div className="dv-skeleton h-[220px] [grid-area:recent]" />
          <div className="dv-skeleton h-[220px] [grid-area:featured]" />
        </div>
      ) : (
        <div className="dv-home-layout">
          <HomeHero
            me={data.me}
            friends={friends}
            isNewPlayer={isNewPlayer}
            invitedMap={invitedMap}
            onInvite={handleInvite}
          />
          <DailyQuestsCard quests={data.quests} />
          <RecentlyPlayedSection
            recentGames={data.recentGames}
            isNewPlayer={isNewPlayer}
            isError={isRecentError}
            onRetry={() => setPreviewMode("returning")}
          />
          <FeaturedGameCard gameId={data.featuredGameId} />
        </div>
      )}
    </div>
  );
}
