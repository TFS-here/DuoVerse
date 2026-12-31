"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { DesktopRail } from "@/components/layouts/desktop-rail";
import { FriendsPanel } from "@/components/layouts/friends-panel";
import { MobileTabBar } from "@/components/layouts/mobile-tab-bar";
import { TopBar } from "@/components/layouts/top-bar";
import { ROUTES, ROUTES_WITHOUT_FRIENDS_PANEL } from "@/lib/constants/routes";
import { useIsVirtualKeyboardOpen } from "@/lib/hooks/use-visual-viewport";
import { useAuthSession } from "@/features/auth/hooks/use-auth-session";
import { useHomeDashboard } from "@/features/home/hooks/use-home-dashboard";
import { useUnreadMessagesQuery } from "@/features/messaging/hooks/use-messaging-queries";
import { IncomingInviteDialog } from "@/features/realtime/components/incoming-invite-dialog";
import { useRealtimeSession } from "@/features/realtime/hooks/use-realtime-session";
import {
  useFriendRequestsQuery,
  useFriendsQuery,
  useNotificationsQuery,
} from "@/features/social/hooks/use-social-queries";
import { mapNotificationDtoToItem } from "@/features/social/social-mappers";
import { DuoVerseApiError } from "@/lib/api/client";
import { createLiveRoom, sendLiveRoomInvite } from "@/lib/api/games";
import { isMockMode } from "@/lib/env";
import {
  MOCK_BANGLA_NAME_OVERRIDES,
  MOCK_ME_RETURNING,
  MOCK_PARTY_MEMBERS_RETURNING,
} from "@/mocks/fixtures/home";
import { useDevMockStore } from "@/stores/use-dev-mock-store";
import { useInviteBannerStore } from "@/stores/use-invite-banner-store";
import { useRealtimeStore } from "@/stores/use-realtime-store";
import { isFocusRoomStatus, useRoomSessionStore } from "@/stores/use-room-session-store";
import { useSocialStore } from "@/stores/use-social-store";
import { useToastStore } from "@/stores/use-toast-store";
import { useVoiceStore } from "@/stores/use-voice-store";
import type { CurrentPlayer, FriendSummary } from "@/types";
import { cn } from "@/lib/utils/cn";

interface AppShellProps {
  pageTitle?: string;
  children: ReactNode;
}

const GUEST_PLAYER: CurrentPlayer = {
  uid: "GUEST",
  nickname: "Guest",
  avatar: {
    bg: "#3D3178",
    skin: "#C68642",
    hair: "#241936",
    outfit: "#8B6DF0",
    hairStyle: "short",
    accessory: "none",
  },
  level: 1,
  xp: 0,
  emailVerified: false,
  onboardingComplete: false,
  suspended: false,
};

const TITLE_MAP: Record<string, string> = {
  "/home": "Home",
  "/quests": "Daily quests",
  "/play": "Play",
  "/friends": "Friends",
  "/friends/requests": "Friend requests",
  "/friends/find": "Find friends",
  "/friends/duo": "Your Duo",
  "/messages": "Messages",
  "/ranks": "Ranks",
  "/notifications": "Notifications",
  "/me": "Me",
  "/me/avatar": "Avatar editor",
  "/me/history": "Match history",
  "/settings/account": "Account settings",
  "/settings/privacy": "Privacy settings",
  "/settings/audio": "Audio settings",
  "/settings/notifications": "Notification settings",
  "/settings/accessibility": "Accessibility",
  "/settings/blocked": "Blocked players",
  "/settings/reports": "My reports",
};

function resolveTitle(pathname: string, explicit?: string): string {
  if (explicit) return explicit;
  if (TITLE_MAP[pathname]) return TITLE_MAP[pathname];
  if (pathname.startsWith("/play/")) return "Game details";
  if (pathname.startsWith("/room/")) return "Waiting room";
  if (pathname.startsWith("/players/")) return "Player profile";
  if (pathname.startsWith("/messages/")) return "Messages";
  return "DuoVerse";
}

