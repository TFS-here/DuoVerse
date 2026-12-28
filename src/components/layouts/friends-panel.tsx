"use client";

import { PlayerRow } from "@/components/shared/player-row";
import type { FriendSummary } from "@/types";

interface FriendsPanelProps {
  friends: FriendSummary[];
  isLoading?: boolean;
  invitedMap: Record<string, boolean>;
  onInvite: (friend: FriendSummary) => void;
  hasBottomBar: boolean;
}

export function FriendsPanel({
  friends,
  isLoading = false,
  invitedMap,
  onInvite,
  hasBottomBar,
}: FriendsPanelProps) {
  const online = friends.filter((f) => f.presence !== "offline");
  const offline = friends.filter((f) => f.presence === "offline");

  return (
    <aside
      aria-label="Friends online"
      className="fixed right-0 top-[calc(var(--topbar)+var(--banner-offset))] hidden w-[300px] overflow-y-auto border-l border-border-subtle px-4 py-5 min-[1440px]:block"
      style={{ bottom: hasBottomBar ? "var(--activity)" : "0px" }}
    >
      <h2 className="text-[18px] font-bold leading-6 text-text-primary">Friends</h2>

      {isLoading ? (
        <div className="mt-4 space-y-3" aria-busy="true" aria-label="Loading friends">
          {[0, 1, 2, 3].map((idx) => (
            <div key={idx} className="dv-skeleton h-12 rounded-[var(--radius-md)]" />
          ))}
        </div>
      ) : friends.length === 0 ? (
        <p className="mt-3 text-sm leading-5 text-text-secondary">
          No friends yet. Add someone by their player ID.
        </p>
      ) : (
        <>
          <span className="mb-1 mt-4 block text-sm font-medium leading-5 text-text-muted">
            Online, {online.length}
          </span>
          {online.map((friend) => (
            <PlayerRow
              key={friend.uid}
              friend={friend}
              invited={Boolean(invitedMap[friend.uid])}
              onInvite={onInvite}
              variant="plain"
            />
          ))}

          <span className="mb-1 mt-4 block text-sm font-medium leading-5 text-text-muted">
            Offline, {offline.length}
          </span>
          {offline.map((friend) => (
            <PlayerRow key={friend.uid} friend={friend} variant="plain" />
          ))}
        </>
      )}
    </aside>
  );
}
