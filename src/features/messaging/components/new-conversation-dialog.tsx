"use client";

import { useState } from "react";
import { MessageSquarePlus, Search } from "lucide-react";
import { Avatar } from "@/components/shared/avatar";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatPresenceLabel } from "@/features/messaging/messaging-logic";
import { useFriendsQuery } from "@/features/social/hooks/use-social-queries";
import { isMockMode } from "@/lib/env";
import { useRealtimeStore } from "@/stores/use-realtime-store";
import { useSocialStore } from "@/stores/use-social-store";
import type { AvatarConfig, Presence } from "@/types";

interface FriendOption {
  uid: string;
  nickname: string;
  avatar: AvatarConfig;
  level: number;
  presence?: Presence;
  isDuo: boolean;
}

interface NewConversationDialogProps {
  open: boolean;
  opening?: boolean;
  onClose: () => void;
  onSelectFriend: (uid: string) => void;
}

/**
 * Friends-only conversation picker.
 * Never allows stranger messaging or Option B invites, and never fabricates presence in HTTP mode.
 */
export function NewConversationDialog({
  open,
  opening = false,
  onClose,
  onSelectFriend,
}: NewConversationDialogProps) {
  const [filter, setFilter] = useState("");
  const mockDirectory = useSocialStore((s) => s.directory);
  const mockRelationships = useSocialStore((s) => s.relationships);
  const livePresence = useRealtimeStore((s) => s.presenceByUid);
  const liveFriendsQuery = useFriendsQuery();

  const friends: FriendOption[] = isMockMode
    ? Object.values(mockDirectory)
        .filter((p) => {
          if (p.blockedMe) return false;
          const rel = mockRelationships[p.uid];
          return rel === "friend" || rel === "duo" || rel === "duo_sent" || rel === "duo_received";
        })
        .map((p) => ({
          uid: p.uid,
          nickname: p.nickname,
          avatar: p.avatar,
          level: p.level,
          presence: p.presence,
          isDuo: mockRelationships[p.uid] === "duo",
        }))
    : (liveFriendsQuery.data?.items ?? []).map((item) => ({
        uid: item.uid,
        nickname: item.nickname,
        avatar: item.avatar,
        level: item.level,
        // Strictly live presence snapshot when available — never fabricated.
        presence: livePresence[item.uid],
        isDuo: item.relationship === "duo",
      }));

  const normalized = filter.trim().toLowerCase();
  const visible = normalized
    ? friends.filter(
        (f) =>
          f.nickname.toLowerCase().includes(normalized) ||
          f.uid.toLowerCase().includes(normalized),
      )
    : friends;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MessageSquarePlus className="h-5 w-5 text-primary" aria-hidden="true" />
            New message
          </DialogTitle>
          <DialogDescription>
            Choose an accepted friend to open a 1:1 text conversation.
          </DialogDescription>
        </DialogHeader>

        <label className="mt-4 flex h-11 items-center gap-2 rounded-[var(--radius-md)] border border-border-strong bg-bg-raised px-3 text-text-muted focus-within:outline-[length:2px] focus-within:outline-[var(--info)] focus-within:outline-offset-2">
          <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter friends by name or ID"
            aria-label="Filter friends"
            className="min-w-0 flex-1 bg-transparent text-base text-text-primary placeholder:text-text-muted focus:outline-none"
          />
        </label>

        <div className="mt-3 max-h-[300px] space-y-1 overflow-y-auto pr-1">
          {!isMockMode && liveFriendsQuery.isLoading ? (
            <div className="space-y-2 py-2" aria-busy="true">
              {[0, 1, 2].map((idx) => (
                <div key={idx} className="dv-skeleton h-14 rounded-[var(--radius-md)]" />
              ))}
            </div>
          ) : visible.length === 0 ? (
            <p className="py-6 text-center text-sm text-text-secondary">
              {friends.length === 0
                ? "No accepted friends yet."
                : "No friends match that filter."}
            </p>
          ) : (
            visible.map((friend) => (
              <button
                key={friend.uid}
                type="button"
                disabled={opening}
                onClick={() => onSelectFriend(friend.uid)}
                className="flex min-h-[56px] w-full items-center gap-3 rounded-[var(--radius-md)] px-3 py-2 text-left transition-colors hover:bg-bg-raised"
              >
                <Avatar
                  avatar={friend.avatar}
                  label={
                    friend.presence
                      ? `${friend.nickname} (${formatPresenceLabel(friend.presence)})`
                      : friend.nickname
                  }
                  size={40}
                  presence={friend.presence}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <b className="truncate text-sm font-bold text-text-primary">
                      {friend.nickname}
                    </b>
                    {friend.isDuo && (
                      <span className="rounded-full bg-duo px-2 py-0.5 text-[11px] font-bold leading-4 text-text-on-accent">
                        Duo
                      </span>
                    )}
                  </div>
                  <span className="dv-mono block truncate text-xs text-text-muted">
                    {friend.uid}
                  </span>
                </div>
              </button>
            ))
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
