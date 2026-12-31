"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Bell, CheckCheck } from "lucide-react";
import { Avatar } from "@/components/shared/avatar";
import { EmptyState } from "@/components/shared/empty-state";
import { MockNotice } from "@/components/shared/mock-notice";
import { Button } from "@/components/ui/button";
import { useAuthSession } from "@/features/auth/hooks/use-auth-session";
import {
  useAcceptDuoRequestMutation,
  useAcceptFriendRequestMutation,
  useDeclineDuoRequestMutation,
  useDeclineFriendRequestMutation,
  useMarkAllNotificationsReadMutation,
  useMarkNotificationReadMutation,
  useNotificationsQuery,
} from "@/features/social/hooks/use-social-queries";
import {
  extractRoomCodeFromInvite,
  mapNotificationDtoToItem,
} from "@/features/social/social-mappers";
import { DuoVerseApiError } from "@/lib/api/client";
import { joinLiveRoom } from "@/lib/api/games";
import { ROUTES } from "@/lib/constants/routes";
import { isMockMode } from "@/lib/env";
import { useInviteBannerStore } from "@/stores/use-invite-banner-store";
import { useRealtimeStore } from "@/stores/use-realtime-store";
import { useRoomSessionStore } from "@/stores/use-room-session-store";
import { useSocialStore } from "@/stores/use-social-store";
import { useToastStore } from "@/stores/use-toast-store";
import { cn } from "@/lib/utils/cn";

type NotificationFilter = "all" | "unread";

