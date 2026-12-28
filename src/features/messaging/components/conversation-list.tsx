"use client";

import Link from "next/link";
import { BellOff, Lock, MessageSquarePlus, WifiOff } from "lucide-react";
import type { ConversationSummaryDTO } from "@duoverse/contracts";
import { Avatar } from "@/components/shared/avatar";
import { EmptyState } from "@/components/shared/empty-state";
import { ErrorState } from "@/components/shared/error-state";
import { Button } from "@/components/ui/button";
import { UnreadBadge } from "@/features/messaging/components/unread-badge";
import {
  formatConversationRelativeTime,
  formatPresenceLabel,
  isMutedActive,
} from "@/features/messaging/messaging-logic";
import { ROUTES } from "@/lib/constants/routes";
import { isMockMode } from "@/lib/env";
import { useDevMockStore } from "@/stores/use-dev-mock-store";
import { useRealtimeStore } from "@/stores/use-realtime-store";
import { useSocialStore } from "@/stores/use-social-store";
import { cn } from "@/lib/utils/cn";
import type { Presence } from "@/types";

interface ConversationListProps {
  items: ConversationSummaryDTO[];
  activeConversationId: string | null;
  totalUnread: number;
  selfUid: string;
  isLoading: boolean;
  isError: boolean;
  errorMessage?: string;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  offline: boolean;
  onRetry: () => void;
  onLoadMore: () => void;
  onNewMessage: () => void;
}

