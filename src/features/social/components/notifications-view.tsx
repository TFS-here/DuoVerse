"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Bell, CheckCheck } from "lucide-react";
import { Avatar } from "@/components/shared/avatar";
import { EmptyState } from "@/components/shared/empty-state";
import { MockNotice } from "@/components/shared/mock-notice";
import { Button } from "@/components/ui/button";
import { ROUTES } from "@/lib/constants/routes";
import { useInviteBannerStore } from "@/stores/use-invite-banner-store";
import { useRoomSessionStore } from "@/stores/use-room-session-store";
import { useSocialStore } from "@/stores/use-social-store";
import { useToastStore } from "@/stores/use-toast-store";
import { cn } from "@/lib/utils/cn";

type NotificationFilter = "all" | "unread";

export function NotificationsView() {
  const router = useRouter();
  const notifications = useSocialStore((s) => s.notifications);
  const acceptFriendReq = useSocialStore((s) => s.acceptFriendReq);
  const declineFriendReq = useSocialStore((s) => s.declineFriendReq);
  const markNotificationRead = useSocialStore((s) => s.markNotificationRead);
  const markAllNotificationsRead = useSocialStore((s) => s.markAllNotificationsRead);

  const setActiveRoom = useInviteBannerStore((s) => s.setActiveRoom);
  const initRoom = useRoomSessionStore((s) => s.initRoom);
  const pushToast = useToastStore((s) => s.push);

  const [filter, setFilter] = useState<NotificationFilter>("all");
  const unreadCount = notifications.filter((n) => !n.read).length;
  const visible =
    filter === "unread" ? notifications.filter((n) => !n.read) : notifications;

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
          onClick={() => {
            markAllNotificationsRead();
            pushToast("All notifications marked as read (mock preview)", "success");
          }}
        >
          <CheckCheck className="h-4 w-4" aria-hidden="true" />
          Mark all as read
        </Button>
      </div>

      <MockNotice message="Mock notifications — no push notification service is active. 30-day retention will be enforced by the backend database later, not client-only state." />

      {visible.length === 0 ? (
        <EmptyState
          message={
            filter === "unread"
              ? "You’re all caught up — no unread notifications."
              : "No notifications yet."
          }
        />
      ) : (
        <div className="divide-y divide-border-subtle overflow-hidden rounded-[var(--radius-lg)] bg-bg-surface">
          {visible.map((item) => (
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

                {!item.read && item.type !== "friend_request" && item.type !== "room_invite" && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => markNotificationRead(item.id)}
                  >
                    Mark read
                  </Button>
                )}
              </div>

              {item.type === "friend_request" && item.actor && (
                <div className="ml-[52px] mt-3 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={() => {
                      const res = acceptFriendReq(item.actor!.uid);
                      if (res.ok) {
                        pushToast(`Accepted ${item.actor!.nickname}’s request (mock preview)`, "success");
                      }
                    }}
                  >
                    Accept
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      const res = declineFriendReq(item.actor!.uid);
                      if (res.ok) pushToast("Request declined (mock preview)", "info");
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
                      onClick={() => {
                        const code = item.roomCode ?? "K7QM4X";
                        setActiveRoom({ code, gameId: "tic-tac-toe" });
                        initRoom(code, "tic-tac-toe");
                        markNotificationRead(item.id);
                        router.push(ROUTES.room(code));
                      }}
                    >
                      Join room
                    </Button>
                  )}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
