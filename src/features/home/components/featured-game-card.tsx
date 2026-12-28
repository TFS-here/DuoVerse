"use client";

import { GameArt } from "@/components/shared/game-art";
import { Button } from "@/components/ui/button";
import { GAMES } from "@/lib/constants/games";
import { useOverlayStore } from "@/stores/use-overlay-store";
import type { GameId } from "@/types";

interface FeaturedGameCardProps {
  gameId: GameId;
}

/** Sole glow element on Home per Stage 3 rules. */
export function FeaturedGameCard({ gameId }: FeaturedGameCardProps) {
  const openCreateRoom = useOverlayStore((s) => s.openCreateRoom);
  const game = GAMES[gameId];

  return (
    <section
      aria-labelledby="featured-game-heading"
      className="dv-featured-grid shadow-brand-glow overflow-hidden rounded-[var(--radius-xl)] bg-bg-surface [grid-area:featured]"
    >
      <GameArt gameId={gameId} className="h-full" />
      <div className="self-center p-5">
        <span className="text-xs font-medium leading-4 text-text-muted">Featured game</span>
        <h3
          id="featured-game-heading"
          className="mb-2 mt-1 font-display text-[24px] font-semibold leading-8 text-text-primary"
        >
          {game.name}
        </h3>
        <p className="text-sm leading-5 text-text-secondary">{game.description}</p>
        <Button
          variant="secondary"
          className="mt-4"
          onClick={() => openCreateRoom(gameId)}
        >
          Play {game.name}
        </Button>
      </div>
    </section>
  );
}