export function ConversationList({
  items,
  activeConversationId,
  totalUnread,
  selfUid,
  isLoading,
  isError,
  errorMessage,
  hasNextPage,
  isFetchingNextPage,
  offline,
  onRetry,
  onLoadMore,
  onNewMessage,
}: ConversationListProps) {
  const showBanglaSample = useDevMockStore((s) => s.showBanglaSample);
  const livePresence = useRealtimeStore((s) => s.presenceByUid);
  const mockDirectory = useSocialStore((s) => s.directory);
  const mockRelationships = useSocialStore((s) => s.relationships);

  const getPresence = (peerUid: string): Presence | undefined => {
    if (isMockMode) {
      const entry = mockDirectory[peerUid];
      if (!entry || entry.blockedMe || mockRelationships[peerUid] === "blocked") return undefined;
      return entry.presence;
    }
    // Live HTTP mode: strictly authorized server presence snapshot — never fabricate.
    return livePresence[peerUid];
  };

  const getIsDuo = (peerUid: string): boolean => {
    if (!isMockMode) return false;
    return mockRelationships[peerUid] === "duo";
  };

  const getDisplayNickname = (peerUid: string, fallback: string): string => {
    if (!isMockMode || !showBanglaSample) return fallback;
    if (fallback === "Nusrat") return "নুসরাত Nusrat";
    if (fallback === "Rafi") return "রাফি Rafi";
    if (fallback === "Sadia") return "সাদিয়া Sadia";
    if (fallback === "Arif") return "আরিফ Arif";
    void peerUid;
    return fallback;
  };

  return (
    <aside
      aria-label="Conversations"
      className="flex h-full min-h-0 flex-col bg-bg-surface md:border-r md:border-border-subtle"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border-subtle px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="truncate text-[17px] font-bold leading-6 text-text-primary">Chats</h2>
          <UnreadBadge count={totalUnread} />
        </div>
        <Button
          size="sm"
          variant="secondary"
          onClick={onNewMessage}
          aria-label="Start a new message"
        >
          <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
          <span>New</span>
        </Button>
      </div>

      {offline && (
        <div
          role="status"
          className="flex items-center gap-2 border-b border-border-subtle bg-bg-raised px-4 py-2 text-xs font-medium text-warning"
        >
          <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Offline — showing cached conversations.</span>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {isLoading ? (
          <div className="space-y-2 p-1" aria-busy="true" aria-label="Loading conversations">
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className="flex items-center gap-3 rounded-[var(--radius-md)] p-2">
                <div className="h-10 w-10 shrink-0 rounded-full bg-bg-raised" />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="h-3.5 w-2/5 rounded bg-bg-raised" />
                  <div className="h-3 w-4/5 rounded bg-bg-raised" />
                </div>
              </div>
            ))}
          </div>
        ) : isError ? (
          <ErrorState
            className="bg-transparent"
            message={errorMessage ?? "Couldn’t load your conversations right now."}
            onRetry={onRetry}
          />
        ) : items.length === 0 ? (
          <EmptyState
            className="m-2 bg-bg-raised"
            message="No conversations yet. Start a 1:1 text chat with any accepted friend."
            action={
              <Button size="sm" onClick={onNewMessage}>
                New message
              </Button>
            }
          />
        ) : (
          <ul className="space-y-1">
            {items.map((item) => {
              const active = item.id === activeConversationId;
              const presence = getPresence(item.peer.uid);
              const isDuo = getIsDuo(item.peer.uid);
              const muted = isMutedActive(item.mutedUntilIso);
              const nickname = getDisplayNickname(item.peer.uid, item.peer.nickname);
              const timeLabel = formatConversationRelativeTime(item.lastMessage?.createdAtIso);
              const previewText = item.lastMessage
                ? item.lastMessage.senderUid === selfUid
                  ? `You: ${item.lastMessage.body}`
                  : item.lastMessage.body
                : "No messages yet";

              return (
                <li key={item.id}>
                  <Link
                    href={ROUTES.conversation(item.id)}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex min-h-[68px] items-center gap-3 rounded-[var(--radius-md)] px-3 py-2.5 transition-colors duration-[var(--dur-fast)]",
                      active
                        ? "bg-bg-overlay text-text-primary shadow-[inset_0_0_0_1px_var(--border-strong)]"
                        : "text-text-secondary hover:bg-bg-raised hover:text-text-primary",
                    )}
                  >
                    <Avatar
                      avatar={item.peer.avatar}
                      label={presence ? `${nickname} (${formatPresenceLabel(presence)})` : nickname}
                      size={40}
                      presence={presence}
                    />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <b
                            className={cn(
                              "truncate text-sm font-bold leading-5",
                              item.unreadCount > 0 ? "text-text-primary" : "text-text-primary",
                            )}
                          >
                            {nickname}
                          </b>
                          {isDuo && (
                            <span className="shrink-0 rounded-full bg-duo px-1.5 py-0.5 text-[10px] font-bold leading-3 text-text-on-accent">
                              Duo
                            </span>
                          )}
                          {muted && (
                            <BellOff
                              className="h-3.5 w-3.5 shrink-0 text-text-muted"
                              aria-label="Muted"
                            />
                          )}
                          {item.readOnly && (
                            <Lock
                              className="h-3 w-3 shrink-0 text-text-muted"
                              aria-label="Read-only"
                            />
                          )}
                        </div>

                        {timeLabel && (
                          <span className="dv-mono shrink-0 text-[11px] font-medium text-text-muted">
                            {timeLabel}
                          </span>
                        )}
                      </div>

                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <p
                          dir="auto"
                          className={cn(
                            "min-w-0 flex-1 truncate text-xs leading-4",
                            item.unreadCount > 0
                              ? "font-semibold text-text-secondary"
                              : "text-text-muted",
                            item.lastMessage?.redacted && "italic",
                          )}
                        >
                          {previewText}
                        </p>
                        <UnreadBadge count={item.unreadCount} />
                      </div>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}

        {hasNextPage && (
          <div className="p-2">
            <Button
              size="sm"
              variant="ghost"
              className="w-full"
              loading={isFetchingNextPage}
              onClick={onLoadMore}
            >
              Load older conversations
            </Button>
          </div>
        )}
      </div>
    </aside>
  );
}
