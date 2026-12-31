"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Bell, LogOut, Mic, MicOff, Search, Settings, User } from "lucide-react";
import { Avatar } from "@/components/shared/avatar";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useLogout } from "@/features/auth/hooks/use-logout";
import {
  useAcceptDuoRequestMutation,
  useAcceptFriendRequestMutation,
  useDeclineDuoRequestMutation,
  useDeclineFriendRequestMutation,
  useMarkAllNotificationsReadMutation,
  useMarkNotificationReadMutation,
} from "@/features/social/hooks/use-social-queries";
import { extractRoomCodeFromInvite } from "@/features/social/social-mappers";
import { DuoVerseApiError } from "@/lib/api/client";
import { joinLiveRoom } from "@/lib/api/games";
import { isMockMode } from "@/lib/env";
import { useGlobalShortcuts } from "@/lib/hooks/use-global-shortcuts";
import { ROUTES } from "@/lib/constants/routes";
import { useInviteBannerStore } from "@/stores/use-invite-banner-store";
import { useOverlayStore } from "@/stores/use-overlay-store";
import { useRealtimeStore } from "@/stores/use-realtime-store";
import { useRoomSessionStore } from "@/stores/use-room-session-store";
import { useSocialStore } from "@/stores/use-social-store";
import { useToastStore } from "@/stores/use-toast-store";
import { useUiPrefsStore } from "@/stores/use-ui-prefs-store";
import { useVoiceSession } from "@/providers/voice-provider";
import { useVoiceStore } from "@/stores/use-voice-store";
import type { CurrentPlayer, NotificationItem } from "@/types";

interface TopBarProps {
  title: string;
  me: CurrentPlayer;
  notifications: NotificationItem[];
  unreadCountOverride?: number;
  showMobileMic: boolean;
}