export function AppShell({ pageTitle, children }: AppShellProps) {
  const router = useRouter();
  const pathname = usePathname();
  const keyboardOpen = useIsVirtualKeyboardOpen();
  const previewMode = useDevMockStore((s) => s.previewMode);
  const showBanglaSample = useDevMockStore((s) => s.showBanglaSample);

  const inParty = useVoiceStore((s) => s.inParty);
  const seedMockParty = useVoiceStore((s) => s.seedMockParty);
  const activeRoom = useInviteBannerStore((s) => s.activeRoom);
  const setActiveRoom = useInviteBannerStore((s) => s.setActiveRoom);
  const invitedMap = useInviteBannerStore((s) => s.invitedUids);
  const toggleFriendInvite = useInviteBannerStore((s) => s.toggleFriendInvite);
  const roomStatus = useRoomSessionStore((s) => s.status);
  const socialNotifications = useSocialStore((s) => s.notifications);
  const relationships = useSocialStore((s) => s.relationships);
  const pushToast = useToastStore((s) => s.push);

  const isMatchFocusRoute = pathname.startsWith("/room/") && isFocusRoomStatus(roomStatus);

  const seededRef = useRef(false);

  const authQuery = useAuthSession();
  const isAuthedLive = !isMockMode && Boolean(authQuery.data?.user);

  const { data } = useHomeDashboard();
  const liveFriendsQuery = useFriendsQuery(isAuthedLive);
  const liveIncomingQuery = useFriendRequestsQuery("incoming", isAuthedLive);
  const liveNotificationsQuery = useNotificationsQuery("all", isAuthedLive);
  const unreadMessagesQuery = useUnreadMessagesQuery(
    isMockMode ? previewMode !== "new" : isAuthedLive,
  );
  // Opens single /realtime Socket.IO session only when NEXT_PUBLIC_API_MODE=http.
  useRealtimeSession(isAuthedLive);

  // Seed mock returning party once on initial mount strictly in mock preview mode.
  useEffect(() => {
    if (seededRef.current) return;
    seededRef.current = true;
    if (isMockMode && previewMode !== "new") {
      seedMockParty(MOCK_PARTY_MEMBERS_RETURNING);
    }
  }, [previewMode, seedMockParty]);

  if (isMatchFocusRoute) {
    return <>{children}</>;
  }

  const hideFriendsPanel = ROUTES_WITHOUT_FRIENDS_PANEL.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

  const hasBottomBar = (inParty || Boolean(activeRoom)) && !keyboardOpen;
  const isNewPreview = isMockMode && previewMode === "new";

  const me: CurrentPlayer = isMockMode
    ? (data?.me ?? MOCK_ME_RETURNING)
    : (authQuery.data?.user ?? GUEST_PLAYER);

  const friends: FriendSummary[] = isMockMode
    ? (data?.friends ?? [])
        .filter((friend) => relationships[friend.uid] !== "blocked")
        .map((friend) =>
          friend.isDuo && !inParty
            ? { ...friend, presence: "online" as const, note: "Online" }
            : friend,
        )
    : (liveFriendsQuery.data?.items ?? []).map((item) => ({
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

  const notifications = isMockMode
    ? isNewPreview
      ? []
      : socialNotifications.map((item) => ({
          ...item,
          title:
            showBanglaSample && item.type === "message"
              ? `${MOCK_BANGLA_NAME_OVERRIDES.nusrat} একটি মেসেজ পাঠিয়েছেন`
              : showBanglaSample && item.type === "friend_request"
                ? `${MOCK_BANGLA_NAME_OVERRIDES.kamal} থেকে ফ্রেন্ড রিকোয়েস্ট`
                : item.title,
        }))
    : (liveNotificationsQuery.data?.items ?? []).map(mapNotificationDtoToItem);

  const unreadNotificationCount = isMockMode
    ? undefined
    : (liveNotificationsQuery.data?.unreadCount ?? 0);

  const pendingFriendRequestCount = isMockMode
    ? isNewPreview
      ? 0
      : Object.values(relationships).filter((rel) => rel === "request_received").length
    : (liveIncomingQuery.data?.items.length ?? 0);

  const badges = {
    friends: pendingFriendRequestCount,
    chat: isMockMode
      ? isNewPreview
        ? 0
        : (unreadMessagesQuery.data?.totalUnread ?? data?.unreadMessageCount ?? 0)
      : (unreadMessagesQuery.data?.totalUnread ?? 0),
  };

  const handleInvite = (friend: FriendSummary) => {
    if (isMockMode) {
      const nowInvited = toggleFriendInvite(friend.uid);
      pushToast(
        nowInvited
          ? `Invite sent to ${friend.nickname} (mock preview)`
          : `Invite to ${friend.nickname} cancelled (mock preview)`,
        "success",
      );
      return;
    }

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
        if (pathname.toUpperCase() !== ROUTES.room(room.code).toUpperCase()) {
          router.push(ROUTES.room(room.code));
        }
      } catch (err) {
        pushToast(
          err instanceof DuoVerseApiError ? err.message : "Could not send invite.",
          "error",
        );
      }
    })();
  };

  const title = resolveTitle(pathname, pageTitle);
  const friendsLoading = isMockMode
    ? previewMode === "loading"
    : isAuthedLive && liveFriendsQuery.isLoading;

  return (
    <div className={cn("min-h-dvh bg-bg-base", !hideFriendsPanel && "dv-shell-has-friends")}>
      <DesktopRail badges={badges} reserveBottomSpace={hasBottomBar} />

      <TopBar
        title={title}
        me={me}
        notifications={notifications}
        unreadCountOverride={unreadNotificationCount}
        showMobileMic={keyboardOpen}
      />

      <main
        id="main"
        className="pl-[calc(var(--rail)+16px)] pr-[calc(var(--friends)+16px)] pt-[calc(var(--topbar)+var(--banner-offset)+env(safe-area-inset-top)+16px)] sm:pl-[calc(var(--rail)+24px)] sm:pr-[calc(var(--friends)+24px)] sm:pt-[calc(var(--topbar)+var(--banner-offset)+env(safe-area-inset-top)+24px)] lg:pl-[calc(var(--rail)+32px)] lg:pr-[calc(var(--friends)+32px)]"
        style={{
          paddingBottom: keyboardOpen
            ? "24px"
            : hasBottomBar
              ? "calc(var(--tabs) + var(--activity) + env(safe-area-inset-bottom) + 24px)"
              : "calc(var(--tabs) + env(safe-area-inset-bottom) + 24px)",
        }}
      >
        {children}
      </main>

      {!hideFriendsPanel && (
        <FriendsPanel
          friends={friends}
          isLoading={friendsLoading}
          invitedMap={invitedMap}
          onInvite={handleInvite}
          hasBottomBar={hasBottomBar}
        />
      )}

      <MobileTabBar badges={badges} hidden={keyboardOpen} />
      {!isMockMode && <IncomingInviteDialog />}
    </div>
  );
}
