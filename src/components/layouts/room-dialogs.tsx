"use client";

import { useState, type FormEvent } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { isMockMode } from "@/lib/env";
import { GAMES, PLAYABLE_GAME_IDS } from "@/lib/constants/games";
import { roomCodeSchema } from "@/schemas/room.schema";
import { generatePreviewRoomCode, normalizeRoomCodeInput } from "@/lib/utils/room-code";
import type { GameId } from "@/types";
import { cn } from "@/lib/utils/cn";

interface CreateRoomDialogProps {
  initialGameId?: GameId;
  onClose: () => void;
  onCreate: (gameId: GameId, code: string) => void;
}

export function CreateRoomDialog({
  initialGameId,
  onClose,
  onCreate,
}: CreateRoomDialogProps) {
  const [selectedGame, setSelectedGame] = useState<GameId>(initialGameId ?? "tic-tac-toe");

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create a room</DialogTitle>
          <DialogDescription>
            Pick a game. You&apos;ll get a 6-character code to share.
            {isMockMode ? " (Mock preview)" : ""}
          </DialogDescription>
        </DialogHeader>

        <div className="mt-4 grid gap-2" role="group" aria-label="Choose a game">
          {PLAYABLE_GAME_IDS.map((gameId) => {
            const game = GAMES[gameId];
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
          <Button onClick={() => onCreate(selectedGame, generatePreviewRoomCode())}>
            Create room
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface JoinCodeDialogProps {
  onClose: () => void;
  onJoin: (code: string) => void;
}

/**
 * Single wide paste-friendly input per Stage 5 (works better with screen readers than 6 boxes).
 */
export function JoinCodeDialog({ onClose, onJoin }: JoinCodeDialogProps) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = roomCodeSchema.safeParse(code);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the room code and try again.");
      return;
    }
    onJoin(parsed.data);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Join with code</DialogTitle>
          <DialogDescription>
            Paste or type a 6-character room code.{isMockMode ? " (Mock preview)" : ""}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="mt-4">
          <label htmlFor="room-code-input" className="sr-only">
            Room code
          </label>
          <input
            id="room-code-input"
            autoFocus
            autoComplete="off"
            spellCheck={false}
            maxLength={6}
            inputMode="text"
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "room-code-error" : undefined}
            value={code}
            onChange={(e) => {
              setCode(normalizeRoomCodeInput(e.target.value));
              if (error) setError(null);
            }}
            placeholder="K7QM4X"
            className="dv-mono h-16 w-full rounded-[var(--radius-md)] border border-border-strong bg-bg-raised text-center text-[28px] font-semibold uppercase leading-9 tracking-[0.3em] text-text-primary placeholder:text-text-muted/50 sm:text-[32px] sm:leading-10"
          />

          {error && (
            <p
              id="room-code-error"
              role="alert"
              className="mt-2 flex items-start gap-1.5 text-sm leading-5 text-danger"
            >
              <AlertTriangle className="mt-[1px] h-[18px] w-[18px] shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </p>
          )}

          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Join room</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
