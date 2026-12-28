"use client";

import { Check, Crown, UserPlus, X } from "lucide-react";
import { Avatar } from "@/components/shared/avatar";
import { Button } from "@/components/ui/button";
import type { PlayerCard } from "@/types";
import { cn } from "@/lib/utils/cn";

interface PlayerSlotProps {
  player: PlayerCard | null;
  isHost?: boolean;
  ready?: boolean;
  isSelf?: boolean;
  onInviteClick?: () => void;
  onRemoveClick?: () => void;
}

/** Waiting-room slot component matching Stage 3/5 (`empty`, `joined`, `ready`). */
export function PlayerSlot({
  player,
  isHost = false,
  ready = false,
  isSelf = false,
  onInviteClick,
  onRemoveClick,
}: PlayerSlotProps) {
  if (!player) {
    return (
      <div className="flex min-h-[84px] flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-dashed border-border-strong bg-bg-raised/60 p-4">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-bg-surface text-text-muted"
          >
            <UserPlus className="h-5 w-5" />
          </span>
          <div>
            <b className="block text-sm font-bold text-text-primary">Waiting for a friend</b>
            <span className="block text-xs text-text-muted">Empty slot · 2 players</span>
          </div>
        </div>
        {onInviteClick && (
          <Button size="sm" variant="secondary" onClick={onInviteClick}>
            Invite a friend
          </Button>
        )}
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex min-h-[84px] flex-wrap items-center justify-between gap-3 rounded-[var(--radius-lg)] border bg-bg-raised p-4",
        ready ? "border-success/70" : "border-border-subtle",
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <Avatar
          avatar={player.avatar}
          label={player.nickname}
          size={40}
          presence="online"
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <b className="truncate text-base font-bold text-text-primary">
              {player.nickname}
              {isSelf ? " (You)" : ""}
            </b>
            {isHost && (
              <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-xs font-bold leading-4 text-text-on-accent">
                <Crown className="h-3 w-3" aria-hidden="true" />
                Host
              </span>
            )}
          </div>
          <span className="dv-mono block truncate text-xs text-text-muted">{player.uid}</span>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <span
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold leading-4",
            ready
              ? "bg-success text-text-on-accent"
              : "border border-border-subtle bg-bg-surface text-text-secondary",
          )}
        >
          {ready && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
          {ready ? "Ready" : "Not ready"}
        </span>

        {onRemoveClick && (
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Remove ${player.nickname} from room`}
            onClick={onRemoveClick}
            className="text-danger hover:bg-bg-surface"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        )}
      </div>
    </div>
  );
}
