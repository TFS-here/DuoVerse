"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useAuthSession } from "@/features/auth/hooks/use-auth-session";
import { DailyQuestsCard } from "@/features/home/components/daily-quests-card";
import { FeaturedGameCard } from "@/features/home/components/featured-game-card";
import { HomeHero } from "@/features/home/components/home-hero";
import { PlayerStrip } from "@/features/home/components/player-strip";
import { RecentlyPlayedSection } from "@/features/home/components/recently-played-section";
import { useHomeDashboard } from "@/features/home/hooks/use-home-dashboard";
import {
  useDailyQuestsQuery,
  useMatchHistoryQuery,
} from "@/features/realtime/hooks/use-games-queries";
import { useFriendsQuery } from "@/features/social/hooks/use-social-queries";
import { formatShortRelativeTime } from "@/features/social/social-mappers";
import { DuoVerseApiError } from "@/lib/api/client";
import { createLiveRoom, sendLiveRoomInvite } from "@/lib/api/games";
import { ROUTES } from "@/lib/constants/routes";
import { isMockMode } from "@/lib/env";
import { MOCK_ME_RETURNING } from "@/mocks/fixtures/home";
import { useDevMockStore } from "@/stores/use-dev-mock-store";
import { useInviteBannerStore } from "@/stores/use-invite-banner-store";
import { useRealtimeStore } from "@/stores/use-realtime-store";
import { useToastStore } from "@/stores/use-toast-store";
import { useVoiceStore } from "@/stores/use-voice-store";
import type { FriendSummary, QuestItem, RecentGameItem } from "@/types";

export function HomeDashboardView() {
  const router = useRouter();
  const previewMode = useDevMockStore((s) => s.previewMode);
  const setPreviewMode = useDevMockStore((s) => s.setPreviewMode);
  const activeRoom = useInviteBannerStore((s) => s.activeRoom);
  const setActiveRoom = useInviteBannerStore((s) => s.setActiveRoom);
  const invitedMap = useInviteBannerStore((s) => s.invitedUids);
  const toggleFriendInvite = useInviteBannerStore((s) => s.toggleFriendInvite);
  const inParty = useVoiceStore((s) => s.inParty);
  const pushToast = useToastStore((s) => s.push);

  const authQuery = useAuthSession();
  const isAuthedLive = !isMockMode && Boolean(authQuery.data?.user);

  const { data } = useHomeDashboard();
  const liveFriendsQuery = useFriendsQuery(isAuthedLive);
  const liveQuestsQuery = useDailyQuestsQuery();
  const liveHistoryQuery = useMatchHistoryQuery({ limit: 4 });

  if (!isMockMode) {
    if (authQuery.isLoading) {
      return (
        <div className="dv-home-wrap">
          <div className="dv-home-layout" aria-busy="true" aria-label="Loading home">
            <div className="dv-skeleton h-[330px] [grid-area:hero]" />
            <div className="dv-skeleton h-[300px] [grid-area:quests]" />
            <div className="dv-skeleton h-[220px] [grid-area:recent]" />
            <div className="dv-skeleton h-[220px] [grid-area:featured]" />
          </div>
        </div>
      );
    }

    if (!authQuery.data?.user) {
      return (
        <div className="dv-home-wrap">
          <section className="mx-auto max-w-[640px] rounded-[var(--radius-xl)] border border-border-subtle bg-bg-surface p-8 text-center">
            <h2 className="text-2xl font-bold text-text-primary">Welcome to DuoVerse</h2>
            <p className="mt-2 text-sm text-text-secondary">
              Log in to play with your Duo, send messages, and join live party voice.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-3">
              <Button asChild>
                <Link href={ROUTES.login}>Log in</Link>
              </Button>
              <Button asChild variant="secondary">
                <Link href={ROUTES.register}>Create account</Link>
              </Button>
            </div>
          </section>
        </div>
      );
    }

    const me = authQuery.data.user;
    const friends: FriendSummary[] = (liveFriendsQuery.data?.items ?? []).map((item) => ({
      uid: item.uid,
      nickname: item.nickname,
      avatar: item.avatar,
      level: item.level,
      presence: item.presence,
      note: item.note,
      isDuo: item.isDuo,
      duoStreakDays: item.duoStreakDays,
      relationship: item.relationship,
    }));

    const quests: QuestItem[] = liveQuestsQuery.data?.quests ?? [];

    const recentGames: RecentGameItem[] = (liveHistoryQuery.data?.items ?? []).map((m) => ({
      gameId: m.gameId,
      recencyLabel: formatShortRelativeTime(m.playedAtIso),
    }));

    const handleLiveInvite = (friend: FriendSummary) => {
      void (async () => {
        try {
          const existingRoom = useRealtimeStore.getState().liveRoom;
          const room =
            existingRoom && existingRoom.status === "waiting"
              ? existingRoom
              : await createLiveRoom(activeRoom?.gameId ?? "tic-tac-toe");
          await sendLiveRoomInvite(room.code, friend.uid);
          useRealtimeStore.getState().applyRoomState(room);
          setActiveRoom({ code: room.code, gameId: room.gameId });
          pushToast(`Invited ${friend.nickname} to room ${room.code}`, "success");
          router.push(ROUTES.room(room.code));
        } catch (err) {
          pushToast(
            err instanceof DuoVerseApiError ? err.message : "Could not send invite.",
            "error",
          );
        }
      })();
    };

    return (
      <div className="dv-home-wrap">
        <PlayerStrip me={me} isNewPlayer={recentGames.length === 0} />
        <div className="dv-home-layout">
          <HomeHero
            me={me}
            friends={friends}
            isNewPlayer={recentGames.length === 0}
            invitedMap={invitedMap}
            onInvite={handleLiveInvite}
          />
          <DailyQuestsCard quests={quests} />
          <RecentlyPlayedSection
            recentGames={recentGames}
            isNewPlayer={recentGames.length === 0}
            isError={liveHistoryQuery.isError}
            onRetry={() => void liveHistoryQuery.refetch()}
          />
          <FeaturedGameCard gameId="tic-tac-toe" />
        </div>
      </div>
    );
  }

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
