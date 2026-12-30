"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { GAME_REGISTRY, ROOM_SUPPORTED_GAME_IDS } from "@/games/registry";
import { isMockMode } from "@/lib/env";
import type { GameId, PlayerCard } from "@/types";
import { cn } from "@/lib/utils/cn";

interface InviteFriendDialogProps {
  open: boolean;
  friend: PlayerCard | null;
  onClose: () => void;
  onSendInvite: (friend: PlayerCard, gameId: GameId) => void;
}

/** Game invitation picker reusing the modular Game Registry. */
export function InviteFriendDialog({
  open,
  friend,
  onClose,
  onSendInvite,
}: InviteFriendDialogProps) {
  const [selectedGame, setSelectedGame] = useState<GameId>("tic-tac-toe");

  if (!friend) return null;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite {friend.nickname} to play</DialogTitle>
          <DialogDescription>
            {isMockMode
              ? "Choose a game to send a simulated room invitation (mock preview)."
              : "Choose a game to send a live room invitation."}
          </DialogDescription>
        </DialogHeader>

        <div className="mt-4 grid gap-2" role="group" aria-label="Choose game">
          {ROOM_SUPPORTED_GAME_IDS.map((gameId) => {
            const game = GAME_REGISTRY[gameId];
            const selected = selectedGame === gameId;
            return (
              <button
                key={gameId}
                type="button"
                aria-pressed={selected}
                onClick={() => setSelectedGame(gameId)}
                className={cn(
                  "flex min-h-[52px] items-center justify-between gap-3 rounded-[var(--radius-md)] border px-4 text-left transition-colors",
                  selected
                    ? "border-primary bg-bg-raised shadow-[inset_0_0_0_1px_var(--primary)]"
                    : "border-border-strong bg-transparent hover:bg-bg-raised",
                )}
              >
                <b className="text-base font-semibold text-text-primary">{game.name}</b>
                <span className="text-xs font-medium text-text-muted">
                  {game.playersLabel} · {game.roundLengthLabel}
                </span>
              </button>
            );
          })}
        </div>

        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => onSendInvite(friend, selectedGame)}>Send invite</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
