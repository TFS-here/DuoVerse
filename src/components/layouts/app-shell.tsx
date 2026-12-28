"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { DesktopRail } from "@/components/layouts/desktop-rail";
import { FriendsPanel } from "@/components/layouts/friends-panel";
import { MobileTabBar } from "@/components/layouts/mobile-tab-bar";
import { TopBar } from "@/components/layouts/top-bar";
import { ROUTES_WITHOUT_FRIENDS_PANEL } from "@/lib/constants/routes";
import { useIsVirtualKeyboardOpen } from "@/lib/hooks/use-visual-viewport";
import { useHomeDashboard } from "@/features/home/hooks/use-home-dashboard";
import { useUnreadMessagesQuery } from "@/features/messaging/hooks/use-messaging-queries";
import { useRealtimeSession } from "@/features/realtime/hooks/use-realtime-session";
import { isMockMode } from "@/lib/env";
import { MOCK_BANGLA_NAME_OVERRIDES, MOCK_ME_RETURNING, MOCK_PARTY_MEMBERS_RETURNING } from "@/mocks/fixtures/home";
import { useDevMockStore } from "@/stores/use-dev-mock-store";
import { useInviteBannerStore } from "@/stores/use-invite-banner-store";
import { isFocusRoomStatus, useRoomSessionStore } from "@/stores/use-room-session-store";
import { useSocialStore } from "@/stores/use-social-store";
import { useToastStore } from "@/stores/use-toast-store";
import { useVoiceStore } from "@/stores/use-voice-store";
import type { FriendSummary } from "@/types";
import { cn } from "@/lib/utils/cn";

interface AppShellProps {
  pageTitle?: string;
  children: ReactNode;
}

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
  const pathname = usePathname();
  const keyboardOpen = useIsVirtualKeyboardOpen();
  const previewMode = useDevMockStore((s) => s.previewMode);
  const showBanglaSample = useDevMockStore((s) => s.showBanglaSample);

  const inParty = useVoiceStore((s) => s.inParty);
  const seedMockParty = useVoiceStore((s) => s.seedMockParty);
  const activeRoom = useInviteBannerStore((s) => s.activeRoom);
  const invitedMap = useInviteBannerStore((s) => s.invitedUids);
  const toggleFriendInvite = useInviteBannerStore((s) => s.toggleFriendInvite);
  const roomStatus = useRoomSessionStore((s) => s.status);
  const socialNotifications = useSocialStore((s) => s.notifications);
  const relationships = useSocialStore((s) => s.relationships);
  const pushToast = useToastStore((s) => s.push);

  const isMatchFocusRoute = pathname.startsWith("/room/") && isFocusRoomStatus(roomStatus);

  const seededRef = useRef(false);

  const { data } = useHomeDashboard();
  const unreadMessagesQuery = useUnreadMessagesQuery(previewMode !== "new");
  // Opens single /realtime Socket.IO session only when NEXT_PUBLIC_API_MODE=http.
  useRealtimeSession(!isMockMode);

  // Seed mock returning party once on initial mount so the persistent ActivityBar matches the prototype.
  useEffect(() => {
    if (seededRef.current) return;
    seededRef.current = true;
    if (previewMode !== "new") {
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
  const me = data?.me ?? MOCK_ME_RETURNING;
  const friends = (data?.friends ?? [])
    .filter((friend) => relationships[friend.uid] !== "blocked")
    .map((friend) =>
      friend.isDuo && !inParty
        ? { ...friend, presence: "online" as const, note: "Online" }
        : friend,
    );
  // Single source of truth: TopBar bell & /notifications both read from useSocialStore.
  // In M1's "new player" preview state, notifications & badges remain empty/0.
  const isNewPreview = previewMode === "new";
  const notifications = isNewPreview
    ? []
    : socialNotifications.map((item) => ({
        ...item,
        title:
          showBanglaSample && item.type === "message"
            ? `${MOCK_BANGLA_NAME_OVERRIDES.nusrat} একটি মেসেজ পাঠিয়েছেন`
            : showBanglaSample && item.type === "friend_request"
              ? `${MOCK_BANGLA_NAME_OVERRIDES.kamal} থেকে ফ্রেন্ড রিকোয়েস্ট`
              : item.title,
      }));

  const pendingFriendRequestCount = isNewPreview
    ? 0
    : Object.values(relationships).filter((rel) => rel === "request_received").length;

  const badges = {
    friends: pendingFriendRequestCount,
    chat: isNewPreview ? 0 : (unreadMessagesQuery.data?.totalUnread ?? data?.unreadMessageCount ?? 0),
  };

  const handleInvite = (friend: FriendSummary) => {
    const nowInvited = toggleFriendInvite(friend.uid);
    pushToast(
      nowInvited
        ? `Invite sent to ${friend.nickname} (mock preview)`
        : `Invite to ${friend.nickname} cancelled (mock preview)`,
      "success",
    );
  };

  const title = resolveTitle(pathname, pageTitle);

  return (
    <div className={cn("min-h-dvh bg-bg-base", !hideFriendsPanel && "dv-shell-has-friends")}>
      <DesktopRail badges={badges} reserveBottomSpace={hasBottomBar} />

      <TopBar
        title={title}
        me={me}
        notifications={notifications}
        showMobileMic={keyboardOpen}
      />

      <main
        id="main"
        className="pl-[calc(var(--rail)+16px)] pr-[calc(var(--friends)+16px)] pt-[calc(var(--topbar)+var(--banner-offset)+16px)] sm:pl-[calc(var(--rail)+24px)] sm:pr-[calc(var(--friends)+24px)] sm:pt-[calc(var(--topbar)+var(--banner-offset)+24px)] lg:pl-[calc(var(--rail)+32px)] lg:pr-[calc(var(--friends)+32px)]"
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
          isLoading={previewMode === "loading"}
          invitedMap={invitedMap}
          onInvite={handleInvite}
          hasBottomBar={hasBottomBar}
        />
      )}

      <MobileTabBar badges={badges} hidden={keyboardOpen} />
    </div>
  );
}
