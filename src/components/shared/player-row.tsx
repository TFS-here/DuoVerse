"use client";

import { Check } from "lucide-react";
import { Avatar } from "@/components/shared/avatar";
import { Button } from "@/components/ui/button";
import type { FriendSummary } from "@/types";
import { cn } from "@/lib/utils/cn";

interface PlayerRowProps {
  friend: FriendSummary;
  invited?: boolean;
  onInvite?: (friend: FriendSummary) => void;
  /** Highlights Duo row inside the Home Hero crew card (full-span, soft-pink border). */
  highlightDuo?: boolean;
  /** Transparent row surface for the right-hand Friends column. */
  variant?: "raised" | "plain";
}

export function PlayerRow({
  friend,
  invited = false,
  onInvite,
  highlightDuo = false,
  variant = "raised",
}: PlayerRowProps) {
  const isOffline = friend.presence === "offline";
  const isInMatch = friend.presence === "in_match";
  const showDuoFrame = highlightDuo && Boolean(friend.isDuo);
  const canInvite = Boolean(onInvite) && !isOffline && !isInMatch;

  return (
    <div
      className={cn(
        "flex min-w-0 items-center gap-3 rounded-[var(--radius-md)]",
        variant === "raised" ? "bg-bg-raised p-2" : "bg-transparent px-0 py-2",
        showDuoFrame && "dv-crew-span border border-duo p-3",
      )}
    >
      <Avatar
        avatar={friend.avatar}
        label={`${friend.nickname} (${friend.presence ?? "unknown"})`}
        size={showDuoFrame ? 56 : 40}
        presence={friend.presence}
      />

      <div className="min-w-0 flex-1">
        <div
          className={cn(
            "truncate font-bold text-text-primary",
            showDuoFrame ? "text-base leading-6" : "text-sm leading-5",
          )}
        >
          <span>{friend.nickname}</span>
          {friend.isDuo && (
            <span className="ml-2 inline-block rounded-full bg-duo px-2 align-[1px] text-[12px] font-bold leading-[18px] text-text-on-accent">
              Duo
            </span>
          )}
        </div>
        <span
          className={cn(
            "block text-xs font-medium leading-4 text-text-muted",
            !showDuoFrame && "truncate",
          )}
        >
          {friend.note}
          {showDuoFrame && friend.duoStreakDays
            ? ` · ${friend.duoStreakDays}-day streak together`
            : ""}
        </span>
      </div>

      {canInvite && (
        <Button
          size="sm"
          variant={showDuoFrame ? "primary" : "secondary"}
          onClick={() => onInvite?.(friend)}
          aria-label={`${invited ? "Cancel invite to" : "Invite"} ${friend.nickname}`}
          className={cn(
            showDuoFrame
              ? "border border-duo bg-duo text-text-on-accent hover:opacity-90"
              : "border border-border-strong bg-bg-overlay text-text-primary hover:bg-border-subtle",
          )}
        >
          {invited && <Check className="h-4 w-4" aria-hidden="true" />}
          {invited ? "Invited" : "Invite"}
        </Button>
      )}
    </div>
  );
}