export function TopBar({
  title,
  me,
  notifications,
  unreadCountOverride,
  showMobileMic,
}: TopBarProps) {
  const router = useRouter();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [searchValue, setSearchValue] = useState("");

  const popover = useOverlayStore((s) => s.popover);
  const setPopover = useOverlayStore((s) => s.setPopover);
  const closePopover = useOverlayStore((s) => s.closePopover);
  const pushToast = useToastStore((s) => s.push);
  const shortcutsEnabled = useUiPrefsStore((s) => s.singleKeyShortcuts);

  const acceptFriendReq = useSocialStore((s) => s.acceptFriendReq);
  const declineFriendReq = useSocialStore((s) => s.declineFriendReq);
  const markNotificationRead = useSocialStore((s) => s.markNotificationRead);
  const markAllNotificationsRead = useSocialStore((s) => s.markAllNotificationsRead);
  const acceptFriendReqMut = useAcceptFriendRequestMutation();
  const declineFriendReqMut = useDeclineFriendRequestMutation();
  const acceptDuoReqMut = useAcceptDuoRequestMutation();
  const declineDuoReqMut = useDeclineDuoRequestMutation();
  const markNotificationReadMut = useMarkNotificationReadMutation();
  const markAllNotificationsReadMut = useMarkAllNotificationsReadMutation();
  const setActiveRoom = useInviteBannerStore((s) => s.setActiveRoom);
  const initRoom = useRoomSessionStore((s) => s.initRoom);

  const inParty = useVoiceStore((s) => s.inParty);
  const muted = useVoiceStore((s) => s.muted);
  const { toggleMute } = useVoiceSession();
  const { logout, isLoggingOut } = useLogout();
  const showAccountMenu = !isMockMode && me.uid !== "GUEST";

  const unreadCount = unreadCountOverride ?? notifications.filter((n) => !n.read).length;

  useGlobalShortcuts({
    enabled: shortcutsEnabled,
    onFocusSearch: () => searchInputRef.current?.focus(),
    onToggleMute: inParty ? () => void toggleMute() : undefined,
    onEscape: () => {
      if (popover) closePopover();
    },
  });

  return (
    <header className="fixed inset-x-0 left-[var(--rail)] top-[var(--banner-offset)] z-[var(--z-sticky)] flex h-[calc(var(--topbar)+env(safe-area-inset-top))] items-center gap-3 border-b border-border-subtle bg-bg-base/85 px-4 pt-[env(safe-area-inset-top)] backdrop-blur-xl sm:px-6">
      <h1 className="truncate text-[18px] font-semibold leading-6 tracking-[-0.015em] text-text-primary sm:text-[20px]">
        {title}
      </h1>

      <label className="ml-auto hidden h-10 w-[min(300px,32vw)] items-center gap-2 rounded-[var(--radius-md)] border border-border-subtle bg-bg-surface px-3 text-text-muted transition-[border-color,background-color] duration-[var(--dur-fast)] ease-[var(--ease-out)] focus-within:border-border-strong focus-within:bg-bg-raised sm:flex">
        <Search className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
        <input
          ref={searchInputRef}
          id="player-search"
          type="search"
          enterKeyHint="search"
          value={searchValue}
          onChange={(e) => setSearchValue(e.target.value)}
          placeholder="Search players"
          aria-label="Search players"
          onKeyDown={(e) => {
            if (e.key === "Enter" && searchValue.trim()) {
              router.push(ROUTES.friendsFind);
            } else if (e.key === "Escape") {
              e.currentTarget.blur();
            }
          }}
          className="min-w-0 flex-1 bg-transparent text-base text-text-primary placeholder:text-text-muted focus:outline-none"
        />
        <kbd className="dv-mono rounded-[4px] border border-border-subtle bg-bg-overlay px-1.5 text-[11px] font-medium leading-4 text-text-secondary">
          /
        </kbd>
      </label>

      <div className="ml-auto flex items-center gap-2 sm:ml-0">
        {showMobileMic && inParty && (
          <IconButton
            label={muted ? "Unmute microphone" : "Mute microphone"}
            variant={muted ? "on" : "filled"}
            aria-pressed={muted}
            onClick={() => void toggleMute()}
            className="sm:hidden"
          >
            {muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
          </IconButton>
        )}

        <Popover
          open={popover === "bell"}
          onOpenChange={(open) => setPopover(open ? "bell" : null)}
        >
          <PopoverTrigger asChild>
            <IconButton
              label="Notifications"
              aria-expanded={popover === "bell"}
              badge={unreadCount}
            >
              <Bell className="h-6 w-6" aria-hidden="true" />
            </IconButton>
          </PopoverTrigger>
          <PopoverContent aria-label="Notifications" align="end" sideOffset={8}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[17px] font-semibold leading-6 text-text-primary sm:text-[18px]">
                Notifications
              </h2>
              <div className="flex items-center gap-3">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    disabled={markAllNotificationsReadMut.isPending}
                    onClick={async () => {
                      if (isMockMode) {
                        markAllNotificationsRead();
                        return;
                      }
                      try {
                        await markAllNotificationsReadMut.mutateAsync();
                      } catch (err) {
                        pushToast(
                          err instanceof DuoVerseApiError
                            ? err.message
                            : "Could not mark notifications as read.",
                          "error",
                        );
                      }
                    }}
                    className="text-xs font-medium text-text-secondary hover:text-text-primary hover:underline disabled:opacity-50"
                  >
                    Mark all read
                  </button>
                )}
                <Link
                  href={ROUTES.notifications}
                  onClick={closePopover}
                  className="text-xs font-semibold text-primary hover:underline"
                >
                  See all
                </Link>
              </div>
            </div>

            {notifications.length === 0 ? (
              <p className="mt-3 text-sm leading-5 text-text-secondary">
                Nothing yet. Invites and requests show up here.
              </p>
            ) : (
              <div className="mt-1 divide-y divide-border-subtle">
                {notifications.slice(0, 10).map((item) => {
                  const isDuoInvite = item.subtitle === "Mutual Duo invitation";
                  return (
                  <div
                    key={item.id}
                    className={`py-3 first:pt-2 last:pb-0 ${!item.read ? "bg-bg-raised/30 -mx-2 px-2 rounded-[var(--radius-sm)]" : ""}`}
                  >
                    <div className="flex items-center gap-3">
                      {item.actor && (
                        <Avatar avatar={item.actor.avatar} label={item.actor.nickname} size={40} />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <b className="truncate text-sm font-bold leading-5 text-text-primary">
                            {item.title}
                          </b>
                          {!item.read && (
                            <span
                              aria-label="Unread"
                              className="h-2 w-2 shrink-0 rounded-full bg-primary"
                            />
                          )}
                        </div>
                        <span className="dv-mono block truncate text-xs font-medium leading-4 text-text-muted">
                          {item.subtitle}
                        </span>
                      </div>
                      {!item.read &&
                        !(item.type === "friend_request" && item.actor && item.requestId) &&
                        !(item.type === "room_invite" && !item.roomClosed) && (
                          <button
                            type="button"
                            disabled={markNotificationReadMut.isPending}
                            onClick={() => {
                              if (isMockMode) {
                                markNotificationRead(item.id);
                              } else {
                                void markNotificationReadMut.mutateAsync(item.id).catch((err) => {
                                  pushToast(
                                    err instanceof DuoVerseApiError
                                      ? err.message
                                      : "Could not mark notification as read.",
                                    "error",
                                  );
                                });
                              }
                            }}
                            className="shrink-0 text-xs font-semibold text-primary hover:underline disabled:opacity-50"
                          >
                            Read
                          </button>
                        )}
                    </div>

                    {item.type === "friend_request" && item.actor && (
                      <div className="ml-[52px] mt-2 flex gap-2">
                        <Button
                          size="sm"
                          loading={isDuoInvite ? acceptDuoReqMut.isPending : acceptFriendReqMut.isPending}
                          onClick={async () => {
                            if (isMockMode) {
                              const res = acceptFriendReq(item.actor!.uid);
                              if (res.ok) {
                                pushToast(
                                  `Accepted ${item.actor!.nickname}’s request (mock preview)`,
                                  "success",
                                );
                              } else {
                                pushToast(res.reason, "error");
                              }
                            } else if (item.requestId) {
                              try {
                                if (isDuoInvite) {
                                  await acceptDuoReqMut.mutateAsync(item.requestId);
                                } else {
                                  await acceptFriendReqMut.mutateAsync(item.requestId);
                                }
                                await markNotificationReadMut.mutateAsync(item.id).catch(() => {});
                                pushToast(
                                  isDuoInvite
                                    ? `${item.actor!.nickname} is now your Duo`
                                    : `Accepted ${item.actor!.nickname}’s request`,
                                  "success",
                                );
                              } catch (err) {
                                pushToast(
                                  err instanceof DuoVerseApiError
                                    ? err.message
                                    : "Could not accept request.",
                                  "error",
                                );
                              }
                            }
                            closePopover();
                          }}
                        >
                          Accept
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={isDuoInvite ? declineDuoReqMut.isPending : declineFriendReqMut.isPending}
                          onClick={async () => {
                            if (isMockMode) {
                              const res = declineFriendReq(item.actor!.uid);
                              if (res.ok) {
                                pushToast("Friend request declined (mock preview)", "info");
                              }
                            } else if (item.requestId) {
                              try {
                                if (isDuoInvite) {
                                  await declineDuoReqMut.mutateAsync(item.requestId);
                                } else {
                                  await declineFriendReqMut.mutateAsync(item.requestId);
                                }
                                await markNotificationReadMut.mutateAsync(item.id).catch(() => {});
                                pushToast(
                                  isDuoInvite ? "Duo invitation declined" : "Friend request declined",
                                  "info",
                                );
                              } catch (err) {
                                pushToast(
                                  err instanceof DuoVerseApiError
                                    ? err.message
                                    : "Could not decline request.",
                                  "error",
                                );
                              }
                            }
                            closePopover();
                          }}
                        >
                          Decline
                        </Button>
                      </div>
                    )}

                    {item.type === "room_invite" && (
                      <div className="ml-[52px] mt-2 flex items-center gap-2">
                        {item.roomClosed ? (
                          <span className="rounded-full border border-border-subtle bg-bg-raised px-2.5 py-0.5 text-xs font-medium text-text-muted">
                            Room closed
                          </span>
                        ) : (
                          <Button
                            size="sm"
                            onClick={async () => {
                              const code = extractRoomCodeFromInvite(item);
                              if (!code) {
                                pushToast("This invitation is missing a valid room code.", "error");
                                closePopover();
                                return;
                              }
                              if (isMockMode) {
                                setActiveRoom({ code, gameId: "tic-tac-toe" });
                                initRoom(code, "tic-tac-toe");
                                markNotificationRead(item.id);
                                closePopover();
                                router.push(ROUTES.room(code));
                                return;
                              }
                              try {
                                const room = await joinLiveRoom(code);
                                useRealtimeStore.getState().applyRoomState(room);
                                setActiveRoom({ code: room.code, gameId: room.gameId });
                                void markNotificationReadMut.mutateAsync(item.id).catch(() => {});
                                closePopover();
                                router.push(ROUTES.room(room.code));
                              } catch (err) {
                                pushToast(
                                  err instanceof DuoVerseApiError
                                    ? err.message
                                    : "This room is no longer available.",
                                  "error",
                                );
                                closePopover();
                              }
                            }}
                          >
                            Join room
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                  );
                })}
              </div>
            )}
          </PopoverContent>
        </Popover>

        {showAccountMenu ? (
          <Popover
            open={popover === "account"}
            onOpenChange={(open) => setPopover(open ? "account" : null)}
          >
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="Account menu"
                aria-expanded={popover === "account"}
                className="inline-flex h-11 w-11 items-center justify-center rounded-full"
              >
                <Avatar avatar={me.avatar} label={`${me.nickname} avatar`} size={40} />
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" sideOffset={8} className="w-[240px] p-2">
              <div className="border-b border-border-subtle px-2.5 pb-2 pt-1">
                <b className="block truncate text-sm font-bold text-text-primary">{me.nickname}</b>
                <span className="dv-mono block truncate text-xs text-text-muted">{me.uid}</span>
              </div>
              <div className="mt-1 space-y-1">
                <Button
                  asChild
                  variant="ghost"
                  className="w-full justify-start"
                  onClick={closePopover}
                >
                  <Link href={ROUTES.me}>
                    <User className="h-4 w-4" aria-hidden="true" />
                    My profile
                  </Link>
                </Button>
                <Button
                  asChild
                  variant="ghost"
                  className="w-full justify-start"
                  onClick={closePopover}
                >
                  <Link href={ROUTES.settingsAccount}>
                    <Settings className="h-4 w-4" aria-hidden="true" />
                    Settings
                  </Link>
                </Button>
                <Button
                  variant="ghost"
                  className="w-full justify-start text-danger hover:bg-bg-raised"
                  loading={isLoggingOut}
                  onClick={() => void logout()}
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  Log out
                </Button>
              </div>
            </PopoverContent>
          </Popover>
        ) : (
          <Link
            href={ROUTES.me}
            aria-label="My profile"
            className="inline-flex h-11 w-11 items-center justify-center rounded-full"
          >
            <Avatar avatar={me.avatar} label={`${me.nickname} avatar`} size={40} />
          </Link>
        )}
      </div>
    </header>
  );
}