export function NotificationsView() {
  const router = useRouter();
  const authQuery = useAuthSession();
  const isAuthedLive = !isMockMode && Boolean(authQuery.data?.user);

  const mockNotifications = useSocialStore((s) => s.notifications);
  const acceptFriendReq = useSocialStore((s) => s.acceptFriendReq);
  const declineFriendReq = useSocialStore((s) => s.declineFriendReq);
  const markNotificationRead = useSocialStore((s) => s.markNotificationRead);
  const markAllNotificationsRead = useSocialStore((s) => s.markAllNotificationsRead);

  const setActiveRoom = useInviteBannerStore((s) => s.setActiveRoom);
  const initRoom = useRoomSessionStore((s) => s.initRoom);
  const pushToast = useToastStore((s) => s.push);

  const [filter, setFilter] = useState<NotificationFilter>("all");
  const liveQuery = useNotificationsQuery(filter, isAuthedLive);
  const markReadMut = useMarkNotificationReadMutation();
  const markAllMut = useMarkAllNotificationsReadMutation();
  const acceptReqMut = useAcceptFriendRequestMutation();
  const declineReqMut = useDeclineFriendRequestMutation();
  const acceptDuoReqMut = useAcceptDuoRequestMutation();
  const declineDuoReqMut = useDeclineDuoRequestMutation();

  if (!isMockMode && !authQuery.isLoading && !authQuery.data?.user) {
    return (
      <div className="mx-auto max-w-[840px] space-y-6">
        <EmptyState
          message="Sign in to view your notifications."
          action={
            <Button asChild>
              <Link href={ROUTES.login}>Log in</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const notifications = isMockMode
    ? mockNotifications
    : (liveQuery.data?.items ?? []).map(mapNotificationDtoToItem);
  const unreadCount = isMockMode
    ? mockNotifications.filter((n) => !n.read).length
    : (liveQuery.data?.unreadCount ?? 0);
  const visible = isMockMode
    ? filter === "unread"
      ? notifications.filter((n) => !n.read)
      : notifications
    : notifications;

  return (
    <div className="mx-auto max-w-[840px] space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="group"
          aria-label="Filter notifications"
          className="inline-flex gap-1 rounded-[var(--radius-md)] bg-bg-surface p-1"
        >
          {(["all", "unread"] as const).map((tab) => {
            const active = filter === tab;
            return (
              <button
                key={tab}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(tab)}
                className={cn(
                  "min-h-[44px] rounded-[var(--radius-sm)] px-4 text-sm font-semibold capitalize transition-colors",
                  active
                    ? "bg-primary text-text-on-accent"
                    : "text-text-secondary hover:bg-bg-raised hover:text-text-primary",
                )}
              >
                {tab === "unread" ? `Unread (${unreadCount})` : "All"}
              </button>
            );
          })}
        </div>

        <Button
          size="sm"
          variant="secondary"
          disabled={unreadCount === 0}
          loading={markAllMut.isPending}
          onClick={async () => {
            if (isMockMode) {
              markAllNotificationsRead();
              pushToast("All notifications marked as read (mock preview)", "success");
              return;
            }
            try {
              await markAllMut.mutateAsync();
              pushToast("All notifications marked as read", "success");
            } catch (err) {
              pushToast(
                err instanceof DuoVerseApiError ? err.message : "Could not update notifications.",
                "error",
              );
            }
          }}
        >
          <CheckCheck className="h-4 w-4" aria-hidden="true" />
          Mark all as read
        </Button>
      </div>

      {isMockMode && (
        <MockNotice message="Mock notifications — no push notification service is active. 30-day retention will be enforced by the backend database later, not client-only state." />
      )}

      {!isMockMode && liveQuery.isLoading ? (
        <div className="dv-skeleton h-32 rounded-[var(--radius-lg)]" aria-busy="true" />
      ) : visible.length === 0 ? (
        <EmptyState
          message={
            filter === "unread"
              ? "You’re all caught up — no unread notifications."
              : "No notifications yet."
          }
        />
      ) : (
        <div className="divide-y divide-border-subtle overflow-hidden rounded-[var(--radius-lg)] bg-bg-surface">
          {visible.map((item) => {
            const isDuoInvite = item.subtitle === "Mutual Duo invitation";
            return (
            <article
              key={item.id}
              className={cn("p-4 sm:p-5", !item.read && "bg-bg-raised/40")}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  {item.actor ? (
                    <Avatar avatar={item.actor.avatar} label={item.actor.nickname} size={40} />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-bg-raised text-primary"
                    >
                      <Bell className="h-5 w-5" />
                    </span>
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <b className="text-sm font-bold leading-5 text-text-primary">
                        {item.title}
                      </b>
                      {!item.read && (
                        <span
                          aria-label="Unread"
                          className="h-2 w-2 rounded-full bg-primary"
                        />
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-text-muted">
                      {item.subtitle} · {item.timestampLabel}
                    </p>
                  </div>
                </div>

                {!item.read && (
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={markReadMut.isPending}
                    onClick={() => {
                      if (isMockMode) {
                        markNotificationRead(item.id);
                      } else {
                        void markReadMut.mutateAsync(item.id).catch((err) => {
                          pushToast(
                            err instanceof DuoVerseApiError
                              ? err.message
                              : "Could not mark notification as read.",
                            "error",
                          );
                        });
                      }
                    }}
                  >
                    Mark read
                  </Button>
                )}
              </div>

              {item.type === "friend_request" && item.actor && (
                <div className="ml-[52px] mt-3 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    loading={isDuoInvite ? acceptDuoReqMut.isPending : acceptReqMut.isPending}
                    onClick={async () => {
                      if (isMockMode) {
                        const res = acceptFriendReq(item.actor!.uid);
                        if (res.ok) {
                          pushToast(`Accepted ${item.actor!.nickname}’s request (mock preview)`, "success");
                        }
                        return;
                      }
                      if (!item.requestId) return;
                      try {
                        if (isDuoInvite) {
                          await acceptDuoReqMut.mutateAsync(item.requestId);
                        } else {
                          await acceptReqMut.mutateAsync(item.requestId);
                        }
                        await markReadMut.mutateAsync(item.id).catch(() => {});
                        pushToast(
                          isDuoInvite
                            ? `${item.actor!.nickname} is now your Duo`
                            : `Accepted ${item.actor!.nickname}’s request`,
                          "success",
                        );
                      } catch (err) {
                        pushToast(
                          err instanceof DuoVerseApiError ? err.message : "Could not accept request.",
                          "error",
                        );
                      }
                    }}
                  >
                    Accept
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={isDuoInvite ? declineDuoReqMut.isPending : declineReqMut.isPending}
                    onClick={async () => {
                      if (isMockMode) {
                        const res = declineFriendReq(item.actor!.uid);
                        if (res.ok) pushToast("Request declined (mock preview)", "info");
                        return;
                      }
                      if (!item.requestId) return;
                      try {
                        if (isDuoInvite) {
                          await declineDuoReqMut.mutateAsync(item.requestId);
                        } else {
                          await declineReqMut.mutateAsync(item.requestId);
                        }
                        await markReadMut.mutateAsync(item.id).catch(() => {});
                        pushToast(isDuoInvite ? "Duo invitation declined" : "Request declined", "info");
                      } catch (err) {
                        pushToast(
                          err instanceof DuoVerseApiError ? err.message : "Could not decline request.",
                          "error",
                        );
                      }
                    }}
                  >
                    Decline
                  </Button>
                </div>
              )}

              {item.type === "room_invite" && (
                <div className="ml-[52px] mt-3 flex flex-wrap items-center gap-2">
                  {item.roomClosed ? (
                    <span className="rounded-full border border-border-subtle bg-bg-raised px-3 py-1 text-xs font-medium text-text-muted">
                      Room closed
                    </span>
                  ) : (
                    <Button
                      size="sm"
                      onClick={async () => {
                        const code = extractRoomCodeFromInvite(item);
                        if (!code) {
                          pushToast("This invitation is missing a valid room code.", "error");
                          return;
                        }
                        if (isMockMode) {
                          setActiveRoom({ code, gameId: "tic-tac-toe" });
                          initRoom(code, "tic-tac-toe");
                          markNotificationRead(item.id);
                          router.push(ROUTES.room(code));
                          return;
                        }
                        try {
                          const room = await joinLiveRoom(code);
                          useRealtimeStore.getState().applyRoomState(room);
                          setActiveRoom({ code: room.code, gameId: room.gameId });
                          void markReadMut.mutateAsync(item.id).catch(() => {});
                          router.push(ROUTES.room(room.code));
                        } catch (err) {
                          pushToast(
                            err instanceof DuoVerseApiError
                              ? err.message
                              : "This room is no longer available.",
                            "error",
                          );
                        }
                      }}
                    >
                      Join room
                    </Button>
                  )}
                </div>
              )}
            </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
